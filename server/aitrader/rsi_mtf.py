"""RSI MTF 15m: 4-hour and 1-hour RSI above 60, 15-minute RSI 35–45 crossing up through its smoothed MA. Paper only.

The user's rules (2 Dec 2026), long only:
    BUY    4-hour RSI 14 > 60 and 1-hour RSI 14 > 60
           15-minute RSI 14 between 35 and 45, crossing above its smoothed MA (RMA / SMMA 14 of the RSI)
           → buy at the next 15-minute candle's open
           Read literally (the cross candle's RSI in 35–45) this fires ~6 times in 6 years on 223 F&O stocks, so the
           default (``lookback=4``) is: the 15m RSI was in 35–45 within the last 4 candles (one hour) and now crosses up,
           still below the 60 target (``below_target``).
    STOP   5% below the entry
    TRAIL  the stop moves up 1% for every 2% the stock rises from the entry (+2% → stop −4%, +4% → −3%, +10% → 0%, …)
           measured on the highest 15-minute high so far; a raised stop counts from the next candle
    TARGET exit when a 15-minute candle closes with RSI above 60 → sell at the next candle's open

The 4-hour and 1-hour RSI on a 15-minute candle are what a live chart shows at that candle's close: the last finished
4-hour / 1-hour candle plus the move since (Wilder smoothing), so there is no look-ahead. NSE sessions are bucketed from
09:15 like TradingView: 1-hour candles 09:15, 10:15 … 15:15; 4-hour candles 09:15–13:15 and 13:15–15:30.

Prices are split-adjusted with the daily (Yahoo adjusted) closes so a split or bonus is not a fake 50% fall.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, replace
from pathlib import Path

import numpy as np
import pandas as pd

from . import rsi_ma
from .gfs15 import _live, bars15, wilder_states


@dataclass
class MtfConfig:
    period: int = 14
    ma_len: int = 14
    h4_min: float = 60.0            # 4-hour RSI above this (0 = no filter)
    h1_min: float = 60.0            # 1-hour RSI above this (0 = no filter)
    lo: float = 35.0                # 15-minute RSI at the cross: lo … hi (lo=0, hi=100 = any)
    hi: float = 45.0
    lookback: int = 4               # the 15m RSI was in lo … hi on the cross candle or up to this many candles before it
                                    # (1 = on the cross candle itself: the literal rule, ~6 signals in 6 years)
    below_target: bool = True       # the cross candle's RSI must still be below exit_rsi (a gap candle can jump 40 → 65)
    stop_pct: float = 5.0           # 0 = no stop
    trail_step: float = 2.0         # every this % up from the entry …
    trail_by: float = 1.0           # … raise the stop this % (0 = no trailing)
    exit_rsi: float = 60.0          # sell after a 15-minute close with RSI above this (0 = off)
    intraday: bool = False          # square off at 15:15, no signals from 15:00
    split_guard: float = 0.03


EXIT_NAMES = {"rsi": "15m RSI > 60", "stop": "stop 5%", "trail": "trailing stop", "eod": "15:15 square-off", "open": "open"}


# --------------------------------------------------------------------------- prices and lines
def adjust(b: pd.DataFrame, daily: pd.DataFrame | None, guard: float = 0.03) -> pd.DataFrame:
    """15-minute candles × a per-day split factor from the daily adjusted closes (constant between splits)."""
    if daily is None or daily.empty:
        return b
    yc = daily["close"].astype(float)
    yc.index = pd.to_datetime(yc.index).tz_localize(None).normalize() if getattr(yc.index, "tz", None) else pd.to_datetime(yc.index).normalize()
    yc = yc[~yc.index.duplicated()]
    day = pd.DatetimeIndex(b.index.normalize())
    last = b.close.groupby(day).last()
    r = (yc.reindex(last.index) / last).dropna()
    if r.empty:
        return b
    rm = r.rolling(5, center=True, min_periods=1).median()        # one bad day must not look like a split
    seg = ((rm / rm.shift(1) - 1).abs() > guard).cumsum()
    f = r.groupby(seg).transform("median")
    f = f.reindex(last.index).ffill().bfill().reindex(day).to_numpy()
    f = f / f[-1]                                                  # today's candles keep their real prices
    out = b.copy()
    for k in ("open", "high", "low", "close"):
        out[k] = b[k].to_numpy(float) * f
    return out


def _bucket_labels(idx: pd.DatetimeIndex, minutes: int) -> np.ndarray:
    """Sortable integer label of the higher-timeframe candle each 15-minute candle belongs to (sessions from 09:15)."""
    mins = (idx.hour * 60 + idx.minute - (9 * 60 + 15)).to_numpy()
    day = (idx.normalize().asi8 // 86_400_000_000_000).astype(np.int64)
    return day * 100 + np.maximum(mins, 0) // minutes


def htf_rsi(b: pd.DataFrame, minutes: int, n: int) -> np.ndarray:
    lab = _bucket_labels(b.index, minutes)
    c = b.close.to_numpy(float)
    s = pd.Series(c).groupby(lab).last()
    return _live(s.index.to_numpy(), s.to_numpy(float), lab, c, n)


def lines(b: pd.DataFrame, cfg: MtfConfig | None = None) -> dict:
    cfg = cfg or MtfConfig()
    r, ma = rsi_ma.lines(b.close.to_numpy(float), rsi_ma.RsiMaConfig(rsi_period=cfg.period, ma_len=cfg.ma_len, ma_type="smma"))
    ok = ~np.isnan(r) & ~np.isnan(ma)
    pr, pm, pok = np.r_[np.nan, r[:-1]], np.r_[np.nan, ma[:-1]], np.r_[False, ok[:-1]]
    with np.errstate(invalid="ignore"):
        up = ok & pok & (r > ma) & (pr <= pm)
    L = {"rsi": r, "ma": ma, "up": up, "h1": htf_rsi(b, 60, cfg.period), "h4": htf_rsi(b, 240, cfg.period)}
    return with_cfg(L, cfg)


def with_cfg(L: dict, cfg: MtfConfig) -> dict:
    """Setup / signal for ``cfg``'s limits without recomputing the RSIs."""
    with np.errstate(invalid="ignore"):
        trend = np.ones(len(L["rsi"]), bool)
        if cfg.h4_min > 0:
            trend &= L["h4"] > cfg.h4_min
        if cfg.h1_min > 0:
            trend &= L["h1"] > cfg.h1_min
        zone = (L["rsi"] >= cfg.lo) & (L["rsi"] <= cfg.hi)
    if cfg.lookback > 1:
        zone = pd.Series(zone).rolling(cfg.lookback, min_periods=1).max().to_numpy() > 0
    setup = trend & zone
    if cfg.below_target and cfg.exit_rsi > 0:
        with np.errstate(invalid="ignore"):
            setup &= L["rsi"] < cfg.exit_rsi
    return {**L, "trend": trend, "setup": setup, "sig": setup & L["up"]}


