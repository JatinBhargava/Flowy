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
    # the stream ends with this viewer (22 Dec 2026: a closed viewer left journalctl running on the droplet): the remote
    # shell waits on its stdin, which closes with the SSH connection, then stops journalctl
    jc = "journalctl -f -n 1000 -o json --no-pager " + " ".join(f"-u {u}" for u in UNITS)
    cmd = SSH + [f"sh -c '{jc} & p=$!; cat >/dev/null; kill $p'"]
    while True:
        LINK.update(state="connecting", since=time.time())
        try:
            p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                                 bufsize=1)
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


MEM_CMD = ("free -m | awk '/Mem:|Swap:/{print $1, $2, $3, $4, $6, $7}'; echo '--'; "
           "for u in flowy-orders flowy-publisher; do echo $u $(systemctl show -p MemoryCurrent --value $u); done; "
           "echo '--'; ps -eo rss,pid,user,args --sort=-rss --no-headers | head -10")
NAMES = (("uv run", "uv launcher"), ("aitrader.order_service", "order service"), ("aitrader.publisher", "publisher"),
         ("systemd-journald", "system log (journald)"), ("journalctl", "log stream (this viewer)"), ("caddy", "Caddy (HTTPS)"),
         ("multipathd", "disk service (multipathd)"), ("sshd", "SSH"), ("snapd", "snap"), ("unattended", "auto-updates (apt)"))


def _name(args: str) -> str:
    """A plain name for a process from its command line (python children first, then the uv launcher)."""
    if "python" in args and "aitrader.order_service" in args and "uv run" not in args:
        return "order service"
    if "python" in args and "aitrader.publisher" in args and "uv run" not in args:
        return "publisher"
    for key, name in NAMES:
        if key in args:
            return name + (" for orders" if name == "uv launcher" and "order_service" in args else
                           " for publisher" if name == "uv launcher" and "publisher" in args else "")
    return args.split()[0].rsplit("/", 1)[-1][:30]


def memory() -> dict:
    """What fills the droplet's memory: the totals, the two services, the biggest processes."""
    out = subprocess.run(SSH + [MEM_CMD], capture_output=True, text=True, timeout=25).stdout
    parts = out.split("--\n")
    m: dict = {"top": [], "services": {}}
    for line in parts[0].splitlines():
        f = line.split()
        if f and f[0] == "Mem:":
            m.update(total=int(f[1]), used=int(f[2]), free=int(f[3]), cache=int(f[4]), avail=int(f[5]))
        elif f and f[0] == "Swap:":
            m.update(swap_total=int(f[1]), swap_used=int(f[2]))
    for line in (parts[1] if len(parts) > 1 else "").splitlines():
        f = line.split()
        if len(f) == 2 and f[1].isdigit():
            m["services"][f[0].replace("flowy-", "")] = round(int(f[1]) / 2**20)
    for line in (parts[2] if len(parts) > 2 else "").splitlines():
        f = line.split(None, 3)
        if len(f) == 4 and f[0].isdigit():
            m["top"].append({"mb": round(int(f[0]) / 1024), "pid": f[1], "user": f[2], "name": _name(f[3]),
                             "cmd": f[3][:160]})
    m["at"] = time.strftime("%H:%M:%S")
    return m


def status() -> None:
    while True:
        try:
            out = subprocess.run(SSH + [STATUS_CMD], capture_output=True, text=True, timeout=25).stdout.splitlines()
            orders, pub, mem, commit, clock, up = (out + [""] * 6)[:6]
            total, avail = (mem.split() + ["0", "0"])[:2]
            STATUS.clear()
            STATUS.update(ok=True, orders=orders, publisher=pub, mem_total=int(total or 0), mem_free=int(avail or 0),
                          commit=commit, clock=clock, uptime=up, at=time.strftime("%H:%M:%S"))
            try:
                STATUS["mem"] = memory()
            except Exception as exc:                        # noqa: BLE001
                STATUS["mem"] = {"error": f"{type(exc).__name__}"}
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
  #mem { margin-top:10px; padding:10px 12px; border:1px solid var(--line); border-radius:10px; background:var(--card) }
  .mbar { display:flex; height:22px; border-radius:6px; overflow:hidden; margin:6px 0 4px }
  .mbar span { display:flex; align-items:center; justify-content:center; font-size:11px; color:#0e0f11; white-space:nowrap; overflow:hidden }
  .mkey { display:flex; flex-wrap:wrap; gap:4px 14px; font-size:12px; color:var(--mute) } .mkey b { color:var(--ink) }
  .mkey i { display:inline-block; width:9px; height:9px; border-radius:2px; margin-right:4px; vertical-align:-1px }
  #mem table { width:100%; border-collapse:collapse; font-size:12px; margin-top:8px } #mem td { padding:2px 6px; border-top:1px solid var(--line) }
  #mem td.n { text-align:right; font-variant-numeric:tabular-nums; width:70px } #mem td.c { color:var(--mute); font-family:ui-monospace,Menlo,monospace; font-size:11px; word-break:break-all }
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
    <button id="memb">Memory</button>
    <span class="count" id="count"></span>
  </div>
  <div id="mem" hidden></div>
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
    drawMem(s.mem);
    const live = s.link && s.link.state === "live";
    document.getElementById("link").className = "dot" + (live ? " live" : "");
    document.getElementById("linktxt").textContent = live ? "live" : (s.link ? s.link.state : "…");
  } catch { document.getElementById("linktxt").textContent = "viewer stopped"; }
}
const memp = document.getElementById("mem"), memb = document.getElementById("memb");
const memOpen = () => { try { return localStorage.getItem("logs:mem") === "1"; } catch { return false; } };
const setMem = (v) => { memp.hidden = !v; memb.className = v ? "on" : ""; try { localStorage.setItem("logs:mem", v ? "1" : "0"); } catch {} };
memb.onclick = () => setMem(memp.hidden);
setMem(memOpen());
function drawMem(m) {
  if (!m) { memp.textContent = "Reading the droplet's memory…"; return; }
  if (m.error) { memp.textContent = "Memory not read: " + m.error; return; }
  const T = m.total || 1, o = m.services.orders || 0, p = m.services.publisher || 0;
  const other = Math.max(0, m.used - o - p);
  const segs = [["order service", o, "#e0b341"], ["publisher", p, "#60a5fa"], ["everything else", other, "#a78bfa"],
                ["disk cache (freed when needed)", m.cache, "#3a3f4a"], ["free", m.free, "#22c55e"]];
  const pct = (v) => (100 * v / T).toFixed(1) + "%";
  const sw = m.swap_total ? `${m.swap_used} of ${m.swap_total} MB` : "none";
  memp.innerHTML = `<div class="mkey"><span><b>Memory</b> ${m.total} MB · <b>${m.avail} MB available</b> to programs · swap used ${esc(sw)}</span><span style="margin-left:auto">${esc(m.at)}</span></div>
    <div class="mbar">${segs.map(([n, v, c]) => v > 0 ? `<span style="width:${pct(v)};background:${c}" title="${esc(n)}: ${v} MB">${v >= 60 ? v + " MB" : ""}</span>` : "").join("")}</div>
    <div class="mkey">${segs.map(([n, v, c]) => `<span><i style="background:${c}"></i>${esc(n)} <b>${v} MB</b></span>`).join("")}</div>
    <table>${(m.top || []).map((t) => `<tr><td class="n">${t.mb} MB</td><td>${esc(t.name)}</td><td class="c">${esc(t.cmd)}</td></tr>`).join("")}</table>`;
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
