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
`journalctl -u lf-auxmgt -f`, or `./setup.sh status`. The box then shows as **Ready** in the UI, and eth0 can be unplugged.

### Options

| Option | Default |
|---|---|
| `--realm N` / `--resource N` | leave as configured on the box |
| `--password P` | Candela-Office's password; saved in `/etc/lf-auxmgt.conf` (root only) |
| `--ssid S` / `--security wpa2\|wpa3\|wpa\|open` | `Candela-Office` / `wpa2` |
| `--radio NAME` | `auto`: try the box's usable radios, best first, until one connects |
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
  - the backend and the built page are in the repo
  - port 5190 is free
- **Installs** into `/home/lanforge/lf-auxmgt-ui`, then enables and starts `lf-auxmgt-ui`.
- **Waits** until the page answers, then logs the addresses to open: `http://<this box's IP>:5190` and `http://localhost:5190`.

### Using the page

- The built page (`ui/frontend/dist`) is in the repo, so the box doesn't need Node.js.
- **Finding LANforges:** the UI finds managers with LANforge's own UDP discovery on port 4002. Broadcasts don't cross routers, so it sees the managers in its own network. Use **Add by IP** for others.
- **Networks:** networks you add in the page are stored in `/home/lanforge/lf-auxmgt-ui/backend/data/`. They're kept across updates.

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
3. If `realm`/`resource` in `/etc/lf-auxmgt.conf` differ from `/home/lanforge/config.values`, runs lfconfig and restarts LANforge.
   It only does this in **resource** mode.
4. Finishes a network switch that a reboot interrupted (see below).
5. Keeps the existing Aux mgt station if it has an IP. Otherwise it creates `sta0000` on the default network with Aux mgt + Aux mgt lite.

It retries every 60 seconds until all of this succeeds.

### Moving to another network (from the UI)

The UI sends one request to the agent (`POST :8095/api/switch`). The agent does the rest locally, against its own LANforge:

1. Create the new station on the chosen radio, without Aux mgt, and wait for its IP. If it gets none, the new station is deleted and nothing else changes.
2. **Hand over:** turn Aux mgt off on the old station and set it admin down (it is kept), then turn Aux mgt + lite on for the new one.
   Only one admin-up Aux mgt port is allowed per resource, so the manager link drops briefly here.
3. Wait up to 10 minutes for the box to reconnect to a manager without using the old station. That's the time to move the manager onto the new network too.
4. **Reconnected:** delete the old station. **Not reconnected:** delete the new station and bring the old one back with Aux mgt. The box rejoins on the old network.

The pending switch is saved in `/var/lib/lf-auxmgt`, so a reboot during step 3 still finishes or rolls back.

## Changing the UI

```bash
cd ui/frontend
npm ci
npm run dev        # dev server on :5191; proxies /api to the backend on :5190
npm run build      # rebuild dist/, then commit it
```

## Notes

- The agent API on port 8095 has no login. Anyone who can reach it can start a switch, so only use it on a lab network.
- The manager's stored copy of a resource's ports isn't updated when the agent changes stations locally. When a resource reconnects, the manager may push old settings back. This still needs to be tested.
