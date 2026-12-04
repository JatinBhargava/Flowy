"""RSI-Divergence: double bottom with bullish RSI divergence on WEEKLY candles only. Paper research only.

    Swing lows      a week lower than the ``pivot`` (3 to 7) weeks on each side, confirmed ``pivot`` weeks later
    Double bottom   two swing lows up to 5% apart in price (the second may be lower), 3–7 weeks apart in time
                    (two swing lows of size N are always ≥ N + 1 weeks apart, so size 7 can never fit in 7 weeks)
    Divergence      RSI 14 higher at the second low than at the first (≥ 3 points), RSI ≤ 40 at both lows
    Trigger (buy)   within 10 weeks: a completed week closes with RSI > 40 (no volume condition since 30 Nov 2026)
    Trade           buy at the next week's open; stop-loss 3% below the entry; sell half at +12% (target 1) and the
                    rest at +15% (target 2); whatever is left is sold at the close of the 15th week.
                    A close below the second low cancels a setup that hasn't triggered yet.
    (rules as set by the user on 30 Nov 2026)

Divergence strength 0–100 (``strength``): weights RSI gain between the lows 40, lower second low 30, how oversold the
first low was 30, volume surge on the trigger week vs its 5-week average 30 (130 points, scaled to 100; volume only scores, it is no longer
required). Strong ≥ 60, medium 40–59, weak < 40.
Uses the swing-pattern engine in ``swing.py`` with these settings, on weekly bars made from the daily ones.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import date

import numpy as np
import pandas as pd

from .swing import SwingConfig, SwingDetector, backtest

TIMEFRAMES = ("weekly", "daily")                    # daily is back (swing 3 / 5 / 7 days) at the user's request
DAILY_PIVOTS = (3, 5, 7)
BARS_PER_WEEK = {"weekly": 1, "daily": 5}           # exits keep the same calendar length on daily candles
PIVOTS = (3, 4, 5, 6, 7)
RIGHTS = (0, 2, 1)                                  # weeks after Low 2 to confirm it: 0 = the full swing size (default)


def variant_key(pivot: int, right: int = 0, both: bool = True) -> str:
    """Board / backtest key: "5" for full confirmation, "5r2" when Low 2 is confirmed after 2 weeks;
    "o" appended when only the first low must have RSI ≤ 40 (``both=False``)."""
    return (f"{pivot}" if not right or right >= pivot else f"{pivot}r{right}") + ("" if both else "o")


OVERSOLD = (True, False)                            # RSI ≤ 40 at both lows (default) | at the first low only
_TF = {"weekly": dict(min_gap=3, max_gap=7, setup_valid_days=10, max_hold_days=15),
       "daily": dict(min_gap=5, max_gap=35, setup_valid_days=20, max_hold_days=75)}   # lows 1–7 weeks apart, 4 weeks to trigger
STOP_PCT, T1_PCT, T2_PCT, MAX_WEEKS = 3.0, 12.0, 15.0, 15    # exits set by the user (30 Nov 2026)
STYLES = ("fixed", "trail")                         # exit styles: fixed targets (default) | trailing 10-week average
TRAIL_STOP_PCT, TRAIL_MA, TRAIL_MAX = 10.0, 10, 26  # trailing: −10% stop, sell on a weekly close below the 10-week SMA, 26 weeks
COST_PCT = 0.25
WEIGHTS = (40, 30, 30, 30)                          # RSI gain, lower low, oversold first low, volume surge
STRONG, MEDIUM = 60, 40


def config(tf: str = "weekly", pivot: int = 5, right: int = 0, both: bool = True) -> SwingConfig:
    """``right`` = weeks after a swing low needed to confirm it (0 = the same as ``pivot``);
    ``both`` = RSI ≤ 40 needed at both lows (False: the first low only)."""
    return replace(SwingConfig(), pivot=pivot, pivot_right=right, rsi_bottom_max=40.0, both_oversold=both, min_divergence=3.0, bottom_tol=0.05,
                   rsi_trigger=40.0, volume_days=5, volume_mult=1.0, use_volume=False, need_neckline=False,
                   stop_buffer=0.005, target_r=2.0, sides=("CE",), strike_step=1, **_TF[tf])


def to_weekly(df: pd.DataFrame) -> tuple[pd.DataFrame, bool]:
    """Weekly OHLCV (weeks ending Friday), indexed by each week's last trading day. Also returns whether the last week
    is still in progress (its Friday is after the last daily candle)."""
    per = df.index.to_period("W-FRI")
    g = df.groupby(per)
    w = pd.DataFrame({"open": g["open"].first(), "high": g["high"].max(), "low": g["low"].min(),
                      "close": g["close"].last(), "volume": g["volume"].sum()})
    w.index = g.apply(lambda x: x.index[-1])
    partial = per[-1].end_time.normalize() > df.index[-1].normalize()
    return w, bool(partial)


def strength(sig, avg_volume: float | None = None) -> dict:
    """Score a divergence signal (or an armed setup when ``sig`` is a Setup: no volume part yet)."""
    s = getattr(sig, "setup", sig)
    p1, p2 = s.p1, s.p2
    gain = p2.rsi - p1.rsi
    wa, wb, wc, wd = WEIGHTS
    a = wa * min(1.0, max(0.0, gain) / 15)                              # 15+ RSI points = full marks
    dp = 100 * (p2.price / p1.price - 1)
    b = wb * (1.0 if dp <= -0.5 else 0.75 if dp <= 1 else 0.25)        # lower second low scores most
    c = wc * (1.0 if p1.rsi <= 30 else 0.6 if p1.rsi <= 35 else 0.3)   # deeper oversold first low scores most
    vr = None
    if getattr(sig, "volume", None) is not None and (sig.avg_volume or avg_volume):
        vr = sig.volume / (sig.avg_volume or avg_volume)
    d = 0 if vr is None else wd * min(1.0, max(0.0, vr - 1) / 2)       # 3× the average volume = full marks
    score = round(100 * (a + b + c + d) / sum(WEIGHTS))
    return {"score": score, "grade": "strong" if score >= STRONG else "medium" if score >= MEDIUM else "weak",
            "rsi_gain": round(gain, 1), "price_change": round(dp, 2), "rsi1": round(p1.rsi, 1), "rsi2": round(p2.rsi, 1),
            "vol_ratio": None if vr is None else round(vr, 2), "parts": [round(a), round(b), round(c), round(d)]}


def bars(df: pd.DataFrame, tf: str) -> tuple[pd.DataFrame, bool]:
    return to_weekly(df) if tf == "weekly" else (df, False)


def levels(entry: float, style: str = "fixed") -> dict:
    """Stop-loss and targets for an entry price. Trailing style: −10% stop, no fixed targets."""
    if style == "trail":
        return {"stop": round(entry * (1 - TRAIL_STOP_PCT / 100), 2), "t1": None, "t2": None}
    return {"stop": round(entry * (1 - STOP_PCT / 100), 2), "t1": round(entry * (1 + T1_PCT / 100), 2),
            "t2": round(entry * (1 + T2_PCT / 100), 2)}


def simulate(b: pd.DataFrame, signals: list, max_weeks: int | None = None, style: str = "fixed", tf: str = "weekly") -> list[dict]:
    """Trades from the divergence signals, one at a time, bought at the next candle's open.
      fixed  stop 3% below, half out at +12%, the rest at +15%, anything left at the close of week 15
      trail  stop 10% below; from the 3rd week on, sell at the close of a week that closes below its 10-week average;
             anything left at the close of week 26
    In a candle that touches both the stop and a target, the stop is assumed to come first (conservative).
    ``ret`` = % on the whole position."""
    trail = style == "trail"
    f = BARS_PER_WEEK[tf]                                            # candles per week: limits and the average scale with it
    max_weeks = max_weeks or (TRAIL_MAX if trail else MAX_WEEKS) * f
    o, h, l, c = (b[k].to_numpy(float) for k in ("open", "high", "low", "close"))
    ma = b["close"].rolling(TRAIL_MA * f).mean().to_numpy()       # 10-week average = 50-day average on daily
    days, n, out, busy_until = list(b.index.date), len(b), [], -1
    for s in signals:
        j = s.i + 1
        if s.i <= busy_until or j >= n:
            continue
        e = float(o[j]); lv = levels(e, style)
        stop, t1, t2 = lv["stop"], lv["t1"], lv["t2"]
        half, fills, reason, k = False, [], None, j
        for k in range(j, n):
            if l[k] <= stop:                                       # stop first (conservative)
                px = min(o[k], stop) if k > j else stop
                fills.append((0.5 if half else 1.0, px)); reason = "t1+stop" if half else "stop"; break
            if t1 and not half and h[k] >= t1:
                fills.append((0.5, max(o[k], t1) if k > j else t1)); half = True
            if t2 and half and h[k] >= t2:
                fills.append((0.5, max(o[k], t2) if k > j else t2)); reason = "target"; break
            if trail and k > j + 2 * f - 1 and not np.isnan(ma[k]) and c[k] < ma[k]:     # from the 3rd week
                fills.append((1.0, c[k])); reason = "trail"; break
            if k - j + 1 >= max_weeks:
                fills.append((0.5 if half else 1.0, c[k])); reason = "t1+time" if half else "time"; break
        if reason is None:                                          # still open at the last candle
            fills.append((0.5 if half else 1.0, c[n - 1])); reason, k = "open", n - 1
        avg = sum(w * px for w, px in fills) / sum(w for w, _ in fills)
        out.append({"sig": s.i, "in": j, "out": k, "entry": round(e, 2), "exit": round(avg, 2), **lv, "half": half,
                    "reason": reason, "ret": round(100 * (avg / e - 1), 2), "days": k - j + 1, "style": style,
                    "signal_day": days[s.i], "entry_day": days[j], "exit_day": days[k]})
        busy_until = k
    return out


REASON_TEXT = {"stop": "stop-loss −3%", "target": "both targets (+12% / +15%)", "t1+stop": "half at +12%, rest stopped",
               "time": "15-week limit", "t1+time": "half at +12%, rest at the 15-week limit", "open": "open",
               "trail": "weekly close below the 10-week average"}


def reason_text(reason: str, style: str = "fixed") -> str:
    if style == "trail":
        return {"stop": "stop-loss −10%", "time": "26-week limit"}.get(reason, REASON_TEXT.get(reason, reason))
    return REASON_TEXT.get(reason, reason)


def run(df: pd.DataFrame, tf: str = "weekly", pivot: int = 5, since: str | None = None, right: int = 0,
        style: str = "fixed", both: bool = True) -> dict:
    """Trades, signals (with strength) and today's state for one stock, swing size, confirmation and exit style."""
    return run_styles(df, tf, pivot, since, right, (style,), both)[style]


