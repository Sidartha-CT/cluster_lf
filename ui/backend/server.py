#!/usr/bin/env python3
"""
cluster_lf UI backend: serves the built frontend and a small JSON API.

  GET    /api/scan[?refresh=1]   every LANforge found: UDP discovery (broadcast on this box's
                                 networks + unicast to the saved extra subnets) answered by
                                 managers and by resources of any realm, joined or not, plus
                                 each reachable manager's resource list and the lf-auxmgt agents
  GET    /api/settings           saved extra managers, subnets, allow-list; whether SSH works
  POST   /api/settings           {managers, subnets, allowed} -> save
  GET    /api/duts               saved networks (passwords not returned)
  POST   /api/duts               create or update a network (by name)
  DELETE /api/duts/<name>        delete a network
  POST   /api/switch             {dut, targets: [{key, radio}]} -> move each agent's Aux mgt station
  GET    /api/job?ip=<ip>        an agent's current/last job
  POST   /api/cluster            {manager: key, targets: [key], ids: {key: id}, connect_mgr, user, password}
  POST   /api/mode               {targets: [key], mode, realm, ids: {key: id}, connect_mgr, user, password}
  POST   /api/install            {targets: [key], user, password, network}
  POST   /api/agent              {targets: [key], action: start|stop|restart|uninstall, user, password}
  POST   /api/agent-network      {key, network (saved name) | ssid, password, security; radio, keep_fallback}
                                 -> set the network the agent uses at boot
  GET    /api/tasks[?id=<id>]    cluster / type / install tasks run from this server, with their logs

Cluster, Set type and Install log in to the LANforges over SSH: realm, resource ID, setup
mode and connect_mgr are lfconfig start-up settings with no REST or CLI command. The
lf-auxmgt agents themselves never change them.

The browser cannot talk to LANforge (port 8080) or the agents directly, because
neither sends CORS headers, so everything goes through here.

Run:  python3 server.py [--port 5190]
"""
import argparse
import ipaddress
import json
import mimetypes
import os
import re
import shlex
import shutil
import socket
import struct
import subprocess
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.normpath(os.path.join(HERE, "..", "frontend", "dist"))
DATA_DIR = os.path.join(HERE, "data")
DUTS_FILE = os.path.join(DATA_DIR, "duts.json")
SETTINGS_FILE = os.path.join(DATA_DIR, "settings.json")

AGENT_PORT = 8095
LF_PORT = 8080
LF_HOME = "/home/lanforge"
HOST_RE = re.compile(r"^[A-Za-z0-9._-]{1,253}$")
SECURITIES = ("open", "wpa", "wpa2", "wpa3")
BANDS = (2.4, 5, 6)
MODES = ("resource", "both", "manager")

duts_lock = threading.Lock()
settings_lock = threading.Lock()
MAX_SUBNET_HOSTS = 4096          # per subnet: /20 or smaller, so a scan stays a few thousand packets

# LANforge UDP discovery (btbits server: main.cc handleUdpDiscovery, gui_msgs.h udp_discovery_pkt).
# Flags GUI_DISCOVERY_MSG | GUI_DISCOVER_RESOURCE: managers answer, and so do resources of every
# realm, joined or not. Each answer is the box's CardInfoPayload (gui_msgs.h): shelf_id (top 8
# bits = realm), card_id (0 = the manager itself), ctrl_port, cli_port, ctrl_ip, flags (Card.h
# en_flags), ..., os_pld (version[16], machine_name[32]) at byte 152, hw_pld.version at 212.
DISCOVERY_PORT = 4002
DISCOVERY_MAGIC = 0xABCDEF01
GUI_DISCOVERY_MSG = 1 << 0
GUI_DISCOVER_RESOURCE = 1 << 1
CARD_IS_MGR = 1 << 3
CARD_IS_MGR_CONNECTED = 1 << 8   # a resource with its manager attached
# Windows, Solaris, macOS, Java, Android, iOS and interop resources are not LANforge systems
CARD_NOT_LANFORGE = (1 << 7) | (1 << 18) | (1 << 25) | (1 << 26) | (1 << 27) | (1 << 28) | (1 << 29)
SCAN_SECONDS = 2.5
SCAN_CACHE_SECONDS = 60      # how often the UDP broadcast is repeated; HTTP reads are per request
scan_lock = threading.Lock()
scan_cache = {"time": 0, "replies": []}
inventory_lock = threading.Lock()
inventory = {"boxes": {}}    # key -> box, from the last scan: actions look targets up here


# --------------------------------------------------------------------------- DUT store

def read_duts():
    try:
        with open(DUTS_FILE) as f:
            return json.load(f)
    except (OSError, ValueError):
        return []


def write_duts(duts):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = DUTS_FILE + ".tmp"
    try:
        with open(tmp, "w") as f:
            json.dump(duts, f, indent=2)
    except OSError:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise
    os.chmod(tmp, 0o600)
    os.replace(tmp, DUTS_FILE)


def public_dut(dut):
    out = {k: v for k, v in dut.items() if k != "password"}
    out["has_password"] = bool(dut.get("password"))
    return out


def clean_dut(body, existing=None):
    name = str(body.get("name", "")).strip()
    ssid = str(body.get("ssid", "")).strip()
    security = str(body.get("security", "wpa2")).lower()
    bands = sorted({float(b) if float(b) == 2.4 else int(b) for b in body.get("bands", [])})
    bssid = str(body.get("bssid", "") or "").strip().lower()
    password = body.get("password")
    if password is None and existing:
        password = existing.get("password", "")   # editing without retyping the password
    password = str(password or "")

    if not name or len(name) > 64:
        raise ValueError("Name is required (max 64 characters)")
    if not ssid or len(ssid) > 32:
        raise ValueError("SSID is required (max 32 characters)")
    if security not in SECURITIES:
        raise ValueError("Security must be one of: " + ", ".join(SECURITIES))
    if security != "open" and not 8 <= len(password) <= 63:
        raise ValueError("Password must be 8-63 characters for " + security)
    if not bands or any(b not in BANDS for b in bands):
        raise ValueError("Pick at least one band: 2.4, 5 or 6 GHz")
    if bssid and not re.match(r"^([0-9a-f]{2}:){5}[0-9a-f]{2}$", bssid):
        raise ValueError("BSSID must look like aa:bb:cc:dd:ee:ff")
    return {"name": name, "ssid": ssid, "password": password if security != "open" else "",
            "security": security, "bands": bands, "bssid": bssid}


# --------------------------------------------------------------------------- settings store
# Managers added by IP and extra subnets to scan, saved here so everyone using the page
# sees the same list.

def read_settings():
    try:
        with open(SETTINGS_FILE) as f:
            data = json.load(f)
    except (OSError, ValueError):
        data = {}
    return {"managers": list(data.get("managers") or []), "subnets": list(data.get("subnets") or []),
            "allowed": list(data.get("allowed") or [])}


def is_allowed(ip, settings=None):
    """The allow-list in Settings: only those LANforges (by IP or by hostname) can be
    installed on, moved or changed from the page. Empty = none can be."""
    return ip in (settings or read_settings())["allowed"]


def box_allowed(box, settings):
    """By any of the box's IPs, or by hostname: without eth0 a box only has its station's
    DHCP address, so a hostname entry keeps it allowed."""
    allowed = settings["allowed"]
    if not allowed:
        return False            # nothing picked in Settings: every LANforge is view only
    names = {a.lower() for a in allowed}
    return any(ip in allowed for ip in box["ips"] or [box["ip"]]) or \
        bool(box.get("hostname") and box["hostname"].lower() in names)


