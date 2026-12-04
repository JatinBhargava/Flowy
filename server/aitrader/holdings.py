"""Judge a portfolio of holdings with rules that held up on NIFTY 500 stocks 2010–2026 (runs/investor_factors.py).
Paper research, not investment advice: price-based rules only (no valuation, earnings or news).

Each holding is ranked against today's NIFTY 500 on:
    momentum   12-month return skipping the last month (t−252 → t−21)          top 20 % beat the average stock by
                                                                               ≈ +5 % over the next 6 months, bottom 20 % trailed by ≈ −3 %
    trend      close vs its 200-day average                                    above / below: same size of effect
    high52     close ÷ the 52-week high                                        near the high: half the crash risk
    vol        annualised volatility of the last 126 days                      high-vol stocks fall > 25 % about 4× as often

Verdict (tested on the same months, 6-month return minus the average stock, 2010–18 / 2019–26):
    ADD      above the 200-day, momentum in the top 30 %, within 15 % of the 52-week high   +4.4 % / +4.4 %
    HOLD     above the 200-day, momentum not in the bottom 30 %                              +0.4 % / +0.8 %
    REVIEW   the rest (one of trend / momentum weak)                                         −1.6 % / −2.6 %
    REDUCE   below the 200-day AND momentum in the bottom 30 %                               −3.1 % / −2.1 %,
             and a 24–29 % chance of falling more than 25 % in 6 months (others 16–17 %)
Weak stocks often still rise: the verdict says where the money is likely to do better, not that the price will fall.

Portfolio checks on top: one stock over 20 % of the money, one industry over 35 %, a volatile stock held big,
and Indian capital-gains tax timing (STCG 20 % under 12 months, LTCG 12.5 % above ₹1.25 lakh a year after).
The buy price never changes the verdict (selling winners early and holding losers is the disposition effect).
"""
from __future__ import annotations

import logging
import math
import threading
from datetime import date, datetime

import numpy as np
import pandas as pd

from .signal_board import STOCKS, universe

log = logging.getLogger("aitrader.holdings")

MAX_WEIGHT, TARGET_WEIGHT, MAX_SECTOR = 20.0, 15.0, 35.0
STCG, LTCG = 20.0, 12.5
EVIDENCE = {   # runs/investor_factors.json: 6-month return minus the average NIFTY 500 stock, 2010–18 / 2019–26
    "ADD": {"excess": [4.36, 4.38], "crash": [14.2, 18.6]},
    "HOLD": {"excess": [0.42, 0.82], "crash": [15.7, 16.3]},
    "REVIEW": {"excess": [-1.61, -2.61], "crash": [18.2, 16.3]},
    "REDUCE": {"excess": [-3.05, -2.05], "crash": [29.0, 23.6]},
}


def factors(close: pd.Series) -> dict | None:
    """The four factors from daily closes (oldest first), as of the last close. Needs 253 closes."""
    c = close.dropna().astype(float)
    c = c[c > 0]
    if len(c) < 253:
        return None
    r = c.pct_change()
    last = float(c.iloc[-1])
    sma200 = float(c.iloc[-200:].mean())
    return {"close": last, "mom12_1": float(c.iloc[-22] / c.iloc[-253] - 1), "trend200": last / sma200 - 1, "sma200": sma200,
            "high52": last / float(c.iloc[-252:].max()), "hi52_px": float(c.iloc[-252:].max()),
            "vol": float(r.iloc[-126:].std() * math.sqrt(252)), "ret1y": float(last / c.iloc[-253] - 1),
            "asof": str(c.index[-1].date())}


