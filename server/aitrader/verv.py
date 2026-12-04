"""VERV: VWAP, 20 EMA, RSI 14, Volume + levels (PDH / PDL, opening range, CPR), intraday on 5-minute candles.
The user's checklist strategy (2 Dec 2026). Paper research only.

A long needs all six on the trigger candle (shorts mirror):
  1 close > VWAP            2 close > EMA 20 and the EMA rising       3 close > CPR top (TC)
  4 RSI 14 in 50–70         5 trigger (below)                         6 volume ≥ 1.5 × the previous 20 candles
Triggers (decided at the candle's close, bought at the next candle's open):
  A breakout  09:30–11:00   a fresh close above the opening-range high (09:15–09:30) or the previous day's high
  B pullback  10:30–14:30   a low-volume candle touches VWAP or the EMA, closes back above both, RSI > 40 and rising;
                            within ``setup_bars`` candles a candle closes above its high
No new trades 12:00–13:30. Days whose CPR is wider than ``cpr_pct`` % of the stock's last 60 days are skipped.
Stop: below the trigger candle's low or VWAP, whichever is closer. Exit: half at ``target_r`` R, stop to breakeven,
the rest on a close below the EMA; early exit when RSI went above 75 and falls back, or on a close below VWAP;
everything at 15:10. ``r`` = result on the whole position in R (before charges, after slippage).
For every trade a random entry in the same stock, same day, same side and window, with the same exits, is
simulated too (``r_rand``): the baseline the strategy has to beat.
"""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import time

import numpy as np
import pandas as pd

TICK = 0.05


@dataclass
class VervConfig:
    entries: str = "both"          # both | breakout | pullback
    sides: str = "both"            # both | long | short
    cpr_filter: str = "skip"       # skip | off   (wide-CPR days)
    cpr_pct: float = 70.0
    vol_mult: float = 1.5
    vol_n: int = 20
    target_r: float = 2.0
    half_at_t1: bool = True        # False: everything at the target
    trail_ema: bool = True
    early_exit: bool = True
    lunch: bool = True
    touch: float = 0.001           # a pullback "touches" VWAP / EMA within 0.1 %
    setup_bars: int = 3
    slippage: float = 0.0005
    min_risk_pct: float = 0.0       # widen the stop to at least this % of the price (0 = the rule's stop)
    seed: int = 7