def write_settings(settings):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = SETTINGS_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(settings, f, indent=2)
    os.replace(tmp, SETTINGS_FILE)


def clean_settings(body):
    managers, subnets, allowed = [], [], []
    for ip in body.get("allowed") or []:
        ip = str(ip).strip()
        if not HOST_RE.match(ip):
            raise ValueError("'{}' is not an IP address or hostname".format(ip))
        if ip not in allowed:
            allowed.append(ip)
    for ip in body.get("managers") or []:
        ip = str(ip).strip()
        if not HOST_RE.match(ip):
            raise ValueError("'{}' is not an IP address or hostname".format(ip))
        if ip not in managers:
            managers.append(ip)
    for cidr in body.get("subnets") or []:
        try:
            net = ipaddress.ip_network(str(cidr).strip(), strict=False)
        except ValueError:
            raise ValueError("'{}' is not a subnet like 192.168.60.0/24".format(cidr))
        if net.version != 4:
            raise ValueError("Only IPv4 subnets can be scanned ({})".format(cidr))
        if net.num_addresses > MAX_SUBNET_HOSTS:
            raise ValueError("{} is too large: use /20 or smaller (at most {} addresses)".format(net, MAX_SUBNET_HOSTS))
        if str(net) not in subnets:
            subnets.append(str(net))
    if len(managers) > 64 or len(subnets) > 32 or len(allowed) > 256:
        raise ValueError("At most 64 managers, 32 subnets and 256 allowed LANforges")
    return {"managers": managers, "subnets": subnets, "allowed": allowed}


# --------------------------------------------------------------------------- LANforge discovery

def lf_entries(response, list_key, single_key):
    response = response or {}
    if isinstance(response.get(single_key), dict):
        info = response[single_key]
        return {info.get("eid"): info}
    out = {}
    for entry in response.get(list_key, []) or []:
        out.update(entry)
    return out


def agent_status(ip):
    try:
        r = requests.get("http://{}:{}/api/status".format(ip, AGENT_PORT), timeout=3)
        if r.status_code == 200:
            return r.json()
    except (requests.RequestException, ValueError):
        pass
    return None


def probe(ip):
    """(agent status or None, reach) where reach is "ok" (something answered: the agent, or a
    closed port) or "unreachable" (no route / no answer from this UI host)."""
    try:
        with socket.create_connection((ip, AGENT_PORT), timeout=2):
            pass
    except ConnectionRefusedError:
        return None, "ok"
    except OSError:
        for port in (LF_PORT, 22):            # the agent port may be firewalled
            try:
                with socket.create_connection((ip, port), timeout=2):
                    return None, "ok"
            except ConnectionRefusedError:
                return None, "ok"
            except OSError:
                continue
        return None, "unreachable"
    return agent_status(ip), "ok"


def manager_realm(manager):
    """The manager's realm, from the GUI's status page (GET /, VersionInfo.Realm)."""
    try:
        r = requests.get("http://{}:{}/".format(manager, LF_PORT), timeout=5, headers={"Accept": "application/json"})
        return (r.json().get("VersionInfo") or {}).get("Realm")
    except (requests.RequestException, ValueError, AttributeError):
        return None


def is_lanforge(info):
    """Same test as the GUI's ct-kernel column (Card.isCtKernel in btbits): phones, laptops
    and other interop devices joined to a manager are not LANforge systems."""
    value = info.get("ct-kernel")
    return value is True or str(value).lower() == "true"


def broadcast_addresses():
    """Directed broadcast address of every IPv4 network this box is on, plus 255.255.255.255."""
    targets = ["255.255.255.255"]
    try:
        out = subprocess.run(["ip", "-j", "-4", "addr", "show", "up"], stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, text=True, timeout=5).stdout
        for iface in json.loads(out or "[]"):
            if iface.get("ifname") == "lo":
                continue
            for addr in iface.get("addr_info", []):
                if addr.get("broadcast"):
                    targets.append(addr["broadcast"])
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return list(dict.fromkeys(targets))


def subnet_hosts(subnets):
    """Every host address of the saved subnets (each at most MAX_SUBNET_HOSTS)."""
    hosts = []
    for cidr in subnets:
        try:
            net = ipaddress.ip_network(cidr, strict=False)
        except ValueError:
            continue
        if net.num_addresses <= MAX_SUBNET_HOSTS:
            hosts.extend(str(h) for h in (net.hosts() if net.prefixlen < 31 else net))
    return list(dict.fromkeys(hosts))


def cstr(raw):
    return raw.split(b"\0", 1)[0].decode(errors="replace").strip()


def parse_card_info(data, src):
    """One discovery answer (CardInfoPayload), or None if it is too short."""
    if len(data) < 244:
        return None
    shelf, card, _, _, ctrl_ip, flags = struct.unpack("!HHHHII", data[:16])
    return {"src": src, "realm": shelf >> 8, "card": card, "flags": flags,
            "ctrl_ip": socket.inet_ntoa(struct.pack("!I", ctrl_ip)),
            "version": (cstr(data[152:168]).split() or [""])[0],
            "hostname": cstr(data[168:200]), "os": cstr(data[212:244])}


