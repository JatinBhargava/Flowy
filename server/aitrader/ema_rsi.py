"""EMA 5/15 crossover confirmed by RSI crossing its signal line, on 5-minute, 15-minute and 1-hour candles. Paper only.

The user's rules (3 Dec 2026). Long shown; short is the mirror (crosses down, RSI below 50 / 45, swing high stop):
    X  control   5 EMA crosses above 15 EMA, nothing else (what the RSI is supposed to improve on)
    A  early     5 EMA crosses above 15 EMA, RSI 14 crosses above its 9-SMA signal line, RSI > 50
    B  strong    A + RSI > 55, the candle closes above both EMAs, volume above its 20-candle average
    C  pullback  5 EMA above 15 EMA; price pulls back to the 15 EMA (a low touches it) within the last 6 candles;
                 RSI stayed above 50 through the pullback; RSI crosses above its signal line; the candle closes above the 5 EMA
    Entry   at the next candle's open after the signal candle closes
    Stop    the recent swing low: the lowest low of the last 5 candles up to the signal candle (a gap through it = no trade)
    Exit    the 5 EMA crosses back (at the next open), the stop, or — for the "1:2" exit — a target at 2 × the risk
    Intraday (5m and 15m): no signals from 15:00, square off at the 15:15 open. 1-hour trades are held overnight.

"Crosses" for A and B: the two crosses do not have to land on the same candle. Both must have happened within the last
``window`` candles (3 by default; ``window=1`` = the same candle) and all conditions hold on the signal candle;
the signal is the first candle they all do. The RSI crossing back is only a warning in the rules, so it is not an exit.
"""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import time

import numpy as np
import pandas as pd

from . import rsi_ma

STRATEGIES = {"X": "EMA cross only", "A": "A · early", "B": "B · strong", "C": "C · pullback"}
EXIT_NAMES = {"stop": "swing stop", "target": "1:2 target", "cross": "EMAs cross back", "eod": "15:15 square-off", "open": "open"}


@dataclass
class EmaRsiConfig:
    tf: int = 15                     # candle minutes: 5, 15 or 60
    strategy: str = "A"              # X, A, B or C (see the module docstring)
    side: str = "long"               # long or short
    fast: int = 5
    slow: int = 15
    rsi_period: int = 14
    sig_len: int = 9                 # the RSI signal line: SMA of the RSI
    level: float = 50.0              # RSI above this (long) / below 100 − this (short); B uses 55
    window: int = 3                  # A / B: both crosses within the last this many candles (1 = the same candle)
    vol_len: int = 20
    pull_len: int = 6                # C: the 15 EMA touch within the last this many candles
    swing: int = 5                   # stop at the lowest low (highest high) of the last this many candles
    rr: float = 0.0                  # target at rr × risk (0 = none: exit on the cross back or the stop)
    intraday: bool | None = None     # None = intraday for 5m / 15m, overnight for 1h
    market: bool = False             # only when the market agrees: L["mkt"] (NIFTY EMA 5 vs 15 on the same candle) > 0
                                     # for a buy, < 0 for a sell
    min_risk: float = 0.0            # skip a trade whose stop is less than this % from the entry
    b_level: float = 55.0            # B's RSI bar (the scanner uses 50 from 15 Dec 2026, user)

    @property
    def sgn(self) -> int:
        return -1 if self.side == "short" else 1

    @property
    def is_intraday(self) -> bool:
        return self.tf < 60 if self.intraday is None else self.intraday

    def for_strategy(self) -> "EmaRsiConfig":
        return replace(self, level=self.b_level) if self.strategy == "B" and self.level == 50.0 else self


