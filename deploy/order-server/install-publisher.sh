#!/usr/bin/env bash
# Install the publisher (server/aitrader/publisher.py) next to the order service: the website's data every 5 minutes
# from this droplet, in place of the Cloudflare cron + GitHub job (which then only runs if this stops). Run once, as
# root; re-running is safe. Before: put the Supabase write key in /opt/flowy/server/.env:
#   SUPABASE_SERVICE_KEY=...      (Supabase → Project settings → API keys → service_role / secret)
# Both services then share one Groww login a day (GROWW_TOKEN_FILE), so neither invalidates the other's token.
# It restarts the order service for that, so it refuses during market hours (IST weekdays 09:00–15:35).
set -euo pipefail
hm=$(TZ=Asia/Kolkata date +%H%M); dow=$(TZ=Asia/Kolkata date +%u)
if [ "$dow" -le 5 ] && [ "$hm" -ge 0900 ] && [ "$hm" -lt 1535 ]; then
  echo "market hours: run this after 15:35 IST (it restarts the order service)"; exit 1
fi
ENV=/opt/flowy/server/.env
if ! grep -q '^SUPABASE_SERVICE_KEY=.\+' "$ENV"; then
  echo "add SUPABASE_SERVICE_KEY=... to $ENV first (the publisher writes the website's data with it)"; exit 1
fi
TOKEN=/home/flowy/.flowy/groww-token.json
install -d -o flowy -g flowy -m 700 /home/flowy/.flowy

mkdir -p /etc/systemd/system/flowy-orders.service.d
cat > /etc/systemd/system/flowy-orders.service.d/token.conf <<CONF
[Service]
Environment=GROWW_TOKEN_FILE=$TOKEN
CONF

cat > /etc/systemd/system/flowy-publisher.service <<UNIT
[Unit]
Description=Flowy publisher (the website's data every 5 minutes; paper only, places no order)
After=network-online.target flowy-orders.service
Wants=network-online.target

[Service]
User=flowy
WorkingDirectory=/opt/flowy/server
Environment=GROWW_TOKEN_FILE=$TOKEN
ExecStart=/home/flowy/.local/bin/uv run --frozen python -m aitrader.publisher
Restart=always
RestartSec=30
Nice=5
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl restart flowy-orders
systemctl enable --now flowy-publisher >/dev/null 2>&1
systemctl restart flowy-publisher
sleep 3
systemctl --no-pager --lines=8 status flowy-publisher || true
cat <<DONE

== Publisher installed. Logs: journalctl -u flowy-publisher -n 50
   The Cloudflare clock starts nothing while its heartbeat is fresh (once cloudflare/ is deployed with that check).
   Stop it (the cloud job takes over within 15 minutes):  systemctl disable --now flowy-publisher
DONE
