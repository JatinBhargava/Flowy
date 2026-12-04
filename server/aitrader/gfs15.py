"""GFS 15m: the GFS RSI setup on the higher timeframes, timed with a 15-minute RSI / smoothed-MA cross. Paper research only.

The user's rules (2 Dec 2026):
    BUY    monthly RSI 14 > 60, weekly RSI 14 > 60, daily RSI 14 between 35 and 45 (also tested: 35–55)
           trigger: on the 15-minute chart, RSI 14 crosses above its smoothed MA (RMA / SMMA 14 of the RSI)
           → buy at the next 15-minute candle's open
    SELL   the mirror: monthly < 40, weekly < 40, daily 55–65 (45–65); 15-minute RSI crosses below its MA → short
           (F&O stocks, via futures or intraday)

The monthly / weekly / daily RSI on a 15-minute candle are what a live chart shows at that candle's close: the last
completed month / week / day plus the move since then (Wilder smoothing), so there is no look-ahead.
They come from split-adjusted daily closes (Yahoo); the intraday price is scaled onto that series by the previous day's
adjusted / unadjusted close ratio. Days where that ratio jumps (a split or bonus) are skipped.

The user named no exit at first; these are tested (``exit``), each optionally with ``stop_pct`` / ``target_pct``
(checked on every 15-minute candle's low / high; stop first when both touch one candle; a gap fills at the open):
    d60  GFS exit: a daily close with RSI above 60 (short: below 40) → exit at the next day's open   (swing)
    x15  15-minute RSI crosses back through its MA → exit at the next candle's open
    eod  exit at the 15:15 candle's open, same day; no signals from 15:00                         (intraday)
    none only the stop and target
``intraday=True`` adds the 15:15 square-off (and no signals from 15:00) to any exit.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import time

import numpy as np
import pandas as pd

from . import rsi_ma
from .gfs import daily_rsi

EXITS = {"d60": "daily RSI above 60", "x15": "15m RSI below its MA", "eod": "15:15 same day", "none": "stop / target only"}
EXITS_SHORT = {"d60": "daily RSI below 40", "x15": "15m RSI above its MA", "eod": "15:15 same day", "none": "stop / target only"}


@dataclass
class Gfs15Config:
    period: int = 14
    ma_len: int = 14
    monthly_min: float = 60.0
    weekly_min: float = 60.0
    daily_lo: float = 35.0
    daily_hi: float = 45.0
    exit: str = "d60"               # d60 | x15 | eod | none (stop / target only)
    stop_pct: float = 0.0           # e.g. 5 = sell if the price falls 5% below the entry (0 = no stop)
    target_pct: float = 0.0         # e.g. 12 = sell at 12% above the entry (0 = no target)
    cost_pct: float = 0.25          # round trip; intraday (eod) ≈ 0.1
    side: str = "long"              # long | short (mirror: monthly / weekly < 100 − min, daily 100 − hi .. 100 − lo)
    intraday: bool = False          # square off at 15:15, no signals from 15:00

    @property
    def sgn(self) -> int:
        return -1 if self.side == "short" else 1

    def exit_name(self, why: str) -> str:
        return (EXITS_SHORT if self.side == "short" else EXITS).get(why, why)
    split_guard: float = 0.03       # skip a day whose adjusted / unadjusted close ratio moved more than this


# --------------------------------------------------------------------------- candles and lines
def bars15(df5: pd.DataFrame) -> pd.DataFrame:
    """5-minute candles (any tz) → 15-minute candles 09:15–15:15 (IST, tz-naive), skipping corrupt days."""
    d = df5[["open", "high", "low", "close", "volume"]].astype(float)
    if d.index.tz is not None:
        d = d.tz_convert("Asia/Kolkata").tz_localize(None)
    d = d[~d.index.duplicated()].sort_index()
    t = d.index.time
    d = d[(t >= time(9, 15)) & (t < time(15, 30))]
    b = d.resample("15min").agg({"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}).dropna()
    bad = (b.high / b.low).groupby(b.index.date).transform("max") > 1.5     # ×100 candles in the Groww data
    return b[~bad.to_numpy()]


def wilder_states(closes: np.ndarray, n: int) -> tuple[np.ndarray, np.ndarray]:
    """Average gain / loss after each close (index k uses changes 1..k); NaN before index ``n``."""
    m = len(closes)
    ag, al = np.full(m, np.nan), np.full(m, np.nan)
    if m > n:
        ch = np.diff(closes)
        g, l = np.maximum(ch, 0), np.maximum(-ch, 0)
        ag[n], al[n] = g[:n].mean(), l[:n].mean()
        for k in range(n + 1, m):
            ag[k] = (ag[k - 1] * (n - 1) + g[k - 1]) / n
            al[k] = (al[k - 1] * (n - 1) + l[k - 1]) / n
    return ag, al


def _live(labels: np.ndarray, closes: np.ndarray, q: np.ndarray, price: np.ndarray, n: int) -> np.ndarray:
    """RSI at ``price`` for each query period ``q``: the state after the last period strictly before ``q``."""
    ag, al = wilder_states(closes, n)
    k = np.searchsorted(labels, q, side="left") - 1
    ok = k >= n
    out = np.full(len(q), np.nan)
    kk = k[ok]
    dlt = price[ok] - closes[kk]
    a = (ag[kk] * (n - 1) + np.maximum(dlt, 0)) / n
    b = (al[kk] * (n - 1) + np.maximum(-dlt, 0)) / n
    with np.errstate(divide="ignore", invalid="ignore"):
        out[ok] = np.where(b == 0, 100.0, 100 - 100 / (1 + a / b))
    return out


def htf_lines(b: pd.DataFrame, daily: pd.DataFrame, cfg: Gfs15Config) -> dict:
    """Monthly / weekly / daily RSI on every 15-minute candle (live reading), plus ``skip`` (split days) and the
    adjusted price. ``daily`` = adjusted daily candles; only days before each candle's date are used."""
    n = cfg.period
    yc = daily["close"].astype(float)
    yc.index = pd.to_datetime(yc.index).normalize()
    yc = yc[~yc.index.duplicated()].sort_index()
    day = pd.DatetimeIndex(b.index.normalize())
    gclose = b.close.groupby(day).last()                        # unadjusted close per day (last 15m candle)
    ratio = (yc.reindex(gclose.index) / gclose).dropna()
    # factor for each day = ratio on the latest common day strictly before it
    prev_ratio = ratio.reindex(gclose.index).shift(1).ffill()
    f = prev_ratio.reindex(day).to_numpy()
    jump = (ratio / ratio.shift(1) - 1).abs() > cfg.split_guard
    skip = jump.astype(float).reindex(day).fillna(0).to_numpy() > 0 | np.isnan(f)
    price = b.close.to_numpy(float) * f
    out = {"skip": skip, "padj": price}
    dl = yc.index.to_numpy()
    out["d"] = _live(dl, yc.to_numpy(float), day.to_numpy(), price, n)
    for key, rule in (("w", "W-FRI"), ("m", "M")):
        per = yc.index.to_period(rule)
        pc = yc.groupby(per).last()
        labels = pc.index.asi8 if hasattr(pc.index, "asi8") else pc.index.astype("int64")
        q = day.to_period(rule).asi8
        out[key] = _live(np.asarray(labels), pc.to_numpy(float), np.asarray(q), price, n)
    # daily RSI at each day's close (for the d60 exit), keyed by date
    out["d_close"] = pd.Series(daily_rsi(yc.to_numpy(), n), index=yc.index)
    return out


