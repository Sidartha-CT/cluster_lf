#!/bin/bash
# cluster_lf setup: the one script to run on a LANforge after cloning this repo.
#
#   git clone https://github.com/Sidartha-CT/cluster_lf.git && cd cluster_lf
#
#   Resource LANforge (agent):
#     sudo ./setup.sh agent --realm 62 --resource 7
#     (management network: Candela-Office by default; another one with --ssid/--password/--security)
#   Manager LANforge (UI on port 5190):
#     sudo ./setup.sh ui
#   Check what is installed / remove it:
#     sudo ./setup.sh status
#     sudo ./setup.sh remove agent|ui [--keep-scripts|--purge]
#
# Agent options (each one given overrides the value in an existing /etc/lf-auxmgt.conf):
#   --realm N                  realm this LANforge should be in (default: leave as is)
#   --resource N               resource ID this LANforge should have (default: leave as is)
#   --make-resource            allow turning a stand-alone ('both' mode) LANforge into a resource of
#                              --realm. Refused if anything is joined to it; if no manager of that
#                              realm answers within 5 minutes, it goes back to 'both' by itself.
#   --password P               Wi-Fi password of the management network (default: Candela-Office's)
#   --manager IP               the manager's IP: set as lfconfig connect_mgr, so this LANforge connects
#                              to its manager itself (needed when it has no eth0 and the AP does not
#                              pass broadcasts on to Wi-Fi). 'none' clears it.
#   --ssid S                   management network (default: Candela-Office)
#   --security wpa2|wpa3|wpa|open   (default: wpa2)
#   --radio NAME               radio for the management station (default: auto)
#   --port N                   agent API port (default: 8095; the UI expects 8095)
#   --lanforge-scripts DIR     default /home/lanforge/lanforge-scripts; cloned from
#                              https://github.com/greearb/lanforge-scripts.git if missing
#   --force                    start from the defaults instead of the existing config
#
# Every check and step is logged to the screen and to /var/log/cluster_lf-setup.log.
# All checks run first; if anything is missing, each problem is listed and nothing is changed.
set -uo pipefail

REPO="$(cd "$(dirname "$0")" && pwd)"
LOG=/var/log/cluster_lf-setup.log
LF_HOME=/home/lanforge
LFS_URL="https://github.com/greearb/lanforge-scripts.git"
AGENT_DEST=/opt/lf-auxmgt
AGENT_CONF=/etc/lf-auxmgt.conf
AGENT_STATE=/var/lib/lf-auxmgt
UI_DEST=$LF_HOME/lf-auxmgt-ui
UI_PORT=5190
UNIT_DIR=/etc/systemd/system
# lf-scripts/<file> -> <lanforge-scripts>/<path>
OVERLAY="create_station.py:py-scripts/create_station.py station_profile.py:py-json/station_profile.py"
BACKUP_SUFFIX=".orig-cluster_lf"
# What the UI copies to a resource when it installs lf-auxmgt from the page.
AGENT_BUNDLE="setup.sh agent/lf_auxmgt_agent.py agent/lf-auxmgt.service agent/lf-auxmgt.conf.example lf-scripts/create_station.py lf-scripts/station_profile.py"

# ------------------------------------------------------------------ logging
ERRORS=0
WARNINGS=0
stamp() { date '+%Y-%m-%d %H:%M:%S'; }
log()     { echo "$(stamp) [INFO   ] $*"; }
ok()      { echo "$(stamp) [  OK   ] $*"; }
warn()    { echo "$(stamp) [WARNING] $*"; WARNINGS=$((WARNINGS + 1)); }
missing() { echo "$(stamp) [MISSING] $*"; ERRORS=$((ERRORS + 1)); }
die()     { echo "$(stamp) [ ERROR ] $*"; echo "$(stamp) [ ERROR ] Setup stopped. Full log: $LOG"; exit 1; }
usage()   { sed -n '2,27p' "$0" | sed 's/^# \{0,1\}//'; }

start_log() {
    if [ "$(id -u)" = 0 ]; then
        mkdir -p "$(dirname "$LOG")" && touch "$LOG" && chmod 600 "$LOG"
        exec > >(tee -a "$LOG") 2>&1
    fi
    log "================ cluster_lf setup: $* ================"
    log "repo $REPO ($(git -C "$REPO" log -1 --format='%h %cd' --date=short 2>/dev/null || echo 'not a git clone'))"
    log "host $(hostname), $(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-unknown OS}")"
}

