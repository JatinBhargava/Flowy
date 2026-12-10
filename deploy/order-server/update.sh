#!/usr/bin/env bash
# Pull the latest code and restart the order service (run as root on the droplet). Stops at the first error.
set -euo pipefail
sudo -u flowy -H git -C /opt/flowy pull -q          # as the service's user: it owns the code
chown -R flowy:flowy /opt/flowy
sudo -u flowy -H bash -c 'cd /opt/flowy/server && ~/.local/bin/uv sync --frozen --extra groww -q'
systemctl restart flowy-orders && sleep 2 && systemctl --no-pager --lines=5 status flowy-orders
if systemctl is-enabled --quiet flowy-publisher 2>/dev/null; then systemctl restart flowy-publisher; fi   # install-publisher.sh
