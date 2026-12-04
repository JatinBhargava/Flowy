"""GFS (Grandfather – Father – Son) RSI strategy, daily candles. Paper research only.

LONG                                                  SHORT (mirror; F&O stocks only, via futures)
    Grandfather  monthly RSI 14 > 60                      monthly RSI < 40
    Father       weekly  RSI 14 > 60                      weekly  RSI < 40
    Son          daily   RSI 14 in 35–45 (pullback)       daily   RSI in 55–65 (bounce)      → enter at the next open
    Exit         daily RSI closes above 60                daily RSI closes below 40          → at the next open

The monthly / weekly RSI on a given day uses that month / week *so far*, with the day's close as the latest value
(what a live chart shows), so there is no look-ahead. An entry needs a fresh signal: the first day all three are true.

Stop-loss (``stop``): "none" | "atr" (``stop_atr`` × ATR) | "swing" (just beyond the lowest low / highest high of the
last ``swing_days`` days, kept between ``min_stop_atr`` and ``max_stop_atr`` × ATR away). Target: ``target_r`` × the risk
(0 = none). The trade ends at the stop, the target or the RSI exit, whichever comes first.
Other RSI exits for research (``exit``): "d70", "w60", "h20" (long side).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .ema_cross import EmaCrossConfig, equity
from .indicators import StreamingRSI


@dataclass
class GfsConfig:
    period: int = 14
    monthly_min: float = 60.0        # short side uses 100 − these: monthly < 40, weekly < 40, daily 55–65
    weekly_min: float = 60.0
    daily_lo: float = 35.0
    daily_hi: float = 45.0
    side: str = "long"               # long | short
    exit: str = "d60"                # d60 (short: daily RSI < 40) | d70 | w60 | h20
    stop: str = "none"               # none | atr | swing
    stop_atr: float = 0.0            # for stop="atr" (a value > 0 with stop="none" also means "atr")
    swing_days: int = 10
    swing_buffer: float = 0.002      # 0.2% beyond the swing low / high
    min_stop_atr: float = 0.5
    max_stop_atr: float = 3.0
    target_r: float = 0.0            # 0 = no target
    cost_pct: float = 0.25           # round trip (delivery); futures ≈ 0.1


EXITS = {"d60": "daily RSI above 60", "d70": "daily RSI above 70", "w60": "weekly RSI below 60", "h20": "20 days"}
SHORT_EXIT = "daily RSI below 40"


def daily_rsi(close: np.ndarray, n: int = 14) -> np.ndarray:
    r, out = StreamingRSI(n), []
    for c in close:
        v = r.update(float(c))
        out.append(np.nan if v is None else v)
    return np.asarray(out, float)


def htf_rsi(close: pd.Series, rule: str, n: int = 14) -> np.ndarray:
    """RSI of weekly ("W") or monthly ("M") closes, per day, with the current period's close = that day's close.
    Wilder smoothing (first average = mean of the first ``n`` changes), matching ``StreamingRSI``."""
    per = close.index.to_period("W-FRI" if rule == "W" else "M")
    codes, uniq = pd.factorize(per)                       # period number for each day (dates are sorted)
    pclose = close.groupby(codes).last().to_numpy(float)  # last close of each period
    m = len(pclose)
    ag, al = np.full(m, np.nan), np.full(m, np.nan)       # Wilder state AFTER period k
    if m > n:
        ch = np.diff(pclose)
        g, l = np.maximum(ch, 0), np.maximum(-ch, 0)
        ag[n], al[n] = g[:n].mean(), l[:n].mean()
        for k in range(n + 1, m):
            ag[k] = (ag[k - 1] * (n - 1) + g[k - 1]) / n
            al[k] = (al[k - 1] * (n - 1) + l[k - 1]) / n
    out = np.full(len(close), np.nan)
    c = close.to_numpy(float)
    gsum = np.r_[0.0, np.cumsum(np.maximum(np.diff(pclose), 0))] if m > 1 else np.zeros(1)
    lsum = np.r_[0.0, np.cumsum(np.maximum(-np.diff(pclose), 0))] if m > 1 else np.zeros(1)
    for i, k in enumerate(codes):
        if k < n:
            continue
        d = c[i] - pclose[k - 1]                          # today's close vs the previous period's close
        if k == n:                                        # first RSI: plain average of the first n changes
            a, b = (gsum[n - 1] + max(d, 0.0)) / n, (lsum[n - 1] + max(-d, 0.0)) / n
        else:
            a = (ag[k - 1] * (n - 1) + max(d, 0.0)) / n
            b = (al[k - 1] * (n - 1) + max(-d, 0.0)) / n
        out[i] = 100.0 if b == 0 else 100 - 100 / (1 + a / b)
    return out


def lines(df: pd.DataFrame, cfg: GfsConfig) -> dict:
    close = df["close"].astype(float)
    return {"d": daily_rsi(close.to_numpy(), cfg.period), "w": htf_rsi(close, "W", cfg.period),
            "m": htf_rsi(close, "M", cfg.period)}


def setup_mask(L: dict, cfg: GfsConfig) -> np.ndarray:
    d, w, m = L["d"], L["w"], L["m"]
    with np.errstate(invalid="ignore"):
        if cfg.side == "short":
            return ((m < 100 - cfg.monthly_min) & (w < 100 - cfg.weekly_min)
                    & (d >= 100 - cfg.daily_hi) & (d <= 100 - cfg.daily_lo))
        return (m > cfg.monthly_min) & (w > cfg.weekly_min) & (d >= cfg.daily_lo) & (d <= cfg.daily_hi)


def _atr(df: pd.DataFrame, n: int = 14) -> np.ndarray:
    pc = df["close"].shift(1)
    tr = pd.concat([df["high"] - df["low"], (df["high"] - pc).abs(), (df["low"] - pc).abs()], axis=1).max(axis=1)
    return tr.rolling(n).mean().to_numpy(float)


def stop_level(side: str, entry: float, swing_low: float, swing_high: float, atr: float, cfg: GfsConfig) -> float | None:
    """Stop-loss for a trade entered at ``entry``. Swing: just beyond the recent low (long) / high (short), but between
    ``min_stop_atr`` and ``max_stop_atr`` × ATR from the entry. ATR: ``stop_atr`` × ATR."""
    mode = cfg.stop if cfg.stop != "none" or cfg.stop_atr <= 0 else "atr"
    if mode == "none" or not atr > 0:
        return None
    sgn = 1 if side == "long" else -1
    if mode == "atr":
        dist = cfg.stop_atr * atr
    else:
        ref = swing_low * (1 - cfg.swing_buffer) if side == "long" else swing_high * (1 + cfg.swing_buffer)
        dist = sgn * (entry - ref)
        dist = min(max(dist, cfg.min_stop_atr * atr), cfg.max_stop_atr * atr)
    return entry - sgn * dist


def backtest(df: pd.DataFrame, cfg: GfsConfig | None = None, L: dict | None = None) -> dict:
    """Trades as bar indices: ``sig`` signal close, ``in`` next open, ``out`` exit bar. ``ret`` is in the trade's favour."""
    cfg = cfg or GfsConfig()
    short = cfg.side == "short"
    sgn = -1 if short else 1
    o, h, l, c = (df[k].to_numpy(float) for k in ("open", "high", "low", "close"))
    L = L or lines(df, cfg)                          # pass the RSI lines in to reuse them across variants
    ok = setup_mask(L, cfg)
    fresh = ok & ~np.r_[False, ok[:-1]]
    atr = _atr(df)
    lo_n = pd.Series(l).rolling(cfg.swing_days, min_periods=1).min().to_numpy()
    hi_n = pd.Series(h).rolling(cfg.swing_days, min_periods=1).max().to_numpy()
    n, cur, trades = len(c), None, []

    def close_trade(j: int, px: float, reason: str) -> None:
        cur.update(out=j, exit=round(px, 2), reason=reason, days=j - cur["in"],
                   ret=round(100 * sgn * (px / cur["entry"] - 1), 2), lot_net=0)
        trades.append(cur)

    def rsi_exit(i: int) -> str | None:
        d, w = L["d"][i], L["w"][i]
        if short:
            return SHORT_EXIT if d < 100 - 60 else None
        hit = {"d60": d > 60, "d70": d > 70, "w60": w < 60, "h20": i - cur["in"] + 1 >= 20}[cfg.exit]
        return EXITS[cfg.exit] if hit else None

    for i in range(1, n - 1):
        j = i + 1
        if cur is not None and i >= cur["in"]:
            first = i == cur["in"]
            st, tg = cur.get("stop"), cur.get("target")
            hit_stop = st is not None and (h[i] >= st if short else l[i] <= st)
            hit_tgt = tg is not None and (l[i] <= tg if short else h[i] >= tg)
            if hit_stop:                                    # stop first when both touch in one bar (conservative)
                px = st if first else (max(o[i], st) if short else min(o[i], st))
                close_trade(i, px, "stop")
                cur = None
            elif hit_tgt:
                px = tg if first else (min(o[i], tg) if short else max(o[i], tg))
                close_trade(i, px, "target")
                cur = None
            else:
                why = rsi_exit(i)
                if why:
                    close_trade(j, o[j], why)
                    cur = None
        if cur is None and fresh[i]:
            e = o[j]
            cur = {"side": sgn, "sig": i, "in": j, "entry": round(e, 2)}
            stp = stop_level(cfg.side, e, lo_n[i], hi_n[i], atr[i], cfg)
            if stp is not None and not np.isnan(stp):
                cur["stop"] = round(stp, 2)
                if cfg.target_r > 0:
                    cur["target"] = round(e + sgn * cfg.target_r * abs(e - stp), 2)
    if cur is not None:
        close_trade(n - 1, c[n - 1], "open")
    eq = equity(o, c, trades, EmaCrossConfig(cost_pct=cfg.cost_pct))
    return {"trades": trades, "lines": L, "setup": ok, "fresh": fresh, "equity": eq, "atr": atr, "lo_n": lo_n, "hi_n": hi_n}
