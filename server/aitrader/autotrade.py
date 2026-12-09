"""Automatic trading of one strategy on the owner's Groww account (user, 9 Dec 2026). SHADOW MODE ONLY for now.

The owner marks one strategy "in use" (today: ORB · RVOL ≥ 2, as chosen) and a mode:

    off      nothing
    shadow   every trading morning, right after the 15-minute range (09:31), the order server runs the strategy's own
             scan, reads the real Groww balance and sizes the day's picks the way the Watchlist book does, then follows
             them on today's 5-minute candles with the book's exact rules (aitrader/intraday5.py: entry beyond the
             range, stop at the other side, the 2R lock stepping 0.5R, out at 15:14). It logs what it would have sent.
             NO ORDER IS SENT.
    live     not built yet: it comes after the owner has reviewed some shadow days (it would place a stop-entry at the
             breakout, then the stop and the lock, and square off by 15:14)

Sizing, as the Watchlist's ORB · RVOL ≥ 2 book, with the real balance in place of its ₹2L purse:
    purse      Groww's clear_cash (cash in the account) at 09:31
    each pick  risk 1 % of the purse; position value ≤ purse × 5 (MIS) ÷ 5 slots, and ≤ Groww's mis_balance_available
    caps       FLOWY_MAX_ORDER_VALUE (a position's value) and FLOWY_MAX_ORDERS_PER_DAY (entries; exits never count)
State and logs on the order server: runs/autotrade/state.json and runs/autotrade/YYYY-MM-DD.json.
"""
from __future__ import annotations

import json
import logging
import threading
import time as _time
from datetime import datetime, time
from pathlib import Path

import numpy as np

from .config import IST

log = logging.getLogger("autotrade")
DIR = Path("runs/autotrade")
STATE = DIR / "state.json"
AUTOMATABLE = {"orb2": "ORB · RVOL ≥ 2", "orb5": "ORB · RVOL ≥ 5"}     # books in aitrader/intraday5.py
MODES = ("off", "shadow")                                              # "live" after the shadow review
PLAN_AT, STOP_AT = time(9, 31), time(15, 20)
FOLLOW_EVERY = 120                                                     # seconds


def load_state() -> dict:
    try:
        return json.loads(STATE.read_text())
    except (OSError, ValueError):
        return {"strategy": None, "mode": "off"}


def set_state(strategy: str | None, mode: str) -> dict:
    if mode not in MODES:
        raise ValueError("mode must be off or shadow (live comes after the shadow review)")
    if strategy is not None and strategy not in AUTOMATABLE:
        raise ValueError("this strategy can't be automated yet")
    st = {"strategy": strategy if mode != "off" else strategy, "mode": mode,
          "changed": datetime.now(IST).isoformat(timespec="seconds")}
    DIR.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))
    return st


def day_file(day: str) -> Path:
    return DIR / f"{day}.json"


def load_day(day: str) -> dict | None:
    try:
        return json.loads(day_file(day).read_text())
    except (OSError, ValueError):
        return None


def save_day(rec: dict) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    day_file(rec["day"]).write_text(json.dumps(rec, indent=1, default=str))


def size(pick: dict, purse: float, mis_available: float | None, caps: dict) -> tuple[int, str | None]:
    """Shares for one pick, as the Watchlist book sizes them, then the owner's caps. (qty, why it was cut)."""
    from .intraday5 import LEVERAGE, RISK_PCT, SLOTS
    entry, stop = float(pick["entry"]), float(pick["stop"])
    risk = abs(entry - stop)
    if risk <= 0 or entry <= 0 or purse <= 0:
        return 0, "no risk or no cash"
    qty = int(min(purse * RISK_PCT / 100 / risk, purse * LEVERAGE / SLOTS / entry))
    why = None
    if mis_available is not None and qty * entry > mis_available:
        qty, why = int(mis_available / entry), "Groww's intraday balance"
    if qty * entry > caps["max_value"]:
        qty, why = int(caps["max_value"] / entry), f"your ₹{caps['max_value']:,.0f} limit an order"
    return max(qty, 0), why


