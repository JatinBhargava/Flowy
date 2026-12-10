"""Gap-up sell · weak close: a paper book on the Watchlist (user, 10 Dec 2026). Paper only: it never places an order.

Judged at the close, traded at the next open (runs/eod_next_open_study.py):

    after the close (day D)   the watch list: F&O stocks whose day closed in the lowest 30 % of its range, on at least
                              2× their 20-day average volume, with ATR 1.5–6 %
    09:15 next day            a stock on the list that opens more than 0.3 % above D's close is sold short at the
                              open (the 5 with the highest volume ratio); one that opens flat or lower is left alone
    exit                      stop 0.5 ATR above the entry, no target: at 2R the stop moves to 2R, then up each further
                              0.5R; squared off at 15:14. 1 % of the purse at risk a trade (5× MIS over 5 slots).

Backtest (Groww 5-min 2020–26, ₹2L fixed, Groww charges + 0.05 % slippage a fill): +0.163R a trade before charges,
₹2L → ₹8.8L, worst fall −8 %, but 2026 −0.03R (8 of 11 months lost) and gone at 0.15 % slippage: a forward test.
The watch list is saved when first built, so a later run never rebuilds it with later data. Uses the candles the ORB
scan loads (no Groww request of its own).
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, time, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger(__name__)

BOOK = "gapsell"
STATE = Path("runs/paper/gapsell5.json")
START = "2026-12-11"                                   # the first session traded
CLV_MAX, RVOL_MIN, ATR_MIN, ATR_MAX = 0.3, 2.0, 1.5, 6.0
GAP_MIN, GAP_MAX = 0.3, 15.0                           # % above the close; more than 15 % is a split or a bad candle
STOP_ATR, LOCK = 0.5, (2.0, 0.5)
LABEL = "Gap-up sell · weak close"
RULE = ("After the close: F&O stocks whose day closed in the lowest 30% of its range on at least 2× their 20-day volume "
        "(ATR 1.5–6%). Next day at 09:15: sell short at the open each one that opens more than 0.3% above that close (the 5 "
        "with the highest volume ratio); stop 0.5 ATR above the entry, no target: the stop moves to 2R at 2R and up each "
        "further 0.5R, squared off at 15:14; 1% of the purse at risk a trade. Sells only.")
BACKTEST = ("5 a day on ₹2L, 2020–26 (runs/eod_next_open_study.py): +0.163R a trade before charges, ₹2L → ₹8.8L, worst "
            "fall −8%, 6 of 7 years up; but 2026 lost (−0.03R, 8 of 11 months) and the edge is gone at 0.15% slippage a "
            "fill. Buying at the open lost in every version tried. A forward test")


# --------------------------------------------------------------------------- state
def load() -> dict:
    try:
        if STATE.exists():
            return json.loads(STATE.read_text())
    except Exception:
        log.warning("gapsell5 state unreadable; starting again")
    from .intraday5 import CAPITAL
    return {"capital": CAPITAL, "started": START, "equity": CAPITAL, "days": [], "today": None, "watch": None,
            "orders": []}


def save(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))


# --------------------------------------------------------------------------- candles
def _naive(df: pd.DataFrame) -> pd.DataFrame:
    if getattr(df.index, "tz", None) is not None:
        return df.tz_convert("Asia/Kolkata").tz_localize(None)
    return df


def sessions(df: pd.DataFrame) -> pd.DataFrame:
    """One row a session (index "YYYY-MM-DD"): o h l c v, candles, the last candle's time."""
    d = _naive(df)
    t = d.index.strftime("%H:%M")
    d = d[(t >= "09:15") & (t <= "15:25")]
    if d.empty:
        return pd.DataFrame(columns=["o", "h", "l", "c", "v", "n", "last"])
    g = d.groupby(d.index.strftime("%Y-%m-%d"))
    vol = g.volume.sum() if "volume" in d else g.close.size() * 0.0
    return pd.DataFrame({"o": g.open.first(), "h": g.high.max(), "l": g.low.min(), "c": g.close.last(), "v": vol,
                         "n": g.size(), "last": g.close.apply(lambda x: x.index[-1].strftime("%H:%M"))})


def bars(df, day: str) -> list[dict]:
    """One session's 5-minute candles 09:15–15:10 (t "HH:MM", o/h/l/c)."""
    if df is None or len(df) == 0:
        return []
    d = _naive(df)
    d = d[d.index.strftime("%Y-%m-%d") == day]
    t = d.index.strftime("%H:%M")
    return [{"t": tt, "o": float(o), "h": float(h), "l": float(l), "c": float(c)}
            for tt, o, h, l, c in zip(t, d.open, d.high, d.low, d.close) if "09:15" <= tt <= "15:10"]


