import numpy as np
import pandas as pd

from aitrader import ema_rsi, ema_scan


def _closes(n=900, seed=4):
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2026-11-20 09:15", periods=n, freq="5min")
    return pd.Series(100 * np.cumprod(1 + rng.normal(0, 0.002, n)), index=idx)


def test_signal_needs_both_crosses_and_rsi_above_50():
    c = _closes()
    L = ema_scan.indicators(c, "sma9")
    cond, sig = ema_scan.signal(L, "long", window=3)
    i = np.flatnonzero(sig)
    assert len(i) > 5
    assert (L["fast"][i] > L["slow"][i]).all() and (L["rsi"][i] > L["ma"][i]).all() and (L["rsi"][i] > 50).all()
    # same rule as strategy A of the backtest with the scanner's EMA 9/21 (RSI 14 vs its 9-SMA, within 3 candles)
    b = pd.DataFrame({"open": c, "high": c, "low": c, "close": c, "volume": 1.0})
    cfg = ema_rsi.EmaRsiConfig(strategy="A", fast=ema_scan.FAST, slow=ema_scan.SLOW)
    a = ema_rsi.signals(ema_rsi.lines(b, cfg), cfg)
    assert (a[200:] == sig[200:]).mean() > 0.995                 # RSI seeding differs only in the warm-up


def test_last_prices_become_the_forming_candle():
    sc = ema_scan.EmaScanner(market=None)
    c = _closes(60)                                                            # one session, 09:15–14:10
    df = pd.DataFrame({"open": c, "high": c + 1, "low": c - 1, "close": c})
    t_data = c.index[-1] + pd.Timedelta(minutes=2)
    nxt = c.index[-1] + pd.Timedelta(minutes=5)
    sc.ticks["X"] = {c.index[-1]: [t_data + pd.Timedelta(seconds=30), 111.0, 150.0, 50.0, 111.0],
                     nxt: [nxt + pd.Timedelta(seconds=20), 112.0, 113.0, 111.5, 112.0],
                     c.index[-3]: [c.index[-3], 1.0, 1.0, 1.0, 1.0]}           # an old snapshot never overrides a downloaded candle
    out = sc.bars("X", df, t_data)
    assert out.close.iloc[-1] == 112.0 and out.close.iloc[-2] == 111.0 and out.index[-1] == nxt
    assert out.open.iloc[-2] == c.iloc[-1] and out.high.iloc[-2] == 150.0 and out.low.iloc[-2] == 50.0   # merged with the downloaded candle
    assert out.close.iloc[-4] == c.iloc[-3]


def test_plan_entry_stop_target():
    idx = pd.date_range("2026-12-03 10:00", periods=10, freq="5min")
    b = pd.DataFrame({"open": [100, 99, 98, 99, 100, 101, 102, 103, 104, 105.0], "high": [101, 100, 99, 100, 101, 102, 103, 104, 105, 106.0],
                      "low": [99, 98, 97, 98, 99, 100, 101, 102, 103, 104.0], "close": [99, 98, 99, 100, 101, 102, 103, 104, 105, 105.5]}, index=idx)
    p = ema_scan.plan(b, 5, 6, "long", 103.0, False, 5)
    assert p["entry"] == 102 and p["stop"] == 97 and p["target"] == 112 and p["status"] == "open"   # swing low of candles 1–5
    p = ema_scan.plan(b, 5, 5, "long", 102.0, True, 5)
    assert p["status"] == "wait" and p["entry"] == 102.0 and "10:30" in p["when"]
    assert ema_scan.plan(b, 5, 9, "long", 105.5, False, 5)["status"] == "open"
    assert ema_scan.plan(b, 5, 9, "long", 108.0, False, 5)["status"] == "late"
    s = ema_scan.plan(b, 2, 9, "short", 105.5, False, 5)                     # short at the 10:15 open 99, stop = high 101
    assert s["stop"] == 101 and s["target"] == 95 and s["status"] == "stopped"
    assert ema_scan.plan(b, 5, 6, "short", 103.0, False, 5)["status"] == "skip"  # opened at / above the swing-high stop


def test_rules_and_settings():
    c = _closes()
    L = ema_scan.indicators(c, "sma9")
    x_cond, x_sig = ema_scan.signal(L, "long", 3, rule="X")
    a_cond, a_sig = ema_scan.signal(L, "long", 3, rule="A")
    b_cond, b_sig = ema_scan.signal(L, "long", 3, rule="B", close=c.to_numpy(), vol_ok=np.ones(len(c), bool))
    assert x_sig.sum() > a_sig.sum() >= b_sig.sum() > 0                          # B: A's RSI 50 + close and volume
    assert not (a_cond & ~x_cond).any() and not (b_cond & ~a_cond).any()        # each rule is a stricter version of the last
    assert (L["rsi"][np.flatnonzero(b_sig)] > 50).all()
    assert (c.to_numpy()[np.flatnonzero(b_sig)] > np.maximum(L["fast"], L["slow"])[np.flatnonzero(b_sig)]).all()
    st = ema_scan.setup_from({"tf": "60", "rule": "B", "mkt": "1", "minrisk": "1.5", "age": "99", "side": "bad"})
    assert st.swing and st.rr == 0 and st.rule == "B" and st.market and st.min_risk == 1.5 and st.max_age == 30 and st.side == "long"


def test_swing_plan_has_no_target():
    idx = pd.date_range("2026-12-01 09:15", periods=8, freq="60min")
    b = pd.DataFrame({"open": [100, 99, 98, 99, 100, 101, 102, 103.0], "high": [101, 100, 99, 100, 101, 102, 103, 120.0],
                      "low": [99, 98, 97, 98, 99, 100, 101, 102.0], "close": [99, 98, 99, 100, 101, 102, 103, 104.0]}, index=idx)
    p = ema_scan.plan(b, 5, 7, "long", 104.0, False, 60, rr=0.0)
    assert p["target"] is None and p["stop"] == 97 and p["status"] == "open" and "overnight" in p["exit_rule"].lower()


def test_daily_uptrend_uses_closes_before_today():
    from datetime import date
    idx = pd.date_range("2026-09-01", periods=80, freq="B")
    up = pd.DataFrame({"close": np.linspace(100, 180, 80)}, index=idx)
    down = pd.DataFrame({"close": np.linspace(180, 100, 80)}, index=idx)
    today = idx[-1].date()                                             # today's own (unfinished) row is ignored
    spike = up.copy()
    spike.iloc[-1] = 1.0
    out = ema_scan.daily_uptrend({"UP": spike, "DN": down, "NEW": up.iloc[:10]}, 50, today=today)
    assert out == {"UP": True, "DN": False}
