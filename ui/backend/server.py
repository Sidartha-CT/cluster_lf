#!/usr/bin/env python3
"""
lf-auxmgt UI backend: serves the built frontend and a small JSON API.

  GET    /api/scan[?refresh=1]        every LANforge manager found by UDP discovery (broadcast on
                                     this box's networks + unicast to the saved extra subnets) and
                                     the saved managers, with realm, resources and agent/reachability
  GET    /api/settings                saved extra managers and subnets, and whether installing works
  POST   /api/settings                {managers: [ip], subnets: [cidr]} -> save (replaces both lists)
  POST   /api/install                 {manager, eids: [...], user, password, network} -> install job
  POST   /api/realm                   {targets: [{ip, realm, resource}], confirm_timeout} -> join realm
  GET    /api/install?id=<id>         an install job's progress and log
  GET    /api/discover?manager=<ip>   the manager's resources + each one's lf-auxmgt agent status
  GET    /api/duts                    saved DUTs (passwords not returned)
  POST   /api/duts                    create or update a DUT (by name)
  DELETE /api/duts/<name>             delete a DUT
  POST   /api/switch                  {dut, targets: [{ip, radio}]} -> start the switch on each agent
  GET    /api/job?ip=<ip>             an agent's current/last job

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
HOST_RE = re.compile(r"^[A-Za-z0-9._-]{1,253}$")
SECURITIES = ("open", "wpa", "wpa2", "wpa3")
BANDS = (2.4, 5, 6)

duts_lock = threading.Lock()
settings_lock = threading.Lock()
MAX_SUBNET_HOSTS = 4096          # per subnet: /20 or smaller, so a scan stays a few thousand packets

# LANforge UDP discovery (btbits server: main.cc handleUdpDiscovery, gui_msgs.h udp_discovery_pkt).
# A manager answers a GUI discovery broadcast on its GUI port from any realm, with its
# CardInfoPayload: shelf_id (top 8 bits = realm), card_id, ctrl_port, cli_port, ctrl_ip, ...
# Resources ignore it. Broadcasts stay inside each network segment.
DISCOVERY_PORT = 4002
DISCOVERY_MAGIC = 0xABCDEF01
GUI_DISCOVERY_MSG = 1 << 0
SCAN_SECONDS = 2.5
SCAN_CACHE_SECONDS = 60      # how often the UDP broadcast is repeated; HTTP reads are per request
scan_lock = threading.Lock()
scan_cache = {"time": 0, "managers": []}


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
    with open(tmp, "w") as f:
        json.dump(duts, f, indent=2)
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
    """The allow-list in Settings: when it has entries, only those IPs can be installed on,
    moved or changed from the page. Empty = every LANforge can be."""
    allowed = (settings or read_settings())["allowed"]
    return not allowed or ip in allowed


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
            raise ValueError("'{}' is not an IP address".format(ip))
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


# --------------------------------------------------------------------------- LANforge / agents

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


def probe_resource(ip):
    """(agent status or None, reach) for a resource LANforge, where reach is
    "ok"          this box reached it (the agent answered, or its port was closed),
    "unreachable" no route / no answer from this box: not the same as "no agent"."""
    try:
        with socket.create_connection((ip, AGENT_PORT), timeout=2):
            pass
    except ConnectionRefusedError:
        return None, "ok"                     # host answered: just no agent on that port
    except OSError:
        # The agent port may be firewalled: the LANforge API port tells reachable from not.
        try:
            with socket.create_connection((ip, LF_PORT), timeout=2):
                return None, "ok"
        except ConnectionRefusedError:
            return None, "ok"
        except OSError:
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
    """Only resources running a Candela kernel are LANforge systems; the rest are
    interop devices (Android, laptops, ...). Same test as the GUI's ct-kernel column
    (Card.isCtKernel in btbits)."""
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


def udp_discover(seconds=SCAN_SECONDS, subnets=()):
    """{manager ip: realm} for every manager that answers a LANforge GUI discovery packet.
    Broadcast on this box's own networks; sent one by one to each address of the saved
    extra subnets, because routers drop broadcasts but forward unicast packets."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.bind(("0.0.0.0", 0))
        port = sock.getsockname()[1]
        # magic, pkt_type, my_ip, my_udp_port, realm, flags, version[16], my_ip_aux, my_aux_udp_rcv_ip, unused[8]
        pkt = struct.pack("!IIIHHI16sII8s", DISCOVERY_MAGIC, 0, 0, port, 0, GUI_DISCOVERY_MSG, b"", 0, 0, b"")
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
            if len(data) >= 12:
                shelf_id = struct.unpack("!H", data[:2])[0]
                found[addr[0]] = shelf_id >> 8
        return found
    finally:
        sock.close()