def run_styles(df: pd.DataFrame, tf: str = "weekly", pivot: int = 5, since: str | None = None, right: int = 0,
               styles: tuple = STYLES, both: bool = True) -> dict:
    """Detect once, then build today's state for each exit style (the detection is the slow part)."""
    b, partial = bars(df, tf)
    cfg = config(tf, pivot, right, both)
    last: list = []
    _, signals = backtest(b, cfg, last_state=last)
    st = last[0]
    sma = b["close"].rolling(TRAIL_MA * BARS_PER_WEEK[tf]).mean()
    return {sty: _state(b, partial, cfg, st, signals, simulate(b, signals, style=sty, tf=tf), tf, pivot, since, sty,
                        None if np.isnan(sma.iloc[-1]) else round(float(sma.iloc[-1]), 2)) for sty in styles}


def sell_level(b: pd.DataFrame, partial: bool, tf: str = "weekly") -> dict:
    """The trailing exit made simple. The rule "sell when a candle closes below its N-candle average" (N = 10 weeks or
    50 days) includes that candle's own close, and  C < (S + C) / N  ⇔  C < S / (N − 1),  where S is the sum of the
    previous N − 1 closes. So: sell if the deciding candle closes below the average of the N − 1 closes before it.
    The deciding candle is this week while it is still forming, otherwise the next week (or the next day)."""
    n = TRAIL_MA * BARS_PER_WEEK[tf]
    c = b["close"].to_numpy(float)
    prev = c[-n:-1] if partial else c[-(n - 1):]
    return {"sell_below": round(float(prev.mean()), 2) if len(prev) == n - 1 else None,
            "sell_for": "this week" if partial else ("next week" if tf == "weekly" else "next day"),
            "close": round(float(c[-1]), 2)}