def lines(b: pd.DataFrame, daily: pd.DataFrame, cfg: Gfs15Config | None = None) -> dict:
    cfg = cfg or Gfs15Config()
    r, ma = rsi_ma.lines(b.close.to_numpy(float), rsi_ma.RsiMaConfig(rsi_period=cfg.period, ma_len=cfg.ma_len, ma_type="smma"))
    L = htf_lines(b, daily, cfg)
    ok = ~np.isnan(r) & ~np.isnan(ma)
    pr, pm, pok = np.r_[np.nan, r[:-1]], np.r_[np.nan, ma[:-1]], np.r_[False, ok[:-1]]
    with np.errstate(invalid="ignore"):
        up = ok & pok & (r > ma) & (pr <= pm)
        dn = ok & pok & (r < ma) & (pr >= pm)
    return with_range({**L, "rsi": r, "ma": ma, "up": up, "dn": dn}, cfg)


def with_range(L: dict, cfg: Gfs15Config) -> dict:
    """The same lines with the setup / signal recomputed for ``cfg``'s RSI limits (cheap: no RSI recalculation)."""
    with np.errstate(invalid="ignore"):
        if cfg.side == "short":
            setup = ((L["m"] < 100 - cfg.monthly_min) & (L["w"] < 100 - cfg.weekly_min)
                     & (L["d"] >= 100 - cfg.daily_hi) & (L["d"] <= 100 - cfg.daily_lo))
        else:
            setup = (L["m"] > cfg.monthly_min) & (L["w"] > cfg.weekly_min) & (L["d"] >= cfg.daily_lo) & (L["d"] <= cfg.daily_hi)
    setup &= ~L["skip"]
    return {**L, "setup": setup, "sig": setup & (L["dn"] if cfg.side == "short" else L["up"])}


