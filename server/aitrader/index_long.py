"""The Index pages' 4-hour and 1-day candles of NIFTY 50 and BANK NIFTY (user, 28 Dec 2026: "add 4hr and 1 day time frame
also in index for all"). The 5-minute candles the other timeframes are made of go back 29 days only: too few for these.

    4 HOURS  09:15–13:15 and 13:15–15:30, counted from the open as TradingView does. Groww's own 4-hour candles start at 12:00
             and leave the morning out, so the past is built from its 15-minute candles (at most 90 days a request), once, and
             kept in runs/index_4h.json; the held 5-minute candles add the latest month at each board
    1 DAY    Groww's daily candles, with the official close, asked once a day (user, 28 Dec 2026: "can't use groww?"); Yahoo's
             only when Groww fails. Through get_historical_candle_data: the newer get_historical_candles gives the day before's
             close as the open. Today's candle, once finished, and a day they lack or have wrong come from the 5-minute candles
"""
from __future__ import annotations

import json
import logging
import time as _time
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd

from .index_rsi import NAMES, bars

log = logging.getLogger("aitrader.index_long")
KEPT = Path("runs/index_4h.json")                                  # {index: [["2026-12-24 09:15", open, high, low, close]]}
SEED_DAYS, CHUNK = 420, 85
DAILY_BARS = 750                                                   # three years
DAILY_DAYS = 1050                                                  # Groww gives about three years a request
OFF = 0.005                                                        # a daily close further from the last candle's is not that day's
RETRY_S = 1800.0
COLS = ["open", "high", "low", "close"]
_failed: dict[str, float] = {}
_days: dict[str, tuple] = {}                                       # {index: (the day it was asked, Groww's daily candles)}


def _read() -> dict[str, pd.DataFrame]:
    try:
        held = json.loads(KEPT.read_text())
        return {n: pd.DataFrame([r[1:] for r in rows], columns=COLS, index=pd.DatetimeIndex([r[0] for r in rows])) for n, rows in held.items() if rows}
    except (OSError, ValueError, TypeError, AttributeError):
        return {}


def _write(past: dict[str, pd.DataFrame]) -> None:
    KEPT.parent.mkdir(parents=True, exist_ok=True)
    tmp = KEPT.with_suffix(".tmp")
    tmp.write_text(json.dumps({n: [[f"{t:%Y-%m-%d %H:%M}", *(round(float(v), 2) for v in r)] for t, r in zip(b.index, b[COLS].to_numpy())] for n, b in past.items()}))
    tmp.replace(KEPT)


def _seed(name: str, upto: datetime) -> pd.DataFrame:
    """The 4-hour candles of the SEED_DAYS before ``upto``, from Groww's 15-minute ones."""
    from .data.groww import _call, candles
    from .index_intraday import INDEXES
    from .scanner import _groww
    g, parts, a = _groww(), [], upto - timedelta(days=SEED_DAYS)
    while a < upto:
        z = min(a + timedelta(days=CHUNK), upto)
        d = _call(candles, g, INDEXES[name][0], f"{a:%Y-%m-%d} 09:15:00", f"{z:%Y-%m-%d} 15:30:00", segment=g.SEGMENT_CASH,
                  interval=g.CANDLE_INTERVAL_MIN_15, tries=3)
        if len(d):
            parts.append(d.tz_convert("Asia/Kolkata").tz_localize(None) if d.index.tz is not None else d)
        a = z + timedelta(days=1)
    if not parts:
        raise RuntimeError("no 15-minute candles")
    d = pd.concat(parts)
    return bars(d[~d.index.duplicated()].sort_index().between_time("09:15", "15:29"), 240)[0]


def _groww_daily(name: str, today) -> pd.DataFrame:
    from .data.groww import _call
    from .index_rsi import GROWW
    from .scanner import _groww
    g = _groww()
    got = _call(g.get_historical_candle_data, trading_symbol=GROWW[name].removeprefix("NSE_"), exchange=g.EXCHANGE_NSE, segment=g.SEGMENT_CASH,
                start_time=f"{today - timedelta(days=DAILY_DAYS)} 09:15:00", end_time=f"{today} 15:30:00", interval_in_minutes=1440, tries=3)
    rows = (got or {}).get("candles") or []
    if len(rows) < 200:
        raise RuntimeError(f"{len(rows)} daily candles")
    t = pd.to_datetime([r[0] for r in rows], unit="s", utc=True).tz_convert("Asia/Kolkata").tz_localize(None).normalize()
    d = pd.DataFrame([r[1:5] for r in rows], columns=COLS, index=t).astype(float)
    return d[~d.index.duplicated(keep="last")].sort_index()