def _state(b, partial, cfg, st, signals, trades, tf, pivot, since, style, sma10) -> dict:
    idx = list(b.index)
    scored = [{"i": s.i, "day": s.day.isoformat(), **strength(s)} for s in signals]
    by_day = {x["day"]: x for x in scored}
    out = {"tf": tf, "pivot": pivot, "style": style, "partial": partial, "bar_day": idx[-1].date().isoformat(),
           "rsi": None if st.rsi is None else round(st.rsi, 1), "sma10": sma10,
           "vol_ratio": round(st.volume / st.avg_volume, 2) if st.avg_volume else None, **sell_level(b, partial, tf)}
    closed = [t for t in trades if t["reason"] != "open"]
    if since:
        closed = [t for t in closed if t["signal_day"] >= date.fromisoformat(since)]
    if st.signal:
        s = st.signal
        out.update(state="signal", **{k: v for k, v in strength(s).items()}, p1=[s.setup.p1.day.isoformat(), round(s.setup.p1.price, 2)],
                   p2=[s.setup.p2.day.isoformat(), round(s.setup.p2.price, 2)], neck=round(s.setup.neckline, 2))
    elif trades and trades[-1]["reason"] == "open":
        t = trades[-1]
        sc = by_day.get(t["signal_day"].isoformat(), {})
        out.update(state="holding", entry_day=t["entry_day"].isoformat(), entry=t["entry"], stop=t["stop"], t1=t["t1"], t2=t["t2"],
                   half=t["half"], ret=t["ret"], bars=t["days"], max_bars=(TRAIL_MAX if style == "trail" else MAX_WEEKS) * BARS_PER_WEEK[tf],
                   score=sc.get("score"), grade=sc.get("grade"))
    elif st.setups.get("CE"):
        s = st.setups["CE"]
        rsi_ok = st.rsi is not None and st.rsi > cfg.rsi_trigger
        vol_ok = st.avg_volume is not None and st.volume > cfg.volume_mult * st.avg_volume
        out.update(state="armed", **strength(s), p1=[s.p1.day.isoformat(), round(s.p1.price, 2)], p2=[s.p2.day.isoformat(), round(s.p2.price, 2)],
                   neck=round(s.neckline, 2), left=cfg.setup_valid_days - (st.i - s.armed_at), rsi_ok=bool(rsi_ok), vol_ok=bool(vol_ok),
                   cancel=round(s.p2.price, 2))
    else:
        out["state"] = "none"
    if closed and closed[-1]["exit_day"] == idx[-1].date() and out["state"] == "none":
        t = closed[-1]
        out.update(state="closed", reason=t["reason"], reason_text=reason_text(t["reason"], style), ret=t["ret"], entry=t["entry"], exit=t["exit"])
    rets = [t["ret"] - COST_PCT for t in closed]
    grades = [by_day.get(t["signal_day"].isoformat(), {}).get("grade") for t in closed]
    out["hist"] = {"n": len(closed), "win": round(100 * np.mean([r > 0 for r in rets])) if rets else None,
                   "avg": round(float(np.mean(rets)), 2) if rets else None,
                   "strong_n": sum(g == "strong" for g in grades),
                   "strong_avg": round(float(np.mean([r for r, g in zip(rets, grades) if g == "strong"])), 2) if "strong" in grades else None}
    return out


