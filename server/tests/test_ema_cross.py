import numpy as np
import pandas as pd

from aitrader.ema_cross import EmaCrossConfig, backtest


def _df(close):
    close = np.asarray(close, float)
    idx = pd.bdate_range("2024-01-01", periods=len(close))
    return pd.DataFrame({"open": close, "high": close + 1, "low": close - 1, "close": close, "volume": 1000}, index=idx)


def test_long_entry_and_exit_on_cross():
    close = np.r_[np.full(30, 100.0), np.linspace(100, 130, 30), np.linspace(130, 95, 30), np.full(20, 95.0)]
    r = backtest(_df(close), EmaCrossConfig(sides="L"))
    longs = [t for t in r["trades"] if t["side"] == 1]
    assert longs, "an up-trend should give a long trade"
    t = longs[0]
    assert t["in"] == t["sig"] + 1                     # buys at the next open
    assert r["fast"][t["sig"]] > r["slow"][t["sig"]] and r["rsi"][t["sig"]] > 50
    assert t["reason"] == "EMA cross down" and r["fast"][t["out"] - 1] < r["slow"][t["out"] - 1]
    assert all(t["side"] == 1 for t in r["trades"])    # long only never shorts


def test_short_side_and_equity_flat_in_cash():
    close = np.r_[np.full(30, 100.0), np.linspace(100, 70, 30), np.linspace(70, 100, 30)]
    r = backtest(_df(close), EmaCrossConfig(sides="LS"))
    assert any(t["side"] == -1 and t["ret"] > 0 for t in r["trades"])
    long_only = backtest(_df(close), EmaCrossConfig(sides="L"))
    first_in = long_only["trades"][0]["in"]
    assert np.allclose(long_only["equity"][:first_in], 1.0)   # in cash until the first trade
