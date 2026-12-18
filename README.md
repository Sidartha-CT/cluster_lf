# cluster_lf

Finds every LANforge on the network, clusters them into a manager from one web page,
and keeps each one reachable through an **Aux mgt** Wi-Fi station, so no eth0 is needed.

On any LANforge, it's a clone and one command:

```bash
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf

./setup.sh agent      # every LANforge that should keep an Aux mgt station
./setup.sh ui         # one box on the network, for the web page
```

Run it as root (`ssh root@<lanforge-ip>`, password `lanforge`).

`setup.sh` **checks everything first**. Each check is logged as `[  OK   ]`, `[WARNING]` or `[MISSING]`.
If anything is missing, it lists every problem and stops, without changing anything.
Fix the problems and run the same command again.
Everything is also written to `/var/log/cluster_lf-setup.log`.

| LANforge | Command | Installs |
|---|---|---|
| **Any LANforge** that should stay reachable over Wi-Fi | `./setup.sh agent ...` | service `lf-auxmgt` (agent API on port 8095) |
| **One box** on the network (usually a manager) | `./setup.sh ui` | service `lf-auxmgt-ui` (web page on port 5190) |
| any | `./setup.sh status` | nothing; shows what's installed and the agent's state |
| any | `./setup.sh remove agent\|ui` | nothing; removes it again |

```
cluster_lf/
├── setup.sh                 the only script to run
├── agent/                   the agent and its systemd unit
├── lf-scripts/              create_station.py / station_profile.py with Aux mgt options, for
│                            command-line use in lanforge-scripts (the agent does not need them)
└── ui/                      the web page (backend + built frontend) and its systemd unit
```

---

## The agent: `./setup.sh agent`

```bash
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf
./setup.sh agent
```

The agent does one thing: at every boot it makes sure this LANforge has one Wi-Fi station with
**Aux mgt** and **Aux mgt lite** on the management network. It works in any realm, with any resource ID,
in any setup mode, joined or not. **It never changes realm, resource ID, setup mode or `connect_mgr`:**
that is what **Cluster** and **Set type** on the page are for.

The management network defaults to Candela-Office (WPA2, with its password built in). For another network, add
`--ssid '<ssid>' --password '<password>' --security wpa2|wpa3|wpa|open`.

### What it checks

Anything missing is logged as `[MISSING]`.

- **Running as root**, with `python3` 3.7 or newer (standard library only), systemd and the `lanforge` user
- **This repo is complete:** `agent/` files
- **LANforge:**
  - `/home/lanforge/serverctl.bash`
  - `config.values`
  - a `LANforgeGUI_*` folder (for the 8080 JSON API)
  - Wi-Fi radios
  - `ss`