def read_resources(manager, timeout=8):
    fields = "eid,hostname,ctrl-ip,phantom,sw+version,hw+version,ct-kernel,device+type"
    r = requests.get("http://{}:{}/resource/list?fields={}".format(manager, LF_PORT, fields), timeout=timeout)
    r.raise_for_status()
    return lf_entries(r.json(), "resources", "resource")


def manager_eid_of(manager, resources):
    for eid, info in resources.items():
        if info.get("ctrl-ip") == manager:
            return eid
    return "1.1" if "1.1" in resources else None


def manager_summary(ip, realm=None):
    """One scanned manager: its own row plus its LANforge resources (no agent probing)."""
    out = {"ip": ip, "realm": realm, "reachable": False, "hostname": None, "sw_version": None,
           "eid": None, "resources": [], "used_ids": []}
    try:
        resources = read_resources(ip, timeout=4)
    except (requests.RequestException, ValueError):
        if out["realm"] is None:
            out["realm"] = manager_realm(ip)
        return out
    out["reachable"] = True
    if out["realm"] is None:
        out["realm"] = manager_realm(ip)
    mgr_eid = manager_eid_of(ip, resources)
    out["joined"] = sum(1 for e, i in resources.items() if e != mgr_eid and not i.get("phantom"))
    # Every resource ID the manager knows (phones and offline boxes too): Join realm must avoid them.
    out["used_ids"] = sorted({int(str(e).split(".")[1]) for e in resources if str(e).count(".") == 1
                              and str(e).split(".")[1].isdigit()})
    for eid, info in resources.items():
        if eid == mgr_eid:
            out.update(eid=eid, hostname=info.get("hostname"), sw_version=(info.get("sw version") or "").strip())
        elif is_lanforge(info):
            out["resources"].append({"eid": eid, "hostname": info.get("hostname"), "ip": info.get("ctrl-ip"),
                                     "phantom": bool(info.get("phantom")),
                                     "sw_version": (info.get("sw version") or "").strip(), "agent": None,
                                     "reach": None})
    out["resources"].sort(key=lambda r: int(str(r["eid"]).split(".")[1]) if "." in str(r["eid"]) else 0)
    return out


def scan(refresh=False):
    """Managers found by UDP discovery, plus the managers saved by IP."""
    with settings_lock:
        settings = read_settings()
    with scan_lock:
        key = tuple(settings["subnets"])
        if refresh or time.time() - scan_cache["time"] > SCAN_CACHE_SECONDS or scan_cache.get("subnets") != key:
            scan_cache.update(time=time.time(), subnets=key, found=udp_discover(subnets=settings["subnets"]))
        found = dict(scan_cache["found"])
        scanned_at = scan_cache["time"]
    targets = [(ip, realm, False) for ip, realm in found.items()]
    targets += [(ip, None, True) for ip in settings["managers"] if ip not in found]
    with ThreadPoolExecutor(max_workers=32) as pool:
        managers = list(pool.map(lambda t: dict(manager_summary(t[0], t[1]), manual=t[2]), targets))
        # A stand-alone manager (nothing joined) is a LANforge of its own: it gets a card too.
        for m in managers:
            m["self"] = None
            if m["reachable"] and not m["resources"] and m["eid"]:
                m["self"] = {"eid": m["eid"], "hostname": m["hostname"], "ip": m["ip"], "phantom": False,
                             "sw_version": m["sw_version"], "agent": None, "reach": None, "standalone": True,
                             "joined": m.get("joined", 0)}
        # lf-auxmgt agent status and reachability of every live resource LANforge (read-only)
        live = [r for m in managers for r in m["resources"] + ([m["self"]] if m["self"] else [])
                if not r["phantom"] and r["ip"]]
        for row, (status, reach) in zip(live, pool.map(lambda r: probe_resource(r["ip"]), live)):
            row["agent"], row["reach"] = status, reach
    managers.sort(key=lambda m: (not m["reachable"], m["realm"] if m["realm"] is not None else 999, m["ip"]))
    with install_lock:
        busy = {t["ip"] for j in install_jobs.values() for t in j["targets"] if t["state"] in ("queued", "running")}
    for m in managers:
        for r in m["resources"] + ([m["self"]] if m["self"] else []):
            r["installing"] = r["ip"] in busy
            r["allowed"] = is_allowed(r["ip"], settings)
    return {"scanned_at": scanned_at, "networks": broadcast_addresses()[1:], "subnets": settings["subnets"],
            "managers": managers}


