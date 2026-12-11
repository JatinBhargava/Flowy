"""Smoothed RSI board (the user's rules, 5 Dec 2026). Watch only: backtested with no tradeable edge. Paper only.

    BUY   5-minute RSI 14 in 30–40 crosses ABOVE its smoothed MA (RMA 14); the 5-minute candle completes; then the
          15-minute RSI 14 in 30–40 crosses above its RMA 14 → act when that 15-minute candle completes
    SELL  mirror: RSI in 60–70 crossing BELOW its RMA 14, 5-minute first, then 15-minute

"Strict": the 5-minute cross is inside the 15-minute candle that crosses. "Within 1 hour": the 5-minute cross may come up
to an hour earlier. Backtest (runs/srsi_study.py, 222 F&O stocks 2020–26): strict intraday buy beats a random entry by
+0.12% a trade but nets ≈ 0 after 0.10% charges; held to the sell signal it trails a random entry (−0.46%); shorts lose.

Levels on each signal (the user asked for entry / SL / target, 5 Dec 2026): entry = the 5-minute open as the confirming
15-minute candle completes; stop 0.05 beyond that 15-minute candle's low (buy) / high (sell); target 2R; the trade also
ends on the opposite signal or at 15:15. runs/srsi_sltp.py tested stops (that candle, 0.5 ATR, 1 %) × targets (none,
1.5R, 2R): none made money after 0.10% costs; this one lost least across both sides (buys about as before, sells
−0.04 vs −0.09% a trade), with a small risk (≈ 0.57 % of the price).
"""
from __future__ import annotations

from datetime import time

import numpy as np
import pandas as pd

from . import rsi_ma

RCFG = rsi_ma.RsiMaConfig(rsi_period=14, ma_len=14, ma_type="smma")
BANDS = {"buy": (30.0, 40.0), "sell": (60.0, 70.0)}
STOP_BUFFER, TARGET_R = 0.05, 2.0      # stop just beyond the signal 15-minute candle; target 2 × the risk
CHART_BARS = 100                       # 5-minute candles in a stock's chart: today plus the end of the day before
M5, M15 = pd.Timedelta(minutes=5), pd.Timedelta(minutes=15)


def _clean(df5: pd.DataFrame) -> pd.DataFrame:
    d = df5[["open", "high", "low", "close", "volume"]].astype(float)
    if d.index.tz is not None:
        d = d.tz_convert("Asia/Kolkata").tz_localize(None)
    d = d[~d.index.duplicated()].sort_index()
    t = d.index.time
    return d[(t >= time(9, 15)) & (t < time(15, 30))]


def _lines(close: np.ndarray):
    r, m = rsi_ma.lines(close, RCFG)
    ok = ~np.isnan(r) & ~np.isnan(m)
    pr, pm, pok = np.r_[np.nan, r[:-1]], np.r_[np.nan, m[:-1]], np.r_[False, ok[:-1]]
    with np.errstate(invalid="ignore"):
        up = ok & pok & (r > m) & (pr <= pm)
        dn = ok & pok & (r < m) & (pr >= pm)
    return r, m, up, dn


def _in(r: np.ndarray, side: str) -> np.ndarray:
    lo, hi = BANDS[side]
    with np.errstate(invalid="ignore"):
        return (r >= lo) & (r <= hi)


def _f(x, n=1):
    return None if x is None or x != x else round(float(x), n)


