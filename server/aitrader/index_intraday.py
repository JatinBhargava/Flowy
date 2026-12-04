"""Index intraday views for the ORB and GFS 15m pages: NIFTY 50, NIFTY BANK, NIFTY FIN SERVICE. Paper only.

Groww serves the cash indices' 5-minute candles (volume 0: an index itself is not traded). They go through the very
same code as the stocks:

    ORB      ``scanner.plan`` on the index's opening range, ATR from its daily candles. With no volume there is no RVOL,
             so the scanner's filters (RVOL ≥ 5, ATR 2.5–6 %) cannot be applied: the plan is shown for reference and is
             NOT the tested ORB rule. An index is traded through its futures or options.
    GFS 15m  ``gfs15.status`` with the index's monthly / weekly / daily RSI (daily candles from Yahoo).

The candles are held in memory and fetched again at most every 3 minutes in market hours (3 Groww requests), and
once after the close.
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
    cfg = cfg or ScanConfig()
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
    r = {"or_high": or_high, "or_low": or_low, "gap_pct": 100 * (float(today["open"].iloc[0]) / prev - 1), "atr_rs": atr,
         "or_done": or_done, "rng": "OR", "price": price, "as_of": last_end,
         "_hi": after["high"].astype(float).tolist(), "_lo": after["low"].astype(float).tolist(),
         "_t": [t.strftime("%H:%M") for t in after.index], "_c": after["close"].astype(float).tolist()}
    p = plan(r, cfg)
    return {"symbol": name, "is_index": True, "price": round(price, 2), "chg_pct": round(100 * (price / prev - 1), 4),
            "gap_pct": round(r["gap_pct"], 4), "rvol": None, "atr_pct": round(100 * atr / price, 4), "atr_rs": round(atr, 2),
            "or_low": round(or_low, 2), "or_high": round(or_high, 2), "or_done": or_done,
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
