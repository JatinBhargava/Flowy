import numpy as np
import pandas as pd

from aitrader import ema_rsi as E


def _five(days: int = 120, seed: int = 5) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    dates = pd.bdate_range("2024-01-01", periods=days)
    idx = (dates.to_numpy()[:, None] + (np.arange(555, 555 + 75 * 5, 5) * 60_000_000_000).astype("timedelta64[ns]")).ravel()
    close = 100 * np.cumprod(1 + rng.normal(0, 0.002, len(idx)))
    opn = np.r_[100.0, close[:-1]]
    wig = np.abs(rng.normal(0, 0.001, len(idx)))
    return pd.DataFrame({"open": opn, "high": np.maximum(opn, close) * (1 + wig), "low": np.minimum(opn, close) * (1 - wig),
                         "close": close, "volume": rng.integers(500, 1500, len(idx)).astype(float)}, index=pd.DatetimeIndex(idx))


def test_hour_candles_start_at_0915():
    b = E.bars(_five(3), 60)
    hhmm = sorted(set(b.index.hour * 100 + b.index.minute))
    assert hhmm == [915, 1015, 1115, 1215, 1315, 1415, 1515]


def test_signals_have_no_lookahead_and_follow_the_rules():
    b = E.bars(_five(), 15)
    full = E.lines(b)
    cut = len(b) // 2
    part = E.lines(b.iloc[:cut])
    for st in E.STRATEGIES:
        for side in ("long", "short"):
            cfg = E.EmaRsiConfig(strategy=st, side=side)
            s_full, s_part = E.signals(full, cfg), E.signals(part, cfg)
            assert (s_full[:cut] == s_part).all()
            assert s_full.sum() > 5
            i = np.flatnonzero(s_full)
            up = side == "long"
            assert ((full["fast"][i] > full["slow"][i]) == up).all()
            if st in "AB":
                lvl = 55 if st == "B" else 50
                assert ((full["rsi"][i] > lvl) if up else (full["rsi"][i] < 100 - lvl)).all()
                assert ((full["rsi"][i] > full["sig"][i]) == up).all()
                ex = full["e_up" if up else "e_dn"]
                assert all(ex[max(0, k - 2):k + 1].any() for k in i)                 # the EMA cross within the last 3 candles


def test_trades_enter_next_open_and_respect_stop_target_and_square_off():
    b = E.bars(_five(seed=9), 5)
    L = E.lines(b)
    o, hhmm = b.open.to_numpy(), b.index.hour * 100 + b.index.minute
    n = 0
    for side in ("long", "short"):
        for rr in (0.0, 2.0):
            cfg = E.EmaRsiConfig(tf=5, strategy="A", side=side, rr=rr)
            s = cfg.sgn
            for t in E.backtest(b, cfg, L):
                n += 1
                assert t["in"] == t["sig"] + 1 and t["entry"] == round(o[t["in"]], 2)
                assert hhmm[t["sig"]] < 1500
                assert np.isclose(t["ret"], 100 * s * (t["exit"] / o[t["in"]] - 1), atol=1e-2)
                assert s * (t["entry"] - t["stop"]) > 0                            # the stop is on the losing side
                if t["why"] == "stop":
                    assert s * (t["exit"] - t["stop"]) <= 0.01
                if t["why"] == "target":
                    tgt = t["entry"] + s * rr * abs(t["entry"] - t["stop"])
                    assert s * (t["exit"] - tgt) >= -0.05             # entry and stop are rounded to 0.01
                if t["why"] != "open":
                    assert t["days"] == 0 and hhmm[t["out"]] <= 1515
    assert n > 50
