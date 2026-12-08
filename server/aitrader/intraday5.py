"""The Picks page's intraday paper portfolio: the 5 loudest ORB candidates a day on a ₹2 lakh purse. Paper only.

Rules (the scanner's Phase 1 candidate rules, the one intraday rule with a tested edge):
    which    F&O stocks with RVOL ≥ 5 and ATR 2.5–6 % at 09:30, the 5 with the highest RVOL, buys and sells mixed
    entry    the side broken first: buy 0.05 above the 15-minute range high / short 0.05 below its low
             (filled at the candle's open if it gaps past the level)
    exit     stop at the other side of the range (never more than 0.5 ATR away), target 2R, else the 15:15 close;
             stop first when one candle touches both
    size     1 % of the purse at risk a trade, position value ≤ purse × 5 (MIS margin) ÷ 5 slots
    costs    Groww intraday charges (₹20 or 0.05 % an order, STT 0.025 % on the sell, exchange, SEBI, stamp, GST)
             and 0.05 % slippage a fill — as runs/intraday5_backtest.py
The purse compounds: each day's sizing uses the purse after the day before. Trades are booked once a day after the
close, from the day's 5-minute candles; during the day the page shows the plans live without booking them.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

import numpy as np

from .config import IST
from .scan_backtest import Account, charges_groww

log = logging.getLogger(__name__)
CAPITAL, SLOTS, RISK_PCT, LEVERAGE, SLIP = 200_000.0, 5, 1.0, 5.0, 0.0005
OR_END = "09:30"


def payload(min_rvol: float, atr_min: float, atr_max: float) -> dict:
    return {"universe": "fno", "min_rvol": min_rvol, "atr_min": atr_min, "atr_max": atr_max, "top": SLOTS, "sides": "mixed",
            "capital": CAPITAL, "risk_pct": RISK_PCT}


# the books on the Picks page: same engine, different selection
BOOKS = {
    "orb5": {"label": "ORB · RVOL ≥ 5", "state": Path("runs/paper/intraday5.json"), "payload": payload(5, 2.5, 6),
             "rule": "the 5 F&O stocks with the highest RVOL that pass RVOL ≥ 5 and ATR 2.5–6%",
             "backtest": "5 a day on ₹2L, 2020–26: +₹2.90L net, worst fall −26%, 2022 lost ₹33k (3 a day: +₹3.18L)"},
    "orb2": {"label": "ORB · RVOL ≥ 2", "state": Path("runs/paper/intraday5_rvol2.json"), "payload": payload(2, 1.5, 6),
              "rule": "the 5 F&O stocks with the highest RVOL that pass RVOL ≥ 2 and ATR 1.5–6%",
              "backtest": "5 a day on ₹2L, 2020–26 (runs/intraday5_rvol2_backtest.py): +₹1.63L net but ₹7.02L of charges "
                          "(81% of the gross), worst fall −37%, 2022 lost ₹47k and 2023–26 about flat (+₹18k)"},
}
PAYLOAD = BOOKS["orb5"]["payload"]
STATE = BOOKS["orb5"]["state"]          # kept for the tests and older callers


def _state(book: str) -> Path:
    return STATE if book == "orb5" else BOOKS[book]["state"]


def load(book: str = "orb5") -> dict:
    path = _state(book)
    try:
        if path.exists():
            return json.loads(path.read_text())
    except Exception:
        log.warning("intraday5 state unreadable; starting again")
    return {"capital": CAPITAL, "started": None, "equity": CAPITAL, "days": [], "today": None}


def _start(st: dict, now: datetime) -> None:
    """The purse starts the day the tracker first runs: only days from then on are booked (a forward test, not a backtest)."""
    if not st.get("started"):
        st["started"] = now.date().isoformat()


def save(st: dict, book: str = "orb5") -> None:
    path = _state(book)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(st, indent=1))


def _sim_timed(o, h, l, c, side, entry, stop, target):
    """scan_backtest._sim_arrays with the candle indices of the fill and the exit: (fill, out, why, k_in, k_out)."""
    long = side == "LONG"
    filled, k_in = None, None
    for k in range(len(o)):
        if filled is None:
            if (h[k] >= entry) if long else (l[k] <= entry):
                filled, k_in = (max(o[k], entry) if long else min(o[k], entry)), k
            else:
                continue
        if (l[k] <= stop) if long else (h[k] >= stop):
            return filled, (min(o[k], stop) if long else max(o[k], stop)), "stop", k_in, k
        if target is not None and ((h[k] >= target) if long else (l[k] <= target)):
            return filled, (max(o[k], target) if long else min(o[k], target)), "target", k_in, k
    return (filled, c[-1], "eod", k_in, len(o) - 1) if filled is not None else None


def trade(pick: dict, equity: float) -> dict | None:
    """One pick's trade on its day's candles (pick["candles"]: t "HH:MM", o/h/l/c). None if it never triggered."""
    side, entry, stop, target = pick.get("side"), pick.get("entry"), pick.get("stop"), pick.get("target")
    if side not in ("LONG", "SHORT") or not entry or not stop:
        return None
    bars = [b for b in pick.get("candles") or [] if b["t"] >= OR_END and b["t"] <= "15:10"]
    if not bars:
        return None
    o, h, l, c = (np.array([b[k] for b in bars], float) for k in ("o", "h", "l", "c"))
    risk = abs(entry - stop)
    if risk <= 0:
        return None
    res = _sim_timed(o, h, l, c, side, entry, stop, target)
    if res is None:
        return None
    fin, fout, why, k_in, k_out = res
    in_at = bars[k_in]["t"]                                           # the 5-minute candle it happened in
    out_at = "15:15" if why == "eod" else bars[k_out]["t"]
    sgn = 1 if side == "LONG" else -1
    fin *= 1 + sgn * SLIP
    fout *= 1 - sgn * SLIP
    qty = int(min(equity * RISK_PCT / 100 / risk, equity * LEVERAGE / SLOTS / fin))
    if qty < 1:
        return None
    gross = sgn * (fout - fin) * qty
    bv, sv = (fin * qty, fout * qty) if side == "LONG" else (fout * qty, fin * qty)
    cost = charges_groww(bv, sv, Account(capital=equity, max_positions=SLOTS))
    return {"sym": pick["symbol"], "side": side, "rvol": round(float(pick.get("rvol") or 0), 1), "qty": qty,
            "in_at": in_at, "out_at": out_at, "entry": round(fin, 2), "exit": round(fout, 2), "stop": round(stop, 2), "target": round(target, 2) if target else None,
            "why": {"stop": "stopped", "target": "target", "eod": "closed 15:15"}.get(why, why),
            "r": round(sgn * (fout - fin) / risk, 2), "gross": round(gross, 2), "charges": round(cost, 2), "net": round(gross - cost, 2)}


def settle(scan: dict, now: datetime | None = None, book: str = "orb5") -> dict:
    """Book the day's trades once, after the close, from a scan run with PAYLOAD. Idempotent for a day."""
    now = now or datetime.now(IST)
    st = load(book)
    info = scan.get("info") or {}
    day = info.get("day")
    _start(st, now)
    if not day or day < st["started"] or any(d["day"] == day for d in st["days"]):
        save(st, book)
        return st
    if info.get("market_open") or (info.get("as_of") or "00:00") < "15:15":
        return st                                                     # the day isn't over in these candles yet
    equity = st["equity"]
    picks = (scan.get("picks") or [])[:SLOTS]
    trades = [t for t in (trade(p, equity) for p in picks) if t]
    net = round(sum(t["net"] for t in trades), 2)
    st["equity"] = round(equity + net, 2)
    st["days"].append({"day": day, "candidates": len(scan.get("picks") or []), "picked": [p["symbol"] for p in picks],
                       "trades": trades, "net": net, "equity": st["equity"]})
    st["today"] = None
    st["updated"] = now.strftime("%d %b %Y %H:%M")
    save(st, book)
    return st


