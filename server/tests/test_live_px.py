"""live_px: every page's live prices from Groww's feed and the 20-second pulse; rsi60_live.fill: the board's newest candles."""

from datetime import date, datetime

import pandas as pd

from aitrader import live_px as L
from aitrader import rsi60_live as R
from aitrader.config import IST

DAY = date(2026, 12, 24)


def ms(h, m, s=0):
    return datetime(2026, 12, 24, h, m, s, tzinfo=IST).timestamp() * 1000


def test_a_stock_is_sent_only_once_a_pulse_gave_its_day_high_and_low():
    p = L.Prices()
    assert p.feed("ABB", ms(10, 0), 7700.0)
    assert p.take() == {} and p.snapshot() == {}                     # the feed alone does not know the day's range
    p.pulse({"ABB": [7690.0, 7750.0, 7600.0]}, DAY, now_ms=ms(10, 0, 5))
    assert p.snapshot() == {"ABB": [7700.0, 7750.0, 7600.0]}          # the feed's fresher last, the pulse's high / low
    assert p.take() == {"ABB": [7700.0, 7750.0, 7600.0]} and p.take() == {}


def test_feed_prices_move_the_last_and_widen_the_day_and_old_ones_are_ignored():
    p = L.Prices()
    p.pulse({"ABB": [7700.0, 7750.0, 7600.0]}, DAY, now_ms=ms(10, 0))
    p.take()
    assert p.feed("ABB", ms(10, 1), 7760.0)
    assert not p.feed("ABB", ms(10, 0, 30), 7000.0)                    # older than the last: not taken
    assert p.take() == {"ABB": [7760.0, 7760.0, 7600.0]}
    p.feed("ABB", ms(10, 2), 7590.5)
    assert p.take(full=True) == {"ABB": [7590.5, 7760.0, 7590.5]}


def test_a_stale_feed_price_gives_way_to_the_pulse():
    p = L.Prices()
    p.feed("ABB", ms(10, 0), 7700.0)
    p.pulse({"ABB": [7720.0, 7750.0, 7600.0]}, DAY, now_ms=ms(10, 1))   # the feed's price is a minute old
    assert p.snapshot()["ABB"][0] == 7720.0


def test_a_new_day_starts_empty():
    p = L.Prices()
    p.pulse({"ABB": [7700.0, 7750.0, 7600.0]}, DAY)
    p.feed("ABB", datetime(2026, 12, 25, 9, 15, tzinfo=IST).timestamp() * 1000, 7800.0)
    assert p.snapshot() == {} and p.day == date(2026, 12, 25)


def _yahoo(times):
    idx = pd.DatetimeIndex([pd.Timestamp(f"2026-12-24 {t}") for t in times]).tz_localize("Asia/Kolkata")
    return pd.DataFrame({"open": 100.0, "high": 101.0, "low": 99.0, "close": 100.0, "volume": 1}, index=idx)


def test_fill_adds_only_the_feed_candles_right_after_yahoo_s_last():
    c = R.Candles()
    for t, px in (("10:05", 102.0), ("10:10", 103.0), ("10:20", 105.0)):   # 10:15 missing in the feed
        h, m = map(int, t.split(":"))
        c.add("ABB", ms(h, m, 10), px)
    now = datetime(2026, 12, 24, 10, 25, 8)
    out, n = R.fill({"ABB": _yahoo(["09:55", "10:00"])}, DAY, now, c)
    d = out["ABB"]
    assert n == 2 and [t.strftime("%H:%M") for t in d.index] == ["09:55", "10:00", "10:05", "10:10"]   # no jump over 10:15
    assert d["close"].iloc[-1] == 103.0 and d.index.tz is None


def test_fill_never_takes_an_unfinished_or_partly_seen_candle():
    c = R.Candles()
    c.add("ABB", ms(10, 5, 10), 102.0)
    c.add("ABB", ms(10, 10, 10), 103.0)
    c.first_full = datetime(2026, 12, 24, 10, 10)                       # the feed opened during 10:05
    out, n = R.fill({"ABB": _yahoo(["10:00"])}, DAY, datetime(2026, 12, 24, 10, 14), c)
    assert n == 0 and len(out["ABB"]) == 1                              # 10:05 partly seen, 10:10 not finished
    out, n = R.fill({"ABB": _yahoo(["10:00"])}, DAY, datetime(2026, 12, 24, 10, 16), None)
    assert len(out["ABB"]) == 1


def test_yahoo_s_own_candles_stay_where_it_has_them():
    c = R.Candles()
    c.add("ABB", ms(10, 0, 10), 150.0)                                  # the feed says otherwise for 10:00
    out, n = R.fill({"ABB": _yahoo(["10:00"])}, DAY, datetime(2026, 12, 24, 10, 6), c)
    assert n == 0 and out["ABB"]["close"].iloc[-1] == 100.0