# --------------------------------------------------------------------------- backtest
class _Sim:
    """Exit search for one stock's candles under one config; used by the strategy and by the random baselines."""

    def __init__(self, b: pd.DataFrame, L: dict, cfg: Gfs15Config):
        self.o, self.h, self.l, self.c = (b[k].to_numpy(float) for k in ("open", "high", "low", "close"))
        self.n = len(self.o)
        idx = b.index
        self.dates = idx.normalize()
        self.hhmm = np.asarray(idx.hour * 100 + idx.minute)
        last_of_day = np.r_[self.dates[1:] != self.dates[:-1], True]
        d_close = L["d_close"].reindex(self.dates).to_numpy()
        self.cfg = cfg
        n = self.n
        short = cfg.side == "short"
        nxt = np.r_[self.hhmm[1:], 0]
        eod = (nxt == 1515) | last_of_day                   # exit at the 15:15 open (or the next open if 15:15 is missing)
        with np.errstate(invalid="ignore"):
            if cfg.exit == "d60":                           # decided at the day's last candle, filled at the next open
                self.rule = last_of_day & ((d_close < 40) if short else (d_close > 60))
            elif cfg.exit == "x15":
                self.rule = (L["up"] if short else L["dn"]).copy()
            elif cfg.exit == "eod":
                self.rule = eod.copy()
            else:
                self.rule = np.zeros(n, bool)
        if cfg.intraday:
            self.rule |= eod
        self.rule[-1] = False

    @staticmethod
    def _first(mask: np.ndarray, start: int) -> int:
        """First index ≥ start where mask is true (len(mask) if none), searching in growing chunks."""
        n, step, i = len(mask), 256, start
        while i < n:
            j = min(n, i + step)
            k = np.argmax(mask[i:j])
            if mask[i + k]:
                return i + k
            i, step = j, step * 4
        return n

    def exit(self, i0: int) -> tuple[int, float, str]:
        """Enter at the open of candle ``i0`` → (exit candle, fill price, reason)."""
        o, h, l, c, cfg, n = self.o, self.h, self.l, self.c, self.cfg, self.n
        e, g = o[i0], cfg.sgn                                   # g = +1 long, −1 short
        st = e * (1 - g * cfg.stop_pct / 100) if cfg.stop_pct > 0 else None
        tg = e * (1 + g * cfg.target_pct / 100) if cfg.target_pct > 0 else None
        if g > 0:
            ks = self._first(l <= st, i0) if st is not None else n
            kt = self._first(h >= tg, i0) if tg is not None else n
        else:
            ks = self._first(h >= st, i0) if st is not None else n
            kt = self._first(l <= tg, i0) if tg is not None else n
        r = self._first(self.rule, i0)
        kr = r + 1 if r < n - 1 else n                           # a rule exit fills at the next candle's open
        k = min(ks, kt, kr)
        if k >= n:
            return n - 1, c[n - 1], "open"
        if kr == k:                                              # the open comes before the candle's high / low
            if st is not None and g * (o[k] - st) <= 0:
                return k, o[k], "stop"
            if tg is not None and g * (o[k] - tg) >= 0:
                return k, o[k], "target"
            eod_hit = cfg.intraday and cfg.exit != "eod" and (self.hhmm[k] == 1515 or self.dates[k] != self.dates[i0])
            return k, o[k], ("15:15 square-off" if eod_hit else cfg.exit_name(cfg.exit))
        if ks == k:                                              # stop first when stop and target share a candle
            return k, (st if k == i0 else (min(o[k], st) if g > 0 else max(o[k], st))), "stop"
        return k, (tg if k == i0 else (max(o[k], tg) if g > 0 else min(o[k], tg))), "target"


