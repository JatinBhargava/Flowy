import numpy as np
import pandas as pd

from aitrader import rsi_mtf as m


def _bars(prices, start="2024-01-02 09:15"):
    """15-minute candles, open = previous close, high / low given as (open, high, low, close) tuples."""
    idx = pd.date_range(start, periods=len(prices), freq="15min")
    return pd.DataFrame(prices, index=idx, columns=["open", "high", "low", "close"]).assign(volume=1.0)


def _sim(b, cfg, rsi=None):
    n = len(b)
    L = {"rsi": np.full(n, 50.0) if rsi is None else np.asarray(rsi, float)}
    return m.Sim(b, L, cfg)


def test_fixed_stop_5pct():
    b = _bars([(100, 101, 99, 100), (100, 100, 94, 95), (95, 96, 94, 95)])
    out, px, why, st = _sim(b, m.MtfConfig(trail_by=0, exit_rsi=0)).exit(0)
    assert (out, why) == (1, "stop") and px == 95.0


def test_trail_raises_stop_1pct_per_2pct():
    # up 4.5% (stop → −3% = 97), then falls through 97: exit at the trailing stop
    b = _bars([(100, 102.5, 99.5, 102), (102, 104.5, 101, 104), (104, 104, 96, 96)])
    out, px, why, st = _sim(b, m.MtfConfig(exit_rsi=0)).exit(0)
    assert why == "trail" and abs(px - 97.0) < 1e-9 and out == 2


def test_raised_stop_counts_from_next_candle():
    # the candle that makes +2% also dips to 95.5: the old −5% stop (95) holds on that candle
    b = _bars([(100, 102, 95.5, 101), (101, 101, 95.8, 96)])
    out, px, why, st = _sim(b, m.MtfConfig(exit_rsi=0)).exit(0)
    assert why == "trail" and abs(px - 96.0) < 1e-9 and out == 1


def test_rsi_exit_next_open():
    b = _bars([(100, 101, 99, 100), (100, 102, 99, 101), (101.5, 102, 101, 101)])
    out, px, why, st = _sim(b, m.MtfConfig(), rsi=[50, 61, 50]).exit(0)
    assert (out, why, px) == (2, "rsi", 101.5)


def test_gap_below_stop_fills_at_open():
    b = _bars([(100, 101, 99, 100), (90, 91, 89, 90)])
    out, px, why, st = _sim(b, m.MtfConfig(exit_rsi=0)).exit(0)
    assert why == "stop" and px == 90


def test_hour_buckets_from_0915():
    idx = pd.DatetimeIndex(["2024-01-02 09:15", "2024-01-02 10:00", "2024-01-02 10:15", "2024-01-02 13:00",
                            "2024-01-02 13:15", "2024-01-02 15:15", "2024-01-03 09:15"])
    h1 = m._bucket_labels(idx, 60) % 100
    h4 = m._bucket_labels(idx, 240)
    assert list(h1[:6]) == [0, 0, 1, 3, 4, 6]
    assert h4[0] == h4[3] and h4[4] != h4[3] and h4[4] == h4[5] and h4[6] > h4[5]


def test_htf_rsi_no_lookahead():
    rng = np.random.default_rng(0)
    c = 100 + np.cumsum(rng.normal(0, 1, 26 * 40))
    days = pd.bdate_range("2024-01-01", periods=40)
    idx = pd.DatetimeIndex([d + pd.Timedelta(minutes=555 + 15 * k) for d in days for k in range(26)])
    b = pd.DataFrame({"close": c}, index=idx)
    full = m.htf_rsi(b, 60, 14)
    part = m.htf_rsi(b.iloc[:500], 60, 14)
    assert np.allclose(full[:500], part, equal_nan=True)


def test_rsi_price_hits_level():
    from aitrader import rsi_ma
    rng = np.random.default_rng(1)
    c = 100 + np.cumsum(rng.normal(-0.1, 1, 300))
    p = m.rsi_price(c, 14, 60)
    r, _ = rsi_ma.lines(np.r_[c, p], rsi_ma.RsiMaConfig(rsi_period=14))
    assert p >= c[-1] and abs(r[-1] - 60) < 1e-6


def test_plan_levels():
    pl = m.plan(100.0, 104.5, m.MtfConfig(), 103.0)
    assert pl["stop"] == 97.0 and pl["target_pct"] == 3.0
    assert pl["trail"][0] == [106.0, 98.0] and pl["trail"][1] == [108.0, 99.0]
    pl = m.plan(100.0, 100.0, m.MtfConfig(), None)
    assert pl["stop"] == 95.0 and pl["trail"][0] == [102.0, 96.0]