# --------------------------------------------------------------------------- backtest
class Sim:
    """Exit search for one stock's candles under one config (shared by the strategy and the random baselines)."""

    def __init__(self, b: pd.DataFrame, L: dict, cfg: MtfConfig):
        self.o, self.h, self.l, self.c = (b[k].to_numpy(float) for k in ("open", "high", "low", "close"))
        self.n = len(self.o)
        idx = b.index
        self.dates = idx.normalize()
        self.hhmm = np.asarray(idx.hour * 100 + idx.minute)
        self.cfg = cfg
        nxt = np.r_[self.hhmm[1:], 0]
        last_of_day = np.r_[self.dates[1:] != self.dates[:-1], True]
        self.eod = (nxt == 1515) | last_of_day                 # exit at the 15:15 open (or the next open if missing)
        with np.errstate(invalid="ignore"):
            self.rsi_hit = (L["rsi"] > cfg.exit_rsi) if cfg.exit_rsi > 0 else np.zeros(self.n, bool)
        self.rule = (self.rsi_hit | self.eod) if cfg.intraday else self.rsi_hit.copy()
        self.rule[-1] = False

    def stop_at(self, e: float, peak: float) -> float | None:
        cfg = self.cfg
        if cfg.stop_pct <= 0:
            return None
        lift = 0.0
        if cfg.trail_by > 0 and cfg.trail_step > 0:
            lift = cfg.trail_by * math.floor(100 * (peak / e - 1) / cfg.trail_step + 1e-9)
        return e * (1 + (max(lift, 0.0) - cfg.stop_pct) / 100)

    def exit(self, i0: int) -> tuple[int, float, str, float]:
        """Enter at the open of candle ``i0`` → (exit candle, fill price, reason, stop at exit)."""
        o, h, l, n, cfg = self.o, self.h, self.l, self.n, self.cfg
        e = o[i0]
        peak = e
        st0 = self.stop_at(e, e)
        for k in range(i0, n):
            st = self.stop_at(e, peak)
            kind = "stop" if st is None or st <= st0 + 1e-9 else "trail"
            if k > i0 and self.rule[k - 1]:                     # rule fired on the last close → exit at this open
                if st is not None and o[k] <= st:
                    return k, o[k], kind, st
                return k, o[k], ("rsi" if self.rsi_hit[k - 1] else "eod"), st
            if st is not None and l[k] <= st:
                return k, (min(o[k], st) if k > i0 else st), kind, st
            peak = max(peak, h[k])
        st = self.stop_at(e, peak)
        return n - 1, self.c[n - 1], "open", st