def backtest(b: pd.DataFrame, daily: pd.DataFrame, cfg: Gfs15Config | None = None, L: dict | None = None,
             sim: _Sim | None = None) -> list[dict]:
    """Trades on 15-minute candle indices: ``sig`` signal candle, ``in`` entry candle (its open), ``out`` exit candle.
    One position at a time; the next signal may come on the exit candle or later."""
    cfg = cfg or Gfs15Config()
    L = with_range(L, cfg) if L is not None else lines(b, daily, cfg)
    sim = sim or _Sim(b, L, cfg)
    idx = b.index
    sig = L["sig"].copy()
    if cfg.exit == "eod" or cfg.intraday:
        sig &= sim.hhmm < 1500
    cand = np.flatnonzero(sig[:-1])
    trades, free = [], 0
    for i in cand:
        if i < free:
            continue
        j = i + 1
        out, px, why = sim.exit(j)
        t = {"sig": int(i), "in": j, "entry": round(float(sim.o[j]), 2), "t": idx[i], "d": round(float(L["d"][i]), 1),
             "w": round(float(L["w"][i]), 1), "m": round(float(L["m"][i]), 1), "out": int(out), "exit": round(float(px), 2),
             "why": why, "bars": int(out - j), "days": int((sim.dates[out] - sim.dates[j]).days),
             "side": cfg.side, "ret": round(100 * cfg.sgn * (px / sim.o[j] - 1), 3)}
        trades.append(t)
        if why == "open":
            break
        free = out
    return trades


def baselines(b: pd.DataFrame, L: dict, trades: list[dict], rng: np.random.Generator, cfg: Gfs15Config | None = None,
              sim: _Sim | None = None, warm: int = 200, k: int = 10) -> None:
    """Adds two random comparisons to each closed trade, each the average of ``k`` random entries run through the SAME
    exit rules (stop, target, RSI exit): ``r_any`` a random candle in the same stock (does the rule beat just owning
    it?); ``r_day`` a random setup candle on the same day (does the 15-minute cross help?)."""
    cfg = cfg or Gfs15Config()
    sim = sim or _Sim(b, L, cfg)
    n = sim.n
    o = sim.o
    setup_idx = np.flatnonzero(L["setup"][:-1])
    sday = sim.dates[setup_idx]

    def run(starts) -> float | None:
        rs = []
        for s in starts:
            out, px, why = sim.exit(int(s))
            if why != "open":
                rs.append(100 * cfg.sgn * (px / o[s] - 1))
        return round(float(np.mean(rs)), 3) if rs else None

    for t in trades:
        if t["why"] == "open" or n - 2 <= warm:
            continue
        t["r_any"] = run(rng.integers(warm, n - 1, size=k))
        same = setup_idx[sday == sim.dates[t["sig"]]]
        if cfg.exit == "eod" or cfg.intraday:
            same = same[sim.hhmm[same] < 1500]
        if len(same):
            t["r_day"] = run(rng.choice(same, size=k) + 1)


