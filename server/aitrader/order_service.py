"""The order service: real orders to the owner's own Groww account from a cloud server with a fixed IP (user, 9 Dec 2026).

Runs on a small DigitalOcean droplet (deploy/order-server/setup.sh), behind Caddy for HTTPS. The website calls it only
for a signed-in OWNER; everyone else is refused. It adds nothing to the rules: every order goes through
aitrader/live_orders.py (off unless FLOWY_REAL_ORDERS=on, preview + one-time 60 s code, value and per-day limits, NSE
cash only, market hours, audit log in runs/orders/).

    GET  /orders           settings, today's log, today's Groww orders
    GET  /orders/green     Mr. Green on the owner's open Groww positions: hold / tighten / exit (green_positions.py; read only)
    GET  /orders/manual    the owner's trades placed from the RSI 60 board today (manual_trades.py)
    GET  /orders/groww     the owner's Groww positions today, cash and F&O, with live P/L (groww_today.py; read only)
    GET  /orders/cleanup   the clean-up batch (cleanup.py): settings, the last runs, and what would go now (a preview)
    GET  /orders/events?day=&bus=&topic=&q=&limit=   the event logs (events.read): every event, who finished it, who failed
    GET  /orders/agent                                Dr. Kungfu Panda (agent/panda.py): both modes, rules, the days' traces
    POST /orders/agent/live {mode: auto|off}           its live switch; live is shadow only, it never sends an order
    POST /orders/agent/index {do: mode, mode: off|confirm|auto, risk_pct} · {do: place|skip|exit, id}   its index agent's REAL ORDERS
                                                       (index_live.py): one lot of an index option on its signals
    POST /orders/cleanup/settings {nightly, at, keep: {kind: days}, on: {kind: bool}, scan_times}  → saved
    POST /orders/cleanup/run {dry, only: [kinds]}  → the run (dry: counts only, nothing deleted)
    POST /orders/manual/preview {sym, qty, kind LMT|MKT, limit, sl, target, trail} → checked, a one-time code
    POST /orders/manual/place {code} · /orders/manual/cancel {id} · /orders/manual/exit {id}   REAL ORDERS
    POST /orders/preview   {sym, side, qty, product, order_type, price}  → the checked order and a one-time code
    POST /orders/place     {code}                                        → sent to Groww

Who may call: a request must carry the caller's Supabase sign-in token (Authorization: Bearer …). The service asks
Supabase who that is (/auth/v1/user) and allows only the emails in OWNER_EMAILS. Browsers are allowed only from the
site's own addresses (ORDER_ALLOWED_ORIGINS). Settings, all from /opt/flowy/server/.env on the droplet:

    GROWW_API_KEY, GROWW_API_SECRET / GROWW_TOTP_*      the owner's Groww login (as on the Mac)
    SUPABASE_URL, SUPABASE_ANON_KEY                     to check sign-in tokens (the public key; nothing secret)
    OWNER_EMAILS=you@gmail.com                           who may place orders (comma-separated)
    FLOWY_REAL_ORDERS=on, FLOWY_MAX_ORDER_VALUE, FLOWY_MAX_ORDERS_PER_DAY

    uv run python -m aitrader.order_service            (listens on 127.0.0.1:8080; Caddy serves it over HTTPS)
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .secrets import load_env

log = logging.getLogger("order_service")
SITES = "https://flowy-drab.vercel.app,https://flowy-jatin-second.vercel.app"
_who: dict[str, tuple[float, str | None]] = {}
_who_lock = threading.Lock()


def config() -> dict:
    load_env()
    return {"supabase": os.environ.get("SUPABASE_URL", "").rstrip("/"), "anon": os.environ.get("SUPABASE_ANON_KEY", ""),
            "owners": {e.strip().lower() for e in os.environ.get("OWNER_EMAILS", "").split(",") if e.strip()},
            "origins": {o.strip() for o in os.environ.get("ORDER_ALLOWED_ORIGINS", SITES).split(",") if o.strip()}}


def email_for(token: str, cfg: dict, ask=None) -> str | None:
    """The signed-in email behind a Supabase token (cached a minute), or None if the token isn't valid."""
    now = time.time()
    with _who_lock:
        hit = _who.get(token)
        if hit and hit[0] > now:
            return hit[1]
    if ask is None:
        def ask(t):
            req = urllib.request.Request(f"{cfg['supabase']}/auth/v1/user", headers={"apikey": cfg["anon"], "Authorization": f"Bearer {t}"})
            try:
                with urllib.request.urlopen(req, timeout=10) as r:
                    return json.loads(r.read()).get("email")
            except (urllib.error.URLError, ValueError):
                return None
    email = ask(token)
    with _who_lock:
        if len(_who) > 500:
            _who.clear()
        _who[token] = (now + 60, email)
    return email