def backtest(b: pd.DataFrame, cfg: MtfConfig | None = None, L: dict | None = None, sim: Sim | None = None) -> list[dict]:
    """Trades on 15-minute candle indices: ``sig`` signal candle, ``in`` entry candle (its open), ``out`` exit candle.
    One position per stock at a time; the next signal may come on the exit candle or later."""
    cfg = cfg or MtfConfig()
    L = with_cfg(L, cfg) if L is not None else lines(b, cfg)
    sim = sim or Sim(b, L, cfg)
    idx = b.index
    sig = L["sig"].copy()
    if cfg.intraday:
        sig &= sim.hhmm < 1500
    trades, free = [], 0
    for i in np.flatnonzero(sig[:-1]):
        if i < free:
            continue
        j = i + 1
        out, px, why, st = sim.exit(j)
        e = sim.o[j]
        trades.append({"sig": int(i), "in": j, "out": int(out), "t": idx[i], "entry": round(float(e), 2), "exit": round(float(px), 2),
                       "why": why, "stop": round(float(st), 2) if st is not None else None,
                       "peak": round(100 * (float(sim.h[j:out + 1].max()) / e - 1), 2),
                       "bars": int(out - j), "days": int((sim.dates[out] - sim.dates[j]).days),
                       "ret": round(100 * (px / e - 1), 3), "rsi": round(float(L["rsi"][i]), 1),
                       "h1": round(float(L["h1"][i]), 1), "h4": round(float(L["h4"][i]), 1)})
        if why == "open":
            break
        free = out
    return trades


def baselines(L: dict, trades: list[dict], rng: np.random.Generator, sim: Sim, warm: int = 300, k: int = 10) -> None:
    """Two random comparisons per closed trade, each the mean of ``k`` random entries through the SAME exits:
    ``r_any`` a random candle in the same stock; ``r_trend`` a random candle on the same day while 4h + 1h were above 60
    (does the 15-minute 35–45 cross add anything over the trend filter alone?)."""
    n, o = sim.n, sim.o
    tr_idx = np.flatnonzero(L["trend"][:-1])
    if sim.cfg.intraday:
        tr_idx = tr_idx[sim.hhmm[tr_idx] < 1500]
    tday = sim.dates[tr_idx]

    def run(starts) -> float | None:
        rs = [100 * (px / o[s] - 1) for s in starts for out, px, why, _ in [sim.exit(int(s))] if why != "open"]
        return round(float(np.mean(rs)), 3) if rs else None

    for t in trades:
        if t["why"] == "open" or n - 2 <= warm:
            continue
        t["r_any"] = run(rng.integers(warm, n - 1, size=k))
        same = tr_idx[tday == sim.dates[t["sig"]]]
        if len(same):
            t["r_trend"] = run(np.minimum(rng.choice(same, size=k) + 1, n - 1))


# --------------------------------------------------------------------------- price levels
def rsi_price(closes: np.ndarray, n: int, level: float) -> float | None:
    """The close of the NEXT 15-minute candle that would put RSI ``n`` exactly at ``level`` (Wilder smoothing).
    Returns the last close if the RSI is already at or above ``level``."""
    ag, al = wilder_states(np.asarray(closes, float), n)
    a, l = ag[-1], al[-1]
    if not (np.isfinite(a) and np.isfinite(l)):
        return None
    k = level / (100 - level)                       # RSI = level  ⇔  avg gain / avg loss = k
    d = (n - 1) * (k * l - a)                       # a rise of d: gain' = (a(n−1)+d)/n, loss' = l(n−1)/n
    return float(closes[-1] + max(d, 0.0))


def plan(entry: float, peak: float, cfg: MtfConfig, target: float | None, steps: int = 3) -> dict:
    """Stop now, the RSI-60 target price, and the next trailing-stop steps for a long bought at ``entry``."""
    stop = entry * (1 + (cfg.trail_by * math.floor(100 * (peak / entry - 1) / cfg.trail_step + 1e-9) - cfg.stop_pct) / 100) \
        if cfg.trail_by > 0 else entry * (1 - cfg.stop_pct / 100)
    stop = max(stop, entry * (1 - cfg.stop_pct / 100))
    done = max(0, math.floor(100 * (peak / entry - 1) / cfg.trail_step + 1e-9))
    trail = [[round(entry * (1 + cfg.trail_step * j / 100), 2), round(entry * (1 + (cfg.trail_by * j - cfg.stop_pct) / 100), 2)]
             for j in range(done + 1, done + 1 + steps)] if cfg.trail_by > 0 else []
    return {"entry": round(entry, 2), "stop": round(stop, 2), "stop_pct": round(100 * (stop / entry - 1), 2),
            "target": round(target, 2) if target else None, "target_pct": round(100 * (target / entry - 1), 2) if target else None,
            "trail": trail}