def funds(g) -> tuple[float, float | None]:
    r = g.get_available_margin_details(timeout=20) or {}
    eq = r.get("equity_margin_details") or {}
    return float(r.get("clear_cash") or 0), (float(eq["mis_balance_available"]) if eq.get("mis_balance_available") is not None else None)


def plan_day(strategy: str, market, g, caps: dict, now: datetime, run_scan) -> dict:
    """The day's picks for the strategy, sized from the real balance. Run once, after the range is complete."""
    from .intraday5 import BOOKS, SLOTS
    cfg = BOOKS[strategy]
    scan = run_scan(market, {**cfg["payload"], "cached": False})
    info = scan.get("info") or {}
    purse, mis = funds(g)
    picks, entries = [], 0
    for p in (scan.get("picks") or [])[:SLOTS]:
        if not p.get("entry") or not p.get("stop") or p.get("side") not in ("LONG", "SHORT"):
            continue
        qty, cut = size(p, purse, mis, caps)
        skip = None
        if qty < 1:
            skip = f"0 shares after {cut or 'sizing'}"
        elif entries >= caps["max_per_day"]:
            skip = f"your limit of {caps['max_per_day']} entries a day"
        else:
            entries += 1
        picks.append({"sym": p["symbol"], "side": p["side"], "entry": p["entry"], "stop": p["stop"], "target": p.get("target"),
                      "rvol": round(float(p.get("rvol") or 0), 1), "qty": 0 if skip else qty, "value": round((0 if skip else qty) * p["entry"], 2),
                      "cut": cut, "skip": skip, "state": "skipped" if skip else "waiting"})
    rec = {"day": now.date().isoformat(), "strategy": strategy, "label": AUTOMATABLE[strategy], "mode": "shadow",
           "planned_at": now.strftime("%H:%M"), "scan_as_of": info.get("as_of"), "purse": round(purse, 2),
           "mis_available": None if mis is None else round(mis, 2), "caps": caps, "picks": picks, "events": []}
    if not picks:
        rec["note"] = "no pick passed the strategy's filters today"
    save_day(rec)
    log.info("autotrade %s: %s picks planned, %s to trade (shadow)", strategy, len(picks), entries)
    return rec


def follow(rec: dict, g, now: datetime, fetch=None) -> dict:
    """Bring each traded pick up to date on today's 5-minute candles with the book's exact rules (shadow)."""
    from .intraday5 import BOOKS, OR_END, _money, _sim_timed, _why
    cfg = BOOKS[rec["strategy"]]
    lock = cfg.get("lock")
    for p in rec["picks"]:
        if p["skip"] or p["state"] in ("closed",):
            continue
        bars = fetch(p["sym"]) if fetch else _today_bars(g, p["sym"], now)
        bars = [b for b in bars if OR_END <= b["t"] <= "15:10"]
        if not bars:
            continue
        o, h, l, c = (np.array([b[k] for b in bars], float) for k in ("o", "h", "l", "c"))
        target = None if lock else p.get("target")
        r = _sim_timed(o, h, l, c, p["side"], p["entry"], p["stop"], target, lock=lock)
        if r is None:
            p.update(state="waiting", status=f"not triggered yet ({bars[-1]['t']})")
            continue
        fill, out, why, k_in, k_out, _ = r
        locked = _sim_timed.locked_r
        ended = why != "eod" or now.time() >= time(15, 15)
        before = p["state"]
        p.update(fill=round(float(fill), 2), in_at=bars[k_in]["t"], locked_r=locked)
        if ended:
            fin, fout, gross, cost = _money(p["side"], float(fill), float(out), p["qty"], rec["purse"] or 1)
            p.update(state="closed", exit=round(fout, 2), out_at="15:14" if why == "eod" else bars[k_out]["t"],
                     why=_why(why, locked), gross=round(gross, 2), charges=round(cost, 2), net=round(gross - cost, 2))
        else:
            last = float(c[-1])
            sg = 1 if p["side"] == "LONG" else -1
            p.update(state="open", now=round(last, 2), open_pnl=round(sg * (last - float(fill)) * p["qty"], 2),
                     status=f"in since {p['in_at']}" + (f", stop locked at {locked:g}R" if locked else ""))
        if p["state"] != before:
            rec["events"].append({"at": now.strftime("%H:%M"), "sym": p["sym"], "event": p["state"],
                                  "would_send": _would_send(p, before)})
    closed = [p for p in rec["picks"] if p["state"] == "closed"]
    rec["net"] = round(sum(p.get("net", 0) for p in closed), 2)
    rec["updated"] = now.strftime("%H:%M")
    save_day(rec)
    return rec