def prepare(df: pd.DataFrame) -> pd.DataFrame:
    """5-minute candles → one frame with the indicators and the day's levels on every candle."""
    d = df[["open", "high", "low", "close", "volume"]].astype(float).copy()
    if d.index.tz is not None:
        d.index = d.index.tz_localize(None)
    t = d.index.time
    d = d[(t >= time(9, 15)) & (t <= time(15, 25))]
    d = d[~d.index.duplicated()].sort_index()
    c = d.close
    d["ema"] = c.ewm(span=20, adjust=False).mean()
    delta = c.diff()
    up = delta.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    dn = (-delta.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    d["rsi"] = 100 - 100 / (1 + up / dn.replace(0, np.nan))
    d["date"] = d.index.date
    tp = (d.high + d.low + d.close) / 3
    pv, vv = (tp * d.volume).groupby(d.date).cumsum(), d.volume.groupby(d.date).cumsum()
    d["vwap"] = (pv / vv.replace(0, np.nan)).fillna(tp)
    d["vavg"] = d.volume.rolling(20).mean().shift(1)
    g = d.groupby("date")
    day = pd.DataFrame({"H": g.high.max(), "L": g.low.min(), "C": g.close.last(), "O": g.open.first()})
    orb = d[d.index.time < time(9, 30)].groupby("date")
    day["orh"], day["orl"] = orb.high.max(), orb.low.min()
    P = (day.H + day.L + day.C) / 3
    BC = (day.H + day.L) / 2
    TC = 2 * P - BC
    lv = pd.DataFrame({"pdh": day.H, "pdl": day.L, "tc": np.maximum(TC, BC), "bc": np.minimum(TC, BC),
                       "r1": 2 * P - day.L, "s1": 2 * P - day.H, "cprw": (TC - BC).abs() / P * 100}).shift(1)
    lv["wide_lim"] = lv.cprw.rolling(60, min_periods=30).quantile(0.70).shift(1)
    lv["orh"], lv["orl"] = day.orh, day.orl
    gap = (day.O / day.C.shift(1) - 1).abs()
    bad = (gap > 0.15) | (gap.shift(1) > 0.15)                         # split / bonus: unadjusted data, skip 2 days
    bad |= day.H / day.L > 1.5                                          # corrupt prints (e.g. Groww candles ×100 on 12 May 2025)
    lv["bad"] = bad
    d = d.join(lv, on="date")
    return d


def _sim(o, h, l, c, ema, vwap, rsi, tod, k, side, entry, stop, cfg) -> tuple[float, str, int]:
    """Walk from candle k (entry at its open). Returns (r on the whole position, reason, exit index)."""
    s = 1 if side == "LONG" else -1
    risk = s * (entry - stop)
    t1 = entry + s * cfg.target_r * risk
    half, fills, hot = False, [], False
    for j in range(k, len(o)):
        if tod[j] >= 1510:                                              # square off at 15:10
            fills.append((0.5 if half else 1.0, o[j])); return _r(fills, entry, risk, s, cfg), "15:10", j
        if (l[j] <= stop) if s > 0 else (h[j] >= stop):
            px = stop if j == k else (min(o[j], stop) if s > 0 else max(o[j], stop))
            fills.append((0.5 if half else 1.0, px)); return _r(fills, entry, risk, s, cfg), ("breakeven" if half else "stop"), j
        if (h[j] >= t1) if s > 0 else (l[j] <= t1):
            px = t1 if j == k else (max(o[j], t1) if s > 0 else min(o[j], t1))
            if not cfg.half_at_t1:
                fills.append((1.0, px)); return _r(fills, entry, risk, s, cfg), "target", j
            if not half:
                fills.append((0.5, px)); half, stop = True, entry
        if cfg.early_exit:
            if (rsi[j] > 75) if s > 0 else (rsi[j] < 25):
                hot = True
            elif hot:
                fills.append((0.5 if half else 1.0, c[j])); return _r(fills, entry, risk, s, cfg), "rsi fade", j
            if (c[j] < vwap[j]) if s > 0 else (c[j] > vwap[j]):
                fills.append((0.5 if half else 1.0, c[j])); return _r(fills, entry, risk, s, cfg), "vwap", j
        if half and cfg.trail_ema and ((c[j] < ema[j]) if s > 0 else (c[j] > ema[j])):
            fills.append((0.5, c[j])); return _r(fills, entry, risk, s, cfg), "ema trail", j
    fills.append((0.5 if half else 1.0, c[-1]))
    return _r(fills, entry, risk, s, cfg), "end", len(o) - 1


def _r(fills, entry, risk, s, cfg) -> float:
    e = entry * (1 + s * cfg.slippage)
    return sum(w * s * (px * (1 - s * cfg.slippage) - e) for w, px in fills) / risk


def trades(df: pd.DataFrame, sym: str, cfg: VervConfig | None = None) -> list[dict]:
    """Every VERV signal in one stock (no daily trade limit), with its result and a random-entry baseline."""
    cfg = cfg or VervConfig()
    d = prepare(df)
    rng = np.random.default_rng(cfg.seed + sum(map(ord, sym)))
    out = []
    for day, x in d.groupby("date", sort=True):
        if len(x) < 60 or bool(x.bad.iloc[0]) or pd.isna(x.tc.iloc[0]) or pd.isna(x.orh.iloc[0]):
            continue
        wide = bool(x.wide_lim.iloc[0] == x.wide_lim.iloc[0] and x.cprw.iloc[0] > x.wide_lim.iloc[0])
        if wide and cfg.cpr_filter == "skip":
            continue
        o, h, l, c = (x[k].to_numpy() for k in ("open", "high", "low", "close"))
        v, va, ema, vw, rsi = (x[k].to_numpy() for k in ("volume", "vavg", "ema", "vwap", "rsi"))
        tod = np.array([t.hour * 100 + t.minute for t in x.index.time])
        end = tod + 5                                                   # candle close time (hhmm, 5-min candles)
        end = np.where(end % 100 >= 60, end + 40, end)
        L0 = x.iloc[0]
        tc, bc, pdh, pdl, orh, orl = L0.tc, L0.bc, L0.pdh, L0.pdl, L0.orh, L0.orl
        taken_until = -1
        setup = {"LONG": None, "SHORT": None}
        for i in range(1, len(x) - 1):
            lunch = cfg.lunch and 1200 <= tod[i] < 1330
            for side in ("LONG", "SHORT"):
                if cfg.sides != "both" and side.lower() != cfg.sides:
                    continue
                s = 1 if side == "LONG" else -1
                # pullback setup candle (B): touches VWAP / EMA on low volume, closes back beyond both, RSI turning
                if 1030 <= tod[i] < 1430 and not lunch and va[i] == va[i]:
                    touch = (l[i] <= max(vw[i], ema[i]) * (1 + cfg.touch)) if s > 0 else (h[i] >= min(vw[i], ema[i]) * (1 - cfg.touch))
                    back = (c[i] > vw[i] and c[i] > ema[i] and c[i] > o[i]) if s > 0 else (c[i] < vw[i] and c[i] < ema[i] and c[i] < o[i])
                    turn = (rsi[i] > 40 and rsi[i] > rsi[i - 1]) if s > 0 else (rsi[i] < 60 and rsi[i] < rsi[i - 1])
                    if touch and back and turn and v[i] < va[i]:
                        setup[side] = (i, h[i] if s > 0 else l[i])
                if i <= taken_until or va[i] != va[i] or lunch:
                    continue
                base = ((c[i] > vw[i]) and (c[i] > ema[i]) and (ema[i] > ema[i - 1]) and (c[i] > tc) and (50 <= rsi[i] <= 70)) if s > 0 else \
                       ((c[i] < vw[i]) and (c[i] < ema[i]) and (ema[i] < ema[i - 1]) and (c[i] < bc) and (30 <= rsi[i] <= 50))
                if not base or v[i] < cfg.vol_mult * va[i]:
                    continue
                kind = None
                if cfg.entries in ("both", "breakout") and 930 <= tod[i] and end[i] <= 1100:
                    lv = (orh, pdh) if s > 0 else (orl, pdl)
                    if any((c[i] > q and c[i - 1] <= q) if s > 0 else (c[i] < q and c[i - 1] >= q) for q in lv):
                        kind = "breakout"
                if kind is None and cfg.entries in ("both", "pullback") and 1030 <= tod[i] < 1430 and setup[side]:
                    j0, lvl = setup[side]
                    if 0 < i - j0 <= cfg.setup_bars and ((c[i] > lvl) if s > 0 else (c[i] < lvl)):
                        kind = "pullback"
                if kind is None:
                    continue
                k = i + 1
                entry = o[k]
                stop = (max(l[i], vw[i]) - TICK) if s > 0 else (min(h[i], vw[i]) + TICK)
                if cfg.min_risk_pct and s * (entry - stop) < cfg.min_risk_pct / 100 * entry:
                    stop = entry - s * cfg.min_risk_pct / 100 * entry
                if s * (entry - stop) < 0.001 * entry:                    # gapped through the stop / no real risk
                    continue
                r, why, xi = _sim(o, h, l, c, ema, vw, rsi, tod, k, side, entry, stop, cfg)
                # baseline: a random candle in the same window, same side, same stop rule and exits
                lo_t, hi_t = (930, 1100) if kind == "breakout" else (1030, 1430)
                cand = [q for q in range(1, len(x) - 1) if lo_t <= tod[q] < hi_t and not (cfg.lunch and 1200 <= tod[q] < 1330)]
                rr = np.nan
                if cand:
                    q = int(rng.choice(cand)); e2 = o[q + 1]
                    st2 = (max(l[q], vw[q]) - TICK) if s > 0 else (min(h[q], vw[q]) + TICK)
                    if s * (e2 - st2) < 0.001 * e2:
                        st2 = (l[q] - TICK) if s > 0 else (h[q] + TICK)
                    if cfg.min_risk_pct and s * (e2 - st2) < cfg.min_risk_pct / 100 * e2:
                        st2 = e2 - s * cfg.min_risk_pct / 100 * e2
                    if s * (e2 - st2) >= 0.001 * e2:
                        rr = _sim(o, h, l, c, ema, vw, rsi, tod, q + 1, side, e2, st2, cfg)[0]
                out.append({"sym": sym, "day": day.isoformat(), "time": f"{tod[i] // 100:02d}:{tod[i] % 100:02d}", "side": side,
                            "type": kind, "entry": round(float(entry), 2), "stop": round(float(stop), 2), "risk": round(float(s * (entry - stop)), 2),
                            "r": round(float(r), 3), "why": why, "bars": int(xi - k + 1), "r_rand": None if rr != rr else round(float(rr), 3),
                            "vol_x": round(float(v[i] / va[i]), 2), "cprw": round(float(L0.cprw), 3)})
                taken_until = xi                                          # one trade at a time per stock
                setup[side] = None
    return out


def checklist(df: pd.DataFrame, now=None, daily: pd.DataFrame | None = None, cfg: VervConfig | None = None) -> dict | None:
    """Live view for one stock: the six conditions (long and short) on the last finished 5-minute candle, today's
    levels, and every VERV signal that fired today. ``now`` (IST, naive) drops the candle still forming; ``daily``
    (daily candles) gives the 60-day CPR-width history for the wide-day check."""
    cfg = cfg or VervConfig()
    d = prepare(df)
    if now is not None:
        d = d[d.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now)]
    if d.empty:
        return None
    today = d.date.iloc[-1]
    x = d[d.date == today]
    L0 = x.iloc[0]
    if pd.isna(L0.tc):
        return None
    wide, lim = None, None
    if daily is not None and len(daily) > 40:
        dd = daily[pd.to_datetime(daily.index).date < today].tail(61)
        P = (dd.high + dd.low + dd.close) / 3
        w = ((2 * P - (dd.high + dd.low) / 2) - (dd.high + dd.low) / 2).abs() / P * 100
        lim = float(w.iloc[:-1].tail(60).quantile(cfg.cpr_pct / 100)) if len(w) > 30 else None
        wide = bool(lim is not None and L0.cprw > lim)
    i = len(x) - 1
    c, v, va, ema, vw, rsi = (float(x[k].iloc[i]) for k in ("close", "volume", "vavg", "ema", "vwap", "rsi"))
    ema_prev = float(x.ema.iloc[i - 1]) if i else float(d.ema.iloc[-2])
    vol_ok = bool(va == va and v >= cfg.vol_mult * va)
    sig = [s for s in trades(d.drop(columns=[k for k in d.columns if k not in ("open", "high", "low", "close", "volume")]),
                             "", replace(cfg, cpr_filter="off")) if s["day"] == today.isoformat()]
    last_t = x.index[i].strftime("%H:%M")
    trig = {side: any(s["side"] == side and s["time"] == last_t for s in sig) for side in ("LONG", "SHORT")}
    cond = {"LONG": [c > vw, c > ema and ema > ema_prev, c > L0.tc, 50 <= rsi <= 70, trig["LONG"], vol_ok],
            "SHORT": [c < vw, c < ema and ema < ema_prev, c < L0.bc, 30 <= rsi <= 50, trig["SHORT"], vol_ok]}
    lv = {k: round(float(L0[k]), 2) for k in ("pdh", "pdl", "tc", "bc", "r1", "s1", "orh", "orl")}
    for s in sig:
        s["open"] = s["why"] == "end"
    return {"day": today.isoformat(), "time": last_t, "close": round(c, 2), "vwap": round(vw, 2), "ema": round(ema, 2),
            "ema_up": ema > ema_prev, "rsi": round(rsi, 1), "vol_x": round(v / va, 2) if va == va and va else None,
            "cprw": round(float(L0.cprw), 3), "cpr_lim": None if lim is None else round(lim, 3), "wide": wide,
            "levels": lv, "long": [bool(b) for b in cond["LONG"]], "short": [bool(b) for b in cond["SHORT"]],
            "long_n": int(sum(cond["LONG"])), "short_n": int(sum(cond["SHORT"])), "signals": sig,
            "after_1430": x.index[i].hour * 100 + x.index[i].minute >= 1430}
