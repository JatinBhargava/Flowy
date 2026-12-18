import numpy as np
import pandas as pd

from aitrader import rsi60 as R
from aitrader.gfs15 import wilder_states


def _rsi(c):
    ag, al = wilder_states(np.asarray(c, float), R.N)
    return 100 - 100 / (1 + ag[-1] / al[-1])


def test_live_reading_equals_the_full_calculation():
    rng = np.random.default_rng(1)
    c = 100 + rng.normal(0, 1, 60).cumsum()
    ag, al = wilder_states(c[:-1], R.N)
    st = [c[-2], ag[-1], al[-1]]                       # the state after the last finished period
    assert abs(R.rsi_at(st, np.array([c[-1]]))[0] - _rsi(c)) < 1e-9


def _daily(n=900, drift=0.3):
    idx = pd.bdate_range("2023-01-02", periods=n)
    rng = np.random.default_rng(2)
    c = 100 + (drift + rng.normal(0, 1, n)).cumsum()
    return pd.DataFrame({"open": c, "high": c + 1, "low": c - 1, "close": c, "volume": 1}, index=idx)


def test_states_use_only_days_before_the_session():
    d = _daily()
    session = d.index[-1].date()
    st = R.htf_states(d, session)
    # daily: the last finished day is the one before the session; its RSI is yesterday's reading
    assert abs(st["prev"]["d"] - _rsi(d["close"].to_numpy()[:-1])) < 1e-9
    # changing the session's own close changes nothing in the states
    d2 = d.copy(); d2.iloc[-1, d2.columns.get_loc("close")] = 1.0
    assert R.htf_states(d2, session) == st


def test_stock_flags_the_run_with_all_four_above_60():
    session = pd.Timestamp("2026-12-18")
    t = list(pd.date_range("2026-12-17 09:15", periods=75, freq="5min")) + list(pd.date_range("2026-12-18 09:15", periods=12, freq="5min"))
    c = np.r_[np.linspace(300, 290, 75), np.linspace(290, 291, 6), np.linspace(292, 300, 6)]   # quiet, then up from 09:45
    df = pd.DataFrame({"open": c, "high": c + .5, "low": c - .5, "close": c}, index=pd.DatetimeIndex(t))
    strong = [250.0, 0.9, 0.1]                                         # RSI 90 on month / week / day at ~250
    st = {"m": strong, "w": strong, "d": strong}
    out = R.stock(df, st, session.date(), pd.Timestamp("2026-12-18 10:15").to_pydatetime())
    assert out["open"] == 290.0 and out["all"] and out["since"] is not None and out["since"] >= "09:45"
    assert out["rsi_m"] > 60 and out["rsi_5"] > 60 and out["miss"] == []
    low = R.stock(df.assign(open=df["open"] - 150), st, session.date(), pd.Timestamp("2026-12-18 10:15").to_pydatetime())
    assert not low["all"] and "open ≤ ₹200" in low["miss"]