def judge(s: pd.DataFrame, day: str) -> dict | None:
    """Day `day`'s numbers from a stock's sessions, or None if the day is missing, unfinished or has too little history:
    close in its range (0 = at the low), volume ÷ the 20 sessions before, ATR (14, with the day), ATR %."""
    if day not in s.index:
        return None
    upto = s.loc[:day]
    r, prev = upto.iloc[-1], upto.iloc[:-1]
    if r.n < 60 or r["last"] < "15:20" or len(prev) < 15 or r.h <= r.l:
        return None
    pc = upto.c.shift(1)
    tr = pd.concat([upto.h - upto.l, (upto.h - pc).abs(), (upto.l - pc).abs()], axis=1).max(axis=1).iloc[1:]
    avg = float(prev.v.tail(20).mean())
    if len(tr) < 14 or not avg > 0:
        return None
    atr = float(tr.tail(14).mean())
    return {"close": round(float(r.c), 2), "clv": round(float((r.c - r.l) / (r.h - r.l)), 3),
            "rvol": round(float(r.v) / avg, 2), "atr_rs": round(atr, 4), "atr_pct": round(100 * atr / float(r.c), 2)}


def watch(intra: dict, day: str) -> list[dict]:
    """The stocks to sell tomorrow if they gap up, judged on day `day`'s finished candles; loudest first."""
    rows = []
    for sym, df in intra.items():
        if df is None or len(df) == 0:
            continue
        x = judge(sessions(df), day)
        if x and x["clv"] <= CLV_MAX and x["rvol"] >= RVOL_MIN and ATR_MIN <= x["atr_pct"] <= ATR_MAX:
            rows.append({"symbol": sym, **x, "trigger": round(x["close"] * (1 + GAP_MIN / 100), 2)})
    return sorted(rows, key=lambda r: -r["rvol"])


# --------------------------------------------------------------------------- one trade
def trade(row: dict, bs: list[dict], equity: float, final: bool) -> dict | None:
    """The short at the 09:15 open on its candles so far. Without `final`, a trade still running ends "open"."""
    from .intraday5 import LEVERAGE, RISK_PCT, SLOTS, SLIP, _money, _sim_timed, _why
    if not bs or bs[0]["t"] != "09:15":
        return None
    o, h, l, c = (np.array([b[k] for b in bs], float) for k in ("o", "h", "l", "c"))
    entry = float(o[0])
    stop = entry + STOP_ATR * row["atr_rs"]
    risk = stop - entry
    if risk <= 0:
        return None
    res = _sim_timed(o, h, l, c, "SHORT", entry, stop, None, None, LOCK)
    locked = _sim_timed.locked_r
    if res is None:
        return None
    fin0, fout0, why, k_in, k_out, _ = res
    qty = int(min(equity * RISK_PCT / 100 / risk, equity * LEVERAGE / SLOTS / (fin0 * (1 - SLIP))))
    if qty < 1:
        return None
    fin, fout, gross, cost = _money("SHORT", fin0, fout0, qty, equity)
    running = why == "eod" and not final
    return {"sym": row["symbol"], "side": "SHORT", "rvol": row["rvol"], "qty": qty, "in_at": bs[k_in]["t"],
            "out_at": "15:14" if why == "eod" else bs[k_out]["t"], "entry": round(fin, 2), "exit": round(fout, 2),
            "stop": round(stop, 2), "target": None, "why": "open" if running else _why(why, locked),
            "r": round((fin - fout) / risk, 2), "gross": round(gross, 2), "charges": round(cost, 2),
            "net": round(gross - cost, 2), "gap": row.get("gap"), "lock_r": locked}