def _yahoo_daily(name: str) -> pd.DataFrame | None:
    from .index_intraday import INDEXES
    from .picks import _index_df
    return _index_df(INDEXES[name][1])


def daily_candles(name: str, today, groww=_groww_daily, yahoo=_yahoo_daily) -> pd.DataFrame | None:
    """Groww's, kept for the day; while it fails (asked again every half an hour) Yahoo's."""
    held = _days.get(name)
    if held and held[0] == today:
        return held[1]
    if _time.time() - _failed.get(f"{name}:groww", 0.0) >= RETRY_S:
        try:
            _days[name] = (today, groww(name, today))
            return _days[name][1]
        except Exception as exc:                                        # noqa: BLE001
            _failed[f"{name}:groww"] = _time.time()
            log.info("index 1d of %s: Yahoo instead of Groww: %s", name, str(exc)[:120])
    return yahoo(name)


def four_hours(name: str, df5: pd.DataFrame, past: pd.DataFrame | None) -> pd.DataFrame:
    """The kept candles up to the first day of the 5-minute ones, then those."""
    own = bars(df5, 240)[0][COLS]
    return own if past is None else pd.concat([past[past.index < df5.index[0].normalize()][COLS], own])


def one_day(df5: pd.DataFrame, daily: pd.DataFrame | None, today) -> pd.DataFrame:
    """The daily source's finished days, checked against the 5-minute candles where both have the day; those fill in the rest."""
    own = bars(df5, 1440)[0][COLS]
    if daily is None:
        return own
    y = daily[COLS].astype(float).dropna()
    y = y[y.index.normalize() < pd.Timestamp(today)].iloc[-DAILY_BARS:]
    y.index = y.index.normalize() + pd.Timedelta(hours=9, minutes=15)
    both = y.index.intersection(own.index)
    wrong = both[(y.loc[both, "close"] / own.loc[both, "close"] - 1).abs() > OFF]
    y = y.drop(wrong)
    return pd.concat([y, own.drop(y.index, errors="ignore")]).sort_index()


def history(data: dict[str, pd.DataFrame], now: datetime, seed=_seed, daily=None) -> dict[str, dict[int, pd.DataFrame]]:
    """{index: {240: candles, 1440: candles}} for the boards, the forming candle included (a board drops it). A source that
    fails leaves its timeframe out, to be tried again in half an hour: the other timeframes never wait for it."""
    if daily is None:
        daily = lambda name: daily_candles(name, now.date())  # noqa: E731
    now = now.replace(tzinfo=None)
    past, out, new = _read(), {}, False
    for name in NAMES:
        d = data.get(name)
        if d is None or d.empty:
            continue
        d = d[~d.index.duplicated()].sort_index().between_time("09:15", "15:29")
        if d.empty:
            continue
        got, first = out.setdefault(name, {}), d.index[0].normalize()

        def tried(what: str, work):
            key = f"{name}:{what}"
            if _time.time() - _failed.get(key, 0.0) < RETRY_S:
                return None
            try:
                return work()
            except Exception as exc:                                    # noqa: BLE001
                _failed[key] = _time.time()
                log.info("index %s of %s skipped: %s", what, name, str(exc)[:120])
                return None
        p = past.get(name)
        if p is None or p.index[-1] < first - pd.Timedelta(days=7):     # never made, or this machine was off for weeks
            p = tried("4h", lambda: seed(name, first.to_pydatetime()))
        if p is not None:
            b = four_hours(name, d, p)
            got[240] = b
            keep = b[b.index < pd.Timestamp(now.date())]
            if name not in past or keep.index[-1] > past[name].index[-1]:
                past[name], new = keep, True
        y = tried("1d", lambda: daily(name))
        if y is not None:
            got[1440] = one_day(d, y, now.date())
    if new:
        _write(past)
    return out