# Stop when the checks found anything missing; list nothing new, the lines are already above.
end_checks() {
    if [ "$ERRORS" -gt 0 ]; then
        die "$ERRORS missing item(s) above ([MISSING]); fix them and run the same command again. Nothing was changed."
    fi
    if [ "$WARNINGS" -gt 0 ]; then ok "All checks passed, $WARNINGS warning(s) above"; else ok "All checks passed"; fi
}

run_step() {   # run_step "<what>" cmd args...: log the command's output, stop on failure
    local what="$1"; shift
    log "$what"
    local out rc
    out=$("$@" 2>&1); rc=$?
    [ -n "$out" ] && echo "$out" | sed "s/^/$(stamp) [INFO   ]   /"
    [ "$rc" = 0 ] || die "Failed: $what"
}

# ------------------------------------------------------------------ checks shared by agent and ui
check_common() {
    [ "$(id -u)" = 0 ] && ok "running as root" || missing "root: run with sudo, or as root"
    if command -v python3 >/dev/null; then
        ok "python3 $(python3 -c 'import sys;print(sys.version.split()[0])')"
        python3 -c "import requests" 2>/dev/null && ok "python3 module 'requests'" \
            || missing "python3 module 'requests' (dnf install python3-requests)"
    else
        missing "python3"
    fi
    command -v systemctl >/dev/null && ok "systemd" || missing "systemd (systemctl)"
    if id lanforge >/dev/null 2>&1; then ok "user 'lanforge'"; else missing "user 'lanforge' (is this a LANforge?)"; fi
}

# ------------------------------------------------------------------ agent
REALM=""; RESOURCE=""; RADIO=""; SSID=""; PASSWORD=""; SECURITY=""; PORT=""; FORCE=0; MAKE_RESOURCE=0; MANAGER=""
LFS=$LF_HOME/lanforge-scripts
CLONE_LFS=0
NEW_CONF=""

parse_agent_args() {
    while [ $# -gt 0 ]; do
        case "$1" in
            --realm|--resource|--radio|--ssid|--password|--security|--port|--lanforge-scripts|--manager)
                [ $# -ge 2 ] || die "$1 needs a value"
                case "$1" in
                    --realm) REALM="$2" ;; --resource) RESOURCE="$2" ;; --radio) RADIO="$2" ;;
                    --ssid) SSID="$2" ;; --password) PASSWORD="$2" ;; --security) SECURITY="$2" ;;
                    --port) PORT="$2" ;; --lanforge-scripts) LFS="${2%/}" ;; --manager) MANAGER="$2" ;;
                esac
                shift 2 ;;
            --force) FORCE=1; shift ;;
            --make-resource) MAKE_RESOURCE=1; shift ;;
            -h|--help) usage; exit 0 ;;
            *) die "Unknown agent option: $1 (see ./setup.sh --help)" ;;
        esac
    done
}