# --------------------------------------------------------------------------- the run
def update(frames, now: datetime | None = None) -> dict:
    """One run: trade the latest session from the watch list judged on the session before it (sessions from START);
    after the close book it and build the next watch list. ``frames()`` → (intra, daily) as the ORB scan loaded them."""
    from .intraday5 import SLOTS, record_orders
    now = now or datetime.now(IST)
    st = load()
    intra, _ = frames()
    if not intra:
        return st
    days = sorted({d for df in intra.values() if df is not None and len(df)
                   for d in _naive(df).index.strftime("%Y-%m-%d").unique()})
    if len(days) < 2:
        return st
    day, prev = days[-1], days[-2]
    closed = now.date().isoformat() > day or now.time() > time(15, 30)
    w = st.get("watch") or {}
    if w.get("from") != prev:
        w = {"from": prev, "rows": watch(intra, prev), "built": now.strftime("%d %b %Y %H:%M")}
    if day >= st["started"] and not any(d["day"] == day for d in st["days"]):
        cands, skipped = [], []
        for r in w["rows"]:
            bs = bars(intra.get(r["symbol"]), day)
            if not bs or bs[0]["t"] != "09:15":
                continue
            gap = round(100 * (bs[0]["o"] / r["close"] - 1), 2)
            x = {**r, "open": bs[0]["o"], "gap": gap}
            (cands if GAP_MIN < gap <= GAP_MAX else skipped).append(x)
        picked = cands[:SLOTS]
        trades = [t for t in (trade(x, bars(intra.get(x["symbol"]), day), st["equity"], closed) for x in picked) if t]
        # a trade still running writes only its entry (record_orders leaves a square-off's exit to the final run)
        record_orders(st, BOOK, day, [{**t, "why": "squared off 15:14"} if t["why"] == "open" else t for t in trades],
                      now, final=closed)
        if closed:
            net = round(sum(t["net"] for t in trades), 2)
            st["equity"] = round(st["equity"] + net, 2)
            st["days"].append({"day": day, "candidates": len(w["rows"]), "picked": [x["symbol"] for x in picked],
                               "trades": trades, "net": net, "equity": st["equity"],
                               "no_gap": [{"symbol": x["symbol"], "gap": x["gap"]} for x in skipped]})
            st["today"] = None
        else:
            last = max((b["t"] for x in picked for b in bars(intra.get(x["symbol"]), day)), default="09:15")
            plans = []
            for x in picked:
                t = next((t for t in trades if t["sym"] == x["symbol"]), None)
                done = t is not None and t["why"] != "open"
                plans.append({"symbol": x["symbol"], "side": "SHORT", "entry": t["entry"] if t else x["open"],
                              "stop": t["stop"] if t else None, "target": None, "rvol": x["rvol"],
                              "state": ("stopped" if t["why"] == "stopped" else "closed") if done else "active",
                              "status": (f"{t['why']} at {t['out_at']}" if done else
                                         f"sold at the open, gap +{x['gap']}%" + (f", stop at {t['lock_r']:g}R" if t and t.get('lock_r') else "")),
                              "price": bars(intra.get(x["symbol"]), day)[-1]["c"]})
            for x in skipped:
                plans.append({"symbol": x["symbol"], "side": "SHORT", "entry": x["trigger"], "stop": None, "target": None,
                              "rvol": x["rvol"], "state": "skip", "status": f"opened {x['gap']:+}%: no gap up, not traded",
                              "price": x["open"]})
            st["today"] = {"day": day, "as_of": (datetime.strptime(last, "%H:%M") + timedelta(minutes=5)).strftime("%H:%M"),
                           "plans": plans, "status": None if w["rows"] else "nobody on the watch list today"}
    if closed:
        if (st.get("watch") or {}).get("from") != day:
            st["watch"] = {"from": day, "rows": watch(intra, day), "built": now.strftime("%d %b %Y %H:%M")}
    else:
        st["watch"] = w
    st["updated"] = now.strftime("%d %b %Y %H:%M")
    save(st)
    return st


def view() -> dict:
    from .intraday5 import CAPITAL, _recent_orders
    st = load()
    days = st["days"]
    trades = [t for d in days for t in d["trades"]]
    eq = [CAPITAL] + [d["equity"] for d in days]
    peak, dd = eq[0], 0.0
    for v in eq:
        peak = max(peak, v)
        dd = min(dd, v / peak - 1)
    return {"capital": st["capital"], "started": st["started"], "equity": st["equity"],
            "ret": round(100 * (st["equity"] / st["capital"] - 1), 2), "days_traded": len(days), "trades": len(trades),
            "win": round(100 * sum(t["net"] > 0 for t in trades) / len(trades), 1) if trades else None,
            "avg_r": round(float(np.mean([t["r"] for t in trades])), 3) if trades else None,
            "charges": round(sum(t["charges"] for t in trades), 2), "max_dd": round(100 * dd, 2),
            "recent": days[-10:][::-1], "today": st.get("today"), "updated": st.get("updated"), "book": BOOK,
            "label": LABEL, "backtest": BACKTEST, "rule": RULE, "orders": _recent_orders(st), "watch": st.get("watch")}
