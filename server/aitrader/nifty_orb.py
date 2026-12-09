"""The Watchlist's NIFTY ORB paper portfolio: the 60-minute opening-range breakout from the video "Opening Range Breakout
Strategy Backtested on Nifty | ORB Part 1" (Trading with Groww), with its two filters. One NIFTY futures lot, paper only.

Rules (as the video states them; tested here in runs/nifty_orb_video.py on Groww 1-minute candles, 2020–2026):
    range    the high and low of NIFTY 50 from 09:15 to 10:15
    skip     the day when the range is 0.5 % of the day's open or less
    entry    the first 1-minute candle CLOSING above the range high (buy) or below the range low (sell), before 12:00;
             at most one trade a day (no trade when the first close beyond the range comes at 12:00 or later)
    stop     the opposite side of the range, on a 1-minute close beyond it; no target; out at the 15:29 close
    size     1 lot (75) of NIFTY futures, priced at the index (the video's points); the purse does not compound
    costs    a futures round trip: 0.04 % of the price (0.07 % from 1 Apr 2026), as runs/index_orb_study.py
Backtest 2020–26 after costs: 665 trades, +3.3 points a trade (95 % range −5.7 to +12.8), +₹1.67L on one lot, worst fall
−₹1.87L, 5 of 7 years up (2023 and 2026 down); 2020–23 +4.8, 2024–26 +1.0 a trade; the filters were chosen by the video
on the same years.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

import pandas as pd

from .config import IST

log = logging.getLogger(__name__)
STATE = Path("runs/paper/nifty_orb.json")
CAPITAL, LOT = 200_000.0, 75
RANGE_END, LAST_ENTRY, EXIT, MIN_RANGE = "10:15", "12:00", "15:29", 0.5
LABEL = "NIFTY ORB · 60 min"
RULE = ("Each trading day: NIFTY 50's 09:15–10:15 range; skip if it is 0.5% of the open or less; buy on the first "
        "1-minute close above it (sell below it) before 12:00; stop at the other side on a 1-minute close; out at 15:29; "
        "one trade a day, 1 lot of NIFTY futures.")
BACKTEST = ("665 trades 2020–26 (runs/nifty_orb_video.py, Groww 1-minute candles): +11.4 points a trade before costs, "
            "+3.3 after (95% range −5.7 to +12.8; 2020–23 +4.8, 2024–26 +1.0), +₹1.67L on one lot, worst fall −₹1.87L, "
            "5 of 7 years up. Half of it came from two COVID-crash days (12–13 Mar 2020, +₹83k): the other 663 trades made "
            "+1.7 points a trade (≈ ₹12k a year). The video's filters were chosen on the same years")


def cost_frac(day: str) -> float:
    return 0.0007 if day >= "2026-04-01" else 0.0004


def day_plan(df: pd.DataFrame, day: str, final: bool) -> dict:
    """The day under the rules from its 1-minute candles (09:15 on, finished candles only). ``final``: the session is over.
    Returns {state, status, range…} and, once entered, the trade (exit filled when it ended or the day is final)."""
    t = df.index.strftime("%H:%M").to_numpy()
    c = df.close.to_numpy(float)
    rng = df[t < RANGE_END]
    out = {"day": day, "as_of": t[-1] if len(t) else None, "price": round(float(c[-1]), 2) if len(c) else None}
    if not len(rng) or (t[-1] < RANGE_END and not final):
        return {**out, "state": "forming", "status": "range forming until 10:15"}
    hi, lo = float(rng.high.max()), float(rng.low.min())
    size = 100 * (hi - lo) / float(df.open.iloc[0])
    out.update(hi=round(hi, 2), lo=round(lo, 2), range_pct=round(size, 2))
    if size <= MIN_RANGE:
        return {**out, "state": "skip", "status": f"skip: range {size:.2f}% ≤ 0.5%"}
    first = next((k for k in range(len(c)) if t[k] >= RANGE_END and (c[k] > hi or c[k] < lo)), None)
    if first is None or t[first] >= LAST_ENTRY:
        done = final or t[-1] >= LAST_ENTRY or first is not None
        return {**out, "state": "skip" if done else "wait",
                "status": "no breakout before 12:00" if done else f"waiting: a 1-minute close above {hi:,.2f} or below {lo:,.2f}"}
    side = "LONG" if c[first] > hi else "SHORT"
    stop = lo if side == "LONG" else hi
    sg = 1 if side == "LONG" else -1
    entry = c[first]
    k_out = next((j for j in range(first + 1, len(c)) if (c[j] < stop if sg > 0 else c[j] > stop)), None)
    if k_out is not None:
        exit_px, out_at, why, state = c[k_out], t[k_out], "stopped", "stopped"
    elif final:
        last = max(k for k in range(len(c)) if t[k] <= EXIT)
        exit_px, out_at, why, state = c[last], EXIT, "closed 15:29", "closed"
    else:
        exit_px, out_at, why, state = None, None, None, "active"
    plan = {**out, "side": side, "entry": round(entry, 2), "stop": round(stop, 2), "target": None, "in_at": t[first],
            "state": state, "status": f"{'bought' if sg > 0 else 'sold'} {t[first]}" + (f" · {why} {out_at}" if why else "")}
    if exit_px is not None:
        pts = sg * (exit_px - entry)
        cost = cost_frac(day) * entry * LOT
        plan["trade"] = {"sym": "NIFTY", "side": side, "rvol": None, "qty": LOT, "in_at": t[first], "out_at": out_at,
                         "entry": round(entry, 2), "exit": round(exit_px, 2), "stop": round(stop, 2), "target": None,
                         "why": why, "r": round(pts / abs(entry - stop), 2), "pts": round(pts, 2),
                         "gross": round(pts * LOT, 2), "charges": round(cost, 2), "net": round(pts * LOT - cost, 2),
                         "range_pct": round(size, 2)}
    return plan


def load() -> dict:
    try:
        if STATE.exists():
            return json.loads(STATE.read_text())
    except Exception:                                                    # noqa: BLE001
        log.warning("nifty_orb state unreadable; starting again")
    return {"capital": CAPITAL, "started": None, "equity": CAPITAL, "days": [], "today": None}


def save(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))


def update(df: pd.DataFrame | None, now: datetime | None = None) -> dict:
    """Today's plan while the session runs; the day booked once its candles reach 15:29 (or after 15:35). Idempotent."""
    now = now or datetime.now(IST)
    st = load()
    if df is None or not len(df):
        return st
    if getattr(df.index, "tz", None) is not None:
        df = df.tz_convert("Asia/Kolkata").tz_localize(None)
    day = df.index[-1].strftime("%Y-%m-%d")
    df = df[(df.index.normalize() == pd.Timestamp(day)) & (df.index.strftime("%H:%M") >= "09:15")]
    if not st.get("started"):
        st["started"] = now.date().isoformat()                          # a forward test: from the first run on
    if day < st["started"] or any(d["day"] == day for d in st["days"]):
        save(st)
        return st
    final = df.index[-1].strftime("%H:%M") >= EXIT or (now.date().isoformat() > day) or now.strftime("%H:%M") >= "15:35"
    p = day_plan(df, day, final)
    if final:
        t = p.pop("trade", None)
        net = round(t["net"], 2) if t else 0.0
        st["equity"] = round(st["equity"] + net, 2)
        st["days"].append({"day": day, "candidates": 1 if t else 0, "picked": ["NIFTY"] if t else [],
                           "trades": [t] if t else [], "net": net, "equity": st["equity"], "note": p.get("status")})
        st["today"] = None
    else:
        p.pop("trade", None)
        st["today"] = {"day": day, "as_of": p.get("as_of"), "plans": [] if "side" not in p else [
            {"symbol": "NIFTY", "side": p["side"], "entry": p["entry"], "stop": p["stop"], "target": None,
             "state": p["state"], "status": p["status"], "rvol": None, "price": p.get("price")}], "status": p["status"],
            "price": p.get("price"),
            "range": {k: p.get(k) for k in ("hi", "lo", "range_pct")}}
    st["updated"] = now.strftime("%d %b %Y %H:%M")
    save(st)
    return st


def fetch_today() -> pd.DataFrame | None:
    """NIFTY 50's 1-minute candles so far today, from Groww (the scanner's shared session). One call."""
    from .data.groww import INDEX_SYMBOL, candles
    from .scanner import _groww
    now = datetime.now(IST)
    g = _groww()
    return candles(g, INDEX_SYMBOL, f"{now.date()} 09:15:00", now.strftime("%Y-%m-%d %H:%M:%S"), interval=g.CANDLE_INTERVAL_MIN_1)


def view() -> dict:
    import numpy as np
    st = load()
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
            "book": "nifty_orb", "label": LABEL, "backtest": BACKTEST, "rule": RULE,
            "points": round(sum(t.get("pts", 0) for t in trades), 2)}