check_agent() {
    log "---- checks for the agent (resource LANforge)"
    check_common

    # This repo's files
    for pair in $OVERLAY; do
        f="${pair%%:*}"
        [ -f "$REPO/lf-scripts/$f" ] && ok "repo file lf-scripts/$f" || missing "repo file lf-scripts/$f (incomplete clone? git pull)"
    done
    for f in agent/lf_auxmgt_agent.py agent/lf-auxmgt.service; do
        [ -f "$REPO/$f" ] && ok "repo file $f" || missing "repo file $f (incomplete clone? git pull)"
    done

    # LANforge on this box
    [ -x "$LF_HOME/serverctl.bash" ] && ok "LANforge server ($LF_HOME/serverctl.bash)" \
        || missing "LANforge server: $LF_HOME/serverctl.bash not found (is LANforge installed?)"
    if [ -f "$LF_HOME/config.values" ]; then
        local mode realm res
        mode=$(awk '$1=="mode"{print $2}' "$LF_HOME/config.values")
        realm=$(awk '$1=="realm"{print $2}' "$LF_HOME/config.values")
        res=$(awk '$1=="first_client"{print $2}' "$LF_HOME/config.values")
        ok "LANforge config: realm ${realm:-?}, resource ${res:-?}, mode ${mode:-?}"
        if [ "$mode" != "resource" ] && [ "$MAKE_RESOURCE" = 1 ]; then
            [ -n "$REALM" ] || missing "--make-resource needs --realm (the realm to join)"
            warn "this LANforge is in '${mode:-?}' mode: the agent will turn it into a resource of realm ${REALM:-?}" \
                 "(only if nothing is joined to it; back to '${mode:-?}' if no manager of that realm answers in 5 minutes)."
        elif [ "$mode" != "resource" ]; then
            warn "this LANforge is in '${mode:-?}' mode, not 'resource': the agent will not change its realm/resource" \
                 "(add --make-resource --realm N to turn a stand-alone LANforge into a resource)."
        fi
    else
        missing "LANforge config: $LF_HOME/config.values not found (run lfconfig once first)"
    fi
    ls -d "$LF_HOME"/LANforgeGUI_* >/dev/null 2>&1 && ok "LANforge GUI (for the 8080 JSON API)" \
        || missing "LANforge GUI: no $LF_HOME/LANforgeGUI_* folder (the agent needs the 8080 JSON API)"
    if [ -d /sys/class/ieee80211 ] && [ -n "$(ls -A /sys/class/ieee80211 2>/dev/null)" ]; then
        ok "Wi-Fi radios: $(ls /sys/class/ieee80211 | tr '\n' ' ')"
    else
        missing "Wi-Fi radios: none found in /sys/class/ieee80211 (the management station needs one)"
    fi
    command -v ss >/dev/null && ok "ss (to see the manager link)" || missing "ss (iproute package)"

    # lanforge-scripts
    if [ -d "$LFS/py-scripts" ]; then
        ok "lanforge-scripts: $LFS"
    elif [ -e "$LFS" ] && [ -n "$(ls -A "$LFS" 2>/dev/null)" ]; then
        missing "lanforge-scripts: $LFS exists but has no py-scripts/ (give --lanforge-scripts DIR)"
    else
        CLONE_LFS=1
        log "lanforge-scripts: $LFS not found; it will be cloned from $LFS_URL"
        if ! command -v git >/dev/null; then
            missing "git (needed to clone lanforge-scripts): dnf install git, or copy a lanforge-scripts folder to $LFS"
        elif timeout 20 git ls-remote --heads "$LFS_URL" >/dev/null 2>&1; then
            ok "GitHub reachable ($LFS_URL)"
        else
            missing "GitHub not reachable from this LANforge: copy a lanforge-scripts folder to $LFS, or give --lanforge-scripts DIR"
        fi
    fi

    # Values
    for pair in "realm:$REALM:1:255" "resource:$RESOURCE:1:511" "port:$PORT:1:65535"; do
        IFS=: read -r name val lo hi <<< "$pair"
        [ -z "$val" ] && continue
        if [[ "$val" =~ ^[0-9]+$ ]] && [ "$val" -ge "$lo" ] && [ "$val" -le "$hi" ]; then
            ok "--$name $val"
        else
            missing "--$name '$val': must be a number from $lo to $hi"
        fi
    done
    case "${SECURITY:-wpa2}" in wpa2|wpa3|wpa|open) ;; *) missing "--security '$SECURITY': use wpa2, wpa3, wpa or open" ;; esac

    # Config (built now, written only after all checks pass)
    NEW_CONF="$(mktemp)"
    trap 'rm -f "$NEW_CONF"' EXIT
    local out
    if out=$(python3 - "$AGENT_CONF" "$NEW_CONF" "$FORCE" "$LFS" "$REALM" "$RESOURCE" "$RADIO" "$SSID" "$PASSWORD" "$SECURITY" "$PORT" "$MAKE_RESOURCE" "$MANAGER" 2>&1 <<'EOF'
import json, os, sys
path, out, force, lfs, realm, resource, radio, ssid, password, security, port, make_resource, manager = sys.argv[1:]
conf = {"realm": None, "resource": None, "api_port": 8095,
        "default_station": {"radio": "auto", "ssid": "Candela-Office", "password": "RiseAnvil%31", "security": "wpa2"}}
if force != "1" and os.path.exists(path):
    with open(path) as f:
        old = json.load(f)
    conf.update({k: v for k, v in old.items() if k != "default_station"})
    conf["default_station"].update(old.get("default_station") or {})
conf["scripts_dir"] = lfs
for key, val in (("realm", realm), ("resource", resource), ("api_port", port)):
    if val.isdigit():
        conf[key] = int(val)
if make_resource == "1":
    conf["mode"] = "resource"
if manager:
    conf["manager"] = None if manager.lower() == "none" else manager
st = conf["default_station"]
if ssid and ssid != st.get("ssid") and not password:
    # another network: do not reuse the old network's password (Candela-Office has its default)
    st["password"] = "RiseAnvil%31" if ssid == "Candela-Office" else ""
for key, val in (("radio", radio), ("ssid", ssid), ("password", password), ("security", security)):
    if val:
        st[key] = val
if str(st.get("security")).lower() != "open" and not st.get("password"):
    print("MISSING Wi-Fi password for '{}': add --password '...'".format(st.get("ssid")))
    sys.exit(3)
with open(out, "w") as f:
    json.dump(conf, f, indent=2)
print("realm {}, resource {}{}, network {} ({}), radio {}, API port {}".format(
    conf["realm"] if conf["realm"] is not None else "unchanged",
    conf["resource"] if conf["resource"] is not None else "unchanged",
    ", mode resource" if conf.get("mode") == "resource" else "",
    st["ssid"], st["security"], st["radio"], conf["api_port"]))
EOF
    ); then
        ok "agent config: $out"
    else
        missing "agent config: ${out#MISSING }"
    fi
}

