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


def test_levels_stop_under_the_last_15_minutes_and_target_2r():
    t = pd.date_range("2026-12-18 09:15", periods=8, freq="5min")
    lo = [99, 98.5, 99.2, 99.6, 100.2, 100.5, 101, 102]
    df = pd.DataFrame({"open": 100.0, "high": [x + 1 for x in lo], "low": lo, "close": [x + .5 for x in lo]}, index=t)
    lv = R.levels(df, 3)                                               # signal on the 09:30 candle, entry 100.10
    assert lv["entry"] == 100.1 and lv["sl"] == 98.45 and lv["target"] == round(100.1 + 2 * (100.1 - 98.45), 2)
    assert lv["hit"] is None                                           # 103 high < 103.40 target
    up = df.copy(); up.iloc[7, up.columns.get_loc("high")] = 104
    assert R.levels(up, 3)["hit"] == "target" and R.levels(up, 3)["hit_at"] == "09:50"
    dn = df.copy(); dn.iloc[5, dn.columns.get_loc("low")] = 98.4
    assert R.levels(dn, 3)["hit"] == "sl" and R.levels(dn, 3)["hit_at"] == "09:40"


def test_a_0915_signal_takes_only_that_candles_low():
    t = list(pd.date_range("2026-12-17 15:20", periods=2, freq="5min")) + list(pd.date_range("2026-12-18 09:15", periods=3, freq="5min"))
    df = pd.DataFrame({"open": 100.0, "high": [96, 96, 103, 104, 105], "low": [90, 90, 100, 101, 102],
                       "close": [95, 95, 102, 103, 104]}, index=pd.DatetimeIndex(t))
    assert R.levels(df, 2, 2)["sl"] == 99.95                           # not yesterday's 90


def test_odds_take_the_group_then_fall_back(tmp_path, monkeypatch):
    import json
    tab = {"sessions": 58, "all": {"n": 900, "target": .2, "sl": .55, "none": .25, "avg_r": -.06},
           "by_time": {"09:30–11:00": {"n": 300, "target": .25, "sl": .6, "none": .15, "avg_r": -.02}},
           "cells": {"09:30–11:00": {"< 0.3%": {"n": 100, "target": .37, "sl": .62, "none": .01, "avg_r": .1},
                                     "≥ 1%": {"n": 12, "target": .5, "sl": .1, "none": .4, "avg_r": .9}}}}
    f = tmp_path / "odds.json"
    f.write_text(json.dumps(tab))
    monkeypatch.setattr(R, "ODDS", f)
    monkeypatch.setattr(R, "_ODDS", {})
    assert R.odds("10:05", 0.2)["p_target"] == .37                     # its own group
    o = R.odds("10:05", 1.5)                                           # group too small (12): its time of day
    assert o["p_target"] == .25 and o["p_basis"] == "09:30–11:00"
    assert R.odds("14:00", 0.5)["p_basis"] == "all signals"           # nothing for that time: all signals


def test_the_55_switch_passes_a_5min_rsi_between_55_and_60():
    session = pd.Timestamp("2026-12-18")
    t = list(pd.date_range("2026-12-17 09:15", periods=75, freq="5min")) + list(pd.date_range("2026-12-18 09:15", periods=12, freq="5min"))
    rng = np.random.default_rng(3)
    c = 300 + np.r_[rng.normal(0, .4, 75).cumsum(), np.zeros(12)]
    up = np.r_[np.zeros(75), np.tile([.42, -.38], 6)].cumsum()        # a gentle drift up today: 5-min RSI in the 50s
    c = c + up
    df = pd.DataFrame({"open": c, "high": c + .3, "low": c - .3, "close": c}, index=pd.DatetimeIndex(t))
    strong = [250.0, 0.9, 0.1]
    st = {"m": strong, "w": strong, "d": strong}
    out = R.stock(df, st, session.date(), pd.Timestamp("2026-12-18 10:15").to_pydatetime())
    r5 = out["rsi_5"]
    alt = out["r5_55"]
    assert alt["all"] == (r5 > 55) and out["all"] == (r5 > 60)
    if 55 < r5 <= 60:                                                  # the case the switch is for
        assert not out["all"] and "5-min" in out["miss"] and alt["all"] and alt["miss"] == []
