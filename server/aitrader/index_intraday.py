"""Index intraday views for the ORB and GFS 15m pages: NIFTY 50, NIFTY BANK, NIFTY FIN SERVICE. Paper only.

Groww serves the cash indices' 5-minute candles (volume 0: an index itself is not traded). They go through the very
same code as the stocks:

    ORB      ``scanner.plan`` on the index's opening range, ATR from its daily candles, with ``INDEX_ORB``: a 60-minute
             range (09:15–10:15) instead of the stocks' 15. With no volume there is no RVOL, so the scanner's filters
             (RVOL ≥ 5, ATR 2.5–6 %) cannot be applied. An index is traded through its futures or options.
             Backtest (runs/index_orb_study.py, NIFTY / BANK 2020–26, FIN 2025–26, futures costs): the 15-minute rule
             loses −0.08 to −0.12R a trade after costs on every index; 60 minutes is the best change that held up
             out of sample (before costs +0.05 to +0.10R vs +0.02 to +0.05R), but after costs it is still −0.07 to
             +0.01R and negative every year since 2023. Reference only: no edge.
    GFS 15m  ``gfs15.status`` with the index's monthly / weekly / daily RSI (daily candles from Yahoo).

The candles are held in memory and fetched again at most every 3 minutes in market hours (3 Groww requests), and
once after the close.

Futures RVOL (NIFTY 50, NIFTY BANK): futures volume over the index's range (09:15–10:15), all monthly contracts added up,
÷ the same window's average over the last 20 sessions. It is fixed once the range ends, so it is fetched ONCE a
session, just after 10:15 (≈ 8 Groww requests: each contract trading in the last 29 days, including the one that
expired then, so the roll doesn't distort the baseline), and kept in memory. Backtest (runs/index_orb_vol.py,
60-min range, after costs): RVOL ≥ 1.3 +0.04 / +0.01 / +0.03R (NIFTY 2020–23 / 2024–26 / BANK), break-even;
RVOL < 0.8 −0.09R on NIFTY 2024–26 and −0.04R on BANK (and −0.12 to −0.15R with the 15-minute range): skip quiet days.
"""
from __future__ import annotations

import logging
import threading
import time as _time
from datetime import datetime, time, timedelta

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger(__name__)

# display name → (Groww cash symbol, Yahoo daily symbol)
INDEXES = {
    "NIFTY 50": ("NSE-NIFTY", "^NSEI"),
    "NIFTY BANK": ("NSE-BANKNIFTY", "^NSEBANK"),
    "NIFTY FIN SERVICE": ("NSE-FINNIFTY", "NIFTY_FIN_SERVICE.NS"),
}
INDEX_OR_MINUTES = 60          # chosen on NIFTY 2020–23, checked on NIFTY 2024–26, BANK, FIN (runs/index_orb_study.py)
FUT_UNDERLYING = {"NIFTY 50": "NIFTY", "NIFTY BANK": "BANKNIFTY"}     # Groww has no FIN NIFTY futures history
FUT_BUSY, FUT_QUIET = 1.3, 0.8
FUT_RETRY_S = 600.0           # after a failed futures fetch, try again in 10 minutes
SESSIONS_DAYS = 29            # calendar days of 5-minute history: Groww allows at most 30 a request (≈ 20 sessions)


def _market_open(now: datetime) -> bool:
    return now.weekday() < 5 and time(9, 15) <= now.time() <= time(15, 35)


def _atr(daily: pd.DataFrame, n: int = 14) -> float | None:
    if daily is None or len(daily) < n + 1:
        return None
    h, l, c = (daily[k].astype(float) for k in ("high", "low", "close"))
    tr = pd.concat([h - l, (h - c.shift()).abs(), (l - c.shift()).abs()], axis=1).max(axis=1)
    return float(tr.rolling(n).mean().iloc[-1])