install_agent() {
    log "---- installing the agent"
    if [ "$CLONE_LFS" = 1 ]; then
        rm -rf "$LFS"
        run_step "Cloning $LFS_URL into $LFS" git clone --depth 1 "$LFS_URL" "$LFS"
        chown -R lanforge:lanforge "$LFS"
    fi

    for pair in $OVERLAY; do
        local src="$REPO/lf-scripts/${pair%%:*}" rel="${pair#*:}"
        local dst="$LFS/$rel"
        if [ -f "$dst" ] && [ ! -f "$dst$BACKUP_SUFFIX" ] && ! cmp -s "$src" "$dst"; then
            cp -p "$dst" "$dst$BACKUP_SUFFIX" && log "saved the original $rel as $rel$BACKUP_SUFFIX"
        fi
        mkdir -p "$(dirname "$dst")"
        cp "$src" "$dst" && chown lanforge:lanforge "$dst" || die "could not copy lf-scripts/${pair%%:*} to $dst"
        ok "lf-scripts/${pair%%:*} -> $dst"
    done
    local helpout
    if helpout=$(cd "$LFS/py-scripts" && python3 create_station.py --help 2>&1); then
        ok "create_station.py runs in $LFS"
    else
        echo "$helpout" | tail -5 | sed "s/^/$(stamp) [ ERROR ]   /"
        for pair in $OVERLAY; do
            local dst="$LFS/${pair#*:}"
            [ -f "$dst$BACKUP_SUFFIX" ] && cp -p "$dst$BACKUP_SUFFIX" "$dst"
        done
        die "create_station.py does not run in $LFS (lanforge-scripts too old?). The original files were put back. Update it (git -C $LFS pull) or give --lanforge-scripts DIR."
    fi

    mkdir -p "$AGENT_DEST"
    rm -rf "$AGENT_DEST/lanforge-scripts" "$AGENT_DEST/uninstall.sh"     # left by older versions
    cp "$REPO/agent/lf_auxmgt_agent.py" "$AGENT_DEST/" && chmod 755 "$AGENT_DEST/lf_auxmgt_agent.py" \
        || die "could not copy the agent to $AGENT_DEST"
    ok "agent -> $AGENT_DEST/lf_auxmgt_agent.py"
    mv "$NEW_CONF" "$AGENT_CONF" && chmod 600 "$AGENT_CONF" || die "could not write $AGENT_CONF"
    ok "config -> $AGENT_CONF"
    # A network given here now is newer than the one saved by an earlier "Move to network":
    # drop that one, or the agent would still try it first.
    if [ -n "$SSID" ] && [ -f "$AGENT_STATE/last_network.json" ]; then
        local last_ssid
        last_ssid=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("ssid") or "")' \
                    "$AGENT_STATE/last_network.json" 2>/dev/null)
        if [ "$last_ssid" != "$SSID" ]; then
            rm -f "$AGENT_STATE/last_network.json"
            ok "forgot the last network '$last_ssid' (Move to network): '$SSID' is tried first now"
        fi
    fi

    local port
    port=$(python3 -c "import json;print(json.load(open('$AGENT_CONF')).get('api_port',8095))")
    open_port "$port"
    cp "$REPO/agent/lf-auxmgt.service" "$UNIT_DIR/lf-auxmgt.service" || die "could not install the service file"
    systemctl daemon-reload
    run_step "Enabling the lf-auxmgt service (starts on every boot)" systemctl enable --quiet lf-auxmgt.service
    run_step "Starting lf-auxmgt" systemctl restart lf-auxmgt.service
    sleep 3
    if systemctl is-active --quiet lf-auxmgt.service; then
        ok "lf-auxmgt is running. Its first pass takes 1-3 minutes (a realm/resource change restarts LANforge)."
    else
        journalctl -u lf-auxmgt -n 15 --no-pager 2>&1 | sed "s/^/$(stamp) [ ERROR ]   /"
        die "lf-auxmgt did not stay running (journal above)"
    fi
    log "Follow it:  journalctl -u lf-auxmgt -f"
    log "Status:     curl -s http://localhost:$port/api/status | python3 -m json.tool | head -30   (look for \"state\": \"ready\")"
}