# --------------------------------------------------------------------------- live view
def status(df5: pd.DataFrame, daily: pd.DataFrame, now=None, cfg: Gfs15Config | None = None) -> dict | None:
    """One stock now: the three higher-timeframe RSIs at the last finished 15-minute candle, the 15-minute RSI and its
    MA, the state, and every signal in the intraday history held (with the result so far under each exit)."""
    cfg = cfg or Gfs15Config()
    b = bars15(df5)
    if now is not None:
        b = b[b.index + pd.Timedelta(minutes=15) <= pd.Timestamp(now)]
    if len(b) < 60:
        return None
    L = lines(b, daily, cfg)
    i = len(b) - 1
    if np.isnan(L["m"][i]) or np.isnan(L["rsi"][i]):
        return None
    m, w, d, r, ma = (float(L[k][i]) for k in ("m", "w", "d", "rsi", "ma"))
    scfg = Gfs15Config(**{**cfg.__dict__, "side": "short"})
    Ls = with_range(L, scfg)
    trend = m > cfg.monthly_min and w > cfg.weekly_min
    strend = m < 100 - cfg.monthly_min and w < 100 - cfg.weekly_min
    day = b.index[i].normalize()
    if L["sig"][i]:
        state = "buy"
    elif Ls["sig"][i]:
        state = "sell"
    elif L["setup"][i]:
        state = "setup_below" if r <= ma else "setup_above"
    elif Ls["setup"][i]:
        state = "ssetup_above" if r >= ma else "ssetup_below"
    elif trend and cfg.daily_hi < d <= cfg.daily_hi + 7:
        state = "near"
    elif strend and 100 - cfg.daily_hi - 7 <= d < 100 - cfg.daily_hi:
        state = "snear"
    elif trend:
        state = "trend"
    elif strend:
        state = "strend"
    else:
        state = "none"
    sigs = []
    c = b.close.to_numpy(float)
    o = b.open.to_numpy(float)
    live_exits = {"d60": dict(exit="d60"), "i15": dict(exit="x15", intraday=True), "eod": dict(exit="eod")}
    for side, LL in (("long", L), ("short", Ls)):
        for key, kw in live_exits.items():
            vc = Gfs15Config(**{**cfg.__dict__, "side": side, **kw})
            for t in backtest(b, daily, vc, LL):
                live = t["why"] == "open"
                now_px = c[-1] if live else t["exit"]
                sigs.append({"exit": key, "side": side, "time": t["t"].strftime("%d %b %H:%M"), "day": t["t"].date().isoformat(),
                             "entry": t["entry"], "now": round(float(now_px), 2), "open": live, "why": t["why"],
                             "ret": round(100 * vc.sgn * (now_px / t["entry"] - 1), 2) if live else t["ret"], "d": t["d"]})
    sig_today = [s for s in sigs if s["exit"] == "d60" and s["day"] == day.date().isoformat()]
    return {"time": b.index[i].strftime("%H:%M"), "day": day.date().isoformat(), "close": round(float(c[i]), 2),
            "m": round(m, 1), "w": round(w, 1), "d": round(d, 1), "rsi": round(r, 1), "ma": round(ma, 1),
            "d_prev": round(float(L["d_close"][L["d_close"].index < day].iloc[-1]), 1) if (L["d_close"].index < day).any() else None,
            "state": state, "trend": trend, "strend": strend, "signals": sigs, "today": bool(sig_today),
            "spark": [[round(float(x), 1) if x == x else None for x in L[k][-50:]] for k in ("rsi", "ma")],
            "spark_setup": [bool(x) for x in L["setup"][-50:]], "spark_ssetup": [bool(x) for x in Ls["setup"][-50:]],
            "o": round(float(o[i]), 2)}


_DAILY: dict = {}


def live_board(intra: dict, syms: list[str], now) -> dict:
    """``status`` for every stock with intraday candles and daily history; daily files are read once per day."""
    from .signal_board import load, universe
    key = pd.Timestamp(now).date()
    if _DAILY.get("_day") != key:
        _DAILY.clear()
        _DAILY["_day"] = key
    try:
        names = universe()["name"].to_dict()
    except Exception:
        names = {}
    rows, missing, last_daily = [], [], None
    for s in syms:
        df = intra.get(s)
        if s not in _DAILY:
            _DAILY[s] = load(s)
        daily = _DAILY[s]
        if df is None or df.empty or daily is None:
            missing.append(s)
            continue
        try:
            r = status(df, daily, now=now)
        except Exception:
            r = None
        if r is None:
            missing.append(s)
            continue
        ld = pd.Timestamp(daily.index[-1]).date().isoformat()
        last_daily = max(last_daily or ld, ld)
        rows.append({"sym": s, "name": names.get(s, s), **r})
    return {"rows": rows, "missing": missing, "daily_to": last_daily}