def discover(manager):
    resources = read_resources(manager)
    mgr_eid = manager_eid_of(manager, resources)

    rows, others = [], []
    for eid, info in resources.items():
        row = {
            "eid": eid,
            "resource": int(str(eid).split(".")[1]) if eid and "." in str(eid) else None,
            "hostname": info.get("hostname"),
            "ip": info.get("ctrl-ip"),
            "phantom": bool(info.get("phantom")),
            "device_type": info.get("device type"),
        }
        if eid != mgr_eid and not is_lanforge(info):
            others.append(row)
            continue
        row.update({
            "sw_version": (info.get("sw version") or "").strip(),
            "hw_version": info.get("hw version"),
            "is_manager": eid == mgr_eid,
            "agent": None,
        })
        rows.append(row)

    # Probe agents on live, non-manager LANforges in parallel; read the realm meanwhile.
    probe = [row for row in rows if not row["phantom"] and not row["is_manager"] and row["ip"]]
    with ThreadPoolExecutor(max_workers=16) as pool:
        realm = pool.submit(manager_realm, manager)
        for row, status in zip(probe, pool.map(lambda row: agent_status(row["ip"]), probe)):
            row["agent"] = status
        realm = realm.result()

    rows.sort(key=lambda row: (not row["is_manager"], row["resource"] or 0))
    others.sort(key=lambda row: row["resource"] or 0)
    return {"manager": manager, "realm": realm, "resources": rows, "other_devices": others}


def start_switch(dut, targets):
    def one(target):
        ip, radio = target.get("ip"), target.get("radio")
        if not (ip and HOST_RE.match(ip) and radio):
            return {"ip": ip, "ok": False, "error": "ip and radio are required"}
        body = {"dut_name": dut["name"], "ssid": dut["ssid"], "password": dut["password"],
                "security": dut["security"], "bssid": dut.get("bssid") or None, "radio": radio}
        try:
            r = requests.post("http://{}:{}/api/switch".format(ip, AGENT_PORT), json=body, timeout=8)
            payload = r.json()
            return {"ip": ip, "ok": r.status_code == 202, "error": payload.get("error"), "job": payload.get("job")}
        except (requests.RequestException, ValueError) as e:
            return {"ip": ip, "ok": False, "error": str(e)}
    with ThreadPoolExecutor(max_workers=16) as pool:
        return list(pool.map(one, targets))


def start_realm(targets, confirm_timeout):
    """Ask each agent to join another realm (it rolls back by itself if no manager answers)."""
    def one(target):
        ip = target.get("ip")
        if not (ip and HOST_RE.match(ip)):
            return {"ip": ip, "ok": False, "error": "bad ip"}
        body = {"realm": target.get("realm"), "resource": target.get("resource"), "confirm_timeout": confirm_timeout,
                "make_resource": bool(target.get("make_resource"))}
        try:
            r = requests.post("http://{}:{}/api/realm".format(ip, AGENT_PORT), json=body, timeout=8)
            payload = r.json()
            return {"ip": ip, "ok": r.status_code == 202, "error": payload.get("error"), "job": payload.get("job")}
        except requests.ConnectionError:
            return {"ip": ip, "ok": False, "error": "lf-auxmgt is not answering on {}:{}".format(ip, AGENT_PORT)}
        except requests.Timeout:
            return {"ip": ip, "ok": False, "error": "lf-auxmgt on {} did not answer in time".format(ip)}
        except (requests.RequestException, ValueError) as e:
            return {"ip": ip, "ok": False, "error": str(e)}
    with ThreadPoolExecutor(max_workers=16) as pool:
        return list(pool.map(one, targets))


# --------------------------------------------------------------------------- install the agent over SSH
# The page can install lf-auxmgt on resource LANforges of a manager: copy setup.sh, agent/ and
# lf-scripts/ to ~/cluster_lf on the resource and run "setup.sh agent" there, so it does the same
# checks and steps as a by-hand install, and its log ([OK]/[MISSING]/...) is shown in the page.

BUNDLE_FILES = ("setup.sh", "agent/lf_auxmgt_agent.py", "agent/lf-auxmgt.service",
                "agent/lf-auxmgt.conf.example", "lf-scripts/create_station.py", "lf-scripts/station_profile.py")