def detail(df: pd.DataFrame, tf: str = "weekly", pivot: int = 5, keep: int = 1500, right: int = 0, style: str = "fixed",
           both: bool = True) -> dict:
    """Everything the board's chart view needs for one stock: candles (all weekly bars, or the last ``keep`` daily
    ones), RSI, the 10-candle average volume, every divergence signal with its trade, and the setup armed now.
    Indices refer to the returned candles."""
    b, partial = bars(df, tf)
    if tf == "daily" and len(b) > keep:
        b = b.iloc[-keep:]
    cfg = config(tf, pivot, right, both)
    last: list = []
    _, signals = backtest(b, cfg, last_state=last)
    trades = simulate(b, signals, style=style, tf=tf)
    st = last[0]
    from .gfs import daily_rsi
    rsi = daily_rsi(b["close"].to_numpy(float), cfg.rsi_period)
    avgv = b["volume"].rolling(cfg.volume_days).mean().shift(1)
    by_sig = {t["sig"]: t for t in trades}

    def setup_d(s):
        return {"p1": {"i": s.p1.i, "day": s.p1.day.isoformat(), "price": round(s.p1.price, 2), "rsi": round(s.p1.rsi, 1)},
                "p2": {"i": s.p2.i, "day": s.p2.day.isoformat(), "price": round(s.p2.price, 2), "rsi": round(s.p2.rsi, 1)},
                "neck": round(s.neckline, 2), "armed": s.armed_at}

    eps = []
    for s in signals:
        t = by_sig.get(s.i)
        e = {**setup_d(s.setup), "sig": s.i, "sig_day": s.day.isoformat(), "rsi_sig": round(s.rsi, 1),
             "vol_ratio": round(s.volume / s.avg_volume, 2) if s.avg_volume else None, **strength(s)}
        if t is not None:
            e["trade"] = {k: t[k] for k in ("in", "out", "entry", "exit", "stop", "t1", "t2", "half", "reason", "ret", "days")}
            e["trade"]["reason_text"] = reason_text(t["reason"], style)
        else:                                               # skipped (a trade was open) or signal on the last candle
            e["trade"] = None
            e["skipped"] = s.i + 1 < len(b)
        eps.append(e)
    armed = None
    if st.setups.get("CE") and not st.signal:
        s = st.setups["CE"]
        armed = {**setup_d(s), **strength(s), "left": cfg.setup_valid_days - (st.i - s.armed_at), "cancel": round(s.p2.price, 2)}
    r = lambda x: None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), 2)
    sma10 = b["close"].rolling(TRAIL_MA * BARS_PER_WEEK[tf]).mean()
    return {"tf": tf, "pivot": pivot, "right": right or pivot, "style": style, "sma10": [r(x) for x in sma10], "partial": partial, "dates": [d.isoformat() for d in b.index.date],
            "o": [r(x) for x in b.open], "h": [r(x) for x in b.high], "l": [r(x) for x in b.low], "c": [r(x) for x in b.close],
            "v": [int(x) for x in b.volume], "avgv": [r(x) for x in avgv], "rsi": [r(x) for x in rsi],
            "episodes": eps, "armed": armed, "cfg": {"rsi_trigger": cfg.rsi_trigger, "max_hold": MAX_WEEKS, "stop_pct": STOP_PCT,
                                                       "t1_pct": T1_PCT, "t2_pct": T2_PCT,
                                                       "valid": cfg.setup_valid_days, "rsi_bottom_max": cfg.rsi_bottom_max}}