# ------------------------------------------------------------------ ui
check_ui() {
    log "---- checks for the UI (manager LANforge)"
    check_common
    for f in ui/backend/server.py ui/frontend/dist/index.html ui/lf-auxmgt-ui.service $AGENT_BUNDLE; do
        [ -f "$REPO/$f" ] && ok "repo file $f" || missing "repo file $f (incomplete clone? git pull)"
    done
    # "Install lf-auxmgt" in the page logs in to resources with a password over SSH.
    if python3 -c "import paramiko" 2>/dev/null; then
        ok "python3 module 'paramiko' (for installing lf-auxmgt from the page)"
    elif command -v sshpass >/dev/null; then
        ok "sshpass (for installing lf-auxmgt from the page)"
    else
        warn "neither python3 'paramiko' nor 'sshpass' found: the page's 'Install lf-auxmgt' will not work" \
             "until one is installed (dnf install python3-paramiko). Everything else works."
    fi
    if [ -f "$LF_HOME/config.values" ]; then
        local mode
        mode=$(awk '$1=="mode"{print $2}' "$LF_HOME/config.values")
        [ "$mode" = "resource" ] && warn "this LANforge is in 'resource' mode; the UI is usually hosted on the manager (it works from any box on the network)."
    fi
    if command -v ss >/dev/null; then
        local user
        user=$(ss -Hltnp "( sport = :$UI_PORT )" 2>/dev/null | grep -o 'users:(("[^"]*"' | head -1 | cut -d'"' -f2)
        if [ -z "$user" ]; then
            ok "port $UI_PORT is free"
        elif systemctl is-active --quiet lf-auxmgt-ui 2>/dev/null; then
            ok "port $UI_PORT is used by the current lf-auxmgt-ui (it will be restarted)"
        else
            missing "port $UI_PORT is already used by '$user'"
        fi
    fi
}

install_ui() {
    log "---- installing the UI"
    mkdir -p "$UI_DEST/backend/data" "$UI_DEST/frontend" || die "could not create $UI_DEST"
    cp "$REPO/ui/backend/server.py" "$UI_DEST/backend/" || die "could not copy the backend"
    rm -rf "$UI_DEST/frontend/dist"
    cp -r "$REPO/ui/frontend/dist" "$UI_DEST/frontend/dist" || die "could not copy the web page"
    rm -rf "$UI_DEST/agent-bundle"
    for f in $AGENT_BUNDLE; do
        mkdir -p "$UI_DEST/agent-bundle/$(dirname "$f")"
        cp "$REPO/$f" "$UI_DEST/agent-bundle/$f" || die "could not copy $f"
    done
    chown -R lanforge:lanforge "$UI_DEST"
    chmod 700 "$UI_DEST/backend/data"
    ok "UI -> $UI_DEST (saved networks and settings in backend/data are kept)"
    ok "agent files -> $UI_DEST/agent-bundle (for 'Install lf-auxmgt' in the page)"
    open_port "$UI_PORT"
    cp "$REPO/ui/lf-auxmgt-ui.service" "$UNIT_DIR/lf-auxmgt-ui.service" || die "could not install the service file"
    systemctl daemon-reload
    run_step "Enabling the lf-auxmgt-ui service (starts on every boot)" systemctl enable --quiet lf-auxmgt-ui.service
    run_step "Starting lf-auxmgt-ui" systemctl restart lf-auxmgt-ui.service
    local up=0
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        if curl -s -m 2 -o /dev/null "http://127.0.0.1:$UI_PORT/"; then up=1; break; fi
        sleep 1
    done
    if [ "$up" = 1 ]; then
        ok "UI is answering on port $UI_PORT"
    else
        journalctl -u lf-auxmgt-ui -n 15 --no-pager 2>&1 | sed "s/^/$(stamp) [ ERROR ]   /"
        die "the UI is not answering on port $UI_PORT (journal above)"
    fi
    for ip in $(hostname -I); do
        case "$ip" in *:*|127.*) ;; *) log "Open:  http://$ip:$UI_PORT" ;; esac
    done
    log "Also:  http://localhost:$UI_PORT"
}