REMOTE_DIR = "cluster_lf"                      # relative to the SSH user's home
INSTALL_WORKERS = 4
USER_RE = re.compile(r"^[a-z_][a-z0-9_-]{0,31}$")
STAMP_RE = re.compile(r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ")
install_lock = threading.Lock()
install_jobs = {}                              # id -> job (kept in memory; last 20)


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


def run_install_target(t, user, password, network):
    def log(msg, level="info"):
        t["log"].append({"time": time.time(), "level": level, "msg": msg})

    t.update(state="running", started=time.time())
    session = SshSession(t["ip"], user, password)
    try:
        bundle = bundle_dir()
        if not bundle:
            raise RuntimeError(install_capability()["reason"])
        log("Connecting to {}@{} ({})".format(user, t["ip"], session.method))
        session.connect()
        log("Copying setup.sh, agent/ and lf-scripts/ to ~/{}".format(REMOTE_DIR))
        session.put_files(bundle, BUNDLE_FILES, REMOTE_DIR)

        args = ["agent"]
        if t["resource"] is not None:
            args += ["--resource", str(t["resource"])]
        if t["realm"] is not None:
            args += ["--realm", str(t["realm"])]
        if t["make_resource"]:
            args += ["--make-resource"]
        if network:
            args += ["--ssid", network["ssid"], "--security", network["security"]]
            if network.get("password"):
                args += ["--password", network["password"]]
        shown = ["***" if i and args[i - 1] == "--password" else a for i, a in enumerate(args)]
        sudo = "" if user == "root" else "sudo -S -p '' "
        command = "cd {} && {}bash setup.sh {}".format(REMOTE_DIR, sudo, " ".join(shlex.quote(a) for a in args))
        log("Running: {}setup.sh {}".format(sudo.strip() + " " if sudo else "", " ".join(shown)))
        rc = session.run(command, lambda line: log(STAMP_RE.sub("", line), line_level(line)),
                         stdin_text=password + "\n" if sudo else None)
        if rc == 0:
            t["state"] = "done"
            log("Installed. The agent's first pass takes 1-3 minutes; the card turns Ready after the next scan.")
        else:
            t.update(state="failed", error="setup.sh stopped (exit {}): see the log".format(rc))
            log(t["error"], "error")
    except Exception as e:                     # login refused, no route, copy failed, ...
        t.update(state="failed", error=str(e) or e.__class__.__name__)
        log(t["error"], "error")
    finally:
        session.close()
        t["finished"] = time.time()


def start_install(body):
    manager = str(body.get("manager") or "").strip()
    eids = [str(e) for e in body.get("eids") or []]
    user = str(body.get("user") or "root").strip()
    password = str(body.get("password") or "lanforge")
    if not HOST_RE.match(manager):
        raise ValueError("Unknown manager")
    if not eids:
        raise ValueError("Select at least one resource LANforge")
    if not USER_RE.match(user):
        raise ValueError("Bad SSH user name")
    capability = install_capability()
    if not capability["available"]:
        raise ValueError("Installing is not possible from this UI host: " + capability["reason"])

    network = None
    if body.get("network"):
        with duts_lock:
            network = next((d for d in read_duts() if d["name"] == body["network"]), None)
        if not network:
            raise ValueError("Unknown network '{}'".format(body["network"]))

    # Realm to join (another manager's), and resource IDs; default: the manager listing them.
    join_realm = body.get("realm")
    if join_realm is not None:
        try:
            join_realm = int(join_realm)
        except (TypeError, ValueError):
            raise ValueError("realm must be a number")
        if not 1 <= join_realm <= 254:
            raise ValueError("realm must be 1-254 (255 never clusters)")
    ids = {}
    for eid, val in (body.get("ids") or {}).items():
        try:
            ids[str(eid)] = int(val)
        except (TypeError, ValueError):
            raise ValueError("resource ID for {} must be a number".format(eid))
        if not 1 <= ids[str(eid)] <= 511:
            raise ValueError("resource ID for {} must be 1-511".format(eid))
    if len(set(ids.values())) != len(ids):
        raise ValueError("Two LANforges would get the same resource ID")

    # Targets come from the manager's own list, not from the browser.
    resources = read_resources(manager)
    mgr_eid = manager_eid_of(manager, resources)
    realm = manager_realm(manager)
    others = [e for e, i in resources.items() if e != mgr_eid and not i.get("phantom")]
    settings = read_settings()
    with install_lock:
        busy = {t["ip"] for j in install_jobs.values() for t in j["targets"] if t["state"] in ("queued", "running")}
    targets = []
    for eid in eids:
        info = resources.get(eid)
        problem = None
        if not info:
            problem = "not in {}'s resource list".format(manager)
        elif (eid == mgr_eid or info.get("ctrl-ip") == manager) and others:
            problem = "is the manager of {} other device(s)".format(len(others))
        elif not is_lanforge(info):
            problem = "is not a LANforge"
        elif info.get("phantom"):
            problem = "is offline"
        elif not info.get("ctrl-ip"):
            problem = "has no control IP"
        elif info["ctrl-ip"] in busy:
            problem = "is already being installed"
        elif not is_allowed(info["ctrl-ip"], settings):
            problem = "({}) is not in the allow-list (Settings)".format(info["ctrl-ip"])
        if problem:
            raise ValueError("{} {}".format(eid, problem))
        standalone = eid == mgr_eid or info.get("ctrl-ip") == manager
        current = int(eid.split(".")[1])
        if standalone and join_realm is None:
            # stays stand-alone: keep its realm, resource ID and mode
            t_realm, t_resource, make_resource = None, None, False
        else:
            t_realm = join_realm if join_realm is not None else realm
            t_resource, make_resource = ids.get(eid, current), standalone
        targets.append({"eid": eid, "resource": t_resource, "realm": t_realm, "make_resource": make_resource,
                        "standalone": standalone, "ip": info["ctrl-ip"],
                        "hostname": info.get("hostname"), "state": "queued", "log": [],
                        "error": None, "started": None, "finished": None})

    job = {"id": uuid.uuid4().hex[:12], "created": time.time(), "manager": manager,
           "realm": join_realm if join_realm is not None else realm,
           "user": user, "network": network["name"] if network else "Candela-Office (default)", "targets": targets}
    with install_lock:
        install_jobs[job["id"]] = job
        for old in sorted(install_jobs.values(), key=lambda j: j["created"])[:-20]:
            install_jobs.pop(old["id"], None)

    def runner():
        with ThreadPoolExecutor(max_workers=INSTALL_WORKERS) as pool:
            for t in targets:
                pool.submit(run_install_target, t, user, password, network)
    threading.Thread(target=runner, daemon=True).start()
    return job


# --------------------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "lf-auxmgt-ui/0.2"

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
        if url.path == "/api/install":
            job_id = (query.get("id") or [""])[0]
            with install_lock:
                if job_id:
                    job = install_jobs.get(job_id)
                    return self.send_json(200, job) if job else self.send_json(404, {"error": "unknown install job"})
                return self.send_json(200, sorted(install_jobs.values(), key=lambda j: -j["created"]))
        if url.path == "/api/discover":
            manager = (query.get("manager") or [""])[0].strip()
            if not HOST_RE.match(manager):
                return self.send_json(400, {"error": "Enter a valid manager IP or hostname"})
            try:
                return self.send_json(200, discover(manager))
            except requests.RequestException as e:
                return self.send_json(502, {"error": "Could not read resources from {}:{} ({})".format(
                    manager, LF_PORT, e.__class__.__name__)})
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

        if path == "/api/install":
            try:
                return self.send_json(202, start_install(body))
            except ValueError as e:
                return self.send_json(400, {"error": str(e)})
            except requests.RequestException as e:
                return self.send_json(502, {"error": "Could not read the manager's resources ({})".format(
                    e.__class__.__name__)})

        if path == "/api/realm":
            targets = body.get("targets") or []
            if not targets:
                return self.send_json(400, {"error": "Select at least one LANforge"})
            ids = [(t.get("realm"), t.get("resource")) for t in targets]
            if len(set(ids)) != len(ids):
                return self.send_json(400, {"error": "Two LANforges would get the same resource ID"})
            blocked = [t.get("ip") for t in targets if not is_allowed(t.get("ip"))]
            if blocked:
                return self.send_json(403, {"error": "Not in the allow-list (Settings): " + ", ".join(map(str, blocked))})
            timeout = min(max(int(body.get("confirm_timeout") or 300), 60), 1800)
            return self.send_json(200, {"results": start_realm(targets, timeout)})

        if path == "/api/switch":
            with duts_lock:
                dut = next((d for d in read_duts() if d["name"] == body.get("dut")), None)
            if not dut:
                return self.send_json(400, {"error": "Unknown network"})
            targets = body.get("targets") or []
            if not targets:
                return self.send_json(400, {"error": "Select at least one LANforge"})
            blocked = [t.get("ip") for t in targets if not is_allowed(t.get("ip"))]
            if blocked:
                return self.send_json(403, {"error": "Not in the allow-list (Settings): " + ", ".join(map(str, blocked))})
            return self.send_json(200, {"results": start_switch(dut, targets)})

        return self.send_json(404, {"error": "not found"})

    def do_DELETE(self):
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
    parser = argparse.ArgumentParser(description="lf-auxmgt UI")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=5190)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print("lf-auxmgt UI on http://{}:{}".format(args.host, args.port))
    server.serve_forever()


if __name__ == "__main__":
    main()