# --------------------------------------------------------------------------- live view
G = Path("data/groww")
_HIST: dict = {}


def _history(sym: str, day) -> pd.DataFrame | None:
    """Stored Groww 5-minute candles (last ~80 sessions), read once a day: warm-up so the 4-hour RSI matches a chart."""
    if _HIST.get("_day") != day:
        _HIST.clear()
        _HIST["_day"] = day
    if sym not in _HIST:
        d = None
        p = G / "stocks5m" / f"{sym}.pkl.gz"
        if p.exists():
            try:
                d = pd.read_pickle(p).iloc[-80 * 75:]
                d = d.tz_convert("Asia/Kolkata").tz_localize(None) if d.index.tz is not None else d
            except Exception:
                d = None
        _HIST[sym] = d
    return _HIST[sym]


def _merge(hist: pd.DataFrame | None, live: pd.DataFrame) -> pd.DataFrame:
    live = live[["open", "high", "low", "close", "volume"]]
    if live.index.tz is not None:
        live = live.tz_convert("Asia/Kolkata").tz_localize(None)
    if hist is None or hist.empty:
        return live
    hist = hist[["open", "high", "low", "close", "volume"]]
    return pd.concat([hist[hist.index < live.index[0]], live]).sort_index()


def status(df5: pd.DataFrame, daily: pd.DataFrame | None, now=None, cfg: MtfConfig | None = None, hist=None) -> dict | None:
    """One stock now: 4h / 1h / 15m RSI, the 15m MA, the state, the signals in the last 20 sessions with their stop."""
    cfg = cfg or MtfConfig()
    b = bars15(_merge(hist, df5))
    if now is not None:
        b = b[b.index + pd.Timedelta(minutes=15) <= pd.Timestamp(now)]
    if len(b) < 200:
        return None
    b = adjust(b, daily, cfg.split_guard)
    L = lines(b, cfg)
    i = len(b) - 1
    if np.isnan(L["h4"][i]) or np.isnan(L["rsi"][i]) or np.isnan(L["ma"][i]):
        return None
    h4, h1, r, ma = (float(L[k][i]) for k in ("h4", "h1", "rsi", "ma"))
    if L["sig"][i]:
        state = "buy"
    elif L["setup"][i]:
        state = "setup"                                 # trend on, 15m RSI 35–45 under its MA: waiting for the cross
    elif L["trend"][i] and cfg.hi < r <= cfg.hi + 8:
        state = "near"
    elif L["trend"][i]:
        state = "trend"
    else:
        state = "none"
    c = b.close.to_numpy(float)
    tgt = rsi_price(c, cfg.period, cfg.exit_rsi) if cfg.exit_rsi > 0 else None
    cut = b.index[-1].normalize() - pd.Timedelta(days=30)
    sigs = []
    for key, kw in (("swing", {}), ("intra", {"intraday": True})):
        vc = replace(cfg, **kw)
        for t in backtest(b, vc, L):
            if t["t"] < cut:
                continue
            live = t["why"] == "open"
            px = c[-1] if live else t["exit"]
            pl = plan(t["entry"], t["entry"] * (1 + t["peak"] / 100), vc, tgt) if live else None
            sigs.append({"plan": pl, "mode": key, "time": t["t"].strftime("%d %b %H:%M"), "day": t["t"].date().isoformat(), "entry": t["entry"],
                         "now": round(float(px), 2), "open": live, "why": EXIT_NAMES.get(t["why"], t["why"]), "stop": t["stop"],
                         "ret": round(100 * (px / t["entry"] - 1), 2), "rsi": t["rsi"], "h1": t["h1"], "h4": t["h4"],
                         "peak": t["peak"]})
    return {"time": b.index[i].strftime("%H:%M"), "day": b.index[i].date().isoformat(), "close": round(float(c[i]), 2),
            "h4": round(h4, 1), "h1": round(h1, 1), "rsi": round(r, 1), "ma": round(ma, 1), "state": state,
            "trend": bool(L["trend"][i]), "signals": sigs, "rsi_target": round(tgt, 2) if tgt else None,
            # buy now: entry ≈ this close (the real fill is the next candle's open)
            "plan": plan(float(c[i]), float(c[i]), cfg, tgt) if state == "buy" else None,
            "spark": [[round(float(x), 1) if x == x else None for x in L[k][-50:]] for k in ("rsi", "ma")],
            "spark_setup": [bool(x) for x in L["setup"][-50:]]}


_DAILY: dict = {}


def live_board(intra: dict, syms: list[str], now) -> dict:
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