def authorise(headers, cfg: dict, ask=None) -> tuple[bool, str]:
    """(allowed, reason). Allowed only for a valid sign-in token whose email is an owner, from an allowed origin."""
    origin = headers.get("Origin")
    if origin and origin not in cfg["origins"]:
        return False, "not from Flowy's website"
    auth = headers.get("Authorization") or ""
    if not auth.startswith("Bearer ") or not cfg["owners"]:
        return False, "sign in as the owner"
    email = email_for(auth[7:], cfg, ask)
    if not email:
        return False, "sign-in expired: sign in again"
    if email.lower() not in cfg["owners"]:
        return False, "orders are only for the owner's account"
    return True, email


_funds: dict = {"t": 0.0, "v": None}
_funds_lock = threading.Lock()


def wallet(fetch=None, max_age: float = 15.0) -> dict:
    """The owner's Groww cash for the website's wallet chip, asked of Groww at most every 15 seconds."""
    with _funds_lock:
        if _funds["v"] is not None and time.time() - _funds["t"] < max_age:
            return _funds["v"]
        if fetch is None:
            from .scanner import _groww
            from .autotrade import _retry                               # Groww's login ends each morning: this logs in again
            g = _groww()                                                # (23 Dec 2026: with the order plan off nobody did,
            fetch = lambda: _retry(g.get_available_margin_details, timeout=15) or {}   # noqa: E731   and Place / Instant hid)
        r = fetch()
        eq = r.get("equity_margin_details") or {}
        from datetime import datetime
        from .config import IST
        v = {"ok": True, "cash": float(r.get("clear_cash") or 0), "used": float(r.get("net_margin_used") or 0),
             "mis_available": float(eq.get("mis_balance_available") or 0), "cnc_available": float(eq.get("cnc_balance_available") or 0),
             "at": datetime.now(IST).strftime("%H:%M:%S")}
        _funds.update(t=time.time(), v=v)
        return v


def _agent_view() -> dict:
    """Dr. Kungfu Panda with his index agent's real trades (index_live.py)."""
    from . import index_live
    from .agent import panda
    out = panda.view()
    if out.get("index"):
        try:
            out["index"]["real"] = index_live.view()
        except Exception as exc:                                          # noqa: BLE001
            log.warning("index live not read: %s", exc)
    return out


