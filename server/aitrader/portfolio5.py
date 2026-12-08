"""The Picks page's monthly paper portfolio: 5 stocks, ₹2 lakh, rebalanced once a month. Paper only: nothing is ordered.

Selection (aitrader/holdings.py rules, tested in runs/investor_factors.py): NIFTY 500 stocks rated ADD — above the 200-day
average, 12-1 momentum in the top 30 %, within 15 % of the 52-week high — highest momentum first. Long only: in the
backtests the short side of every rule lost money (weak stocks still rose 6–12 % in 6 months on average).

Each month (the first daily board of a new month, at that day's close):
    the month just ended is closed at its last marked value; holdings still in the new top 5 are kept, the rest are
    sold, the freed cash is split equally across the new names (whole shares). 0.2 % a side for costs (delivery STT
    0.1 %, stamp, exchange, GST, slippage). Every daily board marks the purse to market.
Backtest of the same rule (runs/portfolio5_backtest.py, 2010–26): 45.8 %/yr vs 22.9 % for the same list equally weighted
and 10.4 % for NIFTY, worst fall −59 %. The list is today's NIFTY 500, so the backtest is flattered by survivorship;
this live record is the honest test.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

import pandas as pd

from .config import IST

log = logging.getLogger(__name__)
STATE = Path("runs/paper/portfolio5.json")
CAPITAL, SIZE, COST = 200_000.0, 5, 0.002
NIFTY = Path("data/daily/nsei_1d.csv")


def select(snap: pd.DataFrame, n: int = SIZE) -> list[str]:
    """The top ``n`` ADD stocks by 12-1 momentum (``snap`` = holdings.SNAPSHOT.get())."""
    s = snap.dropna(subset=["mom12_1", "trend200", "high52", "close"]).copy()
    s["mp"] = s.mom12_1.astype(float).rank(pct=True)
    add = s[(s.trend200.astype(float) > 0) & (s.mp >= 0.7) & (s.high52.astype(float) >= 0.85)]
    return add.sort_values("mom12_1", ascending=False).index[:n].tolist()


def _nifty(asof: str) -> float | None:
    try:
        n = pd.read_csv(NIFTY, index_col=0, parse_dates=True)["close"].dropna()
        n = n[n.index <= pd.Timestamp(asof)]
        return float(n.iloc[-1]) if len(n) else None
    except Exception:
        return None


def load() -> dict | None:
    try:
        return json.loads(STATE.read_text()) if STATE.exists() else None
    except Exception:
        return None


def value(state: dict, prices: dict) -> float:
    return state["cash"] + sum(p["qty"] * prices.get(s, p["last"]) for s, p in state["positions"].items())


def update(snap: pd.DataFrame, nifty=_nifty, now: datetime | None = None) -> dict:
    """Mark the purse to market at the latest closes in ``snap``; rebalance at the first update of a new month.
    Idempotent for the same price date."""
    now = now or datetime.now(IST)
    asof = str(snap["asof"].max())
    month = asof[:7]
    prices = {s: float(c) for s, c in snap["close"].items() if c == c}
    st = load() or {"capital": CAPITAL, "started": asof, "cash": CAPITAL, "positions": {}, "months": [], "month": None,
                    "last": None, "trades": []}
    if st.get("last") and st["last"]["asof"] == asof and st["month"] == month:
        return st                                                         # nothing new since the last update
    if st["month"] != month:
        if st["month"] is not None and st["months"]:                     # close the month that just ended
            m = st["months"][-1]
            m.update(end_value=st["last"]["value"], end_asof=st["last"]["asof"], nifty_end=st["last"].get("nifty"),
                     ret=round(100 * (st["last"]["value"] / m["start_value"] - 1), 2),
                     nifty_ret=round(100 * (st["last"]["nifty"] / m["nifty_start"] - 1), 2)
                     if m.get("nifty_start") and st["last"].get("nifty") else None)
        new = select(snap)
        sold, bought = [], []
        for s in [s for s in st["positions"] if s not in new]:
            p = st["positions"].pop(s)
            px = prices.get(s, p["last"])
            st["cash"] += p["qty"] * px * (1 - COST)
            sold.append({"sym": s, "qty": p["qty"], "entry": p["entry"], "exit": round(px, 2), "since": p["since"], "out": asof,
                         "ret": round(100 * (px * (1 - COST) / (p["entry"] * (1 + COST)) - 1), 2),
                         "pnl": round(p["qty"] * (px * (1 - COST) - p["entry"] * (1 + COST)), 2)})
        buys = [s for s in new if s not in st["positions"] and s in prices]
        if buys:
            each = st["cash"] / len(buys)
            for s in buys:
                q = int(each / (prices[s] * (1 + COST)))
                if q > 0:
                    st["positions"][s] = {"qty": q, "entry": round(prices[s], 2), "since": asof, "last": prices[s]}
                    st["cash"] -= q * prices[s] * (1 + COST)
                    bought.append({"sym": s, "qty": q, "price": round(prices[s], 2)})
        st["trades"].append({"asof": asof, "sold": sold, "bought": bought})
        st["month"] = month
        v0 = value(st, prices)
        st["months"].append({"month": month, "start_asof": asof, "start_value": round(v0, 2), "nifty_start": nifty(asof),
                             "picks": new, "kept": [s for s in new if s not in buys]})
    for s, p in st["positions"].items():
        if s in prices:
            p["last"] = prices[s]
    v = value(st, prices)
    st["last"] = {"asof": asof, "value": round(v, 2), "nifty": nifty(asof), "updated": now.strftime("%d %b %Y %H:%M")}
    if st.get("nifty_start") is None:
        st["nifty_start"] = st["months"][0].get("nifty_start") if st["months"] else None
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))
    return st


def view(st: dict | None, snap: pd.DataFrame | None = None) -> dict | None:
    """What the page shows: the purse, the 5 holdings with today's P&L, and the months so far."""
    if not st:
        return None
    last = st.get("last") or {}
    v = last.get("value", st["cash"])
    rows = []
    for s, p in st["positions"].items():
        px = p["last"]
        rows.append({"sym": s, "qty": p["qty"], "entry": p["entry"], "since": p["since"], "price": round(px, 2),
                     "value": round(p["qty"] * px, 2), "weight": round(100 * p["qty"] * px / v, 1) if v else None,
                     "ret": round(100 * (px / p["entry"] - 1), 2)})
    rows.sort(key=lambda r: -r["value"])
    ns, nn = st.get("nifty_start"), last.get("nifty")
    cur = st["months"][-1] if st["months"] else None
    return {"capital": st["capital"], "started": st["started"], "value": round(v, 2), "cash": round(st["cash"], 2),
            "ret": round(100 * (v / st["capital"] - 1), 2), "nifty_ret": round(100 * (nn / ns - 1), 2) if ns and nn else None,
            "asof": last.get("asof"), "updated": last.get("updated"), "positions": rows,
            "month": {"month": cur["month"], "start_value": cur["start_value"], "ret": round(100 * (v / cur["start_value"] - 1), 2),
                      "nifty_ret": round(100 * (nn / cur["nifty_start"] - 1), 2) if cur.get("nifty_start") and nn else None} if cur else None,
            "months": [m for m in st["months"] if "end_value" in m][::-1], "trades": st["trades"][-6:][::-1], "cost_pct": COST * 100,
            "rule": "Top 5 NIFTY 500 stocks rated ADD (above the 200-day, momentum top 30%, within 15% of the 52-week high), "
                    "highest momentum first; rebalanced at the first close of each month; ₹2L, whole shares, 0.2% a side."}
