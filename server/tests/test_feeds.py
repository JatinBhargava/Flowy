from datetime import datetime

import pandas as pd
import pytest

from aitrader import feeds
from aitrader.config import IST, DataConfig


class _Stop(Exception):
    pass


def test_live_feed_emits_only_closed_bars_then_tick(monkeypatch):
    idx = pd.date_range("2026-11-26 09:15", "2026-11-26 10:00", freq="5min", tz=IST)
    df = pd.DataFrame({"open": 1.0, "high": 2.0, "low": 0.5, "close": range(len(idx)), "volume": 0.0},
                      index=idx, dtype=float)
    monkeypatch.setattr(feeds, "now_ist", lambda: datetime(2026, 11, 26, 10, 2, 30, tzinfo=IST))
    monkeypatch.setattr(feeds, "fetch_yahoo", lambda *a, **k: df)
    monkeypatch.setattr(feeds._time, "sleep", lambda s: (_ for _ in ()).throw(_Stop()))

    feed = feeds.YahooLiveFeed(DataConfig())
    feed.last_ts = idx[3]                               # pretend 09:30 was already processed
    got = []
    with pytest.raises(_Stop):
        for ev in feed.events():
            got.append(ev)
    bars = [e.bar.ts.strftime("%H:%M") for e in got if e.kind == "bar"]
    assert bars == ["09:35", "09:40", "09:45", "09:50", "09:55"]   # 10:00 bar is still forming
    ticks = [e for e in got if e.kind == "tick"]
    assert len(ticks) == 1 and ticks[0].price == float(len(idx) - 1)


def test_market_hours():
    assert feeds.market_is_open(datetime(2026, 11, 26, 9, 15, tzinfo=IST))
    assert not feeds.market_is_open(datetime(2026, 11, 26, 15, 45, tzinfo=IST))
    assert not feeds.market_is_open(datetime(2026, 11, 28, 11, 0, tzinfo=IST))   # Saturday