def make_handler(cfg: dict, runner=None):
    from . import autotrade, live_orders

    class Handler(BaseHTTPRequestHandler):
        def _cors(self):
            origin = self.headers.get("Origin")
            if origin in cfg["origins"]:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Max-Age", "600")

        def _send(self, code: int, body: dict):
            raw = json.dumps(body, default=str).encode()
            try:
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Cache-Control", "no-store")
                self._cors()
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            except (BrokenPipeError, ConnectionResetError):
                # the browser stopped waiting (22 Dec 2026: a slow positions check) and closed: nothing to answer
                self.close_connection = True

        def do_OPTIONS(self):  # noqa: N802
            self.send_response(204)
            self._cors()
            self.end_headers()

        def _gate(self) -> str | None:
            ok, why = authorise(self.headers, cfg)
            if not ok:
                self._send(403, {"ok": False, "error": why})
                return None
            return why

        def do_GET(self):  # noqa: N802
            if self.path.rstrip("/") == "/health":
                return self._send(200, {"ok": True})
            if self.path.rstrip("/") == "/orders/funds":                # the owner's Groww cash (wallet chip)
                if self._gate():
                    try:
                        self._send(200, wallet())
                    except Exception as exc:                              # noqa: BLE001
                        self._send(200, {"ok": False, "error": f"Groww didn't answer: {exc}"})
                return
            if self.path.rstrip("/") == "/orders/green":                # Mr. Green on the owner's open positions
                if self._gate():
                    try:
                        from . import green_positions
                        out = green_positions.view()
                    except Exception as exc:                              # noqa: BLE001
                        log.warning("green positions failed: %s", exc)
                        out = {"ok": False, "error": f"Groww didn't answer: {exc}"}
                    self._send(200, out)
                return
            if self.path.rstrip("/") == "/orders/groww":                # the owner's Groww positions today, live P/L
                if self._gate():
                    try:
                        from . import groww_today
                        out = groww_today.view()
                    except Exception as exc:                              # noqa: BLE001
                        log.warning("groww today failed: %s", exc)
                        out = {"ok": False, "error": f"Groww didn't answer: {exc}"}
                    self._send(200, out)
                return
            if self.path.split("?")[0].rstrip("/") == "/orders/cleanup":  # the clean-up batch: settings, runs, a preview
                if self._gate():
                    from . import cleanup
                    from .cloud import Supabase
                    try:                                                  # ?quick: no preview (the menu's owner check)
                        preview = {} if "quick" in self.path else cleanup.run(Supabase(), dry=True, by="preview")["result"]
                    except Exception as exc:                              # noqa: BLE001
                        preview = {"error": str(exc)[:120]}
                    self._send(200, {"ok": True, "settings": cleanup.settings(), "kinds": {k: {"what": v[0], "least": v[2], "most": v[3]}
                                                                                         for k, v in cleanup.KINDS.items()},
                                     "preview": preview, "runs": [r for r in cleanup.history() if r.get("by") != "preview"][:10]})
                return
            if self.path.rstrip("/") == "/orders/agent":                # Dr. Kungfu Panda, the owner's trading agent
                if self._gate():
                    try:
                        out = _agent_view()
                    except Exception as exc:                              # noqa: BLE001
                        log.warning("agent view failed: %s", exc)
                        out = {"ok": False, "error": str(exc)[:200]}
                    self._send(200, out)
                return
            if self.path.split("?")[0].rstrip("/") == "/orders/events":   # the owner's event log viewer
                if self._gate():
                    from urllib.parse import parse_qs, urlparse
                    from . import events
                    a = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                    try:
                        limit = int(a.get("limit") or 300)
                    except ValueError:
                        limit = 300
                    self._send(200, {"ok": True, **events.read(a.get("day"), a.get("bus"), a.get("topic"), a.get("q"), limit)})
                return
            if self.path.rstrip("/") == "/orders/manual":               # the owner's own trades from the board
                if self._gate():
                    from . import manual_trades
                    self._send(200, manual_trades.view())
                return
            if self.path.rstrip("/") == "/orders/auto":                 # automatic trading: state + today's log
                if self._gate():
                    self._send(200, autotrade.view(runner))
                return
            if self.path.rstrip("/") != "/orders":
                return self._send(404, {"ok": False, "error": "not found"})
            who = self._gate()
            if who:
                self._send(200, {**live_orders.status(), "owner": who})

        def do_POST(self):  # noqa: N802
            if self.path not in ("/orders/preview", "/orders/place", "/orders/auto", "/orders/auto/loss",
                                 "/orders/auto/resume", "/orders/auto/refill", "/orders/auto/slots",
                                 "/orders/auto/also", "/orders/manual/preview", "/orders/manual/place",
                                 "/orders/manual/cancel", "/orders/manual/exit", "/orders/cleanup/settings",
                                 "/orders/cleanup/run", "/orders/agent/live", "/orders/agent/index"):
                return self._send(404, {"ok": False, "error": "not found"})
            who = self._gate()
            if not who:
                return
            if "application/json" not in (self.headers.get("Content-Type") or ""):
                return self._send(400, {"ok": False, "error": "send JSON"})
            try:
                n = min(int(self.headers.get("Content-Length") or 0), 10_000)
                body = json.loads(self.rfile.read(n) or b"{}")
                if self.path == "/orders/agent/live":                       # Dr. Kungfu Panda's live switch (shadow only)
                    from .agent import panda
                    panda.set_live(str(body.get("mode") or ""))
                    log.info("agent live set to %s by %s", body.get("mode"), who)
                    return self._send(200, _agent_view())
                if self.path == "/orders/agent/index":                      # its index agent's REAL orders
                    from . import index_live
                    do = str(body.get("do") or "")
                    why = None
                    if do == "mode":
                        try:
                            index_live.set_mode(body.get("mode"), body.get("risk_pct"))
                        except ValueError as exc:
                            return self._send(400, {"ok": False, "error": str(exc)})
                    elif do in ("place", "skip", "exit"):
                        why = index_live.act(do, str(body.get("id") or ""))
                    else:
                        return self._send(400, {"ok": False, "error": "do is mode, place, skip or exit"})
                    log.info("index live: %s %s %s by %s: %s", do, body.get("mode") or body.get("id"), body.get("risk_pct") or "", who, why or "ok")
                    return self._send(200, {**_agent_view(), "said": why})
                if self.path.startswith("/orders/cleanup/"):               # the clean-up batch, by hand
                    from . import cleanup
                    if self.path.endswith("settings"):
                        s = cleanup.save_settings(body)
                        log.info("cleanup settings changed by %s", who)
                        return self._send(200, {"ok": True, "settings": s})
                    from .cloud import Supabase
                    only = [k for k in (body.get("only") or []) if k in cleanup.KINDS] or None
                    run = cleanup.run(Supabase(), dry=bool(body.get("dry")), only=only, by="owner")
                    log.info("cleanup %s by %s: %s", "preview" if body.get("dry") else "run", who, run["result"])
                    return self._send(200, {"ok": True, "run": run})
                if self.path.startswith("/orders/manual/"):                # the owner's trades from the board
                    from . import manual_trades
                    what = self.path.rsplit("/", 1)[1]
                    if what == "preview":
                        out = manual_trades.preview(body)
                    elif what == "place":
                        out = manual_trades.place(body.get("code"))
                    else:
                        out = manual_trades.request(str(body.get("id") or ""), what)
                    log.info("manual %s %s by %s: %s", what, body.get("sym") or body.get("id") or "", who,
                             "ok" if out.get("ok") else out.get("error"))
                    return self._send(200, out)
                if self.path == "/orders/auto/refill":                      # opt-in: refill freed slots
                    try:
                        autotrade.set_refill(bool(body.get("on")), int(body.get("max") or 3))
                    except (ValueError, TypeError) as exc:
                        return self._send(400, {"ok": False, "error": str(exc)})
                    log.info("autotrade refill set to %s / %s by %s", body.get("on"), body.get("max"), who)
                    return self._send(200, autotrade.view(runner))
                if self.path == "/orders/auto/also":                        # extra strategies run in shadow
                    try:
                        keys = body.get("keys") or []
                        if not isinstance(keys, list):
                            raise ValueError("keys must be a list")
                        autotrade.set_also(keys)
                    except (ValueError, TypeError) as exc:
                        return self._send(400, {"ok": False, "error": str(exc)})
                    log.info("autotrade extra shadow strategies set to %s by %s", body.get("keys"), who)
                    return self._send(200, autotrade.view(runner))
                if self.path == "/orders/auto/slots":                       # stocks a day: from the next plan
                    try:
                        autotrade.set_slots(body.get("slots"))
                    except ValueError as exc:
                        return self._send(400, {"ok": False, "error": str(exc)})
                    log.info("autotrade stocks a day set to %s by %s", body.get("slots"), who)
                    return self._send(200, autotrade.view(runner))
                if self.path == "/orders/auto/resume":                      # shadow: lift today's reached limit
                    try:
                        autotrade.request_resume()
                    except ValueError as exc:
                        return self._send(400, {"ok": False, "error": str(exc)})
                    log.info("autotrade day resume asked by %s", who)
                    return self._send(200, autotrade.view(runner))
                if self.path == "/orders/auto/loss":                        # the daily loss limit: any time
                    try:
                        autotrade.set_loss(body.get("loss"))
                    except (ValueError, TypeError) as exc:
                        return self._send(400, {"ok": False, "error": str(exc)})
                    log.info("autotrade loss limit set to %s by %s", body.get("loss"), who)
                    return self._send(200, autotrade.view(runner))
                if self.path == "/orders/auto":                             # choose the strategy in use and the mode
                    try:
                        autotrade.set_state(body.get("strategy"), str(body.get("mode") or "off"))
                    except ValueError as exc:
                        return self._send(400, {"ok": False, "error": str(exc)})
                    log.info("autotrade set to %s / %s by %s", body.get("strategy"), body.get("mode"), who)
                    return self._send(200, autotrade.view(runner))
                out = live_orders.preview(body) if self.path.endswith("preview") else live_orders.place(body.get("code"))
                log.info("%s %s by %s: %s", self.path, (out.get("order") or {}).get("sym"), who, "ok" if out.get("ok") else out.get("error"))
                self._send(200, out)
            except Exception as exc:                                      # noqa: BLE001
                log.exception("order route failed")
                self._send(500, {"ok": False, "error": f"{type(exc).__name__}: {exc}"})

        def log_message(self, *args):
            pass

    return Handler


def main(port: int = 8080) -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    cfg = config()
    if not cfg["owners"] or not cfg["supabase"] or not cfg["anon"]:
        raise SystemExit("Set OWNER_EMAILS, SUPABASE_URL and SUPABASE_ANON_KEY in server/.env")
    log.info("order service on 127.0.0.1:%s for %s owner(s); real orders %s", port, len(cfg["owners"]),
             "ON" if os.environ.get("FLOWY_REAL_ORDERS", "").lower() == "on" else "off")
    from .autotrade import Runner
    runner = Runner()
    runner.start()                                                       # shadow trading, if a strategy is in use
    from . import manual_trades, order_feed
    manual_trades.CLOUD_COPY = True                                      # trades copied to table real_orders
    manual_trades.start()                                                # the owner's RSI 60 trades: SL, target, 1R
    from . import index_live
    index_live.start()                                                   # the index agent's real trades, when switched on
    order_feed.start()                                                   # Groww's order updates wake its watcher at once
    ThreadingHTTPServer(("127.0.0.1", port), make_handler(cfg, runner)).serve_forever()


if __name__ == "__main__":
    main(int(os.environ.get("ORDER_PORT") or 8080))
