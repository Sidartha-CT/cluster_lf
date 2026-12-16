#!/bin/bash
# Remove the lf-auxmgt UI service. Saved networks (backend/data) are kept unless --purge.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root" >&2; exit 1; }
systemctl disable --now lf-auxmgt-ui 2>/dev/null || true
rm -f /etc/systemd/system/lf-auxmgt-ui.service
systemctl daemon-reload
if [ "${1:-}" = "--purge" ]; then
    rm -rf /home/lanforge/lf-auxmgt-ui
else
    rm -rf /home/lanforge/lf-auxmgt-ui/backend/server.py /home/lanforge/lf-auxmgt-ui/frontend
    echo "Kept /home/lanforge/lf-auxmgt-ui/backend/data (saved networks); --purge removes it."
fi
echo "Removed lf-auxmgt-ui."
