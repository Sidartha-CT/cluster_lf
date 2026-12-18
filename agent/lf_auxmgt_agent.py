#!/usr/bin/env python3
"""
lf-auxmgt agent: runs as a systemd service on every *resource* LANforge.

At every boot (and service restart) it:
  1. makes sure LANforge is running here: btserver (CLI port 4001) and the
     JSON API on port 8080 (the LANforge GUI in -daemon mode), starting
     whichever is missing;
  2. makes sure there is a management station: if a station with Aux mgt is
     already up with an IP it is kept, otherwise the default station
     is created with Aux mgt + Aux mgt lite, straight through the LANforge JSON
     API (add_sta + set_port), through the manager first while linked to one.

The agent needs only Python 3.7+ and its standard library: no lanforge-scripts,
no requests, pandas or numpy, so it runs on any LANforge.

It also serves a small HTTP API (default port 8095) that the lf-auxmgt UI uses:
  GET  /api/status   this LANforge: lfconfig values (read only), stations, radios, job
  GET  /api/job      the current or last job and its log
  POST /api/switch   move the management station to a DUT network
  POST /api/reapply  run the boot sequence again
  POST /api/default  set the network used at boot {ssid, password, security, radio, bssid}

After a confirmed move the new network becomes the default network (used at boot) and the
previous default is kept as the fallback network, tried when the default does not connect.

The switch runs entirely on this box (not from the UI or the manager), because
the box may reach the manager only through the management station it is
replacing: create the new station, wait for its IP, move Aux mgt over to it,
then delete the old one. If the new station fails, the old one is kept.

The agent never changes realm, resource ID, setup mode or connect_mgr: it works on
whatever cluster the box is in. If lfconfig's connect_mgr is set (the UI's Cluster
action sets it), it routes that manager out of the management station when eth0
has no link, so the box can reach its manager without eth0.
"""
import argparse
import glob
import ipaddress
import http.client
import json
import logging
import os
import re
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "0.6.2"
SERVICE_NAME = "lf-auxmgt"

LF_HOME = "/home/lanforge"
# The agent always runs on the LANforge it manages; the override is for development only.
LF_API = "http://{}:8080".format(os.environ.get("LF_AUXMGT_DEV_LANFORGE", "127.0.0.1"))
LF_CLI_PORT = 4001

# set_port bits, as the LANforge server defines them (server/Port.h, server/gui_msgs.h).
AUX_MGT_FLAG = 1 << 47        # current_flags IF_AUX_MGT
AUX_MGT_LITE_FLAG = 1 << 59   # current_flags IF_AUX_MGT_LITE
IF_DOWN_FLAG = 0x1            # current_flags if_down
USE_DHCP_FLAG = 0x80000000    # current_flags use_dhcp
INTEREST_AUX_MGT = 1 << 29    # covers BOTH aux flags: always send them together
INTEREST_IFDOWN = 1 << 23
INTEREST_DHCP = 0x4000
# add_sta flags (lanforge-scripts py-json/LANforge/add_sta.py)
ADD_STA_SECURITY = {"wpa": 0x10, "wpa2": 0x400, "wpa3": 0x10000000000, "open": 0}
ADD_STA_SECURITY_MASK = 0x10 | 0x400 | 0x10000000000
ADD_STA_80211U = 0x20000            # 802.11u interworking: off, as create_station.py does
ADD_STA_CREATE_ADMIN_DOWN = 0x1000000000
# Station names the agent uses (sta0000 / sta0100); others on the box are never touched.
AGENT_STATIONS = tuple("sta{:04d}".format(i) for i in (0, 100))

# A resource's btserver keeps a TCP connection to its manager's GUI port.
MANAGER_PORT = 4002

# Station names: the default (boot) station and the DUT station alternate
# between these two, so the old one can stay up until the new one works.
STATION_START_IDS = (0, 100)
STATION_IDS = (0, 100, 200, 300)   # names the agent may use for its own stations

DEFAULT_CONFIG = {
    "api_port": 8095,
    # After a switch, how long the resource may take to reconnect to its manager over the
    # new station before it switches back (time to move the manager to the DUT network).
    "confirm_timeout": 600,
    # A switch waiting for its manager is saved here, so a reboot or restart resumes it.
    "state_dir": "/var/lib/lf-auxmgt",
    # How long a new station may take to get an IP before the next radio is tried.
    "ip_timeout": 90,
    "default_station": {
        "radio": "auto",      # "auto": the agent tries this box's radios until one connects
        "ssid": "Candela-Office",
        "password": "RiseAnvil%31",
        "security": "wpa2",
    },
}

log = logging.getLogger(SERVICE_NAME)


# --------------------------------------------------------------------------- helpers

def load_config(path):
    config = json.loads(json.dumps(DEFAULT_CONFIG))
    if path and os.path.exists(path):
        with open(path) as f:
            user = json.load(f)
        for key, value in user.items():
            if isinstance(value, dict) and isinstance(config.get(key), dict):
                config[key].update(value)
            else:
                config[key] = value
    return config


def tcp_open(port, host="127.0.0.1", timeout=2.0):
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def wait_until(check, timeout, interval=3.0, what=""):
    deadline = time.time() + timeout
    while True:
        try:
            if check():
                return True
        except Exception as e:
            log.debug("wait_until(%s): %s", what, e)
        if time.time() >= deadline:
            return False
        time.sleep(interval)


def run(cmd, timeout=120, **kwargs):
    """Run a shell command; return (exit status, combined output)."""
    proc = subprocess.run(cmd, shell=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          timeout=timeout, text=True, **kwargs)
    return proc.returncode, proc.stdout


class HttpError(Exception):
    pass


# Anything a LANforge HTTP call can fail with (URLError and timeouts are OSErrors).
HTTP_ERRORS = (OSError, ValueError, http.client.HTTPException, HttpError)

