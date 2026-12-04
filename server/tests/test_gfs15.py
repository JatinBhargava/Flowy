import numpy as np
import pandas as pd

from aitrader import gfs, gfs15


def _data(days: int = 520, seed: int = 3):
    """5-minute candles for ``days`` sessions and the matching daily candles (daily close = last 5m close)."""
    rng = np.random.default_rng(seed)
    dates = pd.bdate_range("2023-01-02", periods=days)
    idx = (dates.to_numpy()[:, None] + (np.arange(555, 555 + 75 * 5, 5) * 60_000_000_000).astype("timedelta64[ns]")).ravel()
    close = 100 * np.cumprod(1 + rng.normal(0, 0.003, len(idx)))
    opn = np.r_[100.0, close[:-1]]
    df5 = pd.DataFrame({"open": opn, "high": np.maximum(opn, close), "low": np.minimum(opn, close), "close": close,
                        "volume": 1000.0}, index=pd.DatetimeIndex(idx))
    daily = df5.groupby(df5.index.normalize()).agg({"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"})
    return df5, daily


def test_live_htf_rsi_matches_daily_close_values():
    df5, daily = _data()
    b = gfs15.bars15(df5)
    L = gfs15.lines(b, daily)
    G = gfs.lines(daily, gfs.GfsConfig())
    last = pd.Series(np.arange(len(b)), index=b.index).groupby(b.index.normalize()).last().to_numpy()
    for k in "dwm":
        a, g = L[k][last], G[k]
        ok = ~np.isnan(a) & ~np.isnan(g)
        assert ok.sum() > 50
        assert np.allclose(a[ok], g[ok], atol=1e-6)


def test_no_lookahead_and_entry_next_candle():
    df5, daily = _data()
    b = gfs15.bars15(df5)
    cut = b.index[len(b) // 2]
    full = gfs15.lines(b, daily)
    part = gfs15.lines(b[b.index <= cut], daily)          # later daily rows exist but must not matter
    n = len(part["d"])
    for k in ("d", "w", "m", "rsi", "ma"):
        assert np.allclose(full[k][:n], part[k], equal_nan=True)
    for ex in gfs15.EXITS:
        for t in gfs15.backtest(b, daily, gfs15.Gfs15Config(exit=ex), full):
            assert t["in"] == t["sig"] + 1 and full["sig"][t["sig"]]
            assert t["out"] > t["sig"]


def test_short_mirror_and_intraday_square_off():
    df5, daily = _data(seed=11)
    b = gfs15.bars15(df5)
    L = gfs15.lines(b, daily)
    o = b.open.to_numpy()
    for kw in (dict(exit="d60"), dict(exit="none", stop_pct=5, target_pct=12), dict(exit="x15", intraday=True),
               dict(exit="none", stop_pct=1, target_pct=2, intraday=True)):
        cfg = gfs15.Gfs15Config(side="short", daily_lo=35, daily_hi=55, monthly_min=50, weekly_min=50, **kw)
        Ls = gfs15.with_range(L, cfg)
        assert not (Ls["sig"] & ~Ls["dn"]).any()                       # short signals need the 15m cross down
        for t in gfs15.backtest(b, daily, cfg, L):
            assert np.isclose(t["ret"], -100 * (t["exit"] / o[t["in"]] - 1), atol=1e-2)
            if t["why"] == "stop" and cfg.stop_pct:
                assert t["exit"] >= o[t["in"]] * (1 + cfg.stop_pct / 100) - 0.01
            if cfg.intraday and t["why"] != "open":
                assert t["days"] == 0 and b.index[t["out"]].hour * 100 + b.index[t["out"]].minute <= 1515