# ------------------------------------------------------------------ shared steps
open_port() {
    if systemctl is-active --quiet firewalld 2>/dev/null; then
        firewall-cmd --quiet --permanent --add-port="$1/tcp" && firewall-cmd --quiet --reload \
            && ok "firewalld: TCP port $1 open" || warn "firewalld: could not open TCP port $1"
    fi
}

status() {
    for svc in lf-auxmgt lf-auxmgt-ui; do
        if [ -f "$UNIT_DIR/$svc.service" ]; then
            log "$svc: installed, $(systemctl is-enabled "$svc" 2>/dev/null) at boot, $(systemctl is-active "$svc" 2>/dev/null)"
        else
            log "$svc: not installed"
        fi
    done
    if [ -f "$UNIT_DIR/lf-auxmgt.service" ]; then
        local port
        port=$(python3 -c "import json;print(json.load(open('$AGENT_CONF')).get('api_port',8095))" 2>/dev/null || echo 8095)
        curl -s -m 5 "http://127.0.0.1:$port/api/status" | python3 -c "
import json, sys
try:
    d = json.load(sys.stdin)
except Exception:
    print('agent API not answering'); sys.exit()
b, m = d.get('boot') or {}, d.get('mgmt_station') or {}
print('agent: {} {} | resource {} | station {} {} on {} IP {}'.format(
    b.get('state'), b.get('message') or '', d.get('resource'), m.get('eid'), m.get('ssid'), m.get('radio'), m.get('ip')))
" | sed "s/^/$(stamp) [INFO   ] /"
    fi
}

remove() {
    local what="${1:-}" opt="${2:-}"
    [ "$(id -u)" = 0 ] || die "run as root"
    case "$what" in
        agent)
            local lfs
            lfs=$(python3 -c "import json;print(json.load(open('$AGENT_CONF')).get('scripts_dir',''))" 2>/dev/null || true)
            lfs=${lfs:-$LF_HOME/lanforge-scripts}
            systemctl disable --now lf-auxmgt.service >/dev/null 2>&1 || true
            rm -f "$UNIT_DIR/lf-auxmgt.service"; systemctl daemon-reload
            rm -rf "$AGENT_DEST" "$AGENT_STATE"
            ok "lf-auxmgt service and $AGENT_DEST removed"
            if [ "$opt" != "--keep-scripts" ]; then
                for pair in $OVERLAY; do
                    local dst="$lfs/${pair#*:}"
                    [ -f "$dst$BACKUP_SUFFIX" ] && mv -f "$dst$BACKUP_SUFFIX" "$dst" && ok "restored the original $dst"
                done
            fi
            log "Kept $AGENT_CONF and the stations the agent created." ;;
        ui)
            systemctl disable --now lf-auxmgt-ui.service >/dev/null 2>&1 || true
            rm -f "$UNIT_DIR/lf-auxmgt-ui.service"; systemctl daemon-reload
            if [ "$opt" = "--purge" ]; then
                rm -rf "$UI_DEST"; ok "lf-auxmgt-ui and $UI_DEST removed"
            else
                rm -rf "$UI_DEST/backend/server.py" "$UI_DEST/frontend" "$UI_DEST/agent-bundle"
                ok "lf-auxmgt-ui removed; kept the saved networks and settings in $UI_DEST/backend/data (--purge removes them)"
            fi ;;
        *) die "remove what? ./setup.sh remove agent|ui" ;;
    esac
}

# ------------------------------------------------------------------ main
MODE="${1:-}"
[ $# -gt 0 ] && shift
case "$MODE" in
    agent)
        parse_agent_args "$@"
        start_log "agent"
        check_agent
        end_checks
        install_agent
        ok "Done. This LANforge should show as Ready in the UI in a few minutes." ;;
    ui)
        case "${1:-}" in -h|--help) usage; exit 0 ;; "") ;; *) die "./setup.sh ui takes no options (got '$1')" ;; esac
        start_log "ui"
        check_ui
        end_checks
        install_ui
        ok "Done." ;;
    status)
        start_log "status"; status ;;
    remove)
        start_log "remove $*"; remove "$@" ;;
    -h|--help|"")
        usage; [ -n "$MODE" ] || exit 2 ;;
    *)
        echo "Unknown command '$MODE'"; usage; exit 2 ;;
esac
