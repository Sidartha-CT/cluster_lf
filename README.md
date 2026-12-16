# cluster_lf

Keeps every resource LANforge in a cluster reachable through an **Aux mgt** Wi-Fi
station (no eth0 needed), and moves those stations to another network from one web page.

The same repository is cloned on both kinds of LANforge:

| LANforge | Folder used | What gets installed |
|---|---|---|
| **Resource** (every one in the cluster) | `agent/` + `lf-scripts/` | systemd service `lf-auxmgt` (agent API on port 8095) |
| **Manager** (one per cluster) | `ui/` | systemd service `lf-auxmgt-ui` (web page on port 5190) |

```
cluster_lf/
├── agent/                   resource LANforge: agent, install.sh, uninstall.sh, systemd unit
├── lf-scripts/              copied into the resource's lanforge-scripts by agent/install.sh
│   ├── create_station.py      -> lanforge-scripts/py-scripts/create_station.py
│   └── station_profile.py     -> lanforge-scripts/py-json/station_profile.py
└── ui/                      manager LANforge: backend, built web page, install.sh, uninstall.sh
```

---

## 1. Resource LANforge: clone and install the agent

Do this once on every resource LANforge.

### Before you start

- You can get a root shell on the box (`root` / `lanforge`), either at its desktop, or over SSH through eth0. A box cabled straight to your PC is at `192.168.1.101` by default.
- The box is in **resource** mode, not manager or both.
- You've picked a **free resource ID** in the cluster's realm.
- The default management network is in range (Candela-Office unless you give `--ssid`).
- The box can reach GitHub, to clone this repo and, if needed, `lanforge-scripts`. Without internet, copy the `cluster_lf` folder over instead (`scp -r`).

### Clone and install

```bash
ssh root@<resource-ip>                     # password: lanforge
cd /root
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf/agent
./install.sh --realm 62 --resource <id> --password '<Wi-Fi password>'
```

`install.sh` then:

1. Uses `/home/lanforge/lanforge-scripts`. If it has no `py-scripts/`, it clones
   `https://github.com/greearb/lanforge-scripts.git` there.
2. Copies the two files from `lf-scripts/` into it:
   - `create_station.py` to `lanforge-scripts/py-scripts/`
   - `station_profile.py` to `lanforge-scripts/py-json/`

   The originals are saved once, as `<file>.orig-cluster_lf`. It then checks that `create_station.py` runs.
   If it doesn't, for example with a too-old lanforge-scripts, it puts the originals back and stops.
3. Installs the agent to `/opt/lf-auxmgt` and writes `/etc/lf-auxmgt.conf` (mode 600).
4. Enables and starts the `lf-auxmgt` service. From then on it runs on every boot.

### Check it

The first run takes one to three minutes. Changing the realm or resource restarts LANforge.

```bash
journalctl -u lf-auxmgt -f                                                  # follow the steps
curl -s http://localhost:8095/api/status | python3 -m json.tool | head -30  # look for "state": "ready"
```

The box should then show as **Ready** in the UI. After that, eth0 can be unplugged.

### Options

| Option | Default |
|---|---|
| `--realm N` / `--resource N` | leave as configured on the box |
| `--password P` | required for a secured network; kept only in `/etc/lf-auxmgt.conf`, never in this repo |
| `--ssid S` / `--security wpa2\|wpa3\|wpa\|open` | `Candela-Office` / `wpa2` |
| `--radio NAME` | `auto`: try the box's usable radios, best first, until one connects |
| `--lanforge-scripts DIR` | `/home/lanforge/lanforge-scripts` |
| `--port N` | `8095`; the UI expects 8095 |
| `--force` | start from the defaults instead of the existing `/etc/lf-auxmgt.conf` |

Re-running `install.sh` keeps the existing config and changes only the options you pass.

### Update and remove

```bash
cd /root/cluster_lf && git pull && cd agent && ./install.sh    # update: same command, no options needed
/opt/lf-auxmgt/uninstall.sh                                     # remove; restores the original lanforge-scripts files
/opt/lf-auxmgt/uninstall.sh --keep-scripts                      # remove, but leave lf-scripts' copies in place
```

---

## 2. Manager LANforge: clone and host the UI

Do this once, on the manager LANforge or any Linux box on the same network.

```bash
ssh root@<manager-ip>                      # password: lanforge
cd /root
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf/ui
./install.sh
```

The page is then served at `http://<manager-ip>:5190` and `http://localhost:5190`.
The built page (`ui/frontend/dist`) is in the repo, so the box doesn't need Node.js.

- **Finding LANforges:** the UI finds managers with LANforge's own UDP discovery on port 4002. Broadcasts don't cross routers, so it sees the managers in its own network. Use **Add by IP** for others.
- **Networks:** networks you add in the UI (SSID, password, security, band) are stored in `/home/lanforge/lf-auxmgt-ui/backend/data/`. They're kept across updates.

```bash
cd /root/cluster_lf && git pull && cd ui && ./install.sh       # update
cd /root/cluster_lf/ui && ./uninstall.sh                         # remove (--purge also deletes saved networks)
```

---

## How it works

### Agent, at every boot

1. Waits for LANforge (port 4001), and starts it with `serverctl.bash` if needed.
2. Waits for the JSON API (port 8080), and starts the GUI headless if nothing answers.
3. If `realm`/`resource` in `/etc/lf-auxmgt.conf` differ from `/home/lanforge/config.values`, runs lfconfig and restarts LANforge.
   It only does this in **resource** mode. In both or manager mode it logs a warning and leaves the values alone.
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