- **Your values:**
  - security is wpa2, wpa3, wpa or open
  - a Wi-Fi password for a secured network (Candela-Office's is the default)
- **LANforge config:** realm, resource ID and setup mode are logged, and left as they are

### What it does after all checks pass

1. Installs the agent to `/opt/lf-auxmgt` and writes `/etc/lf-auxmgt.conf` (mode 600).
2. Enables and starts the `lf-auxmgt` service, and checks that it stays running. From then on it runs on every boot.

The agent's first pass takes one to three minutes. Follow it with `journalctl -u lf-auxmgt -f`, or `./setup.sh status`.
Its card on the page then shows the Aux mgt station. To unplug eth0, cluster the box with **Dial the manager** ticked first (see *Running without eth0*).

### Options

| Option | Default |
|---|---|
| `--password P` | Candela-Office's password; saved in `/etc/lf-auxmgt.conf` (root only) |
| `--ssid S` / `--security wpa2\|wpa3\|wpa\|open` | `Candela-Office` / `wpa2` |
| `--radio NAME` | `auto`: try the box's usable radios, best first, until one connects |
| `--port N` | `8095`; the UI expects 8095 |
| `--force` | start from the defaults instead of the existing `/etc/lf-auxmgt.conf` |

Running it again keeps the existing config and changes only the options you pass. To update:
`git pull && ./setup.sh agent`. The old `--realm`, `--resource`, `--make-resource` and `--manager` options are gone;
`setup.sh` stops with a message if they are given.

---

## The page: `./setup.sh ui`

```bash
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf
./setup.sh ui
```

### What it checks and does

- **Checks:**
  - running as root, with `python3`, `requests`, systemd and the `lanforge` user
  - the backend, the built page and the agent files are in the repo
  - port 5190 is free
  - `[WARNING]` only: python3 `paramiko` or `sshpass` is present. **Cluster**, **Set type** and **Install lf-auxmgt** need one of them, for SSH logins with a password.
- **Installs** into `/home/lanforge/lf-auxmgt-ui`, including a copy of the agent files (`agent-bundle/`) for installing from the page. Then it enables and starts `lf-auxmgt-ui`.
- **Waits** until the page answers, then logs the addresses to open: `http://<this box's IP>:5190` and `http://localhost:5190`.

### Using the page

LANforges are grouped by cluster: each manager with its resources under a **Realm N · manager** heading,
then **Not clustered** (stand-alone LANforges and resources with no manager found). The coloured bar is the realm.

Each card shows its name, type (`Both`, `Manager`, `Resource`), ID and realm, a status (Online, Unreachable,
Offline, or what a task is doing on it now; click the status for its log), its IP, and the agent's Wi-Fi station
(SSID, AUX/LITE) or "No lf-auxmgt agent".

At the top: **Allowed / All** (Allowed = the LANforges picked in **Settings → Allowed LANforges**: tick them from the scan, or add an IP or hostname by hand for one the scan can't see), **All · Not clustered · With agent · Problems**,
an **Offline** switch, and search in the title bar (name, IP, SSID, `realm 62`).

**Two ways to act:**
- **⋯ on a card:** Move to network, Boot network, Cluster, Set type, the agent (Install, Start, Restart, Stop,
  Uninstall), Show last log, Open its web API.
- **Select cards** (click them, or **Select all** on a group), then the bar at the bottom: **Cluster**,
  **Move to network**, **More ▾** (Set type, agent actions).

| Action | What happens |
|---|---|
| **Cluster** | Pick a manager (its realm is used). Each LANforge becomes a **resource** of it: `mode resource`, the manager's **realm**, and a resource **ID** (its own if free, else the lowest free one). **Advanced** shows the IDs and **Dial the manager** (`connect_mgr = <manager IP>`, on by default). |
| **Set type** | `Both`, `Resource` or `Manager`, with a **realm**. **Advanced**: a resource **ID** per box and, for a resource, a **manager IP** to dial. |
| **Move to network** | Move the Aux mgt station to a saved network (needs a ready agent). The best radio is picked; **Advanced** lets you choose. |
| **Boot network** | The network the agent uses at boot, and its fallback. |
| **Agent** | Install (optionally on a saved network), Start, Restart, Stop, Uninstall. |

**Activity** (title bar) lists everything started from the page, with each LANforge's progress; click a row for its log.

**Cluster** and **Set type** log in to each LANforge over SSH (`root` / `lanforge` by default; change it in **Settings**, kept in your browser)
and run lfconfig there, then LANforge restarts on that box (see *How it works*). They refuse:
- a manager that still has LANforges joined to it (move those first);
- realm 255 as a cluster (it never clusters), and two managers in one realm;
- an ID that the manager already uses, or the same ID twice;
- LANforges that are offline, unreachable from the UI host, busy with another task, or not in the allow-list.

**Clustering LANforges that are on another network:** a resource must be able to reach its manager (TCP port 4002).
If it can't, Cluster stops before changing anything and says so. Move its Aux mgt station first with
**Network** to a network that reaches the manager, then cluster it. A box with the agent and **Dial the manager**
ticked is let through with a warning, because the agent routes the manager out of its station once `connect_mgr` is set.

**Finding LANforges.** The UI uses LANforge's own UDP discovery on port 4002, broadcast on its own networks,
with the *discover resources too* flag: managers **and resources of every realm** answer, joined or not, each with its
realm, resource ID, hostname, version and whether a manager is attached. Every manager's resource list (port 8080)
is read as well, so resources behind access points that drop broadcasts still show up. For a joined resource whose
listed IP doesn't answer (eth0 unplugged), the UI tries its station IPs from the manager's port list.
Broadcasts don't cross routers, so for LANforges elsewhere open **Settings**:
- **Managers on other networks:** read directly over HTTP (port 8080) on every scan.
- **Extra subnets to scan** (for example `192.168.60.0/24`, at most `/20`): the discovery packet is sent to every address in them. Direct packets cross routers.

**Allowed LANforges** (Settings): only these can be clustered, changed, moved or installed on from the page.
Tick them in the list of scanned LANforges (stored by hostname, so a new DHCP address doesn't matter), or add an IP or
hostname by hand for one the scan can't see. A LANforge counts as allowed if its hostname or any of its addresses is in the list.
Every other LANforge is shown as **View only**: it can't be selected, its **⋯** menu has no actions, and the UI server
refuses requests for it too. **Empty means none**: until you pick some, every LANforge is view only.

These lists are saved on the UI server, so everyone using the page sees them.

**Saved data:** networks and settings are stored in `/home/lanforge/lf-auxmgt-ui/backend/data/` and kept across updates. The built page (`ui/frontend/dist`) is in the repo, so the box doesn't need Node.js.

To update: `git pull && ./setup.sh ui`.

---

## Status and removal

```bash
./setup.sh status                       # services installed/enabled/running, and the agent's state and station
./setup.sh remove agent                 # also restores lanforge-scripts files patched by agents before 0.6.1
./setup.sh remove ui                    # keeps the saved networks
./setup.sh remove ui --purge            # also deletes the saved networks
```

---

## How it works

### Agent, at every boot

1. Waits for LANforge (port 4001), and starts it with `serverctl.bash` if needed.
2. Waits for the JSON API (port 8080), and starts the GUI headless if nothing answers. It never starts a
   second GUI, and stops with a clear error if another program (e.g. Jenkins) holds port 8080.
3. Finishes a network switch that a reboot interrupted (see below).
4. Keeps the existing Aux mgt station if it has an IP. Otherwise:
   - a station that is already up with an IP on the default or the fallback network (also one set up by hand) gets Aux mgt + Aux mgt lite;
   - else it creates a station with Aux mgt + Aux mgt lite itself, through the LANforge JSON API (`add_sta`, `set_port`:
     DHCP, Aux mgt + lite, admin up), first on the default network, then on the fallback network.
     Radio `auto` tries 5 GHz radios first, then 2.4, then 6 GHz (WPA3 only); a radio that already has an up station on
     another network is skipped, and each try gives up after 90 seconds without an IP (`ip_timeout`).
5. If lfconfig's `connect_mgr` is set and eth0 has no link, routes the manager out of the Aux mgt station (see *Running without eth0*).

It retries every 60 seconds until all of this succeeds. After that it checks every minute:
if the manager's copy of the management station has lost Aux mgt it sends it again, and if no station has Aux mgt
(or the management station has no IP for 5 minutes) it runs these steps again.

**Default and fallback network.** After a confirmed Move to network, the network moved to becomes the default
network in `/etc/lf-auxmgt.conf` and the previous default becomes the fallback. Both can also be set by hand from the
card (**⋯ → Boot network**) or with `./setup.sh agent --ssid ...`.

### Keeping the manager's copy in step

A manager keeps its own copy of every resource's ports, and when a resource reconnects (after a reboot, or after a network switch) it pushes that copy back to the resource.
Changes made only on the resource would be undone at that moment, including Aux mgt.

So the agent sends every station change (create, Aux mgt on/off, up/down, delete) to the **manager's** API first (`http://<manager>:8080`).
The manager updates its copy and forwards the change to the resource.
When no manager can be reached (during a switch, or after a rollback), the agent makes the change locally, notes the station in `/var/lib/lf-auxmgt/unsynced.json`,
and sends its current settings to the manager as soon as the link is back.
Leftover stations the agent made itself are removed on both sides. A station counts as the agent's only when both its name and its network match
what the agent made, so stations set up by hand are never deleted, even when they are called `sta0000` or `sta0100`.

### Moving to another network (from the UI)

The UI sends one request to the agent (`POST :8095/api/switch`). The agent does the rest locally, against its own LANforge:

1. Create the new station on the chosen radio, without Aux mgt, and wait for its IP. If it gets none, the new station is deleted and nothing else changes.
2. **Hand over:** record Aux mgt for the new station at the manager, turn Aux mgt off on the old station and set it admin down (it is kept), then turn Aux mgt + lite on for the new one.
   Only one admin-up Aux mgt port is allowed per resource, so the manager link drops briefly here.
3. Wait up to 10 minutes for the box to reconnect to a manager without using the old station. That's the time to move the manager onto the new network too.
4. **Reconnected:** bring the manager's copy up to date and delete the old station. **Not reconnected:** delete the new station and bring the old one back with Aux mgt. The box rejoins on the old network, and the manager's copy is corrected then.

The pending switch is saved in `/var/lib/lf-auxmgt`, so a reboot during step 3 still finishes or rolls back.

### Running without eth0

The manager normally finds a resource by broadcast discovery. Access points often don't pass the manager's
broadcasts to a Wi-Fi station, so after a reboot without eth0 the box would never be found. Two things fix that:

1. **`connect_mgr`** (lfconfig, the same as *Manager IP* in Configure LANforge): btserver connects to the manager
   itself, about once a second until it is linked. **Cluster** sets it when **Dial the manager** is ticked;
   **Set type** → Resource sets it when you give a manager IP.
2. **A route to the manager through the Aux mgt station.** LANforge puts each station in its own VRF, so with eth0
   unplugged the main routing table still sends the manager's IP to the dead eth0. Once the station has an IP the
   agent adds `<manager>/32 dev staNNNN` (via the station's gateway if the manager is on another subnet). It does nothing while eth0 has a link,
   and the 60 s watchdog puts the route back if it goes missing.

Tested on 204.24 (resource 1.7 of 206.99, eth0 unplugged): about 2¼ minutes after power-on it was linked again
over the station. In the manager the resource's IP stays the old eth0 address.

### Cluster and Set type (from the UI)

Realm, resource ID, setup mode and `connect_mgr` are lfconfig start-up settings: LANforge has no REST or CLI command
for them. So the UI server logs in to each LANforge over SSH and:

1. Reads `/home/lanforge/config.values`. If everything is already as asked, it stops there ("Already set"), with no restart.
2. Cluster only: checks that the box reaches the manager's port 4002 (see *Clustering LANforges that are on another network*).
3. Starts **one detached script** on the box: `lfconfig` with the new settings and `config`, then `serverctl.bash start`.
   It runs detached because restarting LANforge restarts its Wi-Fi stations, so without eth0 the SSH session
   (over the Aux mgt station) can drop half-way. The output goes to `/tmp/cluster_lf-apply.log` on the box.
4. Polls that log every 5 seconds for up to 4 minutes, logging in again if the link dropped, until LANforge runs again,
   then checks that `config.values` has the new values.
5. Cluster only: waits up to 5 minutes for the box to be live on the manager as `1.<ID>`.

There is no automatic rollback: if a box doesn't join, it keeps the new settings and the log says why.
Use **Set type** to put it back.

## Changing the UI

```bash
cd ui/frontend
npm ci
npm run dev        # dev server on :5191; proxies /api to the backend on :5190
npm run build      # rebuild dist/, then commit it
```

## Notes

- The agent API on port 8095 has no login. Anyone who can reach it can start a network switch, so only use it on a lab network.
- The page itself has no login either, and Cluster / Set type use the SSH password you give. Use the allow-list on a shared network.
- Tested on 204.24, with eth0 plugged in and with it unplugged: after a reboot the Aux mgt station came back on its own,
  the same on the resource and in the manager's copy, and the box joined the manager again.
- Without eth0 the manager still lists the resource under its old eth0 IP. The page then uses the station IP it gets
  from the discovery answer or from the manager's port list.
