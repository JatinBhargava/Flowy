from datetime import date, datetime, timedelta

import pandas as pd
import pytest

from aitrader.broker.base import NoQuote
from aitrader.broker.historical import HistoricalOptionBroker
from aitrader.config import IST, Config
from aitrader.data import generate_synthetic, resample_ohlcv
from aitrader.data.groww import groww_symbol
from aitrader.models import OptionContract
from aitrader.options import expiry_from_calendar, select_contract


def test_resample_aligns_to_open_and_keeps_ohlc():
    df = generate_synthetic(days=2, seed=1)
    for m, per_day in ((15, 25), (30, 13)):
        r = resample_ohlcv(df, m)
        first = r[r.index.date == r.index[0].date()]
        assert len(first) == per_day
        assert first.index[0].strftime("%H:%M") == "09:15"
        if m == 30:
            assert first.index[1].strftime("%H:%M") == "09:45"
        day0 = df[df.index.date == r.index[0].date()]
        b = day0.iloc[: m // 5]
        assert first.iloc[0]["open"] == b["open"].iloc[0] and first.iloc[0]["close"] == b["close"].iloc[-1]
        assert first.iloc[0]["high"] == b["high"].max() and first.iloc[0]["low"] == b["low"].min()


def test_expiry_calendar_handles_thursday_era_and_rolls():
    cal = [date(2025, 8, 28), date(2025, 9, 2), date(2025, 9, 9)]        # Thu → Tue switch
    assert expiry_from_calendar(date(2025, 8, 26), cal, True, 0) == date(2025, 8, 28)
    assert expiry_from_calendar(date(2025, 8, 28), cal, True, 0) == date(2025, 9, 2)   # roll on expiry day
    assert expiry_from_calendar(date(2025, 9, 1), cal, True, 2) == date(2025, 9, 9)    # min 2 days
    ts = datetime(2025, 9, 2, 10, 0, tzinfo=IST)
    c = select_contract(24610, "CE", ts, Config().options, cal)
    assert c.expiry == date(2025, 9, 9) and c.strike == 24600


def test_groww_symbol_format():
    assert groww_symbol("NIFTY", date(2025, 9, 2), 24600, "CE") == "NSE-NIFTY-02Sep25-24600-CE"


class FakeStore:
    downloads = 0

    def __init__(self, df):
        self.df = df

    def day(self, symbol, day):
        return self.df


def test_historical_broker_quotes_last_finished_candle():
    idx = pd.date_range("2025-09-01 09:15", periods=6, freq="5min", tz=IST)
    df = pd.DataFrame({"open": [10, 11, 12, 13, 14, 15], "high": [11, 12, 13, 14, 15, 16],
                       "low": [9, 10, 11, 12, 13, 14], "close": [11, 12, 13, 14, 15, 16], "volume": 1.0},
                      index=idx, dtype=float)
    cfg = Config()
    b = HistoricalOptionBroker(cfg.options, cfg.execution, 5, [date(2025, 9, 2)], store=FakeStore(df))
    c = OptionContract("NIFTY", date(2025, 9, 2), 24600, "CE")
    assert b.quote(c, 0, idx[2] + timedelta(minutes=5)) == 13          # bar 09:25 has closed at 09:30
    assert b.quote(c, 0, idx[2] + timedelta(minutes=4)) == 12          # still forming → previous close
    with pytest.raises(NoQuote):
        b.quote(c, 0, idx[0])
    assert b.option_bar(c, idx[1].to_pydatetime()) == (11, 12, 10, 12)
    gap = b.option_bar(c, idx[5].to_pydatetime() + timedelta(minutes=5))   # no candle → flat at last close
    assert gap == (16, 16, 16, 16)
