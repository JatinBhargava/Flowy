"""The Picks page's GFS 15m paper portfolio: the GFS 15m board's buy signals on a ₹2 lakh purse, 5 slots. Paper only.

Rules (aitrader/gfs15.py, board /gfs15, backtest runs/gfs15_results.py + runs/gfs15_stops.py):
    buy      monthly + weekly RSI > 60, daily RSI 35–45, and the 15-minute RSI 14 crosses above its RMA 14 →
             buy at the next 15-minute candle's open (the board's "d60" signal entry). Long only: sells lost in every test.
    size     5 slots: each new buy gets the smaller of the free cash and a fifth of the purse; when all 5 are full,
             later signals are skipped (first signals first, as the backtest's account)
    exit     GFS exit: after a daily close with RSI above 60, sold at the next price seen (≈ the next morning);
             or a 20 % disaster stop below the entry (the board's default) — checked on the board's 15-minute closes
    costs    0.125 % a side (delivery: STT 0.1 %, stamp, exchange, GST, slippage)
Backtest, F&O 2020–26, ₹2L in 5 slots: no stop ₹8.26L (22.9 %/yr), 20 % stop ₹7.03L (20 %/yr, 11 % of trades stopped);
survivorship (today's F&O list) and a bull period flatter it. This live record is the forward test: it starts the day it
first runs, and only signals from that day on are taken (a signal is taken on the session it fires).
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

from .config import IST

log = logging.getLogger(__name__)
STATE = Path("runs/paper/gfs15_5.json")
CAPITAL, SLOTS, STOP_PCT, COST = 200_000.0, 5, 20.0, 0.00125


def load() -> dict:
    try:
        if STATE.exists():
            return json.loads(STATE.read_text())
    except Exception:
        log.warning("gfs5 state unreadable; starting again")
    return {"capital": CAPITAL, "started": None, "cash": CAPITAL, "positions": {}, "closed": [], "taken": [], "skipped": 0, "last": None}


def save(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))


def _value(st: dict, px: dict) -> float:
    return st["cash"] + sum(p["qty"] * px.get(s, p["last"]) for s, p in st["positions"].items())


def update(rows: list[dict], now: datetime | None = None) -> dict:
    """One pass over the live GFS 15m board rows (gfs15.live_board): exits first, then new buys, then mark to market."""
    now = now or datetime.now(IST)
    st = load()
    if not st.get("started"):
        st["started"] = now.date().isoformat()
    px = {r["sym"]: float(r["close"]) for r in rows if r.get("close")}
    by = {r["sym"]: r for r in rows}
    # exits: the GFS exit (yesterday's daily close RSI > 60, entered before today) or the disaster stop
    for s in list(st["positions"]):
        p, r = st["positions"][s], by.get(s)
        if r is None:
            continue
        price, why = float(r["close"]), None
        if price <= p["entry"] * (1 - STOP_PCT / 100):
            why = f"stop {STOP_PCT:g}%"
        elif r.get("d_prev") is not None and r["d_prev"] > 60 and p["since"] < r["day"]:
            why = "daily RSI above 60"
        if why:
            st["positions"].pop(s)
            st["cash"] += p["qty"] * price * (1 - COST)
            st["closed"].append({"sym": s, "qty": p["qty"], "entry": p["entry"], "since": p["since"], "at": p.get("at"),
                                 "exit": round(price, 2),
                                 "out": f"{r['day']} {r['time']}", "why": why,
                                 "ret": round(100 * (price * (1 - COST) / (p["entry"] * (1 + COST)) - 1), 2),
                                 "pnl": round(p["qty"] * (price * (1 - COST) - p["entry"] * (1 + COST)), 2)})
    # entries: long GFS signals that fired on the board's current session, on or after the start day, first come first served
    fresh = []
    for r in rows:
        for sg in r.get("signals") or []:
            if sg.get("exit") == "d60" and sg.get("side") == "long" and sg.get("open") and sg["day"] == r["day"] \
                    and sg["day"] >= st["started"]:
                fresh.append((sg["day"], sg["time"], r["sym"], float(sg["entry"])))
    for day, t, s, entry in sorted(fresh):
        key = f"{s}|{day}|{t}"
        if key in st["taken"] or s in st["positions"]:
            continue
        st["taken"].append(key)
        if len(st["positions"]) >= SLOTS:
            st["skipped"] += 1
            continue
        amt = min(st["cash"], _value(st, px) / SLOTS)
        qty = int(amt / (entry * (1 + COST)))
        if qty < 1:
            st["skipped"] += 1
            continue
        st["cash"] -= qty * entry * (1 + COST)
        st["positions"][s] = {"qty": qty, "entry": round(entry, 2), "since": day, "at": t, "last": px.get(s, entry)}
    for s, p in st["positions"].items():
        p["last"] = px.get(s, p["last"])
    asof = max((f"{r['day']} {r['time']}" for r in rows if r.get("day")), default=None)
    st["last"] = {"asof": asof, "value": round(_value(st, px), 2), "updated": now.strftime("%d %b %Y %H:%M")}
    save(st)
    return st


def view() -> dict:
    st = load()
    last = st.get("last") or {}
    v = last.get("value", st["cash"])
    pos = [{"sym": s, "qty": p["qty"], "entry": p["entry"], "since": p["since"], "at": p.get("at"), "price": round(p["last"], 2),
            "value": round(p["qty"] * p["last"], 2), "ret": round(100 * (p["last"] / p["entry"] - 1), 2),
            "stop": round(p["entry"] * (1 - STOP_PCT / 100), 2)} for s, p in st["positions"].items()]
    closed = st["closed"]
    return {"capital": st["capital"], "started": st["started"], "value": round(v, 2), "cash": round(st["cash"], 2),
            "ret": round(100 * (v / st["capital"] - 1), 2), "asof": last.get("asof"), "updated": last.get("updated"),
            "positions": sorted(pos, key=lambda r: r["since"]), "closed": closed[-10:][::-1], "trades": len(closed),
            "win": round(100 * sum(c["ret"] > 0 for c in closed) / len(closed), 1) if closed else None,
            "realised": round(sum(c["pnl"] for c in closed), 2), "skipped": st["skipped"],
            "rule": "GFS 15m buy signals (monthly + weekly RSI > 60, daily RSI 35–45, 15-minute RSI crosses above its RMA 14) on F&O stocks; "
                    "5 slots of a fifth of the purse; sell after a daily close with RSI above 60, or at a 20% stop; 0.125% a side."}