def udp_discover(seconds=SCAN_SECONDS, subnets=()):
    """Every discovery answer: broadcast on this box's own networks, and sent one by one to
    each address of the saved extra subnets (routers drop broadcasts, not unicast)."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.bind(("0.0.0.0", 0))
        port = sock.getsockname()[1]
        # magic, pkt_type, my_ip, my_udp_port, realm, flags, version[16], my_ip_aux, my_aux_udp_rcv_ip, unused[8]
        pkt = struct.pack("!IIIHHI16sII8s", DISCOVERY_MAGIC, 0, 0, port, 0,
                          GUI_DISCOVERY_MSG | GUI_DISCOVER_RESOURCE, b"", 0, 0, b"")
        for target in broadcast_addresses():
            try:
                sock.sendto(pkt, (target, DISCOVERY_PORT))
            except OSError:
                pass
        for i, host in enumerate(subnet_hosts(subnets)):
            try:
                sock.sendto(pkt, (host, DISCOVERY_PORT))
            except OSError:
                pass
            if i % 256 == 255:
                time.sleep(0.02)              # spread a large subnet out a little
        found = {}
        sock.settimeout(0.25)
        end = time.time() + seconds
        while time.time() < end:
            try:
                data, addr = sock.recvfrom(65535)
            except socket.timeout:
                continue
            info = parse_card_info(data, addr[0])
            if info:
                found[(info["src"], info["card"])] = info
        return list(found.values())
    finally:
        sock.close()


def read_resources(manager, timeout=8):
    fields = "eid,hostname,ctrl-ip,phantom,sw+version,ct-kernel,device+type"
    r = requests.get("http://{}:{}/resource/list?fields={}".format(manager, LF_PORT, fields), timeout=timeout)
    r.raise_for_status()
    return lf_entries(r.json(), "resources", "resource")


def eid_id(eid):
    try:
        return int(str(eid).split(".")[1])
    except (IndexError, ValueError):
        return None


# --------------------------------------------------------------------------- inventory
# One "box" per LANforge system:
#   key        "m:<ip>" for a manager, "r:<realm>.<id>" for a resource a manager lists,
#              "r:<ip>" for a resource only the discovery found
#   kind       "manager" (runs a manager: 'both' or 'manager' mode) or "resource"
#   mode       'both' | 'manager' | 'resource' | None (unknown)
#   realm, resource (ID), ip (the address to use), ips (every address seen)
#   joined     resource: attached to its manager now;  manager_ip: that manager
#   members    manager: LANforge resources joined to it now; used_ids: every ID it knows

def manager_box(ip, reply, resources):
    realm = reply["realm"] if reply else manager_realm(ip)
    box = {"key": "m:" + ip, "kind": "manager", "ip": ip, "ips": [ip], "realm": realm,
           "hostname": reply["hostname"] if reply else None, "version": reply["version"] if reply else None,
           "mode": None, "resource": None, "api": resources is not None, "members": [], "others": 0,
           "used_ids": [], "joined": None, "manager_ip": None, "phantom": False}
    if resources is None:
        return box
    # 'both' mode: the manager's own resource, on its IP (or on lo when mgt_dev is lo)
    # (asked on an Aux mgt station's IP, its ctrl-ip is still eth0's: the hostname tells)
    own = next((e for e, i in resources.items() if i.get("ctrl-ip") == ip), None) or \
        next((e for e, i in resources.items() if str(i.get("ctrl-ip") or "").startswith("127.")), None) or \
        next((e for e, i in resources.items() if reply and real_hostname(reply["hostname"])
              and real_hostname(i.get("hostname")) == real_hostname(reply["hostname"]) and not i.get("phantom")), None)
    box["mode"] = "both" if own else "manager"
    if own:
        box["resource"] = eid_id(own)
        box["hostname"] = box["hostname"] or resources[own].get("hostname")
        box["version"] = box["version"] or (resources[own].get("sw version") or "").split(" ")[0]
    for eid, info in resources.items():
        if eid == own or info.get("phantom"):
            continue
        if is_lanforge(info):
            box["members"].append(eid)
        else:
            box["others"] += 1                 # phones, laptops, ...
    box["used_ids"] = sorted({i for i in (eid_id(e) for e in resources) if i})
    return box


def station_ips(box):
    """IPs of a joined resource's Wi-Fi stations, from its manager (its Aux mgt station is one)."""
    if box["kind"] != "resource" or not box.get("manager_ip") or not box.get("resource") or not box.get("joined"):
        return []
    try:
        r = requests.get("http://{}:{}/port/1/{}/list?fields=alias,ip,phantom,down".format(
            box["manager_ip"], LF_PORT, box["resource"]), timeout=4)
        ports = lf_entries(r.json(), "interfaces", "interface")
    except (requests.RequestException, ValueError):
        return []
    return [p["ip"] for p in ports.values() if str(p.get("alias", "")).startswith("sta") and not p.get("phantom")
            and not p.get("down") and p.get("ip") not in (None, "", "0.0.0.0")]


def own_eid(m):
    return "1.{}".format(m["resource"]) if m["resource"] else None


def build_inventory(replies, extra_managers):
    mgr_replies = {r["src"]: r for r in replies if r["card"] == 0 and r["flags"] & CARD_IS_MGR}
    res_replies = [r for r in replies if r["card"] > 0 and not r["flags"] & CARD_NOT_LANFORGE]
    manager_ips = list(mgr_replies) + [ip for ip in extra_managers if ip not in mgr_replies]

    def read(ip):
        try:
            return ip, read_resources(ip, timeout=4)
        except (requests.RequestException, ValueError):
            return ip, None
    with ThreadPoolExecutor(max_workers=32) as pool:
        lists = dict(pool.map(read, manager_ips))
        managers = list(pool.map(lambda ip: manager_box(ip, mgr_replies.get(ip), lists[ip]), manager_ips))

    boxes = {m["key"]: m for m in managers}
    # Resources the managers list (live or offline), keyed by realm and ID
    for m in managers:
        for eid, info in (lists.get(m["ip"]) or {}).items():
            rid = eid_id(eid)
            if not rid or not is_lanforge(info) or "1.{}".format(rid) == own_eid(m):
                continue
            key = "r:{}.{}".format(m["realm"], rid)
            ip = info.get("ctrl-ip")
            boxes[key] = {"key": key, "kind": "resource", "mode": "resource", "ip": ip, "ips": [ip] if ip else [],
                          "realm": m["realm"], "resource": rid, "hostname": info.get("hostname"),
                          "version": (info.get("sw version") or "").split(" ")[0],
                          "joined": not info.get("phantom"), "manager_ip": m["ip"],
                          "phantom": bool(info.get("phantom"))}
    # Resources that answered the discovery: joined or not, any realm
    by_realm = {}
    for m in managers:
        by_realm.setdefault(m["realm"], []).append(m)
    for r in res_replies:
        key = "r:{}.{}".format(r["realm"], r["card"])
        box = boxes.get(key)
        if not (box and (r["src"] in box["ips"] or r["ctrl_ip"] in box["ips"] or box["hostname"] == r["hostname"])):
            key = "r:" + r["src"]
            same_realm = by_realm.get(r["realm"], [])
            box = boxes.setdefault(key, {
                "key": key, "kind": "resource", "mode": "resource", "ip": r["src"], "ips": [],
                "realm": r["realm"], "resource": r["card"], "hostname": r["hostname"], "version": r["version"],
                "joined": False, "phantom": False,
                "manager_ip": same_realm[0]["ip"] if len(same_realm) == 1 else None})
        for ip in (r["src"], r["ctrl_ip"]):
            if ip and ip != "0.0.0.0" and ip not in box["ips"]:
                box["ips"].append(ip)
        box.update(ip=r["src"], phantom=False, joined=bool(r["flags"] & CARD_IS_MGR_CONNECTED) or box["joined"],
                   hostname=box["hostname"] or r["hostname"], version=box["version"] or r["version"])
    return merge_duplicates(boxes)


def real_hostname(name):
    name = str(name or "").strip().lower()
    return name if name and not name.startswith("localhost") else None


def merge_duplicates(boxes):
    """One card per LANforge. A box with an Aux mgt station answers the discovery on eth0 AND
    on the station, and a 'both' box also as its own resource: same hostname, same realm."""
    def absorb(keep, drop):
        for ip in drop["ips"] or ([drop["ip"]] if drop["ip"] else []):
            if ip not in keep["ips"]:
                keep["ips"].append(ip)
        for k in ("hostname", "version", "resource", "manager_ip"):
            if keep.get(k) is None and drop.get(k) is not None:
                keep[k] = drop[k]
        if keep["kind"] == "manager" and drop["kind"] == "manager":
            own = own_eid(keep)                # the box's own resource is never a member
            keep["members"] = sorted((set(keep["members"]) | set(drop["members"])) - {own})
            keep["used_ids"] = sorted(set(keep["used_ids"]) | set(drop["used_ids"]))
            keep["others"] = max(keep["others"], drop["others"])
        else:
            keep["joined"] = bool(keep.get("joined") or drop.get("joined"))
        keep["phantom"] = bool(keep.get("phantom") and drop.get("phantom"))
        boxes.pop(drop["key"], None)

    def first(group, *prefer):
        # The address the box itself reports as its control IP (eth0) is listed by its twins.
        def score(b):
            return tuple(prefer_fn(b) for prefer_fn in prefer) + (-sum(b["ip"] in o["ips"] for o in group), b["ip"] or "")
        return sorted(group, key=score)

    managers = {}
    for b in boxes.values():
        if b["kind"] == "manager" and real_hostname(b["hostname"]):
            managers.setdefault((real_hostname(b["hostname"]), b["realm"]), []).append(b)
    for key, group in managers.items():
        group = first(group, lambda b: not b["api"], lambda b: b["resource"] is None)
        for drop in group[1:]:
            absorb(group[0], drop)
        managers[key] = group[0]
    # a 'both' box's own resource
    for b in list(boxes.values()):
        m = managers.get((real_hostname(b["hostname"]), b["realm"])) if b["kind"] == "resource" else None
        if m and m["resource"] in (None, b["resource"]):
            absorb(m, b)
    resources = {}
    for b in boxes.values():
        if b["kind"] == "resource" and real_hostname(b["hostname"]):
            resources.setdefault((real_hostname(b["hostname"]), b["realm"], b["resource"]), []).append(b)
    for group in resources.values():
        group = first(group, lambda b: not re.match(r"^r:\d+\.\d+$", b["key"]), lambda b: b["phantom"])
        for drop in group[1:]:
            absorb(group[0], drop)
    return boxes


