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


def test_signal_levels_stop_behind_the_15m_candle_target_2r_and_first_hit(monkeypatch):
    df = _frame(600)                                   # 8 full sessions: the last 15-min candle closes 15:30
    df.iloc[-15:, :4] = 100.0                          # the signal 15-min candle (14:15–14:30) sits at 100, low 99.8
    df.iloc[-15:-12, df.columns.get_loc("low")] = 99.8
    df.iloc[-12, :4] = [100.0, 100.2, 99.9, 100.1]     # entry candle 14:30: opens at 100
    df.iloc[-11, :4] = [100.1, 100.6, 100.0, 100.5]    # 14:35 reaches the target (100 + 2 × 0.25 = 100.5)
    real = srsi._lines

    def fake(close):
        r, m, up, dn = real(close)
        n = len(close)
        r, up, dn = np.full(n, 50.0), np.zeros(n, bool), np.zeros(n, bool)
        if n == len(df):
            r[-13], up[-13] = 35.0, True               # 5-min cross on the 14:25 candle (ends 14:30)
        else:
            r[-5], up[-5] = 36.0, True                 # 15-min cross on the 14:15 candle (ends 14:30; -1 is 15:15)
        return r, np.full(n, 40.0), up, dn

    monkeypatch.setattr(srsi, "_lines", fake)
    sig = srsi.status(df, now=df.index[-1] + pd.Timedelta(minutes=5))["signals"]
    assert len(sig) == 1
    s = sig[0]
    assert s["at"] == "14:30" and s["entry"] == 100.0
    assert s["stop"] == 99.75 and s["target"] == 100.5 and s["risk_pct"] == 0.25
    assert s["hit"] == "target" and s["hit_at"] == "14:40"


def test_htf_rsi_reads_weekly_and_monthly_trend():
    import numpy as np
    import pandas as pd
    from aitrader.srsi import htf_rsi
    idx = pd.bdate_range("2020-01-01", periods=900)
    wiggle = np.where(np.arange(900) % 2, 1.0, -0.6)        # a zig-zag that drifts up or down
    up = pd.DataFrame({"close": 100 + np.cumsum(wiggle)}, index=idx)
    down = pd.DataFrame({"close": 1000 - np.cumsum(wiggle)}, index=idx)
    w, m = htf_rsi(up)
    assert w > 50 and m > 50
    w, m = htf_rsi(down)
    assert w < 50 and m < 50
    assert htf_rsi(None) == (None, None) and htf_rsi(up.iloc[:100]) == (None, None)
