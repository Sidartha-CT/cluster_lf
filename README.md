# cluster_lf

Keeps every resource LANforge in a cluster reachable through an **Aux mgt** Wi-Fi
station (no eth0 needed), and moves those stations to another network from one web page.

On any LANforge, it's a clone and one command:

```bash
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf

./setup.sh agent --realm 62 --resource <id>      # resource LANforge
./setup.sh ui                                    # manager LANforge
```

Run it as root (`ssh root@<lanforge-ip>`, password `lanforge`).

`setup.sh` **checks everything first**. Each check is logged as `[  OK   ]`, `[WARNING]` or `[MISSING]`.
If anything is missing, it lists every problem and stops, without changing anything.
Fix the problems and run the same command again.
Everything is also written to `/var/log/cluster_lf-setup.log`.

| LANforge | Command | Installs |
|---|---|---|
| **Resource** (every one in the cluster) | `./setup.sh agent ...` | service `lf-auxmgt` (agent API on port 8095) |
| **Manager** (one per cluster) | `./setup.sh ui` | service `lf-auxmgt-ui` (web page on port 5190) |
| any | `./setup.sh status` | nothing; shows what's installed and the agent's state |
| any | `./setup.sh remove agent\|ui` | nothing; removes it again |

```
cluster_lf/
├── setup.sh                 the only script to run
├── agent/                   the agent and its systemd unit
├── lf-scripts/              copied into the resource's lanforge-scripts by ./setup.sh agent
│   ├── create_station.py      -> lanforge-scripts/py-scripts/create_station.py
│   └── station_profile.py     -> lanforge-scripts/py-json/station_profile.py
└── ui/                      the web page (backend + built frontend) and its systemd unit
```

---

## Resource LANforge: `./setup.sh agent`

```bash
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf
./setup.sh agent --realm 62 --resource 7
```

The management network defaults to Candela-Office (WPA2, with its password built in). For another network, add
`--ssid '<ssid>' --password '<password>' --security wpa2|wpa3|wpa|open`.

### What it checks

Anything missing is logged as `[MISSING]`.

- **Running as root**, with `python3`, the python `requests` module, systemd and the `lanforge` user
- **This repo is complete:** `lf-scripts/` and `agent/` files
- **LANforge:**
  - `/home/lanforge/serverctl.bash`
  - `config.values`
  - a `LANforgeGUI_*` folder (for the 8080 JSON API)
  - Wi-Fi radios
  - `ss`
