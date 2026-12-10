#!/usr/bin/env bash
# Keep the order service on the latest main by itself (run as root by flowy-autoupdate.timer every 10 minutes; install
# with install-autoupdate.sh). Pulls only; nothing on GitHub can reach the droplet.
#   no new commit                         → nothing
#   new commits, none in server/ or here  → fast-forward the code, no restart (website and docs changes)
#   server changes during market hours    → wait (IST weekdays 09:00–15:35), so no plan or open trade is interrupted
#   server changes otherwise              → update.sh (pull, uv sync, restart), then /health; if the new version
#                                            doesn't come up: back to the old commit, restarted, and that commit is
#                                            skipped until a newer one arrives
# Logs: journalctl -u flowy-autoupdate -n 50
set -euo pipefail

main() {
  local repo=/opt/flowy bad=/var/lib/flowy-autoupdate.bad
  local G="sudo -u flowy -H git -C $repo"
  $G fetch -q origin main
  local old new
  old=$($G rev-parse HEAD); new=$($G rev-parse origin/main)
  [ "$old" = "$new" ] && return 0
  if [ -f "$bad" ] && [ "$(cat "$bad")" = "$new" ]; then return 0; fi          # this commit failed before
  local changed
  changed=$($G diff --name-only "$old" "$new" -- server deploy/order-server | grep -v '^server/tests/' || true)
  if [ -z "$changed" ]; then
    $G merge -q --ff-only origin/main && echo "code at ${new:0:7} (no server change: no restart)"
    return 0
  fi
  local hm dow
  hm=$(TZ=Asia/Kolkata date +%H%M); dow=$(TZ=Asia/Kolkata date +%u)
  if [ "$dow" -le 5 ] && [ "$hm" -ge 0900 ] && [ "$hm" -lt 1535 ]; then
    echo "server change ${new:0:7} waits for the close (market hours)"
    return 0
  fi
  echo "updating ${old:0:7} → ${new:0:7}:"; echo "$changed" | sed 's/^/  /'
  if bash $repo/deploy/order-server/update.sh >/dev/null && sleep 8 && systemctl is-active --quiet flowy-orders \
      && curl -fsS -m 10 http://127.0.0.1:8080/health >/dev/null; then
    rm -f "$bad"
    echo "updated to ${new:0:7}: service up"
    return 0
  fi
  echo "${new:0:7} did not come up: back to ${old:0:7}"
  echo "$new" > "$bad"
  $G reset -q --hard "$old"
  sudo -u flowy -H bash -c 'cd /opt/flowy/server && ~/.local/bin/uv sync --frozen --extra groww -q'
  systemctl restart flowy-orders
  if systemctl is-enabled --quiet flowy-publisher 2>/dev/null; then systemctl restart flowy-publisher; fi
  return 1
}

main "$@"       # all in a function: bash reads it whole before the pull can change this file
exit $?
