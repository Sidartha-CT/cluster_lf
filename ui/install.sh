#!/bin/bash
# Install the lf-auxmgt UI on a manager LANforge (or any Linux box with python3 + requests).
# Run as root from a clone of cluster_lf:
#
#   cd cluster_lf/ui && ./install.sh   -> /home/lanforge/lf-auxmgt-ui, service lf-auxmgt-ui on port 5190
#
# The built page (frontend/dist) is part of the repo, so no Node.js is needed here.
# The page is then at http://<this box>:5190 and http://localhost:5190.
# Saved DUTs (backend/data/duts.json) are kept across re-installs.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST=/home/lanforge/lf-auxmgt-ui

[ "$(id -u)" = 0 ] || { echo "Run as root" >&2; exit 1; }
python3 -c "import requests" || { echo "python3 'requests' is missing" >&2; exit 1; }

mkdir -p "$DEST/backend/data" "$DEST/frontend"
cp "$HERE/backend/server.py" "$DEST/backend/"
rm -rf "$DEST/frontend/dist"
cp -r "$HERE/frontend/dist" "$DEST/frontend/dist"
chown -R lanforge:lanforge "$DEST"
chmod 700 "$DEST/backend/data"

cp "$HERE/lf-auxmgt-ui.service" /etc/systemd/system/lf-auxmgt-ui.service
if systemctl is-active --quiet firewalld; then
    firewall-cmd --add-port=5190/tcp && firewall-cmd --permanent --add-port=5190/tcp
fi
systemctl daemon-reload
systemctl enable lf-auxmgt-ui
systemctl restart lf-auxmgt-ui
sleep 2
systemctl --no-pager --lines=3 status lf-auxmgt-ui || true
for ip in $(hostname -I); do case "$ip" in *:*|127.*) ;; *) echo "lf-auxmgt UI: http://$ip:5190" ;; esac; done
