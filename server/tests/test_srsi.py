import numpy as np
import pandas as pd

from aitrader import srsi


def _frame(n=600):
    idx = []
    day = pd.Timestamp("2026-11-20")
    while len(idx) < n:
        idx += list(pd.date_range(day + pd.Timedelta(hours=9, minutes=15), day + pd.Timedelta(hours=15, minutes=25), freq="5min"))
        day += pd.Timedelta(days=1)
    idx = pd.DatetimeIndex(idx[:n])
    c = 100 + np.cumsum(np.random.default_rng(1).normal(0, 0.3, n))
    return pd.DataFrame({"open": c, "high": c + 0.2, "low": c - 0.2, "close": c, "volume": 1000.0}, index=idx)


def test_status_shape_and_no_lookahead():
    df = _frame()
    now = df.index[-1] + pd.Timedelta(minutes=5)
    r = srsi.status(df, now=now)
    assert r is not None and {"rsi5", "ma5", "rsi15", "ma15", "signals", "pending", "zone", "spark"} <= set(r)
    # a candle still forming (ends after now) is ignored
    r2 = srsi.status(df, now=df.index[-1])
    assert r2["time"] == df.index[-1].strftime("%H:%M")


def test_signal_needs_5m_then_15m_in_band(monkeypatch):
    df = _frame()
    real = srsi._lines

    def fake(close):
        r, m, up, dn = real(close)
        n = len(close)
        r, up, dn = np.full(n, 50.0), np.zeros(n, bool), np.zeros(n, bool)
        if n == len(df):                     # 5-minute: one band cross up at the second-to-last 15-minute block
            r[-5], up[-5] = 35.0, True
        else:                                # 15-minute: band cross up on the last candle
            r[-1], up[-1] = 36.0, True
        return r, np.full(n, 40.0), up, dn

    monkeypatch.setattr(srsi, "_lines", fake)
    now = df.index[-1] + pd.Timedelta(minutes=5)
    sig = srsi.status(df, now=now)["signals"]
    assert len(sig) == 1 and sig[0]["side"] == "buy" and sig[0]["w"] == 60      # 5m cross before the 15m candle: 1-hour reading
