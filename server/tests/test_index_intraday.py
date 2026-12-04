import numpy as np
import pandas as pd

from aitrader.index_intraday import gfs15_row, orb_row


def _five_min(days=25, drift=0.0, seed=1):
    rng = np.random.default_rng(seed)
    idx = []
    for d in pd.bdate_range("2026-11-02", periods=days):
        idx += list(pd.date_range(d + pd.Timedelta(hours=9, minutes=15), periods=75, freq="5min"))
    idx = pd.DatetimeIndex(idx)
    c = 25000 + np.cumsum(rng.normal(drift, 8, len(idx)))
    return pd.DataFrame({"open": c, "high": c + 6, "low": c - 6, "close": c, "volume": 0.0}, index=idx)


def _daily(n=400, seed=2):
    rng = np.random.default_rng(seed)
    c = 20000 + np.cumsum(rng.normal(5, 80, n))
    idx = pd.bdate_range(end="2026-12-04", periods=n)
    return pd.DataFrame({"open": c, "high": c + 100, "low": c - 100, "close": c, "volume": 0.0}, index=idx)


def test_orb_row_uses_the_scanner_plan_on_the_last_session():
    df5 = _five_min()
    r = orb_row("NIFTY 50", df5, _daily(), now=pd.Timestamp("2026-12-05 18:00"))
    day = df5[df5.index.normalize() == df5.index[-1].normalize()]
    rng = day.iloc[:3]                                            # first 15 minutes
    assert r["is_index"] and r["rvol"] is None and r["qty"] == 0
    assert r["or_high"] == round(float(rng["high"].max()), 2) and r["or_low"] == round(float(rng["low"].min()), 2)
    assert r["side"] in ("LONG", "SHORT") and r["state"] in ("wait", "active", "target", "stopped", "closed", "late", "skip", "forming")
    assert len(r["candles"]) == 75 and r["or_done"]


def test_orb_row_marks_the_range_as_forming_early_in_the_day():
    df5 = _five_min()
    last_day = df5.index[-1].normalize()
    early = df5[df5.index < last_day + pd.Timedelta(hours=9, minutes=25)]
    r = orb_row("NIFTY 50", early, _daily(), now=last_day + pd.Timedelta(hours=9, minutes=25))
    assert not r["or_done"] and r["state"] == "forming"


def test_gfs15_row_has_the_live_board_shape():
    r = gfs15_row("NIFTY BANK", _five_min(), _daily(), now=pd.Timestamp("2026-12-05 18:00"))
    assert r is not None and r["is_index"] and r["sym"] == "NIFTY BANK"
    assert {"m", "w", "d", "rsi", "ma", "state", "spark", "spark_setup"} <= set(r)
    assert len(r["spark"][0]) == 50
