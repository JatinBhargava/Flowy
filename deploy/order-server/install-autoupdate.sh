#!/usr/bin/env bash
# Install the order service's self-update (autoupdate.sh) as a systemd timer: every 10 minutes. Run once, as root;
# re-running is safe. setup.sh runs it too.
set -euo pipefail
cat > /etc/systemd/system/flowy-autoupdate.service <<'UNIT'
[Unit]
Description=Flowy order service: update to the latest main (outside market hours)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/bash /opt/flowy/deploy/order-server/autoupdate.sh
UNIT
cat > /etc/systemd/system/flowy-autoupdate.timer <<'UNIT'
[Unit]
Description=Check for Flowy order service updates every 10 minutes

[Timer]
OnBootSec=2min
OnCalendar=*:0/10
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now flowy-autoupdate.timer >/dev/null
systemctl --no-pager list-timers flowy-autoupdate.timer
