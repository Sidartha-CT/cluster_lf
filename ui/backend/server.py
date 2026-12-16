#!/usr/bin/env python3
"""
lf-auxmgt UI backend: serves the built frontend and a small JSON API.

  GET    /api/scan[?refresh=1&extra=ip,ip]  every LANforge manager on this box's networks (UDP
                                     discovery, as the LANforge GUI does) with its realm and resources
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
import json
import mimetypes
import os
import re
import socket
import struct
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.normpath(os.path.join(HERE, "..", "frontend", "dist"))
DATA_DIR = os.path.join(HERE, "data")
DUTS_FILE = os.path.join(DATA_DIR, "duts.json")

AGENT_PORT = 8095
LF_PORT = 8080
HOST_RE = re.compile(r"^[A-Za-z0-9._-]{1,253}$")
SECURITIES = ("open", "wpa", "wpa2", "wpa3")
BANDS = (2.4, 5, 6)

duts_lock = threading.Lock()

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


def udp_discover(seconds=SCAN_SECONDS):
    """{manager ip: realm} for every manager that answers a LANforge GUI discovery broadcast."""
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
           "eid": None, "resources": []}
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
    for eid, info in resources.items():
        if eid == mgr_eid:
            out.update(eid=eid, hostname=info.get("hostname"), sw_version=(info.get("sw version") or "").strip())
        elif is_lanforge(info):
            out["resources"].append({"eid": eid, "hostname": info.get("hostname"), "ip": info.get("ctrl-ip"),
                                     "phantom": bool(info.get("phantom")),
                                     "sw_version": (info.get("sw version") or "").strip(), "agent": None})
    out["resources"].sort(key=lambda r: int(str(r["eid"]).split(".")[1]) if "." in str(r["eid"]) else 0)
    return out


def scan(extra=(), refresh=False):
    """Managers found by UDP discovery, plus any extra IPs given by hand."""
    with scan_lock:
        if refresh or time.time() - scan_cache["time"] > SCAN_CACHE_SECONDS:
            scan_cache.update(time=time.time(), found=udp_discover())
        found = dict(scan_cache["found"])
        scanned_at = scan_cache["time"]
    targets = [(ip, realm, False) for ip, realm in found.items()]
    targets += [(ip, None, True) for ip in extra if ip not in found]
    with ThreadPoolExecutor(max_workers=32) as pool:
        managers = list(pool.map(lambda t: dict(manager_summary(t[0], t[1]), manual=t[2]), targets))
        # lf-auxmgt agent status of every live resource LANforge (read-only GET)
        live = [r for m in managers for r in m["resources"] if not r["phantom"] and r["ip"]]
        for row, status in zip(live, pool.map(lambda r: agent_status(r["ip"]), live)):
            row["agent"] = status
    managers.sort(key=lambda m: (not m["reachable"], m["realm"] if m["realm"] is not None else 999, m["ip"]))
    return {"scanned_at": scanned_at, "networks": broadcast_addresses()[1:], "managers": managers}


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


# --------------------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "lf-auxmgt-ui/0.1"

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
            extra = [ip.strip() for ip in (query.get("extra") or [""])[0].split(",") if ip.strip()]
            extra = [ip for ip in extra if HOST_RE.match(ip)][:32]
            refresh = (query.get("refresh") or ["0"])[0] == "1"
            return self.send_json(200, scan(extra, refresh))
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