def live(scan: dict, now: datetime | None = None, book: str = "orb5") -> None:
    """Keep today's plans for the page while the market is open (nothing is booked until the close)."""
    now = now or datetime.now(IST)
    st = load(book)
    info = scan.get("info") or {}
    _start(st, now)
    if (info.get("day") or "") < st["started"]:
        save(st, book)
        return
    st["today"] = {"day": info.get("day"), "as_of": info.get("as_of"),
                   "plans": [{k: p.get(k) for k in ("symbol", "side", "entry", "stop", "target", "state", "status", "rvol")}
                             for p in (scan.get("picks") or [])[:SLOTS]]}
    st["updated"] = now.strftime("%d %b %Y %H:%M")
    save(st, book)


def view(book: str = "orb5") -> dict:
    st = load(book)
    days = st["days"]
    trades = [t for d in days for t in d["trades"]]
    eq = [CAPITAL] + [d["equity"] for d in days]
    peak, dd = eq[0], 0.0
    for v in eq:
        peak = max(peak, v)
        dd = min(dd, v / peak - 1)
    return {"capital": st["capital"], "started": st["started"], "equity": st["equity"],
            "ret": round(100 * (st["equity"] / st["capital"] - 1), 2), "days_traded": len(days),
            "trades": len(trades), "win": round(100 * sum(t["net"] > 0 for t in trades) / len(trades), 1) if trades else None,
            "avg_r": round(float(np.mean([t["r"] for t in trades])), 3) if trades else None,
            "charges": round(sum(t["charges"] for t in trades), 2), "max_dd": round(100 * dd, 2),
            "recent": days[-10:][::-1], "today": st.get("today"), "updated": st.get("updated"),
            "book": book, "label": BOOKS[book]["label"], "backtest": BOOKS[book]["backtest"],
            "rule": f"Each trading day: {BOOKS[book]['rule']}; buy above / short below "
                    "the 15-minute range, stop at the other side (≤ 0.5 ATR), target 2R, out at 15:15; 1% of the purse at risk a trade."}