def history(df: pd.DataFrame, pivot: int = 5, last_n: int = 5, style: str = "fixed", tf: str = "weekly") -> dict:
    """For the analyze page: the state now plus the stock's own record (all triggers and the last ``last_n`` in detail)
    with the current exits (stop −3%, ½ at +12%, rest +15%, 15 weeks)."""
    b, partial = bars(df, tf)
    cfg = config(tf, pivot)
    _, signals = backtest(b, cfg)
    trades = {t["sig"]: t for t in simulate(b, signals, style=style, tf=tf)}
    days = list(b.index.date)
    rows = []
    for s in signals:
        t = trades.get(s.i)
        sc = strength(s)
        rows.append({"trigger": days[s.i].isoformat(), "p1": [s.setup.p1.day.isoformat(), round(s.setup.p1.price, 2), round(s.setup.p1.rsi, 1)],
                     "p2": [s.setup.p2.day.isoformat(), round(s.setup.p2.price, 2), round(s.setup.p2.rsi, 1)],
                     "rsi": round(s.rsi, 1), "vol_ratio": round(s.volume / s.avg_volume, 2) if s.avg_volume else None,
                     "score": sc["score"], "grade": sc["grade"],
                     "trade": None if t is None else {"entry_day": t["entry_day"].isoformat(), "entry": t["entry"],
                                                      "exit_day": t["exit_day"].isoformat(), "exit": t["exit"], "ret": t["ret"],
                                                      "reason": t["reason"], "reason_text": reason_text(t["reason"], style),
                                                      "weeks": t["days"], "half": t["half"]},
                     "skipped": t is None and s.i + 1 < len(b)})
    closed = [r["trade"] for r in rows if r["trade"] and r["trade"]["reason"] != "open"]
    rets = [x["ret"] - COST_PCT for x in closed]
    ends = {}
    for x in closed:
        ends[x["reason_text"]] = ends.get(x["reason_text"], 0) + 1
    summary = {"triggers": len(rows), "trades": len(closed), "win": round(100 * np.mean([r > 0 for r in rets])) if rets else None,
               "avg": round(float(np.mean(rets)), 2) if rets else None, "best": round(max(rets), 2) if rets else None,
               "worst": round(min(rets), 2) if rets else None, "ends": ends, "since": days[0].isoformat()}
    return {"pivot": pivot, "style": style, "partial": partial, "now": run(df, tf, pivot, style=style),
            "last": rows[-last_n:][::-1], "summary": summary}
