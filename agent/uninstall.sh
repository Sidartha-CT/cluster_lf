#!/bin/bash
# Remove the lf-auxmgt agent from this LANforge:
#   /opt/lf-auxmgt/uninstall.sh            (or agent/uninstall.sh in a cluster_lf clone)
# Puts back the original create_station.py / station_profile.py that install.sh saved
# as <file>.orig-cluster_lf (add --keep-scripts to leave cluster_lf's copies in place).
# Stations it created are left as they are; /etc/lf-auxmgt.conf is kept.
set -euo pipefail
KEEP_SCRIPTS=0
[ "${1:-}" = "--keep-scripts" ] && KEEP_SCRIPTS=1
[ "$(id -u)" = 0 ] || { echo "Run as root" >&2; exit 1; }

CONF=/etc/lf-auxmgt.conf
LFS=$(python3 -c "import json;print(json.load(open('$CONF')).get('scripts_dir',''))" 2>/dev/null || true)
LFS=${LFS:-/home/lanforge/lanforge-scripts}

systemctl disable --now lf-auxmgt.service 2>/dev/null || true
rm -f /etc/systemd/system/lf-auxmgt.service
systemctl daemon-reload
rm -rf /opt/lf-auxmgt /var/lib/lf-auxmgt

if [ "$KEEP_SCRIPTS" = 0 ]; then
    for f in py-scripts/create_station.py py-json/station_profile.py; do
        if [ -f "$LFS/$f.orig-cluster_lf" ]; then
            mv -f "$LFS/$f.orig-cluster_lf" "$LFS/$f"
            echo "Restored the original $LFS/$f"
        fi
    done
fi
echo "Removed lf-auxmgt. $CONF was kept; delete it by hand if you no longer need it."
