# cluster_lf

Keeps every resource LANforge in a cluster reachable through an **Aux mgt** Wi-Fi
station (no eth0 needed), and moves those stations to another network from one web page.

| Folder | Runs on | What it is |
|---|---|---|
| `agent/` | every **resource** LANforge | systemd service `lf-auxmgt`. On every boot it brings LANforge up, sets realm/resource, and keeps one Aux mgt + Aux mgt lite station up. It also switches that station to another network when the UI asks. |
| `ui/` | a **manager** LANforge (or any Linux box on the same network) | systemd service `lf-auxmgt-ui` on port 5190. It finds every LANforge manager on the network, shows their resources, and moves selected resources to a network. |
| `lanforge-scripts/` | copied into each resource's `lanforge-scripts` | `create_station.py` (Aux mgt, auto radio, realm/resource options) and `station_profile.py` (empty event-log fix). The agent creates stations with them. |

## Resource LANforge: install the agent (once per box)

**Before you start:**

- You can reach the box once over SSH (`root` / `lanforge`): eth0 on a network you can reach, or cabled to your PC (default `192.168.1.101`).
- The box is in **resource** mode, not manager or both.
- You've picked a **free resource ID** in the cluster's realm.
- The default management network is in range (Candela-Office unless you give `--ssid`).
- The box has `python3` with `requests`, which LANforge builds include. You need `git` too if the box has no `/home/lanforge/lanforge-scripts` yet.

**Install:**

```bash
ssh root@<resource-ip>
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf/agent
./install.sh --realm 62 --resource <id> --password '<Wi-Fi password>'
```

What `install.sh` does:

1. Uses `/home/lanforge/lanforge-scripts`. If it has no `py-scripts/`, it clones
   `https://github.com/greearb/lanforge-scripts.git` there.
2. Copies `lanforge-scripts/py-scripts/create_station.py` and `lanforge-scripts/py-json/station_profile.py`
   from this repo into it.
   - The originals are saved once, as `<file>.orig-cluster_lf`.
   - It then checks that `create_station.py` runs. If it doesn't, for example with a too-old lanforge-scripts, it puts the originals back and stops.
3. Installs the agent to `/opt/lf-auxmgt` and writes `/etc/lf-auxmgt.conf` (mode 600).
4. Enables and starts the `lf-auxmgt` service. From then on it runs on every boot.

Watch the first run, which takes one to three minutes. A realm/resource change restarts LANforge.

```bash
journalctl -u lf-auxmgt -f
curl -s http://localhost:8095/api/status | python3 -m json.tool | head -30    # "state": "ready"
```

Once the box shows as **Ready** in the UI, eth0 can be unplugged.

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

**Update:** `cd cluster_lf && git pull && cd agent && ./install.sh`

**Remove:** `/opt/lf-auxmgt/uninstall.sh`. This also restores the original `lanforge-scripts` files. Add `--keep-scripts` to leave them as they are.

### What the agent does at every boot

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

## Manager LANforge: host the UI

```bash
ssh root@<manager-ip>
git clone https://github.com/Sidartha-CT/cluster_lf.git
cd cluster_lf/ui
./install.sh
```

The page is then served at `http://<manager-ip>:5190` and `http://localhost:5190`. The built page (`ui/frontend/dist`) is in the repo, so the box doesn't need Node.js.

- **Finding LANforges:** the UI finds managers with LANforge's own UDP discovery on port 4002. Broadcasts don't cross routers, so it sees the managers in its own network. Use **Add by IP** for others.
- **Networks:** networks you add in the UI (SSID, password, security, band) are stored in `/home/lanforge/lf-auxmgt-ui/backend/data/`. They're kept across re-installs.
- **Update:** `git pull && ./install.sh`
- **Remove:** `./uninstall.sh`, or `./uninstall.sh --purge` to also delete the saved networks.

### Changing the UI

```bash
cd ui/frontend
npm ci
npm run dev        # dev server on :5191; proxies /api to the backend on :5190
npm run build      # rebuild dist/, then commit it
```

## Notes

- The agent API on port 8095 has no login. Anyone who can reach it can start a switch, so only use it on a lab network.
- The manager's stored copy of a resource's ports isn't updated when the agent changes stations locally. When a resource reconnects, the manager may push old settings back. This still needs to be tested.