# No proxy: every LANforge is on the local network.
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http_call(url, data=None, timeout=5):
    """GET, or POST `data` as JSON. Returns (HTTP status, body text)."""
    body = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(url, data=body, method="GET" if data is None else "POST",
                                 headers={"Content-Type": "application/json", "Accept": "application/json"})
    try:
        with _opener.open(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")


def http_get_json(url, timeout=5):
    try:
        status, body = http_call(url, timeout=timeout)
        return json.loads(body) if status == 200 else None
    except HTTP_ERRORS:
        return None


def api_get(path, timeout=5):
    return http_get_json(LF_API + path, timeout)


def api_cli(command, data, timeout=10):
    status, body = http_call("{}/cli-json/{}".format(LF_API, command), data, timeout)
    if status >= 300:
        raise HttpError("{} {}: HTTP {} {}".format(command, data.get("port") or data.get("sta_name") or "",
                                                   status, body[:200]))


# --------------------------------------------------------------------------- radios
# Bands per radio, as lanforge-scripts' create_station.py --radio auto (and the
# Manager WebUI's radioBands.js) work them out.
EXACT_MODE_BANDS = {
    "802.11abgn": {2.4, 5}, "802.11abgn-ac": {2.4, 5}, "802.11an-ac": {5}, "802.11bgn-ac": {2.4},
    "802.11bgn-be": {2.4}, "802.11an-be": {5}, "802.11a-be": {6},
}
TRI_BAND_DRIVER_HINTS = ("ax210", "be200", "mt7916", "mt7921", "mt7922", "mt7925", "mt7996")


def radio_bands(info):
    """Bands (2.4, 5, 6 GHz) a station on this radio can use; empty if unknown. A sub-phy of
    a multi-band chip (it has a parent dev) is fixed to the band it is tuned to."""
    if str(info.get("parent dev") or "").strip():
        try:
            freq = float(info.get("frequency") or 0)
        except (TypeError, ValueError):
            freq = 0
        if 2400 <= freq < 2500:
            return {2.4}
        if 4900 <= freq < 5925:
            return {5}
        if 5925 <= freq <= 7125:
            return {6}
    mode = str(info.get("capabilities") or "").lower().strip()
    driver = str(info.get("driver") or "").lower()
    tri_band = not re.search(r"\bmtk?7990", driver) and any(h in driver for h in TRI_BAND_DRIVER_HINTS)
    if not mode:
        return set()
    if mode in EXACT_MODE_BANDS:
        return set(EXACT_MODE_BANDS[mode])
    if "6e" in mode or "6ghz" in mode:
        return {2.4, 5, 6}
    if mode in ("802.11abgn-acax", "802.11abgn-ax", "802.11abgn-be"):
        return {2.4, 5, 6} if tri_band else {2.4, 5}
    if tri_band and ("ax" in mode or "be" in mode):
        return {2.4, 5, 6}
    return set()


def free_station_slots(info):
    """Free station slots on a radio; None if unknown (max_sta 0), very large if unlimited."""
    try:
        max_sta = int(info.get("max_sta"))
    except (TypeError, ValueError):
        return None
    if max_sta == 0:
        return None
    if max_sta < 0:
        return 1 << 20
    try:
        used = int(info.get("stations_up") or 0) + int(info.get("stations_down") or 0)
    except (TypeError, ValueError):
        used = 0
    return max_sta - used


def security_flags(security):
    """add_sta flags for "wpa2", "wpa3", "open", or a list like "wpa2,wpa3"."""
    flags = 0
    for part in str(security or "open").lower().replace(" ", "").split(","):
        flags |= ADD_STA_SECURITY.get(part, 0)
    return flags


def entries(response, list_key, single_key):
    """LANforge lists come back as [{eid: info}, ...], or unlisted when there is only one."""
    response = response or {}
    if single_key in response and isinstance(response[single_key], dict):
        info = response[single_key]
        return {info.get("eid") or info.get("entity id") or info.get("alias"): info}
    out = {}
    for entry in response.get(list_key, []) or []:
        out.update(entry)
    return out


def read_config_values():
    values = {}
    try:
        with open(os.path.join(LF_HOME, "config.values")) as f:
            for line in f:
                key, _, val = line.strip().partition(" ")
                if key:
                    values[key] = val.strip()
    except OSError:
        pass
    return values


# --------------------------------------------------------------------------- the agent

def manager_links():
    """This box's btserver connections to a manager: [{"manager": ip, "local": ip}].
    Read from the kernel (ss), so it works whatever interface the link uses. The link can go
    either way: this box dials the manager's port 4002 (connect_mgr), or the manager connects
    to this box's port 4002 after discovery. Incoming ones only count on a resource, because
    on a manager they are GUIs and resources."""
    try:
        out = subprocess.run(["ss", "-Htnp", "state", "established",
                              "( dport = :{0} or sport = :{0} )".format(MANAGER_PORT)],
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    resource_mode = read_config_values().get("mode") == "resource"
    links = []
    for line in out.splitlines():
        parts = line.split()
        if len(parts) < 4 or "btserver" not in line:
            continue
        (local, lport), (peer, pport) = parts[2].rsplit(":", 1), parts[3].rsplit(":", 1)
        local = local.split("%")[0]               # 192.168.204.61%_vrf13 -> 192.168.204.61
        if peer.startswith("127.") or peer == local:
            continue
        outgoing = pport == str(MANAGER_PORT)
        if outgoing or (lport == str(MANAGER_PORT) and resource_mode):
            links.append({"manager": peer, "local": local})
    return links


class Agent:
    def __init__(self, config, config_path=None):
        self.config = config
        self.config_path = config_path        # /etc/lf-auxmgt.conf
        self.lock = threading.Lock()          # one job (boot or switch) at a time
        self.config_lock = threading.Lock()   # writes to /etc/lf-auxmgt.conf
        self.boot = {"state": "starting", "phase": "", "message": "", "updated": time.time()}
        self.job = None
        self.resource = None                  # this box's resource ID once LANforge is up

    # ----------------------------------------------------------- state / logging

    def set_boot(self, state, phase="", message=""):
        self.boot = {"state": state, "phase": phase, "message": message, "updated": time.time()}
        log.info("boot %s %s %s", state, phase, message)

    def step(self, msg, level=logging.INFO):
        log.log(level, msg)
        if self.job is not None:
            self.job["steps"].append({"time": time.time(), "msg": msg,
                                      "level": logging.getLevelName(level).lower()})

    # ----------------------------------------------------------- LANforge processes

    def btserver_up(self):
        return tcp_open(LF_CLI_PORT)

    def api_up(self):
        return bool(entries(api_get("/resource/list?fields=eid"), "resources", "resource"))

    def start_lanforge(self):
        serverctl = os.path.join(LF_HOME, "serverctl.bash")
        if os.access(serverctl, os.X_OK):
            cmd = "cd {} && nohup setsid ./serverctl.bash start > /tmp/lf-auxmgt-serverctl.log 2>&1 < /dev/null &".format(LF_HOME)
        else:
            cmd = "systemctl start lanforge"
        self.step("Starting LANforge server: " + cmd)
        run(cmd, timeout=60)

    def gui_dir(self):
        dirs = [d for d in glob.glob(os.path.join(LF_HOME, "LANforgeGUI_*"))
                if os.path.exists(os.path.join(d, "lfclient.bash"))]

        def version_key(d):
            return [int(x) if x.isdigit() else 0 for x in re.split(r"[._]", os.path.basename(d))[1:]]
        return sorted(dirs, key=version_key)[-1] if dirs else None

    def start_gui(self):
        gui = self.gui_dir()
        if not gui:
            self.step("No LANforgeGUI_* directory found in {}; cannot start the JSON API".format(LF_HOME),
                      logging.ERROR)
            return
        cmd = ("runuser -u lanforge -- bash -c 'cd {} && exec ./lfclient.bash -daemon -s localhost "
               "> /home/lanforge/lf-auxmgt-gui.log 2>&1 < /dev/null'").format(gui)
        self.step("Starting the LANforge GUI in daemon mode for the JSON API: {}".format(gui))
        # Started in its own session and not waited for: the GUI keeps running after this returns.
        # (Waiting on its output pipe made the launch "time out" even though the GUI had started.)
        subprocess.Popen(cmd, shell=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, start_new_session=True)

    @staticmethod
    def gui_running():
        """A LANforge GUI (lfclient) is already running on this box."""
        try:
            return subprocess.run(["pgrep", "-f", "lfclient"], stdout=subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL, timeout=10).returncode == 0
        except (OSError, subprocess.SubprocessError):
            return False

    @staticmethod
    def foreign_api_port(port=8080):
        """Who holds `port` when it is not the LANforge GUI ("jenkins (pid 4218)"), else None."""
        try:
            out = subprocess.run(["ss", "-Hltnp", "sport = :{}".format(port)], stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, universal_newlines=True, timeout=10).stdout
        except (OSError, subprocess.SubprocessError):
            return None
        m = re.search(r'users:\(\("([^"]+)",pid=(\d+)', out)
        if not m:
            return None
        try:
            with open("/proc/{}/cmdline".format(m.group(2)), "rb") as f:
                cmd = f.read().replace(b"\0", b" ").decode("utf-8", "replace").strip()
        except OSError:
            cmd = m.group(1)
        if "lfclient" in cmd or "LANforge" in cmd:
            return None
        words = [w for w in re.split(r"[\s/]+", cmd) if w.endswith((".war", ".jar", ".py"))]
        return "{} (pid {}{})".format(m.group(1), m.group(2), ", " + words[0] if words else "")

    def ensure_lanforge(self):
        self.set_boot("running", "lanforge", "waiting for btserver")
        if not wait_until(self.btserver_up, 90, what="btserver"):
            self.start_lanforge()
            if not wait_until(self.btserver_up, 180, what="btserver"):
                raise RuntimeError("btserver did not start (port {} closed)".format(LF_CLI_PORT))
        self.set_boot("running", "lanforge", "waiting for the JSON API on 8080")
        if not wait_until(self.api_up, 60, what="api"):
            other = self.foreign_api_port()
            if other:
                raise RuntimeError("Port 8080 is used by another program, {}: the LANforge GUI cannot serve "
                                   "its JSON API there. Free port 8080, then restart lf-auxmgt".format(other))
            if self.gui_running():
                # Never a second GUI: each one takes up to a few GB of memory.
                self.step("A LANforge GUI is already running; waiting for its JSON API")
            else:
                self.start_gui()
            if not wait_until(self.api_up, 300, interval=5, what="api"):
                raise RuntimeError("The LANforge JSON API on port 8080 did not come up")
        self.resource = self.local_resource()

    def local_resource(self):
        """This box's resource ID, as its own JSON API reports it."""
        cv = read_config_values()
        res = entries(api_get("/resource/list?fields=eid,phantom,ctrl-ip"), "resources", "resource")
        live = [eid for eid, info in res.items() if eid and not info.get("phantom")]
        configured = "1.{}".format(cv.get("first_client")) if cv.get("first_client") else None
        if configured in live:
            return int(configured.split(".")[1])
        if len(live) == 1:
            return int(live[0].split(".")[1])
        return int(cv["first_client"]) if cv.get("first_client") else None

    # ----------------------------------------------------------- ports

    def stations(self):
        res = self.resource
        data = api_get("/port/1/{}/list?fields=alias,port+type,parent+dev,ip,ssid,down,phantom,"
                       "port_cur_flags_h,channel,signal,ap,mac,mask".format(res))
        out = []
        for eid, info in entries(data, "interfaces", "interface").items():
            if info.get("port type") != "WIFI-STA":
                continue
            try:
                high = int(str(info.get("port_cur_flags_h") or "0"), 16)
            except ValueError:
                high = 0
            out.append({
                "eid": eid,
                "name": eid.split(".")[-1] if eid else info.get("alias"),
                "radio": info.get("parent dev"),
                "ip": info.get("ip") if info.get("ip") not in ("0.0.0.0", "") else None,
                "ssid": info.get("ssid") or None,
                "bssid": info.get("ap") or None,
                "channel": info.get("channel"),
                "signal": info.get("signal"),
                "down": info.get("down"),
                "phantom": info.get("phantom"),
                "mac": info.get("mac"),
                "mask": info.get("mask") if info.get("mask") not in ("0.0.0.0", "") else None,
                "aux_mgt": bool(high & (AUX_MGT_FLAG >> 32)),
                "aux_mgt_lite": bool(high & (AUX_MGT_LITE_FLAG >> 32)),
            })
        return out

    def radios(self):
        prefix = "1.{}.".format(self.resource)
        status = {k: v for k, v in (api_get("/radiostatus/all") or {}).items()
                  if isinstance(v, dict) and k.startswith(prefix)}
        ports = entries(api_get("/port/1/{}/list?fields=alias,port+type,parent+dev".format(self.resource)),
                        "interfaces", "interface")
        out = {}
        for eid, info in status.items():
            port = ports.get(eid, {})
            out[eid] = {
                "name": eid.split(".")[-1],
                "capabilities": info.get("capabilities"),
                "driver": info.get("driver"),
                "frequency": info.get("frequency"),
                "channel": info.get("channel"),
                "max_sta": info.get("max_sta"),
                "stations_up": info.get("stations_up"),
                "stations_down": info.get("stations_down"),
                "phantom": info.get("phantom"),
                "parent dev": port.get("parent dev", ""),
            }
        return out

    @staticmethod
    def is_down(s):
        return str(s.get("down")).lower() == "true"

    def owned(self, s):
        """Did this agent make (or take over) station s? Known by name AND network: a station
        of the same name that someone set up by hand on another network is not the agent's."""
        net = (self.read_state("station_nets.json") or {}).get(s["name"])
        if not net:
            return False
        return not s.get("ssid") or s["ssid"] == "[BLANK]" or not net.get("ssid") or s["ssid"] == net["ssid"]

    def forget_station(self, name):
        nets = self.read_state("station_nets.json") or {}
        if nets.pop(name, None) is not None:
            self.write_state("station_nets.json", nets)

    def mgmt_station(self, stations=None):
        aux = [s for s in (stations if stations is not None else self.stations()) if s["aux_mgt"]]
        aux.sort(key=lambda s: (s["ip"] is None, s["down"]))
        return aux[0] if aux else None

    # ----------------------------------------------------------- the manager's copy of our ports
    #
    # The manager keeps its own copy of every port of this resource, and on every reconnect it
    # recreates those stations and resends their flags (btserver Card::handleConnectHelper ->
    # Port::flushToRemote). A change made only on this box is undone at the next reconnect,
    # and without eth0 that drops the box off the cluster. So every station change goes to the
    # manager first (it stores it and forwards it here), then to this box's own LANforge.

    def manager_ip(self):
        """The manager this box links to; remembered, so it is known while the link is down."""
        links = manager_links()
        if links:
            ip = links[0]["manager"]
            if (self.read_state("manager.json") or {}).get("ip") != ip:
                self.write_state("manager.json", {"ip": ip})
            return ip
        return (self.read_state("manager.json") or {}).get("ip") or self.configured_manager()

    def configured_manager(self):
        """lfconfig's connect_mgr (set by whoever clusters this box; the agent only reads it)."""
        mgr = str(read_config_values().get("connect_mgr") or "").split(":")[0]
        return mgr if mgr and mgr.upper() != "NONE" else None

    def ensure_manager_route(self, station):
        """With connect_mgr, btserver connects to the manager through the box's main routing
        table, but LANforge puts the station in its own VRF table: with eth0 unplugged the
        main table only has eth0's dead routes, so the connection never leaves the box.
        A host route to the manager out of the management station fixes that. Nothing is
        changed while the manager is reachable over a port that has a link (eth0)."""
        mgr = self.configured_manager() or (self.read_state("manager.json") or {}).get("ip")
        dev = station and station.get("name")
        if not mgr or not dev or not station.get("ip"):
            return

        def sh(*args):
            p = subprocess.run(["ip"] + list(args), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            return p.returncode, p.stdout.strip()

        def carrier(d):
            try:
                with open("/sys/class/net/{}/carrier".format(d)) as f:
                    return f.read().strip() == "1"
            except OSError:
                return False
        rc, out = sh("-j", "route", "get", mgr)
        try:
            cur = json.loads(out)[0] if rc == 0 else {}
        except (ValueError, IndexError):
            cur = {}
        if cur.get("dev") and cur["dev"] != dev and carrier(cur["dev"]):
            return                                  # reachable over a live port: leave it
        try:
            vrf = os.path.basename(os.readlink("/sys/class/net/{}/master".format(dev)))
        except OSError:
            vrf = None
        gw = None
        rc, out = sh("-j", "route", "show", "vrf", vrf, "default") if vrf else sh("-j", "route", "show", "default", "dev", dev)
        try:
            gw = next((r.get("gateway") for r in json.loads(out) if r.get("gateway")), None) if rc == 0 and out else None
        except ValueError:
            gw = None
        net = ipaddress.ip_interface("{}/{}".format(station["ip"], station.get("mask") or "32")).network \
            if station.get("mask") else None
        on_link = net is not None and ipaddress.ip_address(mgr) in net
        if cur.get("dev") == dev and (on_link or cur.get("gateway") == gw):
            return                                  # already routed out of the station
        if not gw and not on_link:
            self.step("No gateway on {} to reach the manager {}".format(dev, mgr), logging.WARNING)
            return
        # On the station's subnet: straight out of the station. Elsewhere: via the station's
        # gateway, "onlink" because that gateway is only in the station's VRF table.
        args = ["route", "replace", "{}/32".format(mgr)] + \
               (["dev", dev] if on_link else ["via", gw, "dev", dev, "onlink"]) + ["proto", "186"]
        rc, out = sh(*args)
        if rc == 0:
            self.step("Manager {} routed out of {}{} (connect_mgr)".format(mgr, dev, "" if on_link else " via " + gw))
        else:
            self.step("Could not route the manager {} out of {}: {}".format(mgr, dev, out), logging.WARNING)

    def manager_cli(self, command, data, wait=0):
        """One CLI command to the manager's JSON API. Retries for `wait` seconds while the
        manager is unreachable. True when the manager took it."""
        ip = self.manager_ip()
        if not ip:
            return False
        deadline = time.time() + wait
        while True:
            try:
                status, body = http_call("http://{}:8080/cli-json/{}".format(ip, command), data, 5)
                if status < 300:
                    return True
                log.warning("manager %s refused %s %s: HTTP %s %s", ip, command,
                            data.get("port") or data.get("sta_name"), status, body[:200])
                return False
            except HTTP_ERRORS:
                if time.time() >= deadline:
                    return False
                time.sleep(3)

    def port_cmd(self, command, data, wait=0, local=True):
        """A port change: on the manager first, then on this box. A change the manager did not
        get is remembered and sent to it after the next reconnect (resync_manager)."""
        name = data.get("port") or data.get("sta_name")
        sent = self.manager_cli(command, data, wait)
        if not sent:
            self.mark_unsynced(name)
        if local:
            try:
                api_cli(command, data)
            except HTTP_ERRORS as e:
                if not sent:
                    raise
                log.debug("local %s %s after the manager: %s", command, name, e)
        return sent

    def mark_unsynced(self, name):
        if name:
            names = set(self.read_state("unsynced.json") or [])
            if name not in names:
                names.add(name)
                self.write_state("unsynced.json", sorted(names))

    def remember_station(self, name, net):
        nets = self.read_state("station_nets.json") or {}
        nets[name] = {k: net.get(k) for k in ("ssid", "password", "security", "bssid", "radio")}
        self.write_state("station_nets.json", nets)

    def resync_manager(self):
        """After a reconnect: give the manager the stations changed while it was unreachable,
        so its copy matches this box before the next reconnect flushes it back."""
        names = self.read_state("unsynced.json") or []
        if not names or not manager_links():
            return
        nets = self.read_state("station_nets.json") or {}
        left = []
        for name in names:
            s = self.station(name)
            if not s:
                ok = self.manager_cli("rm_vlan", {"shelf": 1, "resource": self.resource, "port": name})
            else:
                net = nets.get(name) or {}
                ok = self.manager_cli("add_sta", self.add_sta_data(
                    s["radio"], name, s["ssid"] or net.get("ssid"), net.get("password"), net.get("security"),
                    net.get("bssid"), mac=s.get("mac")))
                flags = (IF_DOWN_FLAG if s["down"] in (True, "true") else 0) | \
                        ((AUX_MGT_FLAG | AUX_MGT_LITE_FLAG) if s["aux_mgt"] else 0)
                ok = ok and self.manager_cli("set_port", {"shelf": 1, "resource": self.resource, "port": name,
                                                          "current_flags": flags,
                                                          "interest": INTEREST_IFDOWN | INTEREST_AUX_MGT})
            if ok:
                self.step("Manager's copy of {} updated".format(name))
            else:
                left.append(name)
        if left:
            self.write_state("unsynced.json", left)
        else:
            self.remove_state("unsynced.json")

    def manager_stations(self):
        """{name: {"ssid", "aux_mgt"}} of the stations the manager has on file for this
        resource ({} if it can't be read). This is the copy it pushes back on a reconnect."""
        ip = self.manager_ip()
        if not ip or not manager_links():
            return {}
        data = http_get_json("http://{}:8080/port/1/{}/list?fields=alias,port+type,ssid,port_cur_flags_h".format(
            ip, self.resource))
        if not data:
            return {}
        out = {}
        for eid, info in entries(data, "interfaces", "interface").items():
            if eid and info.get("port type") == "WIFI-STA":
                try:
                    high = int(str(info.get("port_cur_flags_h") or "0"), 16)
                except ValueError:
                    high = 0
                out[eid.split(".")[-1]] = {"ssid": info.get("ssid") or None,
                                           "aux_mgt": bool(high & (AUX_MGT_FLAG >> 32))}
        return out

    def remove_leftovers(self, keep):
        """Delete the agent's own other stations here and in the manager's copy. Only stations
        the agent made: one of the same name set up by hand on another network is left alone."""
        local = {s["name"]: s for s in self.stations()}
        mgr = self.manager_stations()
        nets = self.read_state("station_nets.json") or {}
        for name in sorted(nets):
            if name == keep:
                continue
            s = local.get(name)
            if s is not None and not self.owned(s):
                continue
            if s is None and name in mgr and not self.owned({"name": name, "ssid": mgr[name]["ssid"]}):
                continue
            if s is not None or name in mgr:
                self.delete_station(name)
                self.step("Removed the leftover station {}".format(name))
            self.forget_station(name)

    def free_station_id(self, avoid=()):
        """A station number for a new agent station: a name that is free here and in the
        manager's copy, or one the agent already owns (create_station replaces it)."""
        local = {s["name"]: s for s in self.stations()}
        mgr = self.manager_stations()
        for i in STATION_IDS:
            name = "sta{:04d}".format(i)
            if name in avoid:
                continue
            s = local.get(name)
            if s is not None:
                if self.owned(s):
                    return i
                continue
            if name not in mgr or self.owned({"name": name, "ssid": mgr[name]["ssid"]}):
                return i
        raise RuntimeError("No free station name ({})".format(", ".join("sta{:04d}".format(i) for i in STATION_IDS)))

    def check_manager_copy(self, name):
        """The manager's copy of the management station must have Aux mgt, or the next
        reconnect turns it off (and without eth0 cuts the box off). Puts it there if missing."""
        if not manager_links():
            return
        mgr = self.manager_stations()
        if not mgr:
            return
        if name not in mgr:
            self.step("The manager has no copy of {}: sending it".format(name), logging.WARNING)
            self.mark_unsynced(name)
            self.resync_manager()
        elif not mgr[name]["aux_mgt"]:
            self.step("The manager's copy of {} has no Aux mgt: sending it".format(name), logging.WARNING)
            if not self.manager_cli("set_port", {"shelf": 1, "resource": self.resource, "port": name,
                                                 "current_flags": AUX_MGT_FLAG | AUX_MGT_LITE_FLAG,
                                                 "interest": INTEREST_AUX_MGT}):
                self.mark_unsynced(name)

    def auto_radios(self, security):
        """This box's radios for a new station, best first: 5 GHz, then 2.4, then 6 (6 GHz only
        for WPA3); then the most free station slots. Skipped: phantom radios, combined (MLO)
        phys other radios hang off, and full radios."""
        radios = self.radios()
        combined = {str(r.get("parent dev") or "").strip() for r in radios.values()} - {""}
        wpa3 = "wpa3" in str(security or "").lower()
        order = (5, 2.4, 6)
        ranked = []
        for r in radios.values():
            name = r["name"]
            if str(r.get("phantom")).lower() == "true" or name in combined or not name.startswith("wiphy"):
                continue
            bands = radio_bands(r)
            usable = bands if wpa3 else bands - {6}
            if bands and not usable:
                continue                    # 6 GHz only, and the network is not WPA3
            slots = free_station_slots(r)
            if slots is not None and slots < 1:
                continue
            rank = min([order.index(b) for b in usable] or [len(order)])
            ranked.append((rank, -(slots if slots is not None else 0), name))
        ranked.sort(key=lambda t: (t[0], t[1], len(t[2]), t[2]))
        return [name for _, _, name in ranked]

    def radio_order(self, preferred, ssid, security="open"):
        """Radios to try for a station on `ssid`. A radio with an admin-up station on another
        network is busy: it is tuned to that network's channel, so a station for `ssid` on it
        rarely connects (and retuning it would drop that station)."""
        stations = self.stations()
        busy = {s["radio"] for s in stations
                if not self.is_down(s) and s.get("ssid") not in (None, "", "[BLANK]") and s["ssid"] != ssid}
        if preferred != "auto" and preferred not in busy:
            return [preferred]
        candidates = self.auto_radios(security)
        same = [s["radio"] for s in stations if s.get("ssid") == ssid and s["radio"] in candidates]
        order = [n for n in dict.fromkeys(same + candidates) if n not in busy][:3]
        if busy:
            self.step("Radio {} is busy on another network; trying {}".format(
                ", ".join(sorted(busy)), ", ".join(order) or "nothing"), logging.WARNING)
        else:
            self.step("Radio auto: trying {}".format(", ".join(order) or "nothing"))
        return order

    def adopt_station(self, candidates):
        """A station that is already up with an IP on one of the candidate networks (set up
        by hand, or left from before) gets Aux mgt, through the manager first, instead of a
        new station being made next to it."""
        ssids = [net.get("ssid") for _, net in candidates]

        def on_candidates():
            return [s for s in self.stations() if s.get("ssid") in ssids and not self.is_down(s)]
        if not on_candidates():
            return None
        # After a boot LANforge brings stations up slowly: give them a minute for an IP.
        wait_until(lambda: any(s["ip"] for s in on_candidates()), 60, interval=5, what="station ip")
        for what, net in candidates:
            for s in on_candidates():
                if s["ssid"] != net.get("ssid") or not s["ip"]:
                    continue
                self.step("Using the existing station {} on the {} {} (IP {}): turning Aux mgt on".format(
                    s["eid"], what, s["ssid"], s["ip"]))
                self.remember_station(s["name"], dict(net, radio=s["radio"]))
                self.set_aux(s["name"], True)
                if wait_until(lambda: (self.station(s["name"]) or {}).get("aux_mgt"), 20, what="aux on"):
                    return self.station(s["name"])
                self.step("Could not turn Aux mgt on for {}".format(s["eid"]), logging.WARNING)
        return None

    def set_aux(self, name, on, local=True):
        flags = (AUX_MGT_FLAG | AUX_MGT_LITE_FLAG) if on else 0
        self.port_cmd("set_port", {"shelf": 1, "resource": self.resource, "port": name,
                                   "current_flags": flags, "interest": INTEREST_AUX_MGT}, local=local)

    def delete_station(self, name):
        # An admin-up Aux mgt port cannot be deleted: clear Aux mgt and admin it down first.
        self.port_cmd("set_port", {"shelf": 1, "resource": self.resource, "port": name,
                                   "current_flags": IF_DOWN_FLAG, "interest": INTEREST_IFDOWN | INTEREST_AUX_MGT})
        self.port_cmd("rm_vlan", {"shelf": 1, "resource": self.resource, "port": name})
        wait_until(lambda: all(s["name"] != name for s in self.stations()), 30, what="delete " + name)

    def station(self, name):
        return next((s for s in self.stations() if s["name"] == name), None)

    def add_sta_data(self, radio, name, ssid, password, security, bssid=None, mac=None):
        """add_sta for one station, as lanforge-scripts' station_profile builds it."""
        data = {"shelf": 1, "resource": self.resource, "radio": radio, "sta_name": name,
                "ssid": ssid, "key": password or "[BLANK]", "mode": 0,
                "mac": mac or "xx:xx:xx:xx:*:xx", "ap": bssid or "DEFAULT",
                "flags": security_flags(security), "flags_mask": ADD_STA_SECURITY_MASK | ADD_STA_80211U}
        if "wpa3" in str(security or "").lower():
            data["ieee80211w"] = 2          # WPA3 (SAE) needs protected management frames
        return data

    def send(self, command, data, linked, local=True):
        """A station command: to the manager while linked (it forwards it here and keeps its
        copy right), else to this box only, remembered for the manager's next reconnect."""
        name = data.get("port") or data.get("sta_name")
        if linked:
            if self.manager_cli(command, data, wait=5):
                if local:
                    try:
                        api_cli(command, data)
                    except HTTP_ERRORS as e:
                        log.debug("local %s %s after the manager: %s", command, name, e)
                return
            self.step("The manager did not take {} {}: sending it to this box only".format(command, name),
                      logging.WARNING)
        self.mark_unsynced(name)
        api_cli(command, data)

    def create_station(self, radio, ssid, password, security, start_id, aux, bssid=None):
        """Create station sta<start_id> on `radio` with DHCP (and Aux mgt + lite if `aux`),
        bring it up and wait for its IP. True when it has one; a station that does not
        connect is left for the caller to delete."""
        name = "sta{:04d}".format(start_id)
        security = str(security or "open").lower()
        self.remember_station(name, {"ssid": ssid, "password": password, "security": security,
                                     "bssid": bssid, "radio": radio})
        linked = bool(manager_links())
        if self.station(name):
            self.delete_station(name)
        self.step("Creating {} on {}: SSID {}, {}{}{}{}".format(
            name, radio, ssid, security, ", BSSID " + bssid if bssid else "",
            ", Aux mgt + lite" if aux else "",
            "" if linked else "   (no manager link: on this box only)"))
        base = {"shelf": 1, "resource": self.resource, "port": name}
        try:
            # 1. the station, admin down
            data = self.add_sta_data(radio, name, ssid, password, security, bssid)
            data["flags"] |= ADD_STA_CREATE_ADMIN_DOWN
            data["flags_mask"] |= ADD_STA_CREATE_ADMIN_DOWN
            self.send("add_sta", data, linked, local=False)
            if not wait_until(lambda: self.station(name), 30, interval=2, what="appear " + name):
                self.step("Station {} did not appear on {}".format(name, radio), logging.ERROR)
                return False
            # 2. DHCP, still down; 3. Aux mgt + Aux mgt lite; 4. up
            self.send("set_port", dict(base, current_flags=IF_DOWN_FLAG | USE_DHCP_FLAG,
                                       interest=INTEREST_IFDOWN | INTEREST_DHCP), linked)
            if aux:
                self.send("set_port", dict(base, current_flags=AUX_MGT_FLAG | AUX_MGT_LITE_FLAG,
                                           interest=INTEREST_AUX_MGT), linked)
            self.send("set_port", dict(base, current_flags=0, interest=INTEREST_IFDOWN), linked)
        except HTTP_ERRORS as e:
            self.step("LANforge refused the station: {}".format(e), logging.ERROR)
            return False
        timeout = int(self.config.get("ip_timeout") or 90)
        if not wait_until(lambda: (self.station(name) or {}).get("ip"), timeout, interval=3, what="ip " + name):
            s = self.station(name) or {}
            self.step("{} got no IP in {} s (SSID seen: {}, AP: {})".format(
                name, timeout, s.get("ssid") or "-", s.get("bssid") or "-"), logging.WARNING)
            return False
        s = self.station(name)
        self.step("{} is up: IP {}, AP {}, channel {}".format(s["eid"], s["ip"], s.get("bssid"), s.get("channel")))
        return True

    # ----------------------------------------------------------- boot: management station

    def ensure_mgmt_station(self):
        self.set_boot("running", "station", "checking the management station")
        mgmt = self.mgmt_station()
        if mgmt:
            def has_ip():
                s = self.station(mgmt["name"])
                return bool(s and s["ip"] and s["aux_mgt"])
            if wait_until(has_ip, 90, interval=5, what="mgmt ip"):
                s = self.station(mgmt["name"])
                self.step("Keeping management station {} ({} on {}, IP {})".format(
                    s["eid"], s["ssid"], s["radio"], s["ip"]))
                self.ensure_manager_route(s)
                self.after_station(s["name"])
                return
            self.step("Management station {} has no IP; looking for another one".format(mgmt["eid"]),
                      logging.WARNING)
            # Only one admin-up Aux mgt port is allowed per resource: turn it off on the broken
            # ones (they are not deleted: a station someone set up by hand stays).
            for s in self.stations():
                if s["aux_mgt"]:
                    self.set_aux(s["name"], False)

        # The default network (after a move: the network moved to, so a box without eth0 comes
        # back where its manager is), then the fallback network (the default before the move).
        candidates = []
        for what, net in (("last network", self.load_last_network()),          # agents before 0.6.2
                          ("default network", self.config.get("default_station")),
                          ("fallback network", self.config.get("fallback_station"))):
            if net and net.get("ssid") and all(net["ssid"] != n["ssid"] for _, n in candidates):
                candidates.append((what, net))
        # A station already up on one of these networks: give it Aux mgt instead of a new one.
        s = self.adopt_station(candidates)
        if s:
            self.step("Management station {} up ({} on {}, IP {})".format(s["eid"], s["ssid"], s["radio"], s["ip"]))
            self.after_station(s["name"])
            return
        errors = []
        for what, net in candidates:
            if str(net.get("security") or "open").lower() != "open" and not net.get("password"):
                errors.append("no password for {}".format(net.get("ssid")))
                continue
            for radio in self.radio_order(str(net.get("radio") or "auto").strip(), net["ssid"],
                                          net.get("security")):
                self.set_boot("running", "station", "creating {} on {}".format(net["ssid"], radio))
                self.step("Creating the management station on the {} {} ({})".format(what, net["ssid"], radio))
                start_id = self.free_station_id()
                name = "sta{:04d}".format(start_id)
                if self.station(name):
                    self.delete_station(name)
                ok = self.create_station(radio, net["ssid"], net.get("password"), net.get("security"),
                                         start_id, aux=True, bssid=net.get("bssid"))
                s = self.station(name)
                if ok and s and s["ip"] and s["aux_mgt"]:
                    self.step("Management station {} up ({} on {}, IP {})".format(s["eid"], s["ssid"], s["radio"], s["ip"]))
                    self.after_station(s["name"])
                    return
                errors.append("{} on {} did not come up".format(net["ssid"], radio))
                self.step("The station on {} ({}) did not come up".format(net["ssid"], radio), logging.WARNING)
                if s and self.owned(s):
                    self.delete_station(name)
                    self.forget_station(name)
        raise RuntimeError("No management station: " + "; ".join(errors))

    def after_station(self, name):
        """The management station works: bring the manager's copy up to date and drop leftovers."""
        self.ensure_manager_route(self.station(name))
        if manager_links():
            self.resync_manager()
            self.check_manager_copy(name)
            self.remove_leftovers(keep=name)

    def boot_once(self, _request=None):
        """One pass of the boot steps, inside the current job. Returns True on success."""
        try:
            self.ensure_lanforge()
            self.remove_state("pending_realm.json")      # left by agents before 0.6: realm changes are gone
            self.resume_pending_switch()
            self.ensure_mgmt_station()
            self.job.update(state="done", finished=time.time())
            self.set_boot("ready", "done", "")
            return True
        except Exception as e:
            self.step("Boot step failed: {}".format(e), logging.ERROR)
            self.job.update(state="failed", finished=time.time())
            self.set_boot("failed", self.boot.get("phase", ""), str(e))
            return False

    def boot_sequence(self):
        """Run the boot steps at service start, retrying every minute until they succeed;
        then keep watching the management station every minute."""
        no_ip = 0
        while True:
            if self.boot.get("state") != "ready":
                with self.lock:
                    self.job = self.new_job("boot", {})
                    self.boot_once()
                time.sleep(60)
                continue
            time.sleep(60)
            if not self.lock.acquire(blocking=False):
                continue                       # a switch is running
            try:
                no_ip = self.watch_once(no_ip)
            except Exception as e:
                log.warning("watch: %s", e)
            finally:
                self.lock.release()

    def watch_once(self, no_ip):
        """One check while ready. The management station lost (e.g. a manager push turned its
        Aux mgt off) or without an IP for 5 checks in a row: run the boot steps again. Linked:
        make sure the manager's copy keeps Aux mgt on it. Returns the new no-IP count."""
        if not self.api_up():
            return no_ip
        mgmt = self.mgmt_station()
        if mgmt and mgmt["ip"]:
            self.ensure_manager_route(mgmt)
            self.check_manager_copy(mgmt["name"])
            return 0
        no_ip = no_ip + 1 if mgmt else 5
        if no_ip >= 5:
            self.job = self.new_job("boot", {})
            self.step("No working management station ({}): running the boot steps again".format(
                "Aux mgt is off on every station" if not mgmt else mgmt["eid"] + " has no IP"), logging.WARNING)
            self.boot_once()
            return 0
        return no_ip

    def new_job(self, kind, request):
        return {"id": uuid.uuid4().hex[:8], "kind": kind, "state": "running", "started": time.time(),
                "finished": None, "steps": [],
                "request": {k: v for k, v in request.items() if k != "password"}}

    # ----------------------------------------------------------- switch to a DUT

    # ----------------------------------------------------------- pending switch (survives restarts)

    def pending_path(self):
        return os.path.join(self.config.get("state_dir") or "/var/lib/lf-auxmgt", "pending_switch.json")

    def save_pending(self, pending):
        path = self.pending_path()
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path + ".tmp", "w") as f:
            json.dump(pending, f)
        os.replace(path + ".tmp", path)

    def load_pending(self):
        try:
            with open(self.pending_path()) as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def clear_pending(self):
        try:
            os.remove(self.pending_path())
        except OSError:
            pass

    def confirm_or_roll_back(self, old, new_name, deadline, ssid):
        """Wait until `deadline` for a manager link that does not use the parked old station.
        Linked: delete the old station. Not linked: roll back. Clears the pending file."""
        old_ip = old["ip"] if old else None

        def linked():
            return [l for l in manager_links() if l["local"] != old_ip]
        self.job["phase"] = "confirming"
        self.job["confirm_deadline"] = deadline
        wait = max(deadline - time.time(), 0)
        if not wait_until(lambda: bool(linked()), wait, interval=5, what="manager link"):
            self.step("No manager link over {} in time: switching back".format(ssid), logging.ERROR)
            self._roll_back(old, new_name)
            self.clear_pending()
            raise RuntimeError("The manager was not reachable over {}; rolled back".format(ssid))
        link = linked()[0]
        self.step("Manager {} reached (local IP {})".format(link["manager"], link["local"]))
        self.resync_manager()
        if old and (self.station(old["name"]) or old["name"] in self.manager_stations()):
            self.delete_station(old["name"])
            self.step("Deleted the old management station {}".format(old["eid"]))
        self.clear_pending()

    def resume_pending_switch(self):
        """At boot: finish a switch that was waiting for its manager when the box restarted."""
        pending = self.load_pending()
        if not pending:
            return
        old, new_name, ssid = pending.get("old"), pending["new"], pending.get("ssid", "")
        self.set_boot("running", "resume", "finishing an interrupted switch")
        self.step("Resuming an interrupted switch to {} ({} -> {})".format(
            ssid, old["eid"] if old else "-", new_name))
        new = self.station(new_name)
        if not new:
            self.step("New station {} is gone; bringing the old one back".format(new_name), logging.WARNING)
            self._roll_back(old, new_name)
            self.clear_pending()
            return
        if not new.get("aux_mgt"):
            self.set_aux(new_name, True)
        # Give the link at least 2 minutes after a reboot, however much of the window was left.
        deadline = max(pending.get("deadline", 0), time.time() + 120)
        try:
            self.confirm_or_roll_back(old, new_name, deadline, ssid)
            self.step("Interrupted switch finished: management is on {}".format(new["eid"]))
        except RuntimeError as e:
            self.step(str(e), logging.WARNING)

    # ----------------------------------------------------------- saved state (root-only files)

    def state_file(self, name):
        return os.path.join(self.config.get("state_dir") or "/var/lib/lf-auxmgt", name)

    def write_state(self, name, data):
        path = self.state_file(name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path + ".tmp", "w") as f:
            json.dump(data, f)
        os.chmod(path + ".tmp", 0o600)
        os.replace(path + ".tmp", path)

    def read_state(self, name):
        try:
            with open(self.state_file(name)) as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def remove_state(self, name):
        try:
            os.remove(self.state_file(name))
        except OSError:
            pass

    def save_last_network(self, net):
        self.write_state("last_network.json", net)

    def set_default_network(self, net, keep_fallback=True):
        """Make `net` the network used at boot and save it in the config file. The previous
        default becomes the fallback (when it is another network), so a box without eth0 still
        has somewhere to go if the new network is gone."""
        net = {k: net.get(k) for k in ("ssid", "password", "security", "radio", "bssid", "name")
               if net.get(k) not in (None, "")}
        net.setdefault("radio", "auto")
        net.setdefault("security", "open")
        with self.config_lock:
            old = self.config.get("default_station") or {}
            if keep_fallback and old.get("ssid") and old["ssid"] != net["ssid"]:
                self.config["fallback_station"] = old
            elif (self.config.get("fallback_station") or {}).get("ssid") == net["ssid"]:
                self.config.pop("fallback_station", None)
            self.config["default_station"] = net
            self.save_config()
        self.remove_state("last_network.json")       # the default is the one to use now

    def save_config(self):
        """Write the config file (mode 600: it holds Wi-Fi passwords)."""
        if not self.config_path:
            return
        keep = {k: v for k, v in self.config.items() if k not in ("state_dir",) or v != DEFAULT_CONFIG.get(k)}
        tmp = self.config_path + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(keep, f, indent=2)
        os.replace(tmp, self.config_path)

    def load_last_network(self):
        return self.read_state("last_network.json")

    def set_station(self, name, up, aux):
        """Admin up/down and Aux mgt on/off in one set_port."""
        flags = (0 if up else IF_DOWN_FLAG) | ((AUX_MGT_FLAG | AUX_MGT_LITE_FLAG) if aux else 0)
        self.port_cmd("set_port", {"shelf": 1, "resource": self.resource, "port": name,
                                   "current_flags": flags, "interest": INTEREST_IFDOWN | INTEREST_AUX_MGT})

    def switch(self, req):
        """Move the management station to another network, confirm-or-roll-back:

        1. create the new station without Aux mgt and wait for its IP;
        2. old station: Aux mgt off and admin down (kept, not deleted); new: Aux mgt on.
           Only one admin-up Aux mgt port is allowed, and turning Aux mgt off closes the
           manager link if it ran over the old station, so there is always a short gap;
        3. wait up to confirm_timeout for a link to the manager that does not use the old
           station (time to move the manager onto the new network too);
        4. linked: delete the old station. Not linked: delete the new one and bring the old
           one back with Aux mgt, so the box rejoins on the old network by itself.
        Everything runs on this box against its own LANforge, so losing the network on the
        way does not stop it.
        """
        ssid = req["ssid"]
        radio = req["radio"]
        timeout = int(req.get("confirm_timeout") or self.config.get("confirm_timeout") or 600)
        try:
            self.step("Switch to network '{}' (SSID {}) on {}".format(req.get("dut_name", ""), ssid, radio))
            if radio == "auto":
                order = self.radio_order("auto", ssid, req.get("security"))
                if not order:
                    raise RuntimeError("No usable radio for {}".format(ssid))
                radio = order[0]
            radios = self.radios()
            if "1.{}.{}".format(self.resource, radio) not in radios:
                raise RuntimeError("Radio {} not found on resource {}".format(radio, self.resource))

            old = self.mgmt_station()
            if old:
                self.step("Current management station: {} ({} on {}, IP {})".format(
                    old["eid"], old["ssid"], old["radio"], old["ip"]))
            new_start = self.free_station_id(avoid={old["name"]} if old else ())
            new_name = "sta{:04d}".format(new_start)

            # 1. new station, no Aux mgt yet (create_station removes a stale one of that name)
            self.job["phase"] = "creating"
            ok = self.create_station(radio, ssid, req.get("password"), req.get("security"), new_start,
                                     aux=False, bssid=req.get("bssid"))
            new = self.station(new_name)
            if not ok or not (new and new["ip"]):
                self.step("New station {} did not get an IP; keeping the old management station".format(new_name),
                          logging.ERROR)
                if new:
                    self.delete_station(new_name)
                self._recover_old(old)
                raise RuntimeError("New station on {} did not connect to {}".format(radio, ssid))
            self.step("New station {} is up: IP {}".format(new["eid"], new["ip"]))

            # 2. hand Aux mgt over; the old station is parked (admin down), not deleted.
            # Saved first: if the box restarts from here on, boot resumes this switch.
            self.job["phase"] = "moving"
            deadline = time.time() + timeout
            self.save_pending({"old": old, "new": new_name, "ssid": ssid, "deadline": deadline})
            # The manager stores an Aux mgt request even while another Aux port is still up, so
            # record the new station's Aux mgt there first, while the link still works ...
            if old:
                self.set_aux(new_name, True, local=False)
                self.set_station(old["name"], up=False, aux=False)
                self.step("Old station {} parked: Aux mgt off, admin down".format(old["eid"]))
            # ... then here (off/on, so this box really opens the Aux mgt sockets on it).
            if old:
                try:
                    api_cli("set_port", {"shelf": 1, "resource": self.resource, "port": new_name,
                                         "current_flags": 0, "interest": INTEREST_AUX_MGT})
                except HTTP_ERRORS:
                    pass
            self.set_aux(new_name, True)
            if not wait_until(lambda: (self.station(new_name) or {}).get("aux_mgt"), 20, what="aux on new"):
                self.step("Could not enable Aux mgt on {}".format(new_name), logging.ERROR)
                self._roll_back(old, new_name)
                self.clear_pending()
                raise RuntimeError("Aux mgt could not be enabled on the new station")
            self.step("Aux mgt + Aux mgt lite enabled on {}".format(new["eid"]))

            # 3. confirm: a manager link that does not go through the parked station
            self.step("Waiting up to {} min for the manager over the new network".format(round(timeout / 60, 1)))
            self.confirm_or_roll_back(old, new_name, deadline, ssid)

            self.set_default_network({"ssid": ssid, "password": req.get("password") or "",
                                      "security": req.get("security") or "open", "bssid": req.get("bssid"),
                                      "radio": radio, "name": req.get("dut_name") or ssid})
            self.step("Default network is now {} (fallback: {})".format(
                ssid, (self.config.get("fallback_station") or {}).get("ssid") or "none"))
            self.job.update(state="done", phase="done", finished=time.time())
            self.step("Done: management is now on {} ({})".format(new["eid"], ssid))
        except Exception as e:
            self.step("Switch failed: {}".format(e), logging.ERROR)
            self.job.update(state="failed", phase="failed", finished=time.time())

    def _roll_back(self, old, new_name):
        """Undo a hand-over: drop the new station, bring the old one back with Aux mgt."""
        self.job["phase"] = "rolling back"
        if self.station(new_name):
            self.delete_station(new_name)       # clears Aux mgt and admins it down first
            self.step("Deleted the new station {}".format(new_name))
        if not old:
            return
        # Old station up first, without Aux mgt, so this box is back on the old network; then
        # the manager (reachable there again) gets the change before Aux mgt is turned on here.
        try:
            api_cli("set_port", {"shelf": 1, "resource": self.resource, "port": old["name"],
                                 "current_flags": 0, "interest": INTEREST_IFDOWN | INTEREST_AUX_MGT})
        except HTTP_ERRORS:
            pass
        if wait_until(lambda: (self.station(old["name"]) or {}).get("ip"), 120, interval=5, what="old ip"):
            self.step("Old station {} has IP {} again".format(old["eid"], self.station(old["name"])["ip"]))
        else:
            self.step("Old station {} has no IP yet; the boot check will keep retrying".format(old["eid"]),
                      logging.WARNING)
        sent = self.manager_cli("rm_vlan", {"shelf": 1, "resource": self.resource, "port": new_name}, wait=60)
        flags = AUX_MGT_FLAG | AUX_MGT_LITE_FLAG
        sent = self.manager_cli("set_port", {"shelf": 1, "resource": self.resource, "port": old["name"],
                                             "current_flags": flags,
                                             "interest": INTEREST_IFDOWN | INTEREST_AUX_MGT}, wait=10) and sent
        if not sent:
            self.mark_unsynced(old["name"])
            self.mark_unsynced(new_name)
            self.step("The manager was not reachable to record the roll-back; it is sent after the reconnect",
                      logging.WARNING)
        api_cli("set_port", {"shelf": 1, "resource": self.resource, "port": old["name"],
                             "current_flags": flags, "interest": INTEREST_IFDOWN | INTEREST_AUX_MGT})
        self.step("Old station {} back up with Aux mgt".format(old["eid"]))
        if wait_until(lambda: bool(manager_links()), 120, interval=5, what="manager link"):
            self.step("Manager {} reached again".format(manager_links()[0]["manager"]))
            self.resync_manager()

    def _recover_old(self, old):
        """If the old station lost its connection (e.g. the radio changed channel), bounce it."""
        if not old:
            return
        s = self.station(old["name"])
        if s and s["ip"]:
            return
        self.step("Old station {} lost its IP; bringing it back up".format(old["eid"]), logging.WARNING)
        self.port_cmd("set_port", {"shelf": 1, "resource": self.resource, "port": old["name"],
                                   "current_flags": 0, "interest": INTEREST_IFDOWN})
        wait_until(lambda: (self.station(old["name"]) or {}).get("ip"), 90, interval=5, what="old ip")

    def start_job(self, kind, target, request):
        if not self.lock.acquire(blocking=False):
            return None
        self.job = self.new_job(kind, request)

        def runner():
            try:
                target(request)
            finally:
                self.lock.release()
        threading.Thread(target=runner, daemon=True).start()
        return self.job

    # ----------------------------------------------------------- status

    def public_config(self):
        """The default and fallback networks, without their passwords."""
        return {key: {k: v for k, v in (self.config.get(key) or {}).items() if k != "password"} or None
                for key in ("default_station", "fallback_station")}

    def status(self):
        cv = read_config_values()
        out = {
            "service": SERVICE_NAME,
            "version": VERSION,
            "hostname": socket.gethostname(),
            "boot": self.boot,
            "lanforge": {"btserver": self.btserver_up(), "api": False},
            "lfconfig": {"realm": cv.get("realm"), "resource": cv.get("first_client"), "mode": cv.get("mode"),
                         "bind_mgt": cv.get("bind_mgt"), "connect_mgr": cv.get("connect_mgr"),
                         "mgt_dev": cv.get("mgt_dev")},
            "vrf_isolate": os.path.exists(os.path.join(LF_HOME, "LF_VRF_ISOLATE")),
            "config": self.public_config(),
            "resource": self.resource,
            "stations": [],
            "mgmt_station": None,
            "radios": {},
            "job": self.job_summary(),
            "manager_links": manager_links(),
        }
        if self.resource is not None and self.api_up():
            out["lanforge"]["api"] = True
            stations = self.stations()
            out["stations"] = stations
            out["mgmt_station"] = self.mgmt_station(stations)
            out["radios"] = self.radios()
        return out

    def job_summary(self):
        return json.loads(json.dumps(self.job)) if self.job else None


# --------------------------------------------------------------------------- HTTP API

def make_handler(agent):
    class Handler(BaseHTTPRequestHandler):
        server_version = "{}/{}".format(SERVICE_NAME, VERSION)

        def log_message(self, fmt, *args):
            log.debug("http %s - %s", self.address_string(), fmt % args)

        def send_json(self, code, body):
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()

        def do_GET(self):
            if self.path.startswith("/api/status"):
                self.send_json(200, agent.status())
            elif self.path.startswith("/api/job"):
                self.send_json(200, agent.job_summary() or {})
            else:
                self.send_json(404, {"error": "not found"})

        def read_body(self):
            length = int(self.headers.get("Content-Length") or 0)
            return json.loads(self.rfile.read(length) or b"{}")

        def do_POST(self):
            try:
                body = self.read_body()
            except ValueError:
                return self.send_json(400, {"error": "invalid JSON"})

            if self.path.startswith("/api/switch"):
                missing = [k for k in ("ssid", "radio") if not body.get(k)]
                if missing:
                    return self.send_json(400, {"error": "missing: " + ", ".join(missing)})
                if agent.boot["state"] != "ready":
                    return self.send_json(409, {"error": "agent not ready: " + agent.boot["state"]})
                job = agent.start_job("switch", agent.switch, body)
            elif self.path.startswith("/api/realm"):
                return self.send_json(410, {"error": "lf-auxmgt {} does not change realm or resource ID: "
                                                     "cluster from the UI instead".format(VERSION)})
            elif self.path.startswith("/api/reapply"):
                job = agent.start_job("boot", agent.boot_once, {})
            elif self.path.startswith("/api/default"):
                ssid = str(body.get("ssid") or "").strip()
                security = str(body.get("security") or "wpa2").lower()
                if not ssid or len(ssid) > 32:
                    return self.send_json(400, {"error": "SSID must be 1-32 characters"})
                if security not in ADD_STA_SECURITY:
                    return self.send_json(400, {"error": "security must be one of " + ", ".join(sorted(ADD_STA_SECURITY))})
                password = str(body.get("password") or "")
                if security != "open" and not 8 <= len(password) <= 63:
                    return self.send_json(400, {"error": "a {} password must be 8-63 characters".format(security)})
                agent.set_default_network({"ssid": ssid, "password": password, "security": security,
                                           "radio": str(body.get("radio") or "auto"),
                                           "bssid": body.get("bssid") or None, "name": body.get("name") or ssid},
                                          keep_fallback=bool(body.get("keep_fallback", True)))
                agent.step("Default network set to {} ({}) from the UI".format(ssid, security))
                return self.send_json(200, {"config": agent.public_config()})
            else:
                return self.send_json(404, {"error": "not found"})
            if job is None:
                return self.send_json(409, {"error": "another job is running", "job": agent.job_summary()})
            self.send_json(202, {"job": job})
    return Handler


def main():
    parser = argparse.ArgumentParser(description="lf-auxmgt agent for resource LANforge systems")
    parser.add_argument("--config", default="/etc/lf-auxmgt.conf")
    parser.add_argument("--no-boot", action="store_true", help="serve the API only, skip the boot sequence")
    parser.add_argument("--log-level", default="INFO")
    args = parser.parse_args()

    logging.basicConfig(level=args.log_level.upper(), format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("urllib3").setLevel(logging.WARNING)
    config = load_config(args.config)
    agent = Agent(config, args.config)

    if not args.no_boot:
        threading.Thread(target=agent.boot_sequence, daemon=True).start()
    else:
        agent.set_boot("ready", "skipped", "--no-boot")
        try:
            agent.resource = agent.local_resource()
        except Exception:
            pass

    server = ThreadingHTTPServer(("0.0.0.0", int(config["api_port"])), make_handler(agent))
    log.info("%s %s listening on port %s", SERVICE_NAME, VERSION, config["api_port"])
    server.serve_forever()


if __name__ == "__main__":
    main()