# --------------------------------------------------------------------------- candles and lines
def bars(df5: pd.DataFrame, minutes: int = 15) -> pd.DataFrame:
    """5-minute candles (any tz) → ``minutes`` candles from 09:15 (IST, tz-naive), skipping corrupt days.
    1-hour candles are 09:15, 10:15 … 15:15 (the last one 15 minutes), as on a chart."""
    d = df5[["open", "high", "low", "close", "volume"]].astype(float)
    if d.index.tz is not None:
        d = d.tz_convert("Asia/Kolkata").tz_localize(None)
    d = d[~d.index.duplicated()].sort_index()
    t = d.index.time
    d = d[(t >= time(9, 15)) & (t < time(15, 30))]
    bad = (d.high / d.low).groupby(d.index.date).transform("max") > 1.5      # ×100 candles in the Groww data
    d = d[~bad.to_numpy()]
    if minutes == 5:
        return d
    agg = {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
    kw = {"offset": pd.Timedelta(minutes=15)} if minutes == 60 else {}
    return d.resample(f"{minutes}min", **kw).agg(agg).dropna()


def _cross(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    ok = ~np.isnan(a) & ~np.isnan(b)
    pa, pb, pok = np.r_[np.nan, a[:-1]], np.r_[np.nan, b[:-1]], np.r_[False, ok[:-1]]
    with np.errstate(invalid="ignore"):
        return ok & pok & (a > b) & (pa <= pb), ok & pok & (a < b) & (pa >= pb)


def _recent(x: np.ndarray, w: int) -> np.ndarray:
    if w <= 1:
        return x.astype(bool)
    return pd.Series(x.astype(np.int8)).rolling(w, min_periods=1).max().to_numpy() > 0


def lines(b: pd.DataFrame, cfg: EmaRsiConfig | None = None) -> dict:
    """Indicators that do not depend on the strategy (computed once per stock and timeframe)."""
    cfg = cfg or EmaRsiConfig()
    c = b.close.to_numpy(float)
    s = pd.Series(c)
    f = s.ewm(span=cfg.fast, adjust=False).mean().to_numpy()
    sl = s.ewm(span=cfg.slow, adjust=False).mean().to_numpy()
    f[: cfg.slow], sl[: cfg.slow] = np.nan, np.nan
    r, sig = rsi_ma.lines(c, rsi_ma.RsiMaConfig(rsi_period=cfg.rsi_period, ma_len=cfg.sig_len, ma_type="sma"))
    v = b.volume.to_numpy(float)
    vavg = pd.Series(v).rolling(cfg.vol_len).mean().to_numpy()
    e_up, e_dn = _cross(f, sl)
    r_up, r_dn = _cross(r, sig)
    lo = pd.Series(b.low.to_numpy(float)).rolling(cfg.swing, min_periods=1).min().to_numpy()
    hi = pd.Series(b.high.to_numpy(float)).rolling(cfg.swing, min_periods=1).max().to_numpy()
    with np.errstate(invalid="ignore"):
        vol_ok = np.where(vavg > 0, v > vavg, True)              # no volume (the NIFTY index before 2023): not a filter
    return {"fast": f, "slow": sl, "rsi": r, "sig": sig, "vol_ok": vol_ok,
            "e_up": e_up, "e_dn": e_dn, "r_up": r_up, "r_dn": r_dn, "swing_lo": lo, "swing_hi": hi,
            "close": c, "low": b.low.to_numpy(float), "high": b.high.to_numpy(float)}


def signals(L: dict, cfg: EmaRsiConfig) -> np.ndarray:
    """Signal candles (entry at the next open) for one strategy and side."""
    cfg = cfg.for_strategy()
    short = cfg.side == "short"
    f, sl, r, sg, c = L["fast"], L["slow"], L["rsi"], L["sig"], L["close"]
    e_x, r_x = (L["e_dn"], L["r_dn"]) if short else (L["e_up"], L["r_up"])
    with np.errstate(invalid="ignore"):
        trend = (f < sl) if short else (f > sl)
        mom = (r < sg) if short else (r > sg)
        lvl = (r < 100 - cfg.level) if short else (r > cfg.level)
        if cfg.strategy == "X":
            return e_x.copy()
        if cfg.strategy in ("A", "B"):
            cond = _recent(e_x, cfg.window) & _recent(r_x, cfg.window) & trend & mom & lvl
            if cfg.strategy == "B":
                cond &= (c < np.minimum(f, sl)) if short else (c > np.maximum(f, sl))
                cond &= L["vol_ok"]
            return cond & ~np.r_[False, cond[:-1]]
        if cfg.strategy == "C":
            touch = trend & ((L["high"] >= sl) if short else (L["low"] <= sl))
            held = pd.Series(np.where(np.isnan(r), np.nan, (100 - r) if short else r)).rolling(cfg.pull_len, min_periods=1).min().to_numpy()
            conf = (c < f) if short else (c > f)
            return r_x & trend & _recent(touch, cfg.pull_len) & (held > cfg.level) & conf
    raise ValueError(f"unknown strategy {cfg.strategy!r}")


# --------------------------------------------------------------------------- backtest
def _next_true(mask: np.ndarray) -> np.ndarray:
    """For each index, the first index ≥ it where ``mask`` is true (len(mask) if none)."""
    n = len(mask)
    idx = np.where(mask, np.arange(n), n)
    return np.minimum.accumulate(idx[::-1])[::-1]


class Sim:
    """Exits for one stock, timeframe and side (shared by the strategy and its random baseline)."""

    def __init__(self, b: pd.DataFrame, L: dict, cfg: EmaRsiConfig):
        self.o, self.h, self.l, self.c = (b[k].to_numpy(float) for k in ("open", "high", "low", "close"))
        self.n = len(self.o)
        idx = b.index
        self.dates = np.asarray(idx.normalize())
        self.hhmm = np.asarray(idx.hour * 100 + idx.minute)
        self.cfg = cfg
        self.L = L
        short = cfg.side == "short"
        cross = L["e_up"] if short else L["e_dn"]
        nxt = np.r_[self.hhmm[1:], 0]
        last_of_day = np.r_[self.dates[1:] != self.dates[:-1], True]
        eod = ((nxt >= 1515) | last_of_day) if cfg.is_intraday else np.zeros(self.n, bool)
        rule = cross | eod
        rule[-1] = False
        self.cross = cross
        self.next_rule = _next_true(rule)
        self.ok_time = self.hhmm < 1500 if cfg.is_intraday else np.ones(self.n, bool)
        self.stop_line = L["swing_hi"] if short else L["swing_lo"]

    def trade(self, i: int, rr: float) -> tuple | None:
        """Signal on candle ``i`` → (entry candle, exit candle, entry, exit price, reason, stop, target) or None (no fill)."""
        n, s = self.n, self.cfg.sgn
        j = i + 1
        if j >= n:
            return None
        e, stop = self.o[j], self.stop_line[i]
        risk = s * (e - stop)
        if not np.isfinite(stop) or risk <= 0:
            return None                                       # opened through the stop: no trade
        tgt = e + s * rr * risk if rr > 0 else None
        k_rule = self.next_rule[j]                             # rule fires on that close → exit at the next open
        end = min(k_rule, n - 1)
        lo, hi = self.l[j:end + 1], self.h[j:end + 1]
        hs = (hi >= stop) if s < 0 else (lo <= stop)
        ks = int(np.argmax(hs)) if hs.any() else 1 << 30
        kt = 1 << 30
        if tgt is not None:
            ht = (lo <= tgt) if s < 0 else (hi >= tgt)
            kt = int(np.argmax(ht)) if ht.any() else 1 << 30
        if ks <= kt and ks < (1 << 30):
            k = j + ks
            px = stop if k == j else (max(self.o[k], stop) if s < 0 else min(self.o[k], stop))
            return j, k, e, px, "stop", stop, tgt
        if kt < (1 << 30):
            k = j + kt
            px = tgt if k == j else (min(self.o[k], tgt) if s < 0 else max(self.o[k], tgt))
            return j, k, e, px, "target", stop, tgt
        if k_rule >= n - 1:
            return j, n - 1, e, self.c[n - 1], "open", stop, tgt
        k = k_rule + 1
        return j, k, e, self.o[k], ("cross" if self.cross[k_rule] else "eod"), stop, tgt


def backtest(b: pd.DataFrame, cfg: EmaRsiConfig, L: dict | None = None, sim: Sim | None = None, start: int = 0,
             sig: np.ndarray | None = None) -> list[dict]:
    """Trades on candle indices: ``sig`` signal candle, ``in`` entry candle (its open), ``out`` exit candle.
    One position per stock at a time; the next signal may come on the exit candle or later. Signals before ``start``
    are ignored (the live view only needs the latest sessions). ``sig`` replaces the strategy's own signal candles
    (the live scanner's paper journal passes its own)."""
    L = L if L is not None else lines(b, cfg)
    sim = sim or Sim(b, L, cfg)
    sig = (signals(L, cfg) if sig is None else sig) & sim.ok_time
    if cfg.market and "mkt" in L:
        with np.errstate(invalid="ignore"):
            sig &= (L["mkt"] * cfg.sgn) > 0
    idx = b.index
    trades, free = [], start
    for i in np.flatnonzero(sig[:-1]):
        if i < free:
            continue
        x = sim.trade(int(i), cfg.rr)
        if x is None:
            continue
        j, out, e, px, why, stop, tgt = x
        if cfg.min_risk > 0 and 100 * abs(e / stop - 1) < cfg.min_risk:
            continue                                          # stop too close: skip, the stock stays free
        trades.append({"sig": int(i), "in": j, "out": int(out), "t": idx[i], "entry": round(float(e), 2),
                       "exit": round(float(px), 2), "why": why, "stop": round(float(stop), 2),
                       "risk": round(100 * abs(e / stop - 1), 3), "bars": int(out - j),
                       "days": int((sim.dates[out] - sim.dates[j]) / np.timedelta64(1, "D")),
                       "ret": round(100 * cfg.sgn * (px / e - 1), 3), "rsi": round(float(L["rsi"][i]), 1)})
        if why == "open":
            break
        free = out
    return trades


def baseline(trades: list[dict], sim: Sim, rng: np.random.Generator, rr: float, warm: int = 100, k: int = 5) -> None:
    """``r_any`` per closed trade: the mean of ``k`` random entries (allowed times only) in the same stock, through
    the SAME stop / target / cross-back exits. Is the signal any better than buying (or shorting) at random?"""
    n = sim.n
    ok = np.flatnonzero(sim.ok_time[warm:n - 2]) + warm
    if not len(ok):
        return
    for t in trades:
        if t["why"] == "open":
            continue
        rs = []
        for i in rng.choice(ok, size=k):
            x = sim.trade(int(i), rr)
            if x is not None and x[4] != "open":
                rs.append(100 * sim.cfg.sgn * (x[3] / x[2] - 1))
        if rs:
            t["r_any"] = round(float(np.mean(rs)), 3)


# --------------------------------------------------------------------------- live view
LIVE_TFS = (5, 15, 60)
LIVE_STRATS = ("A", "B", "C")


def status(df5: pd.DataFrame, daily: pd.DataFrame | None, now=None, hist=None) -> dict | None:
    """One stock now, on each timeframe: EMA trend, RSI vs its signal line, which strategies fired on the last closed
    candle, and every trade signalled in the latest session (both exits) with its stop, 1:2 target and state."""
    from .rsi_mtf import _merge, adjust
    d5 = bars(_merge(hist, df5), 5)
    if len(d5) < 300:
        return None
    d5 = adjust(d5.iloc[-30 * 75:], daily)                     # 30 sessions: enough warm-up for the 1-hour RSI
    now = pd.Timestamp(now) if now is not None else None
    out, sigs = {}, []
    last_day = None
    for tf in LIVE_TFS:
        b = d5 if tf == 5 else bars(d5, tf)
        if now is not None:
            end = np.minimum(b.index + pd.Timedelta(minutes=tf), b.index.normalize() + pd.Timedelta(hours=15, minutes=30))
            b = b[end <= now]                                   # closed candles only (the 15:15 hour candle ends 15:30)
        if len(b) < 60:
            return None
        L = lines(b)
        i = len(b) - 1
        if np.isnan(L["slow"][i]) or np.isnan(L["sig"][i]):
            return None
        f, sl, rv, sg = (float(L[k][i]) for k in ("fast", "slow", "rsi", "sig"))
        fired = {sd: [st for st in LIVE_STRATS if signals(L, EmaRsiConfig(tf=tf, strategy=st, side=sd))[i]] for sd in ("long", "short")}
        up = f > sl
        ready = (rv > sg and rv > 50) if up else (rv < sg and rv < 50)
        state = "buy" if fired["long"] else "sell" if fired["short"] else ("up" if up else "down")
        out[str(tf)] = {"time": b.index[i].strftime("%H:%M"), "close": round(float(L["close"][i]), 2), "fast": round(f, 2),
                        "slow": round(sl, 2), "rsi": round(rv, 1), "sig": round(sg, 1), "state": state, "ready": bool(ready),
                        "fired": fired, "x_age": int(i - np.flatnonzero(L["e_up"] | L["e_dn"])[-1]) if (L["e_up"] | L["e_dn"]).any() else None}
        day = b.index[i].normalize()
        last_day = day if last_day is None else max(last_day, day)
        c = L["close"][i]
        days = np.asarray(b.index.normalize())
        first = int(np.searchsorted(days, days[i] - np.timedelta64(7 if tf == 60 else 0, "D")))   # 1h trades last days
        for side in ("long", "short"):
            sim = Sim(b, L, EmaRsiConfig(tf=tf, side=side))
            for st in LIVE_STRATS:
                for ex, rr in (("x", 0.0), ("r2", 2.0)):
                    for t in backtest(b, EmaRsiConfig(tf=tf, strategy=st, side=side, rr=rr), L, sim, start=first):
                        if t["t"].normalize() < day:
                            continue
                        live = t["why"] == "open"
                        px = c if live else t["exit"]
                        e, s = t["entry"], (-1 if side == "short" else 1)
                        sigs.append({"tf": tf, "strategy": st, "side": side, "exit": ex, "time": t["t"].strftime("%d %b %H:%M"),
                                     "entry": e, "stop": t["stop"], "target": round(e + s * 2 * abs(e - t["stop"]), 2),
                                     "now": round(float(px), 2), "open": live, "why": EXIT_NAMES.get(t["why"], t["why"]),
                                     "ret": round(100 * s * (px / e - 1), 2), "risk": t["risk"]})
    return {"day": last_day.date().isoformat() if last_day is not None else None, "tf": out, "signals": sigs}


_DAILY: dict = {}


def live_board(intra: dict, syms: list[str], now) -> dict:
    from .rsi_mtf import _history
    from .signal_board import load, universe
    key = pd.Timestamp(now).date()
    if _DAILY.get("_day") != key:
        _DAILY.clear()
        _DAILY["_day"] = key
    try:
        names = universe()["name"].to_dict()
    except Exception:
        names = {}
    rows, missing = [], []
    for s in syms:
        df = intra.get(s)
        if s not in _DAILY:
            _DAILY[s] = load(s)
        if df is None or df.empty:
            missing.append(s)
            continue
        try:
            r = status(df, _DAILY[s], now=now, hist=_history(s, key))
        except Exception:
            r = None
        if r is None:
            missing.append(s)
            continue
        rows.append({"sym": s, "name": names.get(s, s), **r})
    return {"rows": rows, "missing": missing}