- **`lanforge-scripts`:** `/home/lanforge/lanforge-scripts`, or else `git` plus access to GitHub to clone it
- **Your values:**
  - realm from 1 to 255, resource from 1 to 511
  - security is wpa2, wpa3, wpa or open
  - a Wi-Fi password for a secured network (Candela-Office's is the default)
- **Setup Mode** (`[WARNING]` only): a box in `both` or `manager` mode is told that the agent won't change its realm/resource

### What it does after all checks pass

1. If `/home/lanforge/lanforge-scripts` is missing, clones `https://github.com/greearb/lanforge-scripts.git` there.
2. Copies `lf-scripts/create_station.py` to `lanforge-scripts/py-scripts/` and `lf-scripts/station_profile.py`
   to `lanforge-scripts/py-json/`.
   - The originals are saved once, as `<file>.orig-cluster_lf`.
   - It then checks that `create_station.py` runs. If it doesn't, it puts the originals back and stops.
3. Installs the agent to `/opt/lf-auxmgt` and writes `/etc/lf-auxmgt.conf` (mode 600).
4. Enables and starts the `lf-auxmgt` service, and checks that it stays running. From then on it runs on every boot.

The agent's first pass takes one to three minutes; a realm/resource change restarts LANforge. Follow it with
`journalctl -u lf-auxmgt -f`, or `./setup.sh status`. The box then shows as **Ready** in the UI. To unplug eth0, install with `--manager <manager IP>` first.

### Options

| Option | Default |
|---|---|
| `--realm N` / `--resource N` | leave as configured on the box |
| `--make-resource` | off. Allows turning a stand-alone (`both` mode) LANforge into a resource of `--realm`. Refused if anything is joined to it; back to `both` if no manager of that realm answers in 5 minutes |
| `--password P` | Candela-Office's password; saved in `/etc/lf-auxmgt.conf` (root only) |
| `--ssid S` / `--security wpa2\|wpa3\|wpa\|open` | `Candela-Office` / `wpa2` |
| `--radio NAME` | `auto`: try the box's usable radios, best first, until one connects |
| `--manager IP` | keep the box's lfconfig `connect_mgr`. Sets `connect_mgr` so this LANforge dials the manager itself; needed for running without eth0 (see below). `none` clears it |
| `--lanforge-scripts DIR` | `/home/lanforge/lanforge-scripts` |
| `--port N` | `8095`; the UI expects 8095 |
| `--force` | start from the defaults instead of the existing `/etc/lf-auxmgt.conf` |

Running it again keeps the existing config and changes only the options you pass. To update:
`git pull && ./setup.sh agent`.

---

## Manager LANforge: `./setup.sh ui`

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
  - `[WARNING]` only: python3 `paramiko` or `sshpass` is present. The page's **Install lf-auxmgt** needs one of them, for SSH logins with a password.
- **Installs** into `/home/lanforge/lf-auxmgt-ui`, including a copy of the agent files (`agent-bundle/`) for installing from the page. Then it enables and starts `lf-auxmgt-ui`.
- **Waits** until the page answers, then logs the addresses to open: `http://<this box's IP>:5190` and `http://localhost:5190`.

### Using the page

The page shows every manager as a highlighted header, with its resource LANforges as cards underneath.
**Stand-alone LANforges** (a manager in `both` mode with nothing joined) get a card of their own in an orange section.
Each card shows the box's setup mode (`resource` / `both`): read from `config.values` when lf-auxmgt runs there, inferred from the scan otherwise (dashed).

The filters: **Clusters**, **Stand-alone**, **With lf-auxmgt**, **All**.

**Click cards to select them.** The bar at the bottom then offers what fits the selection:

| Card | What you can do |
|---|---|
| **Ready** (lf-auxmgt running) | **Move to network**: pick a saved network; the radio is chosen per LANforge.<br>**Join realm**: move it to another manager's realm, with a new resource ID |
| **No lf-auxmgt** | **Install lf-auxmgt**: see below |
| **Unreachable** | nothing: the UI host has no route to that LANforge's IP (it is not the same as "no lf-auxmgt") |
| **Offline** | nothing: the manager lists it, but it is not connected |
| **Its own manager** | nothing: a stand-alone box with phones or other devices joined to it is a working manager |
| *Not in the allow-list* | nothing: see **Allowed LANforges** below |

**Join realm from the page:**
- Select Ready cards, press **Join realm…** and pick the manager to join. Its realm is used.
- Each LANforge gets a resource ID: its current one if that's free in the new realm, else the lowest free one.
  IDs already used there (phones and offline boxes included) or typed twice are refused.
- Each agent saves the new realm and ID, runs lfconfig, restarts LANforge and creates its management station again.
  If the new manager doesn't see it within the time you pick (5 minutes by default), it goes back to its old realm and ID by itself.
- A resource finds its manager by broadcast, so it must be on **the same network** as the manager it joins.
  Join the realm first, then use **Move to network** if they should both move to another network.
- A stand-alone (`both` mode) box can join too: tick **Turn … into resources**. The agent switches it to `resource` mode,
  but refuses if anything is joined to it, and puts `both` mode back if the new manager isn't reached in time.

**Install lf-auxmgt from the page:**
- Select cards (any managers, stand-alone ones too), press **Install lf-auxmgt**, and enter the SSH login (`root` / `lanforge` by default).
  You can also pick the management network (default Candela-Office) and a **realm**:
  - **Keep as is:** resources stay in their cluster with their ID; stand-alone boxes stay stand-alone.
  - **Join realm N:** pick a manager and a resource ID per box (free IDs are suggested). Stand-alone boxes are turned into resources (`--make-resource`).
    If no manager of that realm answers within 5 minutes after the install, the box goes back to its old realm, ID and mode.
- For each LANforge, the UI host:
  - logs in over SSH;
  - copies `setup.sh`, `agent/` and `lf-scripts/` to `~/cluster_lf`;
  - runs `setup.sh agent` with the chosen `--realm`, `--resource` (and `--make-resource`).

  So it does the same checks as installing by hand, and **View log** on the card shows every `[OK]`/`[MISSING]` line.
- A login as `lanforge` uses `sudo`.
- The SSH host key isn't checked, which is fine on a lab network.
- Refused: a cluster's manager, a stand-alone box with devices joined to it, offline LANforges and non-LANforge devices.

**Finding LANforges.** The UI finds managers with LANforge's own UDP discovery on port 4002, broadcast on its own networks. Broadcasts don't cross routers, so for LANforges elsewhere open **Settings**:
- **Managers on other networks:** read directly over HTTP (port 8080) on every scan.
- **Extra subnets to scan** (for example `192.168.60.0/24`, at most `/20`): the discovery packet is sent to every address in them. Direct packets cross routers.

**Allowed LANforges** (Settings): when this list has entries, only those IPs can be installed on, moved or have their realm changed from the page.
Every other LANforge is shown but can't be selected, and the UI server refuses requests for them too. Empty means all of them.
Useful on a shared network, for example only `192.168.204.24`.

These lists are saved on the UI server, so everyone using the page sees them.

**Saved data:** networks and settings are stored in `/home/lanforge/lf-auxmgt-ui/backend/data/` and kept across updates. The built page (`ui/frontend/dist`) is in the repo, so the box doesn't need Node.js.

To update: `git pull && ./setup.sh ui`.

---

## Status and removal

```bash
./setup.sh status                       # services installed/enabled/running, and the agent's state and station
./setup.sh remove agent                 # also restores the original lanforge-scripts files
./setup.sh remove agent --keep-scripts  # leaves lf-scripts' copies in lanforge-scripts
./setup.sh remove ui                    # keeps the saved networks
./setup.sh remove ui --purge            # also deletes the saved networks
```

---

## How it works

### Agent, at every boot

1. Waits for LANforge (port 4001), and starts it with `serverctl.bash` if needed.
2. Waits for the JSON API (port 8080), and starts the GUI headless if nothing answers.
3. If `realm`/`resource` (and `mode`) in `/etc/lf-auxmgt.conf` differ from `/home/lanforge/config.values`, runs lfconfig and restarts LANforge.
   It only does this in **resource** mode, or when `--make-resource` allowed turning a stand-alone box with nothing joined into a resource.
   The old values are saved first: if no manager of the new realm is reached within 5 minutes, they are put back.
4. Finishes a network switch that a reboot interrupted (see below).
5. Finishes a realm change that a reboot interrupted (see below).
6. Keeps the existing Aux mgt station if it has an IP. Otherwise:
   - a station that is already up with an IP on the last or the default network (also one set up by hand) gets Aux mgt + Aux mgt lite;
   - else it creates a station with Aux mgt + Aux mgt lite, first on the last network it was moved to from the UI, then on the default network.
     A radio that already has an up station on another network is skipped, and each try gives up after 4 minutes (`station_timeout`).

It retries every 60 seconds until all of this succeeds. After that it checks every minute:
if the manager's copy of the management station has lost Aux mgt it sends it again, and if no station has Aux mgt
(or the management station has no IP for 5 minutes) it runs these steps again.

`./setup.sh agent --ssid ...` also forgets a different network saved by an earlier Move to network, so the new one is tried first.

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
   itself, about once a second until it is linked. Set it with `--manager <manager IP>`. If the box already has
   `connect_mgr` set, the agent uses that.
2. **A route to the manager through the Aux mgt station.** LANforge puts each station in its own VRF, so with eth0
   unplugged the main routing table still sends the manager's IP to the dead eth0. Once the station has an IP the
   agent adds `<manager>/32 dev staNNNN` (via the station's gateway if the manager is on another subnet). It does nothing while eth0 has a link,
   and the 60 s watchdog puts the route back if it goes missing.

Tested on 204.24 (resource 1.7 of 206.99, eth0 unplugged): about 2¼ minutes after power-on it was linked again
over the station. In the manager the resource's IP stays the old eth0 address.

### Joining another realm (from the UI)

The UI sends `POST :8095/api/realm` with the new realm and resource ID. The agent:

1. Checks the box is in **resource** mode, and saves the change as pending in `/var/lib/lf-auxmgt`.
2. Writes the realm and ID to `/etc/lf-auxmgt.conf`, runs lfconfig and restarts LANforge.
3. Creates the management station again: a new resource ID has no ports.
4. Waits for a manager link (5 minutes by default).
   **Linked:** done. **Not linked, or a step failed:** puts back the old realm and ID the same way, and waits up to 3 minutes for the old manager.

A reboot during step 4 still finishes or rolls back.

## Changing the UI

```bash
cd ui/frontend
npm ci
npm run dev        # dev server on :5191; proxies /api to the backend on :5190
npm run build      # rebuild dist/, then commit it
```

## Notes

- The agent API on port 8095 has no login. Anyone who can reach it can start a switch or a realm change, so only use it on a lab network.
- Tested on 204.24, with eth0 plugged in and with it unplugged: after a reboot the Aux mgt station came back on its own,
  the same on the resource and in the manager's copy, and the box joined the manager again.
- Without eth0 the manager still lists the resource under its old eth0 IP, so the UI card can show it as unreachable
  while it is joined.
