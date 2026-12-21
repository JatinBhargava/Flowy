#!/usr/bin/env python3
"""Flowy droplet logs, live in your browser (user, 22 Dec 2026: "a software to get live logs from droplet instead of
giving commands every time"). Runs on your Mac; nothing is installed on the droplet and nothing is exposed anywhere.

    python3 tools/droplet-logs.py                 (or double-click "Flowy Logs.command" next to it in Finder)

One SSH connection (your existing key) streams the journal of the order service, the publisher and the update job
(journalctl -f) into a page at http://127.0.0.1:8799, which opens by itself:
    status bar   services up or down, free memory, the droplet's code version, its clock (every 30 s)
    filters      All · Errors · Orders · RSI 60 · Mr. Green · Claude · Telegram · Pulse; one service only; search
    controls     pause (the stream keeps collecting), follow the newest line, clear; sudo noise hidden unless asked
The SSH stream reconnects by itself if the connection drops. Ctrl+C in the terminal stops it.
Settings: FLOWY_DROPLET (default root@139.59.28.57), FLOWY_LOGS_PORT (default 8799). Python 3 standard library only.
"""
from __future__ import annotations

import json
import os
import subprocess
import threading
import time
import webbrowser
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = os.environ.get("FLOWY_DROPLET", "root@139.59.28.57")
PORT = int(os.environ.get("FLOWY_LOGS_PORT", "8799"))
UNITS = ("flowy-orders", "flowy-publisher", "flowy-autoupdate")
KEEP = 5000
SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=20",
       "-o", "ServerAliveCountMax=3", HOST]

LINES: deque = deque(maxlen=KEEP)
NEXT = [1]
COND = threading.Condition()
STATUS: dict = {"ok": False, "note": "connecting…"}
LINK = {"state": "connecting", "since": time.time()}


def _text(m) -> str:
    if isinstance(m, list):                                 # journald sends non-UTF-8 messages as byte lists
        return bytes(x & 0xFF for x in m).decode("utf-8", "replace")
    return str(m or "")


def _add(rec: dict) -> None:
    with COND:
        rec["id"] = NEXT[0]
        NEXT[0] += 1
        LINES.append(rec)
        COND.notify_all()


def stream() -> None:
    """journalctl -f over SSH, one JSON record a line; started again 5 s after any drop."""
    cmd = SSH + ["journalctl", "-f", "-n", "1000", "-o", "json", "--no-pager"] + [a for u in UNITS for a in ("-u", u)]
    while True:
        LINK.update(state="connecting", since=time.time())
        try:
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
            LINK.update(state="live", since=time.time())
            for line in p.stdout:
                try:
                    j = json.loads(line)
                except ValueError:
                    continue
                unit = (j.get("_SYSTEMD_UNIT") or j.get("UNIT") or "").replace(".service", "")
                _add({"t": int(j.get("__REALTIME_TIMESTAMP", "0")) // 1000, "unit": unit or "system",
                      "pri": int(j.get("PRIORITY", 6)), "msg": _text(j.get("MESSAGE")),
                      "who": j.get("SYSLOG_IDENTIFIER") or ""})
            p.wait()
        except Exception as exc:                            # noqa: BLE001
            _add({"t": int(time.time() * 1000), "unit": "viewer", "pri": 3, "msg": f"stream error: {exc}", "who": ""})
        LINK.update(state="reconnecting", since=time.time())
        _add({"t": int(time.time() * 1000), "unit": "viewer", "pri": 4, "msg": "connection to the droplet dropped: "
              "reconnecting in 5 s", "who": ""})
        time.sleep(5)


STATUS_CMD = ("systemctl is-active " + " ".join(UNITS[:2]) + "; free -m | awk '/Mem:/{print $2, $7}'; "
              "sudo -u flowy git -C /opt/flowy log -1 --format='%h %s' 2>/dev/null | cut -c1-90; "
              "TZ=Asia/Kolkata date '+%a %d %b %H:%M:%S'; uptime -p")


