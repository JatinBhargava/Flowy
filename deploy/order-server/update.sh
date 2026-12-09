#!/usr/bin/env bash
# Pull the latest code and restart the order service (run as root on the droplet).
set -euo pipefail
git -C /opt/flowy pull -q && chown -R flowy:flowy /opt/flowy
sudo -u flowy -H bash -c 'cd /opt/flowy/server && ~/.local/bin/uv sync --frozen --extra groww -q'
systemctl restart flowy-orders && sleep 2 && systemctl --no-pager --lines=5 status flowy-orders
