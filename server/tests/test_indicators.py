from datetime import datetime, timedelta

import numpy as np
import pandas as pd
import pytest

from aitrader.config import IST, IndicatorConfig
from aitrader.data import df_to_bars, generate_synthetic
from aitrader.indicators import IndicatorEngine, compute_indicators

COLS = ["ema_fast", "ema_slow", "rsi", "vwap", "adx", "plus_di", "minus_di"]


@pytest.fixture(scope="module")
def df():
    return generate_synthetic(days=5, seed=1)


def test_streaming_matches_vectorised(df):
    vec = compute_indicators(df)
    eng = IndicatorEngine(IndicatorConfig())
    rows = [eng.update(b) for b in df_to_bars(df)]
    for col in COLS:
        stream = np.array([np.nan if getattr(s, col) is None else getattr(s, col) for s in rows])
        np.testing.assert_allclose(stream, vec[col].to_numpy(), rtol=1e-9, atol=1e-9, err_msg=col)


def test_warmup_lengths(df):
    vec = compute_indicators(df)
    assert vec["ema_fast"].first_valid_index() == df.index[4]
    assert vec["ema_slow"].first_valid_index() == df.index[14]
    assert vec["rsi"].first_valid_index() == df.index[14]
    assert vec["adx"].first_valid_index() == df.index[27]   # 2n-1 bars


def test_rsi_bounds_and_extremes():
    idx = pd.date_range("2026-01-05 09:15", periods=40, freq="5min", tz=IST)
    up = pd.DataFrame({"open": range(40), "high": range(1, 41), "low": range(40),
                       "close": np.arange(40) + 1.0, "volume": 1.0}, index=idx)
    r = compute_indicators(up)["rsi"].dropna()
    assert (r == 100).all()
    r2 = compute_indicators(generate_synthetic(days=3, seed=3))["rsi"].dropna()
    assert r2.between(0, 100).all()


def test_vwap_resets_each_day_and_weights_volume():
    t0 = datetime(2026, 1, 5, 9, 15, tzinfo=IST)
    idx = [t0, t0 + timedelta(minutes=5), t0 + timedelta(days=1)]
    df = pd.DataFrame({"open": [100, 200, 300], "high": [100, 200, 300], "low": [100, 200, 300],
                       "close": [100, 200, 300], "volume": [1, 3, 5]}, index=pd.DatetimeIndex(idx))
    v = compute_indicators(df)["vwap"].tolist()
    assert v == pytest.approx([100, 175, 300])


def test_vwap_zero_volume_falls_back_to_equal_weights():
    t0 = datetime(2026, 1, 5, 9, 15, tzinfo=IST)
    idx = pd.DatetimeIndex([t0, t0 + timedelta(minutes=5)])
    df = pd.DataFrame({"open": [100, 200], "high": [100, 200], "low": [100, 200],
                       "close": [100, 200], "volume": [0, 0]}, index=idx)
    assert compute_indicators(df)["vwap"].tolist() == pytest.approx([100, 150])