def status(df5: pd.DataFrame, now=None) -> dict | None:
    """One stock: RSI and its smoothed MA on 5 and 15 minutes (finished candles only), today's signals, and a 5-minute
    cross still waiting for its 15-minute confirmation."""
    d = _clean(df5)
    if now is not None:
        d = d[d.index + M5 <= pd.Timestamp(now)]
    if len(d) < 200:
        return None
    b = d.resample("15min").agg({"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}).dropna()
    if now is not None:
        b = b[b.index + M15 <= pd.Timestamp(now)]
    r5, m5, up5, dn5 = _lines(d.close.to_numpy(float))
    r15, m15, up15, dn15 = _lines(b.close.to_numpy(float))
    if np.isnan(r5[-1]) or np.isnan(m5[-1]):
        return None
    today = d.index[-1].normalize()
    end5 = d.index + M5
    end15 = b.index + M15
    o5, c5 = d.open.to_numpy(float), d.close.to_numpy(float)
    h5, l5 = d.high.to_numpy(float), d.low.to_numpy(float)
    bh, bl = b.high.to_numpy(float), b.low.to_numpy(float)
    late = (d.index[-1] + M5).time() >= time(15, 15)
    last = float(c5[-1])
    prev = d.close[d.index < today]
    chg = (last / float(prev.iloc[-1]) - 1) * 100 if len(prev) else None

    signals, pending = [], []
    for side, u5, u15 in (("buy", up5, up15), ("sell", dn5, dn15)):
        q5 = u5 & _in(r5, side)
        q15 = u15 & _in(r15, side) & (b.index >= today)
        t5 = end5[q5]
        used = set()
        for j in np.flatnonzero(q15):
            e = end15[j]
            k = np.searchsorted(t5, e, side="right") - 1
            if k < 0 or t5[k] < e - pd.Timedelta(minutes=60):
                continue
            used.add(t5[k])
            w = 15 if t5[k] >= e - M15 else 60
            nxt = np.searchsorted(d.index, e)                     # the 5-minute candle opening as the 15m one completes
            entry = float(o5[nxt]) if nxt < len(d) else last
            sgn = 1 if side == "buy" else -1
            stop = (bl[j] - STOP_BUFFER) if sgn > 0 else (bh[j] + STOP_BUFFER)
            risk = sgn * (entry - stop)
            target, hit, hit_at, exit_px = None, None, None, None
            if risk > 0:
                target = entry + sgn * TARGET_R * risk
                held = None
                for m in range(nxt, len(d)):                  # today's candles from the entry to the 15:15 square-off
                    if d.index[m].time() > time(15, 10):
                        break
                    held = m
                    if (l5[m] <= stop) if sgn > 0 else (h5[m] >= stop):
                        hit, hit_at, exit_px = "stop", (d.index[m] + M5).strftime("%H:%M"), stop
                        break
                    if (h5[m] >= target) if sgn > 0 else (l5[m] <= target):
                        hit, hit_at, exit_px = "target", (d.index[m] + M5).strftime("%H:%M"), target
                        break
                if hit is None and late:
                    hit = "15:15"
                    exit_px = float(c5[held]) if held is not None else entry   # the 15:10 candle's close
            else:
                stop = None                                   # the 15-minute candle doesn't sit behind the entry: no level
            signals.append({"side": side, "w": w, "at": e.strftime("%H:%M"), "at5": t5[k].strftime("%H:%M"),
                            "rsi5": _f(r5[np.searchsorted(end5, t5[k])]), "rsi15": _f(r15[j]),
                            "entry": round(entry, 2), "ret": round(sgn * (last / entry - 1) * 100, 2),
                            "stop": None if stop is None else round(stop, 2), "target": None if target is None else round(target, 2),
                            "risk_pct": round(100 * risk / entry, 2) if risk > 0 else None, "hit": hit, "hit_at": hit_at,
                            "exit": None if exit_px is None else round(exit_px, 2)})
        # the latest band cross on 5 minutes today with no 15-minute confirmation yet, still inside the hour
        today5 = t5[t5 > today]
        if len(today5):
            t = today5[-1]
            age = (d.index[-1] + M5 - t).total_seconds() / 60
            if t not in used and age <= 60:
                pending.append({"side": side, "at5": t.strftime("%H:%M"), "rsi5": _f(r5[np.searchsorted(end5, t)]), "mins": int(age)})

    zone = None
    if _in(r5[-1:], "buy")[0] and r5[-1] <= m5[-1]:
        zone = "buy"                                               # in 30–40 and below its MA: a cross up would count
    elif _in(r5[-1:], "sell")[0] and r5[-1] >= m5[-1]:
        zone = "sell"
    # chart: the last CHART_BARS 5-minute candles; the 15-minute RSI / MA as known at each 5-minute candle's end (step)
    w = slice(max(0, len(d) - CHART_BARS), len(d))
    k15 = np.searchsorted(end15.asi8, end5.asi8[w], side="right") - 1
    ok15 = k15 >= 0
    pick = lambda a: [_f(a[j]) if ok else None for j, ok in zip(k15, ok15)]  # noqa: E731
    days = d.index[w].normalize()
    chart = {"t": [ts.strftime("%H:%M") if dd == today else ts.strftime("%d %b %H:%M") for ts, dd in zip(d.index[w], days)],
             "o": [round(float(x), 2) for x in o5[w]], "h": [round(float(x), 2) for x in d.high.to_numpy(float)[w]],
             "l": [round(float(x), 2) for x in d.low.to_numpy(float)[w]], "c": [round(float(x), 2) for x in c5[w]],
             "r5": [_f(x) for x in r5[w]], "m5": [_f(x) for x in m5[w]], "r15": pick(r15), "m15": pick(m15)}
    return {"chart": chart, "time": (d.index[-1] + M5).strftime("%H:%M"), "day": today.date().isoformat(), "price": round(last, 2),
            "chg": _f(chg, 2), "rsi5": _f(r5[-1]), "ma5": _f(m5[-1]), "rsi15": _f(r15[-1]), "ma15": _f(m15[-1]),
            "signals": signals, "pending": pending, "zone": zone,
            "spark": [[_f(x) for x in r5[-48:]], [_f(x) for x in m5[-48:]]]}


_HTF: dict = {}


def htf_rsi(daily: pd.DataFrame | None) -> tuple[float | None, float | None]:
    """Weekly and monthly RSI 14 as of the latest daily close in ``daily`` (the live value of the unfinished week and
    month, as a chart shows it). The board reads them from yesterday's close: the same rule runs/srsi_htf.py tested.
    On the close adjusted for splits and bonuses only (close_raw) when the file has it, as Groww's charts (user,
    11 Dec 2026: dividend-adjusted closes read 2–4 points high for big dividend payers); else the adjusted close."""
    from .gfs15 import _live
    if daily is None or len(daily) < 400:
        return None, None
    col = "close_raw" if "close_raw" in daily.columns and daily["close_raw"].notna().all() else "close"
    c = daily[col].astype(float)
    c.index = pd.to_datetime(c.index).normalize()
    c = c[~c.index.duplicated()]
    vals = []
    for freq in ("W-FRI", "M"):
        lab = c.index.to_period(freq).asi8
        closes = c.groupby(lab).last()
        live = _live(closes.index.to_numpy(), closes.to_numpy(float), lab[-1:], c.to_numpy(float)[-1:], 14)
        vals.append(_f(live[0]))
    return vals[0], vals[1]


def live_board(intra: dict, syms: list[str], now) -> dict:
    from .signal_board import load, universe
    try:
        names = universe()["name"].to_dict()
    except Exception:
        names = {}
    rows, missing, charts = [], [], {}
    for s in syms:
        df = intra.get(s)
        if df is None or df.empty:
            missing.append(s)
            continue
        try:
            r = status(df, now=now)
        except Exception:
            r = None
        if r is None:
            missing.append(s)
            continue
        charts[s] = r.pop("chart")
        today = pd.Timestamp(now).normalize().tz_localize(None)
        key = (s, today)
        if key not in _HTF:                                   # daily files change once a day
            if any(k[1] != today for k in _HTF):
                _HTF.clear()
            try:
                daily = load(s)
                if daily is not None:                         # yesterday's close: a bar for today may be in the file
                    daily = daily[pd.to_datetime(daily.index).tz_localize(None).normalize() < today]
                _HTF[key] = htf_rsi(daily)
            except Exception:
                _HTF[key] = (None, None)
        r["rsi_w"], r["rsi_m"] = _HTF[key]
        rows.append({"sym": s, "name": names.get(s, s), **r})
    return {"rows": rows, "missing": missing, "charts": charts}