def orb_row(name: str, df5: pd.DataFrame, daily: pd.DataFrame | None, now: datetime, cfg=None) -> dict | None:
    """The scanner's ORB plan for one index on its last session, in the same shape as a scan pick."""
    from .scanner import ScanConfig, plan
    cfg = cfg or ScanConfig(or_minutes=INDEX_OR_MINUTES)
    if df5 is None or df5.empty:
        return None
    day = df5.index[-1].normalize()
    today = df5[df5.index.normalize() == day]
    before = df5[df5.index.normalize() < day]
    if today.empty:
        return None
    or_end = today.index[0] + pd.Timedelta(minutes=cfg.or_minutes)
    rng, after = today[today.index < or_end], today[today.index >= or_end]
    or_high, or_low = float(rng["high"].max()), float(rng["low"].min())
    price = float(today["close"].iloc[-1])
    prev = float(before["close"].iloc[-1]) if len(before) else float(today["open"].iloc[0])
    atr = _atr(daily) or 0.01 * price
    now_naive = pd.Timestamp(now).tz_localize(None) if pd.Timestamp(now).tzinfo else pd.Timestamp(now)
    or_done = day < now_naive.normalize() or now_naive >= or_end
    last_end = today.index[-1] + pd.Timedelta(minutes=5)
    from .scanner import range_color
    r = {"or_color": range_color(float(rng["open"].iloc[0]), float(rng["close"].iloc[-1])) if or_done and len(rng) else None,
         "or_high": or_high, "or_low": or_low, "gap_pct": 100 * (float(today["open"].iloc[0]) / prev - 1), "atr_rs": atr,
         "or_done": or_done, "rng": "OR", "price": price, "as_of": last_end,
         "_hi": after["high"].astype(float).tolist(), "_lo": after["low"].astype(float).tolist(),
         "_t": [t.strftime("%H:%M") for t in after.index], "_c": after["close"].astype(float).tolist()}
    p = plan(r, cfg)
    return {"symbol": name, "is_index": True, "or_minutes": cfg.or_minutes, "price": round(price, 2), "chg_pct": round(100 * (price / prev - 1), 4),
            "gap_pct": round(r["gap_pct"], 4), "rvol": None, "atr_pct": round(100 * atr / price, 4), "atr_rs": round(atr, 2),
            "or_low": round(or_low, 2), "or_high": round(or_high, 2), "or_done": or_done, "or_color": r["or_color"],
            "day_high": round(float(today["high"].max()), 2), "day_low": round(float(today["low"].min()), 2),
            "ema_state": None, "ema_rsi": None, "ema_cross": None, "ema_cross_age": None, "as_of": last_end.isoformat(),
            **{k: v for k, v in p.items() if k not in ("qty", "max_loss", "lot")}, "qty": 0, "lot": None, "max_loss": 0,
            "candles": _candles(df5, day, now, cfg.ema_tf)}


def _candles(df5: pd.DataFrame, day, now, tf: str) -> list[dict]:
    """Today's candles with the scanner's EMA 9 / 21 (``tf`` candles, finished ones only), exactly as for a stock."""
    from .scanner_server import today_candles
    intra = df5.tz_localize("Asia/Kolkata") if df5.index.tz is None else df5
    t = pd.Timestamp(now)
    t = t.tz_localize("Asia/Kolkata") if t.tzinfo is None else t
    return today_candles(intra, pd.Timestamp(day).date(), t.to_pydatetime(), tf)


def monthly_contracts(expiries: list, day, back_days: int = SESSIONS_DAYS, ahead_days: int = 100) -> list:
    """The monthly futures (the last expiry of each month) that traded at some point in [day − back_days, day]."""
    last: dict = {}
    for e in expiries:
        e = pd.Timestamp(e).date()
        last[(e.year, e.month)] = max(last.get((e.year, e.month), e), e)
    lo, hi = day - timedelta(days=back_days), day + timedelta(days=ahead_days)
    return sorted(e for e in last.values() if lo <= e <= hi)


def last_tuesday(y: int, m: int):
    """NSE's monthly index-futures expiry since Sep 2025 (a holiday moves it a day earlier: then Groww has no candles
    for this guess and the contract is simply skipped)."""
    d = (pd.Timestamp(y, m, 1) + pd.offsets.MonthEnd(0)).date()
    return d - timedelta(days=(d.weekday() - 1) % 7)