def scan(refresh=False):
    with settings_lock:
        settings = read_settings()
    with scan_lock:
        key = tuple(settings["subnets"])
        if refresh or time.time() - scan_cache["time"] > SCAN_CACHE_SECONDS or scan_cache.get("subnets") != key:
            scan_cache.update(time=time.time(), subnets=key, replies=udp_discover(subnets=settings["subnets"]))
        replies = list(scan_cache["replies"])
        scanned_at = scan_cache["time"]
    boxes = build_inventory(replies, settings["managers"])

    # Agents and reachability of every live LANforge, trying each address it has
    def look(box):
        tried = []
        for ip in box["ips"] or [box["ip"]]:
            status, reach = probe(ip)
            tried.append(ip)
            if reach == "ok":
                return ip, status, reach
        # Without eth0 the manager still lists the old eth0 IP: try the box's station IPs
        for ip in station_ips(box):
            if ip not in tried:
                status, reach = probe(ip)
                if reach == "ok":
                    box["ips"].append(ip)
                    return ip, status, reach
        return box["ip"], None, "unreachable"
    live = [b for b in boxes.values() if not b["phantom"] and (b["ips"] or b["ip"])]
    with ThreadPoolExecutor(max_workers=32) as pool:
        for box, (ip, status, reach) in zip(live, pool.map(look, live)):
            box.update(ip=ip, agent=status, reach=reach)
            cfg = (status or {}).get("lfconfig") or {}
            if cfg.get("mode"):                       # the box's own config.values beats the guess
                box["mode"] = cfg["mode"]
            box["connect_mgr"] = (str(cfg.get("connect_mgr") or "").split(":")[0] or None) \
                if cfg.get("connect_mgr") not in (None, "", "NONE") else None
            if status and status.get("hostname") and not box["hostname"]:
                box["hostname"] = status["hostname"]
    busy = busy_keys()
    for box in boxes.values():
        box.setdefault("agent", None)
        box.setdefault("reach", None)
        box.setdefault("connect_mgr", None)
        box["allowed"] = box_allowed(box, settings)
        box["busy"] = box["key"] in busy
    with inventory_lock:
        inventory["boxes"] = boxes
    order = {"manager": 0, "resource": 1}
    rows = sorted(boxes.values(), key=lambda b: (b["realm"] if b["realm"] is not None else 999,
                                                 order[b["kind"]], b["resource"] or 0, b["ip"] or ""))
    return {"scanned_at": scanned_at, "networks": broadcast_addresses()[1:], "subnets": settings["subnets"],
            "lanforges": rows}


def box_of(key):
    with inventory_lock:
        box = inventory["boxes"].get(key)
    if not box:
        raise ValueError("Unknown LANforge {}: scan again".format(key))
    return box


# --------------------------------------------------------------------------- SSH

def bundle_dir():
    """Where the agent files are: next to an installed UI (agent-bundle/), or the repo itself."""
    for d in (os.path.join(HERE, "..", "agent-bundle"), os.path.join(HERE, "..", "..")):
        d = os.path.normpath(d)
        if all(os.path.isfile(os.path.join(d, f)) for f in BUNDLE_FILES):
            return d
    return None


def ssh_method():
    try:
        import paramiko  # noqa: F401
        return "paramiko"
    except ImportError:
        pass
    if all(shutil.which(c) for c in ("sshpass", "ssh", "tar")):
        return "sshpass"
    return None


def install_capability():
    reasons = []
    if not bundle_dir():
        reasons.append("the agent files are missing next to the UI (run ./setup.sh ui again)")
    if not ssh_method():
        reasons.append("this box has no SSH client for password logins: install python3-paramiko or sshpass")
    return {"available": not reasons, "reason": "; ".join(reasons), "method": ssh_method()}


class SshSession:
    """Copy files to and run commands on a LANforge with a password login."""

    SSH_OPTS = ["-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=/dev/null",
                "-o", "ConnectTimeout=15", "-o", "LogLevel=ERROR"]

    def __init__(self, host, user, password):
        self.host, self.user, self.password = host, user, password
        self.method = ssh_method()
        self.client = None

    def connect(self):
        if self.method == "paramiko":
            import paramiko
            self.client = paramiko.SSHClient()
            self.client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
            self.client.connect(self.host, username=self.user, password=self.password, timeout=15,
                                banner_timeout=15, auth_timeout=15, allow_agent=False, look_for_keys=False)
        elif self.method == "sshpass":
            rc, out = self._ssh("true", timeout=30)
            if rc != 0:
                raise RuntimeError(out.strip() or "SSH login failed")
        else:
            raise RuntimeError("no SSH client on the UI host (python3-paramiko or sshpass)")

    def _ssh_cmd(self, command):
        return ["sshpass", "-e", "ssh"] + self.SSH_OPTS + ["{}@{}".format(self.user, self.host), command]

    def _ssh(self, command, timeout=60, stdin=None):
        proc = subprocess.run(self._ssh_cmd(command), input=stdin, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=timeout,
                              env=dict(os.environ, SSHPASS=self.password))
        return proc.returncode, proc.stdout.decode(errors="replace")

    def put_files(self, local_dir, files, remote_dir):
        if self.method == "paramiko":
            sftp = self.client.open_sftp()
            try:
                for rel in files:
                    parts = (remote_dir + "/" + os.path.dirname(rel)).strip("/").split("/")
                    for i in range(1, len(parts) + 1):
                        try:
                            sftp.mkdir("/".join(parts[:i]))
                        except IOError:
                            pass              # exists
                    sftp.put(os.path.join(local_dir, rel), remote_dir + "/" + rel)
                sftp.chmod(remote_dir + "/setup.sh", 0o755)
            finally:
                sftp.close()
        else:
            tar = subprocess.run(["tar", "-C", local_dir, "-cf", "-"] + list(files), stdout=subprocess.PIPE, check=True)
            rc, out = self._ssh("mkdir -p {0} && tar -C {0} -xf - && chmod 755 {0}/setup.sh".format(remote_dir),
                                stdin=tar.stdout)
            if rc != 0:
                raise RuntimeError("copying files failed: " + out.strip())

    def run(self, command, on_line, stdin_text=None, timeout=1800):
        """Run a command, calling on_line for each output line; returns its exit status."""
        if self.method == "paramiko":
            chan = self.client.get_transport().open_session()
            chan.set_combine_stderr(True)
            chan.settimeout(timeout)
            chan.exec_command(command)
            if stdin_text:
                chan.sendall(stdin_text.encode())
            chan.shutdown_write()
            buf = b""
            while True:
                data = chan.recv(4096)
                if not data:
                    break
                buf += data
                while b"\n" in buf:
                    line, buf = buf.split(b"\n", 1)
                    on_line(line.decode(errors="replace"))
            if buf:
                on_line(buf.decode(errors="replace"))
            return chan.recv_exit_status()
        proc = subprocess.Popen(self._ssh_cmd(command), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, env=dict(os.environ, SSHPASS=self.password))
        if stdin_text:
            proc.stdin.write(stdin_text.encode())
        proc.stdin.close()
        for line in proc.stdout:
            on_line(line.decode(errors="replace").rstrip("\n"))
        return proc.wait(timeout=timeout)

    def close(self):
        if self.client:
            self.client.close()


