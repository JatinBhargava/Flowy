import numpy as np
import pandas as pd

from aitrader.gfs import GfsConfig, backtest, daily_rsi, htf_rsi


def _df(close):
    close = np.asarray(close, float)
    idx = pd.bdate_range("2018-01-01", periods=len(close))
    return pd.DataFrame({"open": close, "high": close * 1.01, "low": close * 0.99, "close": close, "volume": 1e5}, index=idx)


def test_monthly_rsi_matches_rsi_of_month_end_closes():
    rng = np.random.default_rng(1)
    c = pd.Series(100 * np.exp(np.cumsum(rng.normal(0.0005, 0.01, 1500))), index=pd.bdate_range("2018-01-01", periods=1500))
    m = pd.Series(htf_rsi(c, "M"), index=c.index)
    ends = c.groupby(c.index.to_period("M")).tail(1).index
    ref = daily_rsi(c.groupby(c.index.to_period("M")).last().to_numpy())
    ok = ~np.isnan(ref)
    assert np.allclose(m.loc[ends].to_numpy()[ok], ref[ok])


def test_gfs_buys_pullback_in_uptrend_and_sells_above_60():
    rng = np.random.default_rng(7)
    steps = np.r_[np.full(700, 0.003), np.tile(np.r_[np.full(6, -0.012), np.full(30, 0.006)], 12)]
    df = _df(100 * np.exp(np.cumsum(steps + rng.normal(0, 0.003, len(steps)))))
    r = backtest(df, GfsConfig())
    L = r["lines"]
    assert r["trades"], "pullbacks inside a strong uptrend should trigger GFS buys"
    for t in r["trades"]:
        i = t["sig"]
        assert L["m"][i] > 60 and L["w"][i] > 60 and 35 <= L["d"][i] <= 45 and t["in"] == i + 1
        assert not r["setup"][i - 1]                                         # fresh signal
        if t["reason"] != "open":
            assert L["d"][t["out"] - 1] > 60                                 # sold the open after RSI > 60


def test_gfs_short_mirror_and_stop_target_levels():
    from aitrader.gfs import stop_level
    rng = np.random.default_rng(11)
    steps = np.r_[np.full(700, -0.003), np.tile(np.r_[np.full(6, 0.012), np.full(30, -0.006)], 12)]
    df = _df(100 * np.exp(np.cumsum(steps + rng.normal(0, 0.003, len(steps)))))
    cfg = GfsConfig(side="short", stop="swing", target_r=2.0)
    r = backtest(df, cfg)
    L = r["lines"]
    assert r["trades"], "bounces inside a strong down-trend should trigger GFS shorts"
    for t in r["trades"]:
        i = t["sig"]
        assert L["m"][i] < 40 and L["w"][i] < 40 and 55 <= L["d"][i] <= 65 and t["side"] == -1
        assert t["stop"] > t["entry"] > t["target"]                                   # stop above, target below
        assert abs((t["entry"] - t["target"]) - 2 * (t["stop"] - t["entry"])) < 0.05  # 2R
        if t["reason"] == "stop":
            assert t["ret"] < 0
    # swing stop: beyond the 10-day low, but within 0.5–3 × ATR of the entry
    c = GfsConfig(stop="swing")
    assert abs(stop_level("long", 100, 95, 105, 2, c) - 95 * 0.998) < 1e-9          # 5.19 away: inside the band
    assert stop_level("long", 100, 80, 105, 2, c) == 94                              # capped at 3 × ATR
    assert stop_level("long", 100, 99.9, 105, 2, c) == 99                            # at least 0.5 × ATR
    assert abs(stop_level("short", 100, 95, 104, 2, c) - 104 * 1.002) < 1e-9
