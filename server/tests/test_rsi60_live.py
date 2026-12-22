import io
from datetime import date, datetime

import numpy as np
import pandas as pd

from aitrader import rsi60_live as L

DAY = date(2026, 12, 22)


def ms(h, m, s=0):
    return datetime(2026, 12, 22, h, m, s, tzinfo=L.IST).timestamp() * 1000


def test_candles_from_samples():
    c = L.Candles()
    for t, px in ((ms(14, 30, 1), 100.0), (ms(14, 31), 101.5), (ms(14, 33), 99.5), (ms(14, 34, 59), 100.8),
                  (ms(14, 35, 2), 101.0)):
        c.add("A", t, px)
    c.add("A", ms(14, 31), 120.0)                                       # an old sample again: ignored
    got = c.finished("A", datetime(2026, 12, 22, 14, 35, 3))
    assert got == {datetime(2026, 12, 22, 14, 30): [100.0, 101.5, 99.5, 100.8]}   # the 14:35 candle isn't finished
    c.add("A", ms(15, 31), 99.0)                                        # after the close: not a candle
    assert datetime(2026, 12, 22, 15, 30) not in c.bars["A"]


def test_tokens_streams_the_list_once(tmp_path, monkeypatch):
    monkeypatch.setattr(L, "TOKENS", tmp_path / "tokens.json")
    monkeypatch.setattr(L, "DIR", tmp_path)
    csv_text = "exchange,exchange_token,trading_symbol,segment\nNSE,20607,INOXINDIA,CASH\nBSE,1,INOXINDIA,CASH\nNSE,2885,RELIANCE,CASH\n"
    calls = []
    fetch = lambda: calls.append(1) or io.StringIO(csv_text)        # noqa: E731
    assert L.tokens(["INOXINDIA", "RELIANCE"], fetch=fetch) == {"INOXINDIA": "20607", "RELIANCE": "2885"}
    assert L.tokens(["INOXINDIA"], fetch=fetch) == {"INOXINDIA": "20607"} and len(calls) == 1   # from the file


def test_compare_with_yahoo(tmp_path, monkeypatch):
    monkeypatch.setattr(L, "DIR", tmp_path)
    idx = pd.date_range("2026-12-22 09:15", periods=70, freq="5min", tz="Asia/Kolkata")
    close = 100 + np.sin(np.arange(70) / 3)
    raw = pd.DataFrame({"open": close, "high": close + 0.2, "low": close - 0.2, "close": close, "volume": 1}, index=idx)
    c = L.Candles()
    c.first_full = datetime(2026, 12, 22, 14, 0)
    k = list(idx.tz_localize(None)).index(pd.Timestamp("2026-12-22 14:30"))
    c.bars["A"] = {datetime(2026, 12, 22, 13, 55): [1, 1, 1, 1],          # before the feed's first full candle: skipped
                   datetime(2026, 12, 22, 14, 30): [close[k], close[k] + 0.2, close[k] - 0.2, close[k]]}
    out = L.compare({"A": raw}, DAY, datetime(2026, 12, 22, 14, 40), c)
    assert out["n"] == 1 and out["close_exact"] == 100.0 and out["rsi_same"] == 100.0
    again = L.compare({"A": raw}, DAY, datetime(2026, 12, 22, 14, 45), c)
    assert again["n"] == 1                                               # each candle counted once