def _would_send(p: dict, before: str) -> str:
    side = "BUY" if p["side"] == "LONG" else "SELL"
    back = "SELL" if side == "BUY" else "BUY"
    if p["state"] == "open" and before == "waiting":
        return f"{side} {p['qty']} {p['sym']} (stop-entry at ₹{p['entry']:,.2f}, filled ≈ ₹{p.get('fill', 0):,.2f}); stop-loss {back} at ₹{p['stop']:,.2f}"
    if p["state"] == "closed":
        return f"{back} {p['qty']} {p['sym']} ≈ ₹{p.get('exit', 0):,.2f} ({p.get('why')})"
    return ""


def _today_bars(g, sym: str, now: datetime) -> list[dict]:
    from .data.groww import candles
    df = candles(g, f"NSE-{sym}", f"{now.date()} 09:15:00", now.strftime("%Y-%m-%d %H:%M:%S"), segment=g.SEGMENT_CASH)
    if df is None or not len(df):
        return []
    if getattr(df.index, "tz", None) is not None:
        df = df.tz_convert("Asia/Kolkata").tz_localize(None)
    return [{"t": t.strftime("%H:%M"), "o": float(r.open), "h": float(r.high), "l": float(r.low), "c": float(r.close)}
            for t, r in df.iterrows()]


class Runner:
    """The order server's background loop: plans once after 09:31, follows every 2 minutes until 15:20."""

    def __init__(self):
        self.market = None
        self.error: str | None = None
        self.last: str | None = None

    def tick(self) -> None:
        now = datetime.now(IST)
        st = load_state()
        if st.get("mode") != "shadow" or not st.get("strategy") or now.weekday() >= 5 or not PLAN_AT <= now.time() <= STOP_AT:
            return
        from . import live_orders
        from .scanner import _groww
        caps = {k: live_orders.settings()[k] for k in ("max_value", "max_per_day")}
        g = _groww()
        rec = load_day(now.date().isoformat())
        if rec is None or rec.get("strategy") != st["strategy"]:
            from .scanner_server import Market, run_scan
            self.market = self.market or Market()
            rec = plan_day(st["strategy"], self.market, g, caps, now, run_scan)
        follow(rec, g, now)
        self.last = now.strftime("%H:%M")

    def loop(self) -> None:
        while True:
            try:
                self.tick()
                self.error = None
            except Exception as exc:                                       # noqa: BLE001
                log.exception("autotrade tick failed")
                self.error = f"{type(exc).__name__}: {exc}"
            _time.sleep(FOLLOW_EVERY)

    def start(self) -> None:
        threading.Thread(target=self.loop, daemon=True, name="autotrade").start()


def view(runner: Runner | None = None) -> dict:
    from .intraday5 import BOOKS
    st = load_state()
    today = datetime.now(IST).date().isoformat()
    return {"ok": True, "state": st, "modes": list(MODES),
            "strategies": [{"key": k, "label": v, "rule": BOOKS[k]["rule"]} for k, v in AUTOMATABLE.items()],
            "today": load_day(today), "last_run": runner.last if runner else None, "error": runner.error if runner else None}
