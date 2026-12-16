#!/bin/bash
# Install the lf-auxmgt agent on a resource LANforge. Run as root on that LANforge,
# from a clone of cluster_lf:
#
#   cd cluster_lf/agent
#   ./install.sh --realm 62 --resource 7 --password '<Wi-Fi password>'
#
# Options (each one given overrides the value in an existing /etc/lf-auxmgt.conf):
#   --realm N        realm this LANforge should be in (default: leave as configured)
#   --resource N     resource ID this LANforge should have (default: leave as configured)
#   --radio NAME     radio for the default management station (default: auto,
#                    try the free radios until one connects)
#   --ssid S         default management network (default: Candela-Office)
#   --password P     its Wi-Fi password (not stored in the repo)
#   --security wpa2|wpa3|wpa|open   (default: wpa2)
#   --port N         agent API port (default 8095; the UI expects 8095)
#   --lanforge-scripts DIR   this LANforge's lanforge-scripts
#                    (default /home/lanforge/lanforge-scripts; cloned from
#                    https://github.com/greearb/lanforge-scripts.git if missing)
#   --force          start from the defaults instead of the existing config
#
# What it does:
#   1. makes sure DIR/py-scripts exists (clones lanforge-scripts if it does not);
#   2. copies lf-scripts/create_station.py to DIR/py-scripts/ and lf-scripts/station_profile.py
#      to DIR/py-json/, keeping the originals as <file>.orig-cluster_lf, and checks
#      that create_station.py runs;
#   3. installs the agent to /opt/lf-auxmgt, writes /etc/lf-auxmgt.conf and
#      enables + starts the lf-auxmgt service (it runs again on every boot).
set -euo pipefail

LFS_URL="https://github.com/greearb/lanforge-scripts.git"
LFS=/home/lanforge/lanforge-scripts
# Files in this repo's lf-scripts/ and where each goes inside lanforge-scripts.
OVERLAY_FILES="py-scripts/create_station.py py-json/station_profile.py"
BACKUP_SUFFIX=".orig-cluster_lf"
DEST=/opt/lf-auxmgt
CONF=/etc/lf-auxmgt.conf

REALM=""; RESOURCE=""; RADIO=""; SSID=""; PASSWORD=""; SECURITY=""; PORT=""; FORCE=0
while [ $# -gt 0 ]; do
    case "$1" in
        --realm) REALM="$2"; shift 2 ;;
        --resource) RESOURCE="$2"; shift 2 ;;
        --radio) RADIO="$2"; shift 2 ;;
        --ssid) SSID="$2"; shift 2 ;;
        --password) PASSWORD="$2"; shift 2 ;;
        --security) SECURITY="$2"; shift 2 ;;
        --port) PORT="$2"; shift 2 ;;
        --lanforge-scripts) LFS="$2"; shift 2 ;;
        --force) FORCE=1; shift ;;
        -h|--help) sed -n '2,28p' "$0"; exit 0 ;;
        *) echo "Unknown option: $1" >&2; exit 2 ;;
    esac
done
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo ./install.sh ...)" >&2; exit 1; }

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
LFS="${LFS%/}"
OWNER=root
id lanforge >/dev/null 2>&1 && OWNER=lanforge

python3 -c "import requests" || { echo "python3 'requests' module is required" >&2; exit 1; }

# ------------------------------------------------------------------ 0. config (checked before changing anything)
NEW_CONF="$(mktemp)"
trap 'rm -f "$NEW_CONF"' EXIT
python3 - "$CONF" "$NEW_CONF" "$FORCE" "$LFS" "$REALM" "$RESOURCE" "$RADIO" "$SSID" "$PASSWORD" "$SECURITY" "$PORT" <<'EOF'
import json, os, sys
path, out, force, lfs, realm, resource, radio, ssid, password, security, port = sys.argv[1:]
conf = {"realm": None, "resource": None, "api_port": 8095,
        "default_station": {"radio": "auto", "ssid": "Candela-Office", "password": "", "security": "wpa2"}}
if force != "1" and os.path.exists(path):
    with open(path) as f:
        old = json.load(f)
    conf.update({k: v for k, v in old.items() if k != "default_station"})
    conf["default_station"].update(old.get("default_station") or {})
conf["scripts_dir"] = lfs
for key, val in (("realm", realm), ("resource", resource), ("api_port", port)):
    if val:
        conf[key] = int(val)
