#!/usr/bin/env bash
# Flowy order service on a fresh Ubuntu 24.04 DigitalOcean droplet (Bangalore). Run once, as root:
#   curl -fsSL https://raw.githubusercontent.com/JatinBhargava/Flowy/main/deploy/order-server/setup.sh | bash
# Installs git, Caddy (HTTPS) and uv; puts the code in /opt/flowy; runs aitrader.order_service as the service
# "flowy-orders" (user "flowy", restarted if it stops); serves it at https://<droplet-ip>.sslip.io. Re-running is safe.
# Your keys go in /opt/flowy/server/.env (created with placeholders, readable only by the service): see the end.
set -euo pipefail

IP=$(curl -fsS http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address || curl -fsS https://ifconfig.me)
HOST="${IP//./-}.sslip.io"
echo "== droplet IP $IP → https://$HOST"

apt-get update -qq
apt-get install -y -qq git curl ufw debian-keyring debian-archive-keyring apt-transport-https >/dev/null
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi
timedatectl set-timezone Asia/Kolkata || true

# firewall: SSH and HTTPS only (80 for the certificate)
ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null

id flowy >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin flowy
if [ ! -d /opt/flowy/.git ]; then git clone -q https://github.com/JatinBhargava/Flowy.git /opt/flowy; else sudo -u flowy -H git -C /opt/flowy pull -q; fi
chown -R flowy:flowy /opt/flowy
sudo -u flowy -H bash -c 'command -v ~/.local/bin/uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh >/dev/null'
sudo -u flowy -H bash -c 'cd /opt/flowy/server && ~/.local/bin/uv sync --frozen --extra groww -q'

ENV=/opt/flowy/server/.env
if [ ! -f "$ENV" ]; then
  cat > "$ENV" <<'ENVEOF'
# Flowy order service settings. Readable only by the service. Fill in, then: systemctl restart flowy-orders
GROWW_API_KEY=
GROWW_API_SECRET=
GROWW_TOTP_API_KEY=
GROWW_TOTP_SECRET=
SUPABASE_URL=
SUPABASE_ANON_KEY=
OWNER_EMAILS=
# real orders stay off until this says on
FLOWY_REAL_ORDERS=off
FLOWY_MAX_ORDER_VALUE=25000
FLOWY_MAX_ORDERS_PER_DAY=10
ENVEOF
fi
chown flowy:flowy "$ENV"; chmod 600 "$ENV"

cat > /etc/systemd/system/flowy-orders.service <<'UNIT'
[Unit]
Description=Flowy order service (real orders to the owner's Groww account)
After=network-online.target
Wants=network-online.target

[Service]
User=flowy
WorkingDirectory=/opt/flowy/server
ExecStart=/home/flowy/.local/bin/uv run --frozen python -m aitrader.order_service
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/caddy/Caddyfile <<CADDY
$HOST {
  reverse_proxy 127.0.0.1:8080
}
CADDY
systemctl daemon-reload
systemctl enable --now flowy-orders >/dev/null 2>&1 || true
systemctl restart flowy-orders || true
systemctl reload caddy || systemctl restart caddy
bash /opt/flowy/deploy/order-server/install-autoupdate.sh >/dev/null   # follows main by itself, outside market hours

cat <<DONE

== Done. Next:
1. Register this IP with Groww (Trade API → API Keys → Add static IP):   $IP
2. Put your settings in $ENV :   nano $ENV
   (Groww keys as on your Mac; SUPABASE_URL and SUPABASE_ANON_KEY as on your Mac; OWNER_EMAILS = your Google email;
    FLOWY_REAL_ORDERS=on when you're ready), then:   systemctl restart flowy-orders
3. Check:   curl -s https://$HOST/health     → {"ok": true}
   Logs:    journalctl -u flowy-orders -n 50
   Updates: by itself every 10 minutes from main, outside market hours (journalctl -u flowy-autoupdate -n 50)
4. Give this address to Flowy's website (VITE_ORDER_URL):   https://$HOST
DONE