def line_level(line):
    if "[MISSING]" in line or "[ ERROR ]" in line:
        return "error"
    if "[WARNING]" in line:
        return "warning"
    return "info"


# --------------------------------------------------------------------------- tasks over SSH
# Cluster, Set type and Install log in to each LANforge with a password (root / lanforge by
# default) and run there. A task has one target per LANforge, each with its own log.

BUNDLE_FILES = ("setup.sh", "agent/lf_auxmgt_agent.py", "agent/lf-auxmgt.service",
                "agent/lf-auxmgt.conf.example")
REMOTE_DIR = "cluster_lf"                      # relative to the SSH user's home
TASK_WORKERS = 6
USER_RE = re.compile(r"^[a-z_][a-z0-9_-]{0,31}$")
STAMP_RE = re.compile(r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ")
APPLY_LOG = "/tmp/cluster_lf-apply.log"
JOIN_SECONDS = 300                             # how long a resource may take to show up on its manager
tasks_lock = threading.Lock()
tasks = {}                                     # id -> task (in memory; last 30)


def busy_keys():
    with tasks_lock:
        return {t["key"] for task in tasks.values() for t in task["targets"] if t["state"] in ("queued", "running")}


def log(t, msg, level="info"):
    t["log"].append({"time": time.time(), "level": level, "msg": msg})


def new_target(box):
    return {"key": box["key"], "ip": box["ip"], "hostname": box["hostname"], "state": "queued", "log": [],
            "error": None, "started": None, "finished": None}


def start_task(kind, title, targets, run_one, **extra):
    task = dict(extra, id=uuid.uuid4().hex[:12], kind=kind, title=title, created=time.time(), targets=targets)
    with tasks_lock:
        tasks[task["id"]] = task
        for old in sorted(tasks.values(), key=lambda j: j["created"])[:-30]:
            tasks.pop(old["id"], None)

    def one(t):
        t.update(state="running", started=time.time())
        try:
            run_one(t)
            if t["state"] == "running":
                t["state"] = "done"
        except Exception as e:                 # login refused, no route, lfconfig error, ...
            t.update(state="failed", error=str(e) or e.__class__.__name__)
            log(t, t["error"], "error")
        finally:
            t["finished"] = time.time()

    def runner():
        with ThreadPoolExecutor(max_workers=TASK_WORKERS) as pool:
            for t in targets:
                pool.submit(one, t)
    threading.Thread(target=runner, daemon=True).start()
    return task


def credentials(body):
    user = str(body.get("user") or "root").strip()
    password = str(body.get("password") or "lanforge")
    if not USER_RE.match(user):
        raise ValueError("Bad SSH user name")
    if not ssh_method():
        raise ValueError("This UI host has no SSH client for password logins: install python3-paramiko or sshpass")
    return user, password


def check_targets(keys, allow_busy=False):
    """The boxes behind the keys, refusing any that are offline, busy or not allowed."""
    if not keys:
        raise ValueError("Select at least one LANforge")
    busy = busy_keys()
    boxes = []
    for key in keys:
        box = box_of(str(key))
        name = box["hostname"] or box["ip"]
        if box["phantom"]:
            raise ValueError("{} is offline".format(name))
        if not box["allowed"]:
            raise ValueError("{} is not in the allow-list (Settings)".format(name))
        if not allow_busy and box["key"] in busy:
            raise ValueError("{} is already busy with another task".format(name))
        if box["reach"] == "unreachable":
            raise ValueError("{}: this UI host has no route to {}".format(name, box["ip"]))
        boxes.append(box)
    return boxes


class Remote:
    """Root commands on one LANforge over SSH (sudo for a non-root user)."""

    def __init__(self, t, user, password):
        self.t, self.user, self.password = t, user, password
        self.session = None

    def connect(self, quiet=False):
        self.close()
        self.session = SshSession(self.t["ip"], self.user, self.password)
        if not quiet:
            log(self.t, "Logging in to {}@{}".format(self.user, self.t["ip"]))
        self.session.connect()

    def sh(self, command, timeout=120, on_line=None):
        lines = []
        sudo = self.user != "root"
        cmd = "sudo -S -p '' bash -c {}".format(shlex.quote(command)) if sudo else command
        rc = self.session.run(cmd, on_line or lines.append, stdin_text=self.password + "\n" if sudo else None,
                              timeout=timeout)
        return rc, "\n".join(lines)

    def config_values(self):
        rc, out = self.sh("cat {}/config.values".format(LF_HOME))
        if rc != 0:
            raise RuntimeError("could not read {}/config.values: {}".format(LF_HOME, out.strip()[-200:]))
        values = {}
        for line in out.splitlines():
            key, _, val = line.strip().partition(" ")
            if key:
                values[key] = val.strip()
        return values

    def close(self):
        if self.session:
            try:
                self.session.close()
            except Exception:
                pass
        self.session = None


def describe(cv):
    mgr = cv.get("connect_mgr")
    return "mode {}, realm {}, resource {}{}".format(
        cv.get("mode") or "?", cv.get("realm") or "?", cv.get("first_client") or "?",
        ", connect_mgr {}".format(mgr) if mgr and mgr.upper() != "NONE" else "")


def wanted_changes(cv, want):
    """lfconfig settings (in lfconfig's own names) that differ from config.values."""
    keys = {"mode": "mode", "realm": "realm", "resource": "first_client", "connect_mgr": "connect_mgr"}
    changes = {}
    for k, v in want.items():
        cur = str(cv.get(keys[k]) or "")
        if k == "connect_mgr":
            cur = "" if cur.upper() == "NONE" else cur.split(":")[0]
            v = "" if str(v).upper() == "NONE" else str(v)
            if cur != v:
                changes[k] = v or "NONE"
        elif cur != str(v):
            changes[k] = v
    return changes


def apply_lfconfig(remote, cv, changes):
    """Run lfconfig with the changes and start LANforge again, as one detached script on the box:
    restarting LANforge restarts its Wi-Fi stations, and without eth0 the SSH session (over
    the Aux mgt station) can drop half-way. Then poll it, logging in again if needed."""
    t = remote.t
    script = "".join("{} {}\n".format(k, v) for k, v in changes.items()) + "config\n"
    log(t, "lfconfig: {} (LANforge restarts on this box)".format(", ".join("{} {}".format(k, v) for k, v in changes.items())))
    inner = ("cd {home} && ( printf %s {script} | ./lfconfig; echo \"LFCONFIG_EXIT $?\"; "
             "./serverctl.bash start; echo \"START_EXIT $?\" ) > {log} 2>&1 < /dev/null").format(
        home=LF_HOME, script=shlex.quote(script), log=APPLY_LOG)
    rc, out = remote.sh("rm -f {log}; nohup setsid bash -c {inner} > /dev/null 2>&1 < /dev/null & echo started".format(
        log=APPLY_LOG, inner=shlex.quote(inner)), timeout=30)
    if rc != 0 or "started" not in out:
        raise RuntimeError("could not start lfconfig: " + out.strip()[-300:])

    end = time.time() + 240
    result, lost = None, False
    while time.time() < end:
        time.sleep(5)
        try:
            if remote.session is None:
                remote.connect(quiet=True)
                if lost:
                    log(t, "Logged in again")
                lost = False
            rc, out = remote.sh("cat {}; pgrep -x btserver > /dev/null && echo BTSERVER_UP".format(APPLY_LOG), timeout=30)
        except Exception:
            if not lost:
                log(t, "SSH link dropped while LANforge restarts (expected without eth0); retrying", "warning")
            lost = True
            remote.close()
            continue
        if "LFCONFIG_EXIT" in out and "LFCONFIG_EXIT 0" not in out:
            raise RuntimeError("lfconfig failed:\n" + out.strip()[-1500:])
        if "START_EXIT" in out and "BTSERVER_UP" in out:
            result = out
            break
    if result is None:
        if lost:
            log(t, "Could not log in again within 4 minutes; checking the manager instead", "warning")
            return None
        raise RuntimeError("LANforge did not start again within 4 minutes (see {} on the box)".format(APPLY_LOG))
    for line in result.splitlines():
        if "ERROR" in line:
            log(t, "lfconfig: " + line.strip(), "warning")
    new = remote.config_values()
    keys = {"mode": "mode", "realm": "realm", "resource": "first_client", "connect_mgr": "connect_mgr"}
    def saved(k, v):
        got = str(new.get(keys[k]) or "")
        if k == "connect_mgr":
            return got.upper() in ("", "NONE") if str(v) == "NONE" else got.split(":")[0] == str(v)
        return got == str(v)
    wrong = {k: v for k, v in changes.items() if not saved(k, v)}
    if wrong:
        raise RuntimeError("lfconfig did not save {} (config.values now: {})".format(wrong, describe(new)))
    log(t, "Saved: {}. LANforge is running again".format(describe(new)))
    return new


def wait_joined(t, manager_ip, rid, hostname=None, seconds=JOIN_SECONDS):
    """Wait for resource 1.<rid> to be live in the manager's resource list."""
    eid = "1.{}".format(rid)
    log(t, "Waiting up to {} min for {} to join manager {}".format(seconds // 60, eid, manager_ip))
    end = time.time() + seconds
    while time.time() < end:
        try:
            info = read_resources(manager_ip, timeout=5).get(eid)
            if info and not info.get("phantom") and (not hostname or info.get("hostname") == hostname):
                log(t, "Joined: {} is live on manager {} ({})".format(eid, manager_ip, info.get("ctrl-ip")))
                return True
        except (requests.RequestException, ValueError):
            pass
        time.sleep(5)
    return False


def reach_manager(remote, manager_ip):
    """Can this box open the manager's GUI port right now?"""
    rc, _ = remote.sh("timeout 4 bash -c '</dev/tcp/{}/4002' 2>/dev/null".format(manager_ip), timeout=20)
    return rc == 0


# ------------------------------------------------------------------ cluster

def start_cluster(body):
    user, password = credentials(body)
    manager = box_of(str(body.get("manager") or ""))
    if manager["kind"] != "manager" or not manager["api"]:
        raise ValueError("Pick a manager whose LANforge API (port 8080) answers")
    if manager["realm"] in (None, 255):
        raise ValueError("Realm 255 never clusters: pick a manager in another realm")
    keys = [k for k in body.get("targets") or [] if k != manager["key"]]
    boxes = check_targets(keys)
    ids = {}
    for key, val in (body.get("ids") or {}).items():
        try:
            ids[str(key)] = int(val)
        except (TypeError, ValueError):
            raise ValueError("resource ID for {} must be a number".format(key))
    try:
        listed = read_resources(manager["ip"], timeout=6)
    except (requests.RequestException, ValueError) as e:
        raise ValueError("Could not read {}'s resources ({})".format(manager["ip"], e.__class__.__name__))
    own = next((e for e, i in listed.items() if i.get("ctrl-ip") == manager["ip"]), None)
    plan, taken = [], set()
    for box in boxes:
        name = box["hostname"] or box["ip"]
        if box["kind"] == "manager" and box["members"]:
            raise ValueError("{} is the manager of {} LANforge(s): it can't join another manager".format(
                name, len(box["members"])))
        rid = ids.get(box["key"])
        if rid is None:
            raise ValueError("No resource ID for {}".format(name))
        if not 2 <= rid <= 511:
            raise ValueError("{}: resource ID must be 2-511 (1 is the manager's own)".format(name))
        holder = listed.get("1.{}".format(rid))
        same = box["realm"] == manager["realm"] and box["resource"] == rid
        if rid in taken or ("1.{}".format(rid) == own) or (holder and not same and holder.get("hostname") != box["hostname"]):
            raise ValueError("{}: resource ID {} is already used on {} ({})".format(
                name, rid, manager["hostname"] or manager["ip"], (holder or {}).get("hostname") or "the manager"))
        taken.add(rid)
        plan.append((box, rid))

    connect = bool(body.get("connect_mgr", True))
    targets = []
    for box, rid in plan:
        t = new_target(box)
        t.update(resource=rid, agent=bool(box.get("agent")), was_kind=box["kind"])
        targets.append(t)

    def run_one(t):
        remote = Remote(t, user, password)
        try:
            remote.connect()
            cv = remote.config_values()
            log(t, "Now: " + describe(cv))
            want = {"mode": "resource", "realm": manager["realm"], "resource": t["resource"]}
            if connect:
                want["connect_mgr"] = manager["ip"]
            if not reach_manager(remote, manager["ip"]):
                if t["agent"] and connect:
                    log(t, "Can't reach {}:4002 right now; lf-auxmgt routes the manager out of its Aux mgt "
                        "station once connect_mgr is set".format(manager["ip"]), "warning")
                else:
                    raise RuntimeError("{} can't reach the manager {} (port 4002). Move its Aux mgt station "
                                       "to a network that reaches the manager first (Network)".format(
                                           t["hostname"] or t["ip"], manager["ip"]))
            changes = wanted_changes(cv, want)
            if changes:
                apply_lfconfig(remote, cv, changes)
            else:
                log(t, "Already set: " + describe(cv))
            remote.close()
            if not wait_joined(t, manager["ip"], t["resource"], t["hostname"]):
                raise RuntimeError("Not live on {} after {} min. Check that it reaches the manager "
                                   "(the box keeps the new settings)".format(manager["ip"], JOIN_SECONDS // 60))
        finally:
            remote.close()

    return start_task("cluster", "Cluster into {} (realm {})".format(manager["hostname"] or manager["ip"], manager["realm"]),
                      targets, run_one, manager=manager["ip"], realm=manager["realm"])


# ------------------------------------------------------------------ set type

def start_mode(body):
    user, password = credentials(body)
    mode = str(body.get("mode") or "")
    if mode not in MODES:
        raise ValueError("Type must be resource, both or manager")
    try:
        realm = int(body.get("realm"))
    except (TypeError, ValueError):
        raise ValueError("Realm must be a number")
    if not 1 <= realm <= 255:
        raise ValueError("Realm must be 1-255")
    connect_mgr = str(body.get("connect_mgr") or "").strip()
    if connect_mgr and not HOST_RE.match(connect_mgr):
        raise ValueError("Manager IP is not valid")
    boxes = check_targets(body.get("targets") or [])
    ids = {}
    for box in boxes:
        name = box["hostname"] or box["ip"]
        if box["kind"] == "manager" and box["members"] and mode == "resource":
            raise ValueError("{} is the manager of {} LANforge(s): move them first".format(name, len(box["members"])))
        if mode != "manager":
            try:
                ids[box["key"]] = int((body.get("ids") or {}).get(box["key"]))
            except (TypeError, ValueError):
                raise ValueError("Resource ID for {} must be a number".format(name))
            if not 1 <= ids[box["key"]] <= 511:
                raise ValueError("Resource ID for {} must be 1-511".format(name))
    if mode == "resource" and len(set(ids.values())) != len(ids):
        raise ValueError("Two resources in realm {} would get the same ID".format(realm))
    if mode != "resource" and len(boxes) > 1 and realm != 255:
        raise ValueError("Only one manager per realm: set one LANforge at a time, or use realm 255")

    targets = []
    for box in boxes:
        t = new_target(box)
        t.update(resource=ids.get(box["key"]))
        targets.append(t)

    def run_one(t):
        remote = Remote(t, user, password)
        try:
            remote.connect()
            cv = remote.config_values()
            log(t, "Now: " + describe(cv))
            want = {"mode": mode, "realm": realm}
            if t["resource"] is not None:
                want["resource"] = t["resource"]
            # connect_mgr only means something for a resource
            want["connect_mgr"] = connect_mgr if mode == "resource" else "NONE"
            if mode == "resource" and not connect_mgr:
                want.pop("connect_mgr")             # keep whatever it has
            changes = wanted_changes(cv, want)
            if not changes:
                log(t, "Already set: " + describe(cv))
                return
            apply_lfconfig(remote, cv, changes)
        finally:
            remote.close()

    label = {"resource": "Resource", "both": "Both (manager + resource)", "manager": "Manager only"}[mode]
    return start_task("mode", "Set type: {}, realm {}".format(label, realm), targets, run_one, mode=mode, realm=realm)


# ------------------------------------------------------------------ install lf-auxmgt

def start_install(body):
    user, password = credentials(body)
    if not bundle_dir():
        raise ValueError("The agent files are missing next to the UI (run ./setup.sh ui again)")
    network = None
    if body.get("network"):
        with duts_lock:
            network = next((d for d in read_duts() if d["name"] == body["network"]), None)
        if not network:
            raise ValueError("Unknown network '{}'".format(body["network"]))
    boxes = check_targets(body.get("targets") or [])
    targets = [new_target(b) for b in boxes]

    def run_one(t):
        session = SshSession(t["ip"], user, password)
        try:
            log(t, "Logging in to {}@{} ({})".format(user, t["ip"], session.method))
            session.connect()
            log(t, "Copying setup.sh and agent/ to ~/{}".format(REMOTE_DIR))
            session.put_files(bundle_dir(), BUNDLE_FILES, REMOTE_DIR)
            args = ["agent"]
            if network:
                args += ["--ssid", network["ssid"], "--security", network["security"]]
                if network.get("password"):
                    args += ["--password", network["password"]]
            shown = ["***" if i and args[i - 1] == "--password" else a for i, a in enumerate(args)]
            sudo = "" if user == "root" else "sudo -S -p '' "
            command = "cd {} && {}bash setup.sh {}".format(REMOTE_DIR, sudo, " ".join(shlex.quote(a) for a in args))
            log(t, "Running: {}setup.sh {}".format(sudo.strip() + " " if sudo else "", " ".join(shown)))
            rc = session.run(command, lambda line: log(t, STAMP_RE.sub("", line), line_level(line)),
                             stdin_text=password + "\n" if sudo else None)
            if rc != 0:
                raise RuntimeError("setup.sh stopped (exit {}): see the log".format(rc))
            log(t, "Installed. The agent's first pass takes 1-3 minutes.")
        finally:
            session.close()

    return start_task("install", "Install lf-auxmgt" + (" (network {})".format(network["name"]) if network else ""),
                      targets, run_one)


AGENT_ACTIONS = {
    # Start: also enabled, so it runs at every boot again.
    "start": ("Start lf-auxmgt", "systemctl enable --now lf-auxmgt"),
    # Stop: also disabled, so a reboot does not start it again until Start.
    "stop": ("Stop lf-auxmgt", "systemctl disable --now lf-auxmgt"),
    "restart": ("Restart lf-auxmgt", "systemctl restart lf-auxmgt"),
    "uninstall": ("Uninstall lf-auxmgt", None),          # setup.sh remove agent
}


def start_agent_control(body):
    action = str(body.get("action") or "")
    if action not in AGENT_ACTIONS:
        raise ValueError("Unknown action '{}': use start, stop, restart or uninstall".format(action))
    title, command = AGENT_ACTIONS[action]
    user, password = credentials(body)
    if action == "uninstall" and not bundle_dir():
        raise ValueError("The agent files are missing next to the UI (run ./setup.sh ui again)")
    boxes = check_targets(body.get("targets") or [])
    targets = [new_target(b) for b in boxes]

    def run_one(t):
        session = SshSession(t["ip"], user, password)
        sudo = "" if user == "root" else "sudo -S -p '' "
        stdin = password + "\n" if sudo else None
        on_line = lambda line: log(t, STAMP_RE.sub("", line), line_level(line))  # noqa: E731
        try:
            log(t, "Logging in to {}@{} ({})".format(user, t["ip"], session.method))
            session.connect()
            if action == "uninstall":
                log(t, "Copying setup.sh to ~/{}".format(REMOTE_DIR))
                session.put_files(bundle_dir(), BUNDLE_FILES, REMOTE_DIR)
                log(t, "Running: setup.sh remove agent")
                rc = session.run("cd {} && {}bash setup.sh remove agent".format(REMOTE_DIR, sudo), on_line,
                                 stdin_text=stdin)
                if rc != 0:
                    raise RuntimeError("setup.sh remove agent stopped (exit {}): see the log".format(rc))
                log(t, "Uninstalled. The stations it created and /etc/lf-auxmgt.conf are kept.")
                return
            script = ("systemctl cat lf-auxmgt >/dev/null 2>&1 || { echo 'lf-auxmgt is not installed on this "
                      "LANforge (use Install)'; exit 3; }; " + command +
                      "; rc=$?; echo \"lf-auxmgt is now $(systemctl is-active lf-auxmgt), "
                      "$(systemctl is-enabled lf-auxmgt) at boot\"; exit $rc")
            log(t, "Running: " + command)
            rc = session.run("{}bash -c {}".format(sudo, shlex.quote(script)), on_line, stdin_text=stdin)
            if rc != 0:
                raise RuntimeError("{} failed (exit {}): see the log".format(command, rc))
            if action in ("start", "restart"):
                log(t, "The agent's first pass takes 1-3 minutes.")
        finally:
            session.close()

    return start_task("agent-" + action, title, targets, run_one)


def set_agent_network(body):
    """Set the network an agent uses at boot (its default network). Nothing moves now."""
    box = box_of(str(body.get("key")))
    name = box["hostname"] or box["ip"]
    if not box["allowed"]:
        raise ValueError("{} is not in the allow-list (Settings)".format(name))
    if not box.get("agent"):
        raise ValueError("{} has no running lf-auxmgt agent".format(name))
    if body.get("network"):
        with duts_lock:
            net = next((d for d in read_duts() if d["name"] == body["network"]), None)
        if not net:
            raise ValueError("Unknown network '{}'".format(body["network"]))
        req = {"ssid": net["ssid"], "password": net.get("password") or "", "security": net["security"],
               "bssid": net.get("bssid") or None, "name": net["name"]}
    else:
        req = {k: body.get(k) for k in ("ssid", "password", "security")}
        req["name"] = req["ssid"]
    req["radio"] = body.get("radio") or "auto"
    req["keep_fallback"] = bool(body.get("keep_fallback", True))
    try:
        r = requests.post("http://{}:{}/api/default".format(box["ip"], AGENT_PORT), json=req, timeout=8)
        payload = r.json()
    except (requests.RequestException, ValueError) as e:
        raise ValueError("{}: the agent did not answer ({})".format(name, e.__class__.__name__))
    if r.status_code == 404:
        raise ValueError("{}: its agent is too old for this (needs lf-auxmgt 0.6.2+: Install again)".format(name))
    if r.status_code != 200:
        raise ValueError("{}: {}".format(name, payload.get("error") or "HTTP {}".format(r.status_code)))
    with inventory_lock:                        # show it on the card right away
        if box.get("agent"):
            box["agent"]["config"] = payload.get("config")
    return payload


# ------------------------------------------------------------------ move to network (agent)

def start_switch(dut, targets):
    def one(target):
        try:
            box = box_of(str(target.get("key")))
        except ValueError as e:
            return {"key": target.get("key"), "ok": False, "error": str(e)}
        radio = target.get("radio")
        if not box["allowed"]:
            return {"key": box["key"], "ok": False, "error": "not in the allow-list"}
        if not radio:
            return {"key": box["key"], "ok": False, "error": "no radio"}
        body = {"dut_name": dut["name"], "ssid": dut["ssid"], "password": dut["password"],
                "security": dut["security"], "bssid": dut.get("bssid") or None, "radio": radio}
        try:
            r = requests.post("http://{}:{}/api/switch".format(box["ip"], AGENT_PORT), json=body, timeout=8)
            payload = r.json()
            return {"key": box["key"], "ip": box["ip"], "ok": r.status_code == 202, "error": payload.get("error"),
                    "job": payload.get("job")}
        except (requests.RequestException, ValueError) as e:
            return {"key": box["key"], "ok": False, "error": str(e)}
    with ThreadPoolExecutor(max_workers=16) as pool:
        return list(pool.map(one, targets))


# --------------------------------------------------------------------------- HTTP

def public_task(task):
    return json.loads(json.dumps(task))


def save_error(e):
    if e.errno == 28:
        return "Could not save: the UI server's disk is full ({}). Free some space there and try again.".format(DATA_DIR)
    return "Could not save in {}: {}".format(DATA_DIR, e.strerror or e)


class Handler(BaseHTTPRequestHandler):
    server_version = "cluster_lf-ui/0.6"

    def log_message(self, fmt, *args):
        pass

    def send_json(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > 64000:
            raise ValueError("request too large")
        return json.loads(self.rfile.read(length) or b"{}")

    # -------------------------------------------------- GET
    def do_GET(self):
        url = urlparse(self.path)
        query = parse_qs(url.query)
        if url.path == "/api/scan":
            return self.send_json(200, scan((query.get("refresh") or ["0"])[0] == "1"))
        if url.path == "/api/settings":
            with settings_lock:
                return self.send_json(200, dict(read_settings(), install=install_capability()))
        if url.path == "/api/tasks":
            task_id = (query.get("id") or [""])[0]
            with tasks_lock:
                if task_id:
                    task = tasks.get(task_id)
                    return self.send_json(200, public_task(task)) if task else self.send_json(404, {"error": "unknown task"})
                return self.send_json(200, [public_task(t) for t in sorted(tasks.values(), key=lambda j: -j["created"])])
        if url.path == "/api/duts":
            with duts_lock:
                return self.send_json(200, [public_dut(d) for d in read_duts()])
        if url.path == "/api/job":
            ip = (query.get("ip") or [""])[0]
            if not HOST_RE.match(ip):
                return self.send_json(400, {"error": "bad ip"})
            try:
                r = requests.get("http://{}:{}/api/job".format(ip, AGENT_PORT), timeout=5)
                return self.send_json(200, r.json())
            except (requests.RequestException, ValueError) as e:
                return self.send_json(502, {"error": str(e)})
        if url.path.startswith("/api/"):
            return self.send_json(404, {"error": "not found"})
        return self.serve_static(url.path)

    # -------------------------------------------------- POST / DELETE
    def do_POST(self):
        try:
            return self._post()
        except OSError as e:
            return self.send_json(507 if e.errno == 28 else 500, {"error": save_error(e)})

    def do_DELETE(self):
        try:
            return self._delete()
        except OSError as e:
            return self.send_json(507 if e.errno == 28 else 500, {"error": save_error(e)})

    def _post(self):
        path = urlparse(self.path).path
        try:
            body = self.read_body()
        except ValueError as e:
            return self.send_json(400, {"error": str(e)})

        if path == "/api/duts":
            with duts_lock:
                duts = read_duts()
                original = body.get("original_name") or body.get("name")
                existing = next((d for d in duts if d["name"] == original), None)
                try:
                    dut = clean_dut(body, existing)
                except (ValueError, TypeError) as e:
                    return self.send_json(400, {"error": str(e)})
                if dut["name"] != original and any(d["name"] == dut["name"] for d in duts):
                    return self.send_json(400, {"error": "A network named '{}' already exists".format(dut["name"])})
                duts = [d for d in duts if d["name"] != original] + [dut]
                write_duts(sorted(duts, key=lambda d: d["name"].lower()))
            return self.send_json(200, public_dut(dut))

        if path == "/api/settings":
            try:
                settings = clean_settings(body)
            except (ValueError, TypeError) as e:
                return self.send_json(400, {"error": str(e)})
            with settings_lock:
                write_settings(settings)
            with scan_lock:
                scan_cache["time"] = 0             # rescan with the new subnets
            return self.send_json(200, dict(settings, install=install_capability()))

        starters = {"/api/cluster": start_cluster, "/api/mode": start_mode, "/api/install": start_install,
                    "/api/agent": start_agent_control}
        if path in starters:
            try:
                return self.send_json(202, public_task(starters[path](body)))
            except ValueError as e:
                return self.send_json(400, {"error": str(e)})

        if path == "/api/agent-network":
            try:
                return self.send_json(200, set_agent_network(body))
            except ValueError as e:
                return self.send_json(400, {"error": str(e)})

        if path == "/api/switch":
            with duts_lock:
                dut = next((d for d in read_duts() if d["name"] == body.get("dut")), None)
            if not dut:
                return self.send_json(400, {"error": "Unknown network"})
            targets = body.get("targets") or []
            if not targets:
                return self.send_json(400, {"error": "Select at least one LANforge"})
            return self.send_json(200, {"results": start_switch(dut, targets)})

        return self.send_json(404, {"error": "not found"})

    def _delete(self):
        path = urlparse(self.path).path
        if path.startswith("/api/duts/"):
            name = unquote(path[len("/api/duts/"):])
            with duts_lock:
                duts = read_duts()
                write_duts([d for d in duts if d["name"] != name])
            return self.send_json(200, {"deleted": name})
        return self.send_json(404, {"error": "not found"})

    # -------------------------------------------------- static frontend
    def serve_static(self, path):
        rel = os.path.normpath(unquote(path).lstrip("/")) if path not in ("", "/") else "index.html"
        full = os.path.normpath(os.path.join(DIST, rel))
        if not full.startswith(DIST) or not os.path.isfile(full):
            full = os.path.join(DIST, "index.html")      # single-page app fallback
        if not os.path.isfile(full):
            return self.send_json(503, {"error": "Frontend not built: run 'npm run build' in ui/frontend"})
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(full)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)



def main():
    parser = argparse.ArgumentParser(description="cluster_lf UI")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=5190)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print("cluster_lf UI on http://{}:{}".format(args.host, args.port))
    server.serve_forever()


if __name__ == "__main__":
    main()