def window_rvol(vol: pd.Series, day, minutes: int = INDEX_OR_MINUTES, n: int = 20) -> float | None:
    """Volume 09:15 → 09:15 + minutes on ``day`` ÷ the same window's average over the ``n`` sessions before it
    (at least 80 % of them needed), as in the backtest."""
    if vol is None or vol.empty:
        return None
    idx = vol.index.tz_localize(None) if getattr(vol.index, "tz", None) is not None else vol.index
    v = pd.Series(vol.to_numpy(float), index=idx)
    m = idx.hour * 60 + idx.minute
    w = v[(m >= 555) & (m < 555 + minutes)]
    per_day = w.groupby(w.index.date).sum()
    if day not in per_day.index:
        return None
    prev = per_day[per_day.index < day].tail(n)
    if len(prev) < int(0.8 * n) or prev.mean() <= 0:
        return None
    return float(per_day[day] / prev.mean())


def fut_label(r: float | None) -> str | None:
    if r is None:
        return None
    return "busy" if r >= FUT_BUSY else "quiet" if r < FUT_QUIET else "normal"


def gfs15_row(name: str, df5: pd.DataFrame, daily: pd.DataFrame | None, now: datetime) -> dict | None:
    """``gfs15.status`` for one index, in the live board's row shape."""
    from .gfs15 import status
    if df5 is None or df5.empty or daily is None:
        return None
    now_naive = pd.Timestamp(now).tz_localize(None) if pd.Timestamp(now).tzinfo else pd.Timestamp(now)
    try:
        r = status(df5, daily, now=now_naive)
    except Exception as exc:
        log.warning("index gfs15 %s: %s", name, exc)
        return None
    return {"sym": name, "name": name + " (index)", "is_index": True, **r} if r else None


