import numpy as np
import pandas as pd

from aitrader.swing import SwingConfig, SwingDetector, backtest


def _double_bottom_series():
    """Down-trend → low A → bounce → slower drift to a similar low B (higher RSI) → breakout on big volume."""
    closes = list(np.linspace(1000, 900, 40))            # fall
    closes += list(np.linspace(900, 960, 10))            # bounce (neckline ~960)
    closes += list(np.linspace(960, 905, 22))            # slow drift back: similar low, weaker momentum
    closes += list(np.linspace(905, 1010, 12))           # breakout
    closes += list(np.linspace(1010, 1030, 30))
    c = np.array(closes)
    idx = pd.bdate_range("2024-01-01", periods=len(c))
    vol = np.full(len(c), 1_000.0)
    vol[76:84] = 5_000.0                                 # volume spike on the breakout
    return pd.DataFrame({"open": c, "high": c + 3, "low": c - 3, "close": c, "volume": vol}, index=idx)


def test_detects_double_bottom_breakout():
    df = _double_bottom_series()
    trades, signals = backtest(df, SwingConfig(pivot=3, rsi_bottom_max=50))
    assert signals, "expected a CE signal after the double bottom"
    s = signals[0]
    assert s.side == "CE" and s.rsi > 60 and s.volume > s.avg_volume
    assert s.setup.p2.rsi > s.setup.p1.rsi                 # bullish divergence
    assert trades and trades[0].entry_day > s.day          # entry is the NEXT day's open


def test_no_lookahead():
    """Signals found on a prefix of the data are identical to those found on the full data."""
    df = _double_bottom_series()
    cfg = SwingConfig(pivot=3, rsi_bottom_max=50)
    full = [s.day for s in backtest(df, cfg)[1]]
    for cut in range(30, len(df)):
        part = [s.day for s in backtest(df.iloc[:cut], cfg)[1]]
        assert part == [d for d in full if d <= df.index[cut - 1].date()]