def status() -> None:
    while True:
        try:
            out = subprocess.run(SSH + [STATUS_CMD], capture_output=True, text=True, timeout=25).stdout.splitlines()
            orders, pub, mem, commit, clock, up = (out + [""] * 6)[:6]
            total, avail = (mem.split() + ["0", "0"])[:2]
            STATUS.clear()
            STATUS.update(ok=True, orders=orders, publisher=pub, mem_total=int(total or 0), mem_free=int(avail or 0),
                          commit=commit, clock=clock, uptime=up, at=time.strftime("%H:%M:%S"))
        except Exception as exc:                            # noqa: BLE001
            STATUS.clear()
            STATUS.update(ok=False, note=f"status not read: {type(exc).__name__}", at=time.strftime("%H:%M:%S"))
        time.sleep(30)


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: bytes, kind: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        if self.path == "/":
            return self._send(200, PAGE.encode(), "text/html; charset=utf-8")
        if self.path == "/status":
            return self._send(200, json.dumps({**STATUS, "link": LINK}).encode(), "application/json")
        if self.path.startswith("/events"):
            return self._events()
        self._send(404, b"not found", "text/plain")

    def _events(self) -> None:
        """Server-sent events: what's held, then each new line as it comes."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        last = 0
        try:
            while True:
                with COND:
                    new = [r for r in LINES if r["id"] > last]
                    if not new:
                        COND.wait(timeout=15)
                        new = [r for r in LINES if r["id"] > last]
                if new:
                    last = new[-1]["id"]
                    self.wfile.write(("data: " + json.dumps(new) + "\n\n").encode())
                else:
                    self.wfile.write(b": keep-alive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            return

    def log_message(self, *args):
        pass


PAGE = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Flowy · droplet logs</title>
<style>
  :root { --bg:#0e0f11; --card:#16181c; --line:#23262c; --ink:#e7e7e3; --mute:#8b8f98; --gain:#22c55e; --loss:#f05252;
          --mustard:#e0b341; --blue:#60a5fa; --violet:#a78bfa; --cyan:#22d3ee; }
  * { box-sizing:border-box } body { margin:0; background:var(--bg); color:var(--ink);
      font:13px/1.45 ui-sans-serif,-apple-system,"Segoe UI",sans-serif }
  header { position:sticky; top:0; z-index:2; background:var(--bg); border-bottom:1px solid var(--line); padding:10px 14px }
  .row { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
  .title { font-weight:700; font-size:15px; margin-right:6px }
  .pill { border:1px solid var(--line); border-radius:999px; padding:2px 9px; font-size:12px; color:var(--mute); white-space:nowrap }
  .pill b { color:var(--ink); font-weight:600 } .up { color:var(--gain)!important } .down { color:var(--loss)!important }
  .dot { display:inline-block; width:8px; height:8px; border-radius:50%; margin-right:5px; background:var(--mute) }
  .dot.live { background:var(--gain); animation:pulse 1.6s infinite } @keyframes pulse { 50% { opacity:.35 } }
  .controls { margin-top:8px } button, select, input { font:inherit; color:var(--ink); background:var(--card);
      border:1px solid var(--line); border-radius:8px; padding:4px 10px; cursor:pointer }
  button.on { background:var(--ink); color:var(--bg); border-color:var(--ink) } input { cursor:text; min-width:200px }
  label { color:var(--mute); font-size:12px; display:flex; align-items:center; gap:4px; cursor:pointer }
  #log { font:12px/1.5 ui-monospace,"SF Mono",Menlo,monospace; padding:6px 0 40px }
  .l { display:grid; grid-template-columns:72px 92px 1fr; gap:10px; padding:1px 14px; border-left:3px solid transparent }
  .l:hover { background:#15171b } .t { color:var(--mute) } .u { font-weight:600 } .m { white-space:pre-wrap; word-break:break-word }
  .u-flowy-orders { color:var(--mustard) } .u-flowy-publisher { color:var(--blue) } .u-flowy-autoupdate { color:var(--violet) }
  .u-viewer { color:var(--cyan) } .err { border-left-color:var(--loss); background:#1d1214 } .err .m { color:#ffb4b4 }
  .warn { border-left-color:var(--mustard) } .hit { background:#3a3410; color:#ffe58a; border-radius:2px }
  .tag { display:inline-block; font-size:10px; padding:0 5px; border-radius:4px; margin-right:6px; background:#22252b; color:var(--mute) }
  #empty { color:var(--mute); padding:20px 14px } .count { color:var(--mute); font-size:12px; margin-left:auto }
</style></head><body>
<header>
  <div class="row">
    <span class="title">Flowy droplet</span>
    <span class="pill"><span id="link" class="dot"></span><span id="linktxt">connecting…</span></span>
    <span class="pill">orders <b id="s-orders">…</b></span>
    <span class="pill">publisher <b id="s-pub">…</b></span>
    <span class="pill">memory free <b id="s-mem">…</b></span>
    <span class="pill">code <b id="s-commit">…</b></span>
    <span class="pill">droplet clock <b id="s-clock">…</b></span>
  </div>
  <div class="row controls">
    <span id="topics"></span>
    <select id="unit"><option value="">all services</option><option value="flowy-orders">order service</option>
      <option value="flowy-publisher">publisher</option><option value="flowy-autoupdate">update job</option></select>
    <input id="q" placeholder="search…  (e.g. BELRISE, 401, RSI 60)">
    <button id="pause">Pause</button>
    <label><input type="checkbox" id="follow" checked style="min-width:0"> follow newest</label>
    <label><input type="checkbox" id="noise" style="min-width:0"> show sudo noise</label>
    <button id="clear">Clear</button>
    <span class="count" id="count"></span>
  </div>
</header>
<div id="log"><div id="empty">Waiting for the droplet's logs…</div></div>
<script>
const TOPICS = {
  "All": null,
  // a real problem: journald priority, Python's ERROR / CRITICAL, a traceback, an HTTP 4xx / 5xx answer, "failed"
  "Errors": (r) => r.pri <= 3 || / (ERROR|CRITICAL) |Traceback|Exception:|HTTP\/[\d.]+" [45]\d\d|\bfailed\b|refused/.test(r.msg),
  "Orders": (r) => r.unit === "flowy-orders" || /order|autotrade|plan|groww/i.test(r.msg),
  "RSI 60": (r) => /rsi ?60|rsi60/i.test(r.msg),
  "Mr. Green": (r) => /green/i.test(r.msg),
  "Claude": (r) => /anthropic|green ai/i.test(r.msg),
  "Telegram": (r) => /telegram|notify/i.test(r.msg),
  "Pulse": (r) => /pulse/i.test(r.msg),
};
// the update job's sudo lines and systemd's start / finish lines for it, every 10 minutes
const NOISE = (r) => /pam_unix\(sudo:session\)|sudo:\s+root : |^\s*(flowy|root) : PWD=/.test(r.msg)
  || (r.who === "systemd" && /flowy-autoupdate\.service/.test(r.msg) && !/fail/i.test(r.msg));
const WARN = (r) => r.pri === 4 || / WARNING /.test(r.msg);
let topic = "All", paused = false, all = [], held = [];
const log = document.getElementById("log"), q = document.getElementById("q"), unit = document.getElementById("unit");
const follow = document.getElementById("follow"), noise = document.getElementById("noise");
const tbar = document.getElementById("topics");
for (const k of Object.keys(TOPICS)) {
  const b = document.createElement("button"); b.textContent = k; if (k === topic) b.className = "on";
  b.onclick = () => { topic = k; [...tbar.children].forEach((x) => x.className = x === b ? "on" : ""); redraw(); };
  tbar.appendChild(b); tbar.append(" ");
}
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const time = (ms) => new Date(ms).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour12: false });
const shown = (r) => (noise.checked || !NOISE(r)) && (!unit.value || r.unit === unit.value)
  && (!TOPICS[topic] || TOPICS[topic](r)) && (!q.value || r.msg.toLowerCase().includes(q.value.toLowerCase()));
function line(r) {
  const d = document.createElement("div");
  const isErr = TOPICS.Errors(r);
  d.className = "l" + (isErr ? " err" : WARN(r) ? " warn" : "");
  let m = esc(r.msg);
  if (q.value) m = m.replace(new RegExp(q.value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), (x) => `<span class="hit">${x}</span>`);
  const who = r.who && !["uv", "python", "bash", "sudo"].includes(r.who) ? `<span class="tag">${esc(r.who)}</span>` : "";
  d.innerHTML = `<span class="t">${time(r.t)}</span><span class="u u-${r.unit}">${r.unit === "init.scope" ? "systemd" : r.unit.replace("flowy-", "")}</span><span class="m">${who}${m}</span>`;
  return d;
}
function count() { document.getElementById("count").textContent = `${log.querySelectorAll(".l").length} shown · ${all.length} held${paused ? ` · paused (${held.length} new)` : ""}`; }
function redraw() {
  log.innerHTML = ""; const rows = all.filter(shown).slice(-1500);
  if (!rows.length) log.innerHTML = '<div id="empty">Nothing matches yet.</div>';
  const f = document.createDocumentFragment(); rows.forEach((r) => f.appendChild(line(r))); log.appendChild(f);
  if (follow.checked) window.scrollTo(0, document.body.scrollHeight); count();
}
function take(rs) {
  all.push(...rs); if (all.length > 4000) all = all.slice(-4000);
  if (paused) { held.push(...rs); count(); return; }
  const em = document.getElementById("empty"); const f = document.createDocumentFragment(); let n = 0;
  for (const r of rs) if (shown(r)) { f.appendChild(line(r)); n++; }
  if (n && em) em.remove(); log.appendChild(f);
  while (log.children.length > 1500) log.firstChild.remove();
  if (follow.checked && n) window.scrollTo(0, document.body.scrollHeight); count();
}
[q, unit, noise].forEach((x) => x.addEventListener("input", redraw));
document.getElementById("pause").onclick = (e) => {
  paused = !paused; e.target.textContent = paused ? "Resume" : "Pause"; e.target.className = paused ? "on" : "";
  if (!paused) { held = []; redraw(); } else count();
};
document.getElementById("clear").onclick = () => { all = []; held = []; redraw(); };
new EventSource("/events").onmessage = (e) => take(JSON.parse(e.data));
async function status() {
  try {
    const s = await (await fetch("/status")).json();
    const set = (id, v, good) => { const el = document.getElementById(id); el.textContent = v || "…"; el.className = good === undefined ? "" : good ? "up" : "down"; };
    set("s-orders", s.orders, s.orders === "active"); set("s-pub", s.publisher, s.publisher === "active");
    set("s-mem", s.mem_total ? `${s.mem_free} of ${s.mem_total} MB` : "", s.mem_free > 150);
    set("s-commit", s.commit); set("s-clock", s.clock);
    const live = s.link && s.link.state === "live";
    document.getElementById("link").className = "dot" + (live ? " live" : "");
    document.getElementById("linktxt").textContent = live ? "live" : (s.link ? s.link.state : "…");
  } catch { document.getElementById("linktxt").textContent = "viewer stopped"; }
}
status(); setInterval(status, 5000);
</script></body></html>"""


def main() -> None:
    threading.Thread(target=stream, daemon=True, name="stream").start()
    threading.Thread(target=status, daemon=True, name="status").start()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = f"http://127.0.0.1:{PORT}/"
    print(f"Flowy droplet logs: {url}   (Ctrl+C to stop)")
    if not os.environ.get("FLOWY_LOGS_NO_BROWSER"):
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