class IndexIntraday:
    """Holds the three indices' 5-minute candles; ``get()`` refreshes them when they are stale (never in a page's way
    for long: 3 Groww calls)."""

    def __init__(self, max_age: float = 180.0):
        self.max_age = max_age
        self.lock = threading.Lock()
        self.df: dict[str, pd.DataFrame] = {}
        self.t = 0.0
        self.day = None
        self.error: str | None = None
        self.fut: dict[tuple, dict] = {}            # (index name, session day) → {"rvol", "label"} or {"error", "t"}
        self.fut_lock = threading.Lock()
        self.expiries: dict[tuple, list] = {}       # (underlying, year) → Groww expiry list

    def _fut_fetch(self, und: str, day) -> pd.Series:
        """5-minute futures volume, every monthly contract that traded in the last SESSIONS_DAYS, added up."""
        from .data.groww import _call, candles, connect
        g = connect()
        exps = []
        for y in sorted({(day - timedelta(days=SESSIONS_DAYS)).year, day.year}):          # Groww refuses future years
            if (und, y) not in self.expiries:
                self.expiries[(und, y)] = _call(g.get_expiries, g.EXCHANGE_NSE, und, year=y, tries=2).get("expiries", [])
            exps += self.expiries[(und, y)]
        have = {pd.Timestamp(e).to_period("M") for e in exps}
        for k in range(1, 3):                                       # next year's contracts are not listed yet: NSE rule
            mo = pd.Timestamp(day).to_period("M") + k
            if mo not in have:
                exps.append(last_tuesday(mo.year, mo.month))
        start = day - timedelta(days=SESSIONS_DAYS)
        parts = []
        for e in monthly_contracts(exps, day):
            try:
                d = _call(candles, g, f"NSE-{und}-{e:%d%b%y}-FUT", f"{start} 09:15:00", f"{min(e, day)} 15:30:00",
                          segment=g.SEGMENT_FNO, tries=2)
            except Exception as exc:                                # a far contract not listed yet, or a wrong guess
                log.info("futures %s %s: %s", und, e, exc)
                continue
            if d is not None and len(d):
                parts.append(d["volume"])
        if not parts:
            raise RuntimeError(f"no {und} futures candles")
        v = pd.concat(parts)
        if v.index.tz is not None:
            v.index = v.index.tz_convert("Asia/Kolkata").tz_localize(None)
        return v.groupby(level=0).sum().sort_index()

    def fut_rvol(self, name: str, day, now: datetime) -> dict | None:
        """Futures RVOL over the index's range on ``day``: None for an index without futures data, {"forming": True}
        before the range ends, else {"rvol", "label"} (fetched once a session, kept in memory)."""
        und = FUT_UNDERLYING.get(name)
        if und is None:
            return None
        end = datetime.combine(day, time(9, 15), IST) + timedelta(minutes=INDEX_OR_MINUTES + 2)   # 2 min for the last candle to land
        if now < end:
            return {"forming": True}
        key = (name, day)
        got = self.fut.get(key)
        if got and ("rvol" in got or _time.time() - got.get("t", 0) < FUT_RETRY_S):
            return got
        if not self.fut_lock.acquire(blocking=False):                   # another request is fetching it
            return got or {"pending": True}
        try:
            r = window_rvol(self._fut_fetch(und, day), day)
            got = {"rvol": None if r is None else round(r, 2), "label": fut_label(r)}
        except Exception as exc:
            log.warning("futures volume %s: %s", und, exc)
            got = {"error": f"{type(exc).__name__}: {exc}", "t": _time.time()}
        finally:
            self.fut_lock.release()
        self.fut[key] = got
        return got

    def _fetch(self) -> None:
        from .data.groww import candles, connect
        g = connect()
        now = datetime.now(IST)
        start = f"{(now - timedelta(days=SESSIONS_DAYS)):%Y-%m-%d} 09:15:00"
        end = f"{now:%Y-%m-%d %H:%M:%S}"
        out = {}
        for name, (gsym, _y) in INDEXES.items():
            d = candles(g, gsym, start, end, segment=g.SEGMENT_CASH)
            if d is not None and len(d):
                if d.index.tz is not None:
                    d = d.tz_convert("Asia/Kolkata").tz_localize(None)
                out[name] = d.sort_index()
        if not out:
            raise RuntimeError("Groww returned no index candles")
        self.df, self.t, self.day, self.error = out, _time.time(), now.date(), None

    def get(self, force: bool = False) -> dict[str, pd.DataFrame]:
        now = datetime.now(IST)
        stale = (not self.df or self.day != now.date() or force
                 or (_market_open(now) and _time.time() - self.t > self.max_age))
        if stale and self.lock.acquire(blocking=not self.df):
            try:
                self._fetch()
            except Exception as exc:
                self.error = f"{type(exc).__name__}: {exc}"
                log.warning("index candles failed: %s", exc)
            finally:
                self.lock.release()
        return self.df

    def daily(self, name: str) -> pd.DataFrame | None:
        from .picks import _index_df
        return _index_df(INDEXES[name][1])

    def board(self, force: bool = False) -> dict:
        """Both views for every index, plus when the candles were fetched."""
        data = self.get(force)
        now = datetime.now(IST)
        orb, gfs = [], []
        for name in INDEXES:
            df5 = data.get(name)
            daily = self.daily(name)
            if df5 is None:
                continue
            try:
                o = orb_row(name, df5, daily, now)
                if o:
                    f = self.fut_rvol(name, df5.index[-1].date(), now)
                    o["fut"] = f
                    o["rvol"] = f.get("rvol") if f else None
                    orb.append(o)
            except Exception as exc:
                log.warning("index orb %s: %s", name, exc)
            g = gfs15_row(name, df5, daily, now)
            if g:
                gfs.append(g)
        return {"ok": bool(data), "error": self.error, "as_of": datetime.fromtimestamp(self.t, IST).strftime("%d %b %H:%M") if self.t else None,
                "market_open": _market_open(now), "orb": orb, "gfs15": gfs}

    def chart(self, name: str, tf: int = 15, ma_len: int = 14) -> dict:
        """15-minute candles of one index with RSI 14 and its RMA 14, shaped like /api/emascan/chart."""
        from .gfs import daily_rsi
        data = self.get()
        df5 = data.get(name)
        if df5 is None:
            return {"ok": False, "error": self.error or f"no candles for {name}"}
        b = df5.resample(f"{tf}min", label="left", closed="left").agg(
            {"open": "first", "high": "max", "low": "min", "close": "last"}).dropna()
        rsi = pd.Series(daily_rsi(b["close"].to_numpy(float)), index=b.index)
        ma = rsi.dropna().ewm(alpha=1 / ma_len, adjust=False).mean().reindex(rsi.index)
        b, rsi, ma = b.iloc[-90:], rsi.iloc[-90:], ma.iloc[-90:]
        f = lambda s: [None if x != x else round(float(x), 2) for x in s]  # noqa: E731
        return {"ok": True, "sym": name, "name": name, "tf": tf, "t": [t.strftime("%d %b %H:%M") for t in b.index],
                "o": f(b.open), "h": f(b.high), "l": f(b.low), "c": f(b.close), "rsi": f(rsi), "ma": f(ma), "marks": [], "plan": None}