st = conf["default_station"]
for key, val in (("radio", radio), ("ssid", ssid), ("password", password), ("security", security)):
    if val:
        st[key] = val
if str(st.get("security")).lower() != "open" and not st.get("password"):
    sys.exit("No Wi-Fi password for {}: give --password '...'".format(st.get("ssid")))
with open(out, "w") as f:
    json.dump(conf, f, indent=2)
print("* Config: realm {}, resource {}, network {} ({}), radio {}".format(
    conf["realm"] if conf["realm"] is not None else "unchanged",
    conf["resource"] if conf["resource"] is not None else "unchanged",
    st["ssid"], st["security"], st["radio"]))
EOF

# ------------------------------------------------------------------ 1. lanforge-scripts
if [ ! -d "$LFS/py-scripts" ]; then
    if [ -e "$LFS" ] && [ -n "$(ls -A "$LFS" 2>/dev/null)" ]; then
        echo "$LFS exists but has no py-scripts/; not touching it. Use --lanforge-scripts DIR." >&2
        exit 1
    fi
    command -v git >/dev/null || { echo "git is needed to clone $LFS_URL" >&2; exit 1; }
    echo "* $LFS/py-scripts not found: cloning $LFS_URL"
    rm -rf "$LFS"
    git clone --depth 1 "$LFS_URL" "$LFS" || {
        echo "Clone failed (no internet on this LANforge?). Copy a lanforge-scripts folder to $LFS and re-run." >&2
        exit 1
    }
    chown -R "$OWNER:$OWNER" "$LFS"
else
    echo "* Using $LFS"
fi

# ------------------------------------------------------------------ 2. cluster_lf's two files
restore_backups() {
    for f in $OVERLAY_FILES; do
        [ -f "$LFS/$f$BACKUP_SUFFIX" ] && cp -p "$LFS/$f$BACKUP_SUFFIX" "$LFS/$f"
    done
}
for f in $OVERLAY_FILES; do
    src="$REPO/lf-scripts/$(basename "$f")"; dst="$LFS/$f"
    [ -f "$src" ] || { echo "Missing $src in this clone" >&2; exit 1; }
    if [ -f "$dst" ] && [ ! -f "$dst$BACKUP_SUFFIX" ] && ! cmp -s "$src" "$dst"; then
        cp -p "$dst" "$dst$BACKUP_SUFFIX"
        echo "* Saved the original $f as $f$BACKUP_SUFFIX"
    fi
    mkdir -p "$(dirname "$dst")"
    cp "$src" "$dst"
    chown "$OWNER:$OWNER" "$dst"
    echo "* Copied $f"
done
echo "* Checking create_station.py"
if ! (cd "$LFS/py-scripts" && python3 create_station.py --help >/dev/null 2>&1); then
    (cd "$LFS/py-scripts" && python3 create_station.py --help 2>&1 | tail -5) >&2 || true
    restore_backups
    echo "create_station.py does not run in $LFS (an old lanforge-scripts?). Originals restored." >&2
    echo "Update it (git -C $LFS pull) or point --lanforge-scripts at a newer clone, then re-run." >&2
    exit 1
fi

# ------------------------------------------------------------------ 3. agent + config + service
echo "* Installing the agent to $DEST, config $CONF"
mkdir -p "$DEST"
rm -rf "$DEST/lanforge-scripts"            # bundled copy used by agent versions before 0.3.2
cp "$HERE/lf_auxmgt_agent.py" "$HERE/uninstall.sh" "$DEST/"
chmod 755 "$DEST/lf_auxmgt_agent.py" "$DEST/uninstall.sh"

mv "$NEW_CONF" "$CONF"
chmod 600 "$CONF"
PORT_NOW=$(python3 -c "import json;print(json.load(open('$CONF')).get('api_port',8095))")

if systemctl is-active --quiet firewalld 2>/dev/null; then
    echo "* Opening TCP port $PORT_NOW in firewalld"
    firewall-cmd --quiet --permanent --add-port="$PORT_NOW/tcp" && firewall-cmd --quiet --reload
fi
echo "* Installing the lf-auxmgt service"
cp "$HERE/lf-auxmgt.service" /etc/systemd/system/lf-auxmgt.service
systemctl daemon-reload
systemctl enable lf-auxmgt.service >/dev/null
systemctl restart lf-auxmgt.service

echo
echo "Installed. Follow it with:"
echo "  journalctl -u lf-auxmgt -f"
echo "  curl -s http://localhost:$PORT_NOW/api/status | python3 -m json.tool | head -30"