class Snapshot:
    """Factors for every NIFTY 500 stock on disk, rebuilt once a day (≈ 2 s)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.key = None
        self.df: pd.DataFrame | None = None

    def get(self) -> pd.DataFrame:
        files = [p for p in STOCKS.glob("*.csv") if not p.stem.startswith("_")]
        key = (date.today(), max((p.stat().st_mtime for p in files), default=0))
        with self.lock:
            if self.key != key or self.df is None:
                rows = {}
                for p in files:
                    try:
                        d = pd.read_csv(p, index_col=0, parse_dates=True)
                        d = d[(d.close > 0) & (d.volume > 0)]
                        f = factors(d.close)
                        if f:
                            rows[p.stem] = f
                    except Exception as exc:
                        log.debug("snapshot %s: %s", p.stem, exc)
                self.df, self.key = pd.DataFrame(rows).T, key
            return self.df


SNAPSHOT = Snapshot()


def pct_rank(value: float, population: pd.Series) -> float:
    """Share of the population at or below ``value`` (0–1)."""
    p = np.sort(population.dropna().astype(float).to_numpy())
    return float(np.searchsorted(p, value, side="right") / len(p)) if len(p) else float("nan")


def verdict(f: dict, mom_pct: float) -> str:
    up = f["trend200"] > 0
    if up and mom_pct >= 0.7 and f["high52"] >= 0.85:
        return "ADD"
    if not up and mom_pct <= 0.3:
        return "REDUCE"
    if up and mom_pct >= 0.3:
        return "HOLD"
    return "REVIEW"


def _m(x: float) -> str:
    return f"{x:,.2f}"


def judge(sym: str, f: dict, snap: pd.DataFrame, holding: dict, weight: float | None, industry: str | None,
          today: date | None = None) -> dict:
    """One holding: verdict, reasons and the numbers behind them. ``holding`` = {qty, avg, buy_date?}."""
    today = today or date.today()
    mom_pct, vol_pct = pct_rank(f["mom12_1"], snap["mom12_1"]), pct_rank(f["vol"], snap["vol"])
    v = verdict(f, mom_pct)
    qty, avg = float(holding.get("qty") or 0), float(holding.get("avg") or 0)
    close = f["close"]
    value, cost = close * qty, avg * qty
    pnl = value - cost
    pnl_pct = 100 * (close / avg - 1) if avg > 0 else None
    reasons: list[dict] = []

    def add(text: str, tone: str = "info"):
        reasons.append({"text": text, "tone": tone})

    up = f["trend200"] > 0
    add(f"Trend: {'above' if up else 'below'} its 200-day average (₹{_m(f['sma200'])}) by {100 * abs(f['trend200']):.1f}%. "
        + ("Stocks above it beat the average stock over the next 6 months in both test periods." if up else
           "Stocks below it trailed the average stock in both test periods."), "good" if up else "bad")
    add(f"Momentum: 12-month return {100 * f['mom12_1']:+.1f}% (skipping the last month), better than {100 * mom_pct:.0f}% of NIFTY 500 stocks. "
        + ("Top 30%: strong." if mom_pct >= 0.7 else "Bottom 30%: weak." if mom_pct <= 0.3 else "Middle of the pack."),
        "good" if mom_pct >= 0.7 else "bad" if mom_pct <= 0.3 else "info")
    add(f"{100 * (1 - f['high52']):.1f}% below its 52-week high (₹{_m(f['hi52_px'])}). "
        + ("Near the high: in the backtest such stocks fell > 25% about half as often." if f["high52"] >= 0.85 else
           "Far from the high: a deep fall from the peak raises the chance of a further big drop." if f["high52"] < 0.7 else ""),
        "good" if f["high52"] >= 0.85 else "bad" if f["high52"] < 0.7 else "info")
    add(f"Volatility {100 * f['vol']:.0f}% a year, higher than {100 * vol_pct:.0f}% of NIFTY 500 stocks"
        + (": a big swinger, size it smaller." if vol_pct >= 0.8 else ": calm." if vol_pct <= 0.3 else "."),
        "bad" if vol_pct >= 0.8 else "good" if vol_pct <= 0.3 else "info")

    actions: list[str] = []
    if weight is not None and weight > MAX_WEIGHT:
        trim_to = TARGET_WEIGHT if v != "REDUCE" else min(TARGET_WEIGHT, weight / 2)
        actions.append(f"It is {weight:.0f}% of your holdings: one stock over {MAX_WEIGHT:.0f}% is a big single bet. "
                       f"Trim towards {trim_to:.0f}% (sell about {qty * (1 - trim_to / weight):,.0f} shares).")
    if weight is not None and vol_pct >= 0.8 and weight > 10:
        actions.append(f"Volatile stock at {weight:.0f}% of the portfolio: a 40% fall (normal for it) would cost "
                       f"{0.4 * weight:.0f}% of everything. Keep it under 10%.")
    stop = f["sma200"]
    if v in ("ADD", "HOLD"):
        actions.append(f"Review if it closes below its 200-day average (now ₹{_m(stop)}, {100 * (close / stop - 1):.1f}% below today's price).")

    # tax timing (India, listed equity): matters only when selling is on the table
    held_days = None
    bd = holding.get("buy_date")
    if bd:
        try:
            held_days = (today - pd.Timestamp(bd).date()).days
        except Exception:
            held_days = None
    selling = v in ("REDUCE", "REVIEW") or any("Trim" in a for a in actions)
    if selling and held_days is not None and pnl > 0:
        if held_days < 365:
            left = 365 - held_days
            actions.append(f"Held {held_days} days: a gain sold now is short-term ({STCG:.0f}% tax) vs {LTCG}% after 12 months"
                           + (f" — only {left} days to go; unless it is a REDUCE, waiting may be worth it." if left <= 60 else "."))
        else:
            actions.append(f"Held over a year: long-term gain, {LTCG}% tax above ₹1.25 lakh of gains this year.")
    if selling and pnl < 0:
        actions.append(f"Selling books a loss of ₹{abs(pnl):,.0f}: it can be set off against capital gains this year (tax-loss harvesting).")
    if pnl_pct is not None and v in ("REDUCE", "REVIEW") and pnl_pct < -15:
        actions.append(f"You are {abs(pnl_pct):.0f}% down. Your buy price doesn't change the odds from here: judge it as if you "
                       f"were buying it today (holding losers to 'get back to even' is the disposition effect).")
    if pnl_pct is not None and v in ("ADD", "HOLD") and pnl_pct > 50:
        actions.append(f"Up {pnl_pct:.0f}%: a strong winner. The rules say let it run while it stays above the 200-day; "
                       f"trim only if it has grown too big a part of the portfolio.")

    head = {
        "ADD": "Strong stock: hold, and it is a fair candidate to add to.",
        "HOLD": "Healthy trend: hold.",
        "REVIEW": "Mixed signals: hold only with a reason (business news, valuation) the price doesn't show yet; don't add.",
        "REDUCE": "Weak trend and weak momentum: reduce or switch to a stronger stock.",
    }[v]
    return {"sym": sym, "industry": industry, "verdict": v, "headline": head, "close": round(close, 2), "asof": f["asof"],
            "qty": qty, "avg": avg, "value": round(value, 2), "cost": round(cost, 2), "pnl": round(pnl, 2),
            "pnl_pct": None if pnl_pct is None else round(pnl_pct, 2), "weight": None if weight is None else round(weight, 2),
            "held_days": held_days,
            "factors": {"mom12_1": round(100 * f["mom12_1"], 1), "mom_pct": round(100 * mom_pct), "trend200": round(100 * f["trend200"], 1),
                        "sma200": round(f["sma200"], 2), "from_high": round(100 * (1 - f["high52"]), 1), "hi52": round(f["hi52_px"], 2),
                        "vol": round(100 * f["vol"]), "vol_pct": round(100 * vol_pct), "ret1y": round(100 * f["ret1y"], 1)},
            "reasons": reasons, "actions": actions, "evidence": EVIDENCE[v]}


def analyse_portfolio(holdings: list[dict], frame=None, today: date | None = None) -> dict:
    """``holdings`` = [{sym (or a name), qty, avg, buy_date?}]. ``frame(sym)`` gives daily candles (default: the
    analyzer's, which fetches stocks outside NIFTY 500 from Yahoo)."""
    from .analyze import daily_frame, resolve_symbol
    frame = frame or daily_frame
    snap = SNAPSHOT.get()
    try:
        inds = universe()["industry"].to_dict()
    except Exception:
        inds = {}
    found, errors = [], []
    for h in holdings:
        raw = str(h.get("sym") or "").strip()
        if not raw:
            continue
        try:
            sym, _ = resolve_symbol(raw)
        except Exception:
            sym = raw.upper()
        sym = sym or raw.upper()
        try:
            df = frame(sym)
        except Exception as exc:
            df = None
            log.warning("holdings %s: %s", sym, exc)
        f = factors(df["close"]) if df is not None and len(df) else None
        if f is None:
            errors.append({"input": raw, "sym": sym, "error": "no daily prices, or under a year of history (the rules need 12 months)"})
            continue
        found.append((sym, f, {**h, "input": raw}))
    total = sum(f["close"] * float(h.get("qty") or 0) for _, f, h in found)
    rows = []
    for sym, f, h in found:
        w = 100 * f["close"] * float(h.get("qty") or 0) / total if total > 0 else None
        rows.append({**judge(sym, f, snap, h, w, inds.get(sym), today), "input": h["input"]})
    order = {"REDUCE": 0, "REVIEW": 1, "HOLD": 2, "ADD": 3}
    rows.sort(key=lambda r: (order[r["verdict"]], -(r["weight"] or 0)))

    warnings = []
    sectors: dict[str, float] = {}
    for r in rows:
        sectors[r["industry"] or "Other / not in NIFTY 500"] = sectors.get(r["industry"] or "Other / not in NIFTY 500", 0) + (r["weight"] or 0)
    for s, w in sorted(sectors.items(), key=lambda x: -x[1]):
        if w > MAX_SECTOR and s != "Other / not in NIFTY 500":
            warnings.append(f"{s} is {w:.0f}% of your holdings: one industry over {MAX_SECTOR:.0f}% means one bad news cycle hits most of it.")
    if 0 < len(rows) < 8:
        warnings.append(f"Only {len(rows)} stock{'s' if len(rows) > 1 else ''}: with under 8–10 stocks one disaster can sink the whole portfolio; "
                        f"a NIFTY index fund is a simple core if you don't want to hold more names.")
    big = [r for r in rows if (r["weight"] or 0) > MAX_WEIGHT]
    if big:
        warnings.append(f"{', '.join(r['sym'] for r in big)} {'is' if len(big) == 1 else 'are'} over {MAX_WEIGHT:.0f}% each.")
    weak = sum(r["weight"] or 0 for r in rows if r["verdict"] == "REDUCE")
    if weak >= 25:
        warnings.append(f"{weak:.0f}% of the money is in REDUCE stocks (weak trend and momentum): in the backtest these trailed the "
                        f"average stock by 2–3% over 6 months and fell > 25% about a quarter of the time.")
    wvol = sum((r["weight"] or 0) * r["factors"]["vol"] for r in rows) / 100 if rows else None
    value = sum(r["value"] for r in rows)
    cost = sum(r["cost"] for r in rows)
    counts = {k: sum(1 for r in rows if r["verdict"] == k) for k in ("ADD", "HOLD", "REVIEW", "REDUCE")}
    by_value = {k: round(sum(r["weight"] or 0 for r in rows if r["verdict"] == k), 1) for k in counts}
    return {"ok": True, "asof": max((r["asof"] for r in rows), default=None), "rows": rows, "errors": errors,
            "summary": {"value": round(value, 2), "cost": round(cost, 2), "pnl": round(value - cost, 2),
                        "pnl_pct": round(100 * (value / cost - 1), 2) if cost > 0 else None, "stocks": len(rows),
                        "counts": counts, "by_value": by_value, "sectors": {k: round(v, 1) for k, v in sorted(sectors.items(), key=lambda x: -x[1])},
                        "vol": None if wvol is None else round(wvol), "warnings": warnings},
            "universe": len(snap), "built": datetime.now().strftime("%d %b %H:%M")}
