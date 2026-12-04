"""Bar sources for the engine.

ReplayFeed    — replays a DataFrame (synthetic / CSV / Yahoo history), with an
                optional delay so you can watch it like a live session.
YahooLiveFeed — polls live NIFTY 5-minute candles during market hours, emits
                each bar once it has closed, plus mid-bar ticks for SL/target.
"""
from __future__ import annotations

import logging
import time as _time
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from typing import Iterator, Literal

import pandas as pd

from .config import IST, DataConfig
from .data.sources import df_to_bars
from .data.yahoo import fetch_yahoo, fetch_yahoo_last
from .models import Bar

log = logging.getLogger("aitrader.feed")


@dataclass
class FeedEvent:
    kind: Literal["bar", "tick", "iv", "status"]
    ts: datetime
    bar: Bar | None = None
    price: float = 0.0
    note: str = ""


class ReplayFeed:
    def __init__(self, df: pd.DataFrame, delay_seconds: float = 0.0):
        self.bars = df_to_bars(df)
        self.delay = delay_seconds

    def events(self) -> Iterator[FeedEvent]:
        for bar in self.bars:
            yield FeedEvent("bar", bar.ts, bar=bar)
            if self.delay:
                _time.sleep(self.delay)


def now_ist() -> datetime:
    return datetime.now(IST)


def market_is_open(now: datetime) -> bool:
    return now.weekday() < 5 and time(9, 15) <= now.time() <= time(15, 31)


class YahooLiveFeed:
    GRACE = timedelta(seconds=5)

    def __init__(self, cfg: DataConfig):
        self.cfg = cfg
        self.bar_len = timedelta(minutes=cfg.interval_minutes)
        self.last_ts: datetime | None = None

    def _closed(self, df: pd.DataFrame, now: datetime) -> pd.DataFrame:
        return df[df.index + self.bar_len <= now - self.GRACE]

    def history(self, days: int) -> list[Bar]:
        """Closed bars from the last ``days`` days, used to warm up indicators."""
        df = self._closed(fetch_yahoo(self.cfg.yahoo_symbol, days + 1, self.cfg.interval_minutes), now_ist())
        bars = df_to_bars(df)
        if bars:
            self.last_ts = bars[-1].ts
        return bars

    def events(self) -> Iterator[FeedEvent]:
        last_wait_log = None
        while True:
            now = now_ist()
            if not market_is_open(now):
                if last_wait_log is None or now - last_wait_log > timedelta(minutes=30):
                    log.info("Market closed (%s IST). Waiting for the 09:15 open…", now.strftime("%a %H:%M"))
                    last_wait_log = now
                yield FeedEvent("status", now, note="market closed")
                _time.sleep(60)
                continue
            last_wait_log = None
            try:
                df = fetch_yahoo(self.cfg.yahoo_symbol, 1, self.cfg.interval_minutes)
            except Exception as exc:  # network hiccup: keep going
                log.warning("Data fetch failed: %s", exc)
                _time.sleep(self.cfg.poll_seconds)
                continue

            closed = self._closed(df, now)
            new = closed if self.last_ts is None else closed[closed.index > self.last_ts]
            for bar in df_to_bars(new):
                self.last_ts = bar.ts
                yield FeedEvent("bar", bar.ts, bar=bar)

            forming = df[df.index + self.bar_len > now - self.GRACE]
            yield FeedEvent("status", now, note="live")
            if not forming.empty:
                yield FeedEvent("tick", now, price=float(forming["close"].iloc[-1]))

            if self.cfg.use_india_vix:
                vix = fetch_yahoo_last(self.cfg.vix_symbol)
                if vix:
                    yield FeedEvent("iv", now, price=vix / 100.0)

            _time.sleep(self.cfg.poll_seconds)
