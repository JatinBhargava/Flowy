import numpy as np
import pandas as pd

from aitrader.rsi_div import run, strength, to_weekly


def test_to_weekly_ohlcv_and_partial_week():
    idx = pd.bdate_range("2026-11-02", "2026-11-30")                    # Mon 2 Nov … Mon 30 Nov
    df = pd.DataFrame({"open": np.arange(len(idx)) + 100.0, "high": np.arange(len(idx)) + 101.0,
                       "low": np.arange(len(idx)) + 99.0, "close": np.arange(len(idx)) + 100.5, "volume": 10.0}, index=idx)
    w, partial = to_weekly(df)
    assert partial and len(w) == 5 and w.index[-1] == pd.Timestamp("2026-11-30")
    first = df.loc["2026-11-02":"2026-11-06"]
    assert w.iloc[0].open == first.open.iloc[0] and w.iloc[0].close == first.close.iloc[-1] and w.iloc[0].volume == 50
    assert not to_weekly(df.loc[:"2026-11-27"])[1]                       # ends on a Friday: week complete


def _weekly_double_bottom():
    """Weekly candles (Fridays): a fall to low A, a short bounce, a slower drift to a similar low B ~6 weeks later
    (higher RSI), then a rise on big volume, so the 3–7 week, 5% double-bottom rule finds it."""
    closes = list(np.linspace(1000, 900, 30)) + [915, 935, 950, 935, 920, 908] + list(np.linspace(915, 1060, 14))
    c = np.array(closes, float)
    idx = pd.date_range("2018-01-05", periods=len(c), freq="W-FRI")
    vol = np.full(len(c), 1000.0)
    vol[37:] = 5000.0
    return pd.DataFrame({"open": c, "high": c + 4, "low": c - 4, "close": c, "volume": vol}, index=idx)


def _loose(monkeypatch):
    """The test lows have RSI ~45, above the real 40 limit: relax it for the test."""
    from dataclasses import replace
    import aitrader.rsi_div as rd
    orig = rd.config
    monkeypatch.setattr(rd, "config", lambda tf="weekly", pivot=5, right=0, both=True: replace(orig(tf, pivot, right, both), rsi_bottom_max=50))
    return rd


def test_weekly_double_bottom_divergence_signal_and_strength(monkeypatch):
    rd = _loose(monkeypatch)
    df = _weekly_double_bottom()
    w, partial = rd.to_weekly(df)
    assert len(w) == len(df) and not partial
    from aitrader.swing import backtest
    trades, sigs = backtest(w, rd.config("weekly", 3))
    assert sigs, "the test series has a double bottom with a higher RSI low"
    s = rd.strength(sigs[0])
    assert 0 <= s["score"] <= 100 and s["rsi_gain"] >= 3 and s["vol_ratio"] > 1 and len(s["parts"]) == 4
    out = rd.run(df, "weekly", 3)
    assert out["state"] in ("signal", "armed", "holding", "closed", "none")
    if out["state"] == "holding":                       # the rise is still under the +15% target: trade open
        assert abs(out["stop"] - out["entry"] * 0.97) < 0.02 and abs(out["t2"] - out["entry"] * 1.15) < 0.02
    assert rd.TIMEFRAMES == ("weekly", "daily") and rd.PIVOTS == (3, 4, 5, 6, 7) and rd.DAILY_PIVOTS == (3, 5, 7)


def test_detail_has_episodes_with_indices_into_the_candles(monkeypatch):
    rd = _loose(monkeypatch)
    d = rd.detail(_weekly_double_bottom(), "weekly", 3)
    n = len(d["dates"])
    assert len(d["c"]) == len(d["rsi"]) == n and d["episodes"]
    e = d["episodes"][0]
    assert 0 <= e["p1"]["i"] < e["p2"]["i"] < e["sig"] < n and e["p2"]["rsi"] > e["p1"]["rsi"]
    assert e["trade"]["in"] == e["sig"] + 1


def test_simulate_exits_stop_targets_and_time():
    from types import SimpleNamespace
    from aitrader.rsi_div import simulate
    idx = pd.date_range("2024-01-05", periods=40, freq="W-FRI")

    def bars(path):                                    # one candle per step: open = previous close
        c = np.array(path, float); o = np.r_[c[0], c[:-1]]
        return pd.DataFrame({"open": o, "high": np.maximum(o, c) * 1.001, "low": np.minimum(o, c) * 0.999, "close": c}, index=idx[:len(c)])
    sig = [SimpleNamespace(i=0)]
    up = bars([100] * 2 + [104, 108, 113, 117, 118])   # +12% then +15%: both targets
    t = simulate(up, sig)[0]
    assert t["reason"] == "target" and t["half"] and abs(t["ret"] - 13.5) < 0.6
    down = bars([100, 100, 99, 96, 95])                 # falls 3%: stopped
    t = simulate(down, sig)[0]
    assert t["reason"] == "stop" and abs(t["ret"] + 3) < 0.01 and not t["half"]
    flat = bars([100] * 20)                             # nothing happens: out at the 15th candle's close
    t = simulate(flat, sig)[0]
    assert t["reason"] == "time" and t["days"] == 15 and t["out"] == 15
    half = bars([100, 100, 104, 108, 113, 110, 105, 100, 96])   # +12% hit, then back down to the stop
    t = simulate(half, sig)[0]
    assert t["reason"] == "t1+stop" and t["half"] and 4 < t["ret"] < 5     # (+12% − 3%) / 2


def test_backtest_account_same_week_stop_and_compounding():
    from aitrader.rsi_div_backtest import account
    d = pd.DataFrame([
        {"in": "2020-01-03", "out": "2020-01-03", "ret": -3.25},   # stopped in its entry week
        {"in": "2020-01-10", "out": "2020-03-06", "ret": 13.25},
        {"in": "2020-01-10", "out": "2020-02-07", "ret": 13.25},
        {"in": "2020-01-10", "out": "2020-02-14", "ret": -3.25},
        {"in": "2020-01-10", "out": "2020-02-21", "ret": 5.0},     # 4th at once: no cash left, not taken
    ])
    a = account(d, 30000)
    assert a["taken"] == 4
    e1 = 30000 - 10000 * 0.0325                                     # after the first trade
    third = e1 / 3
    expect = e1 + third * (0.1325 + 0.1325 - 0.0325)
    assert abs(a["final"] - expect) < 2


def test_early_low2_confirmation_needs_fewer_weeks_after_the_low():
    from aitrader.rsi_div import config, variant_key
    from aitrader.swing import SwingDetector
    assert variant_key(5) == "5" and variant_key(5, 2) == "5r2" and variant_key(3, 5) == "3"
    lows = [30 - i for i in range(25)] + [7, 8, 9, 10, 11]          # the low (6) is at index 24 (RSI exists by then)
    found = {}
    for r in (0, 1):
        det = SwingDetector(config("weekly", 3, r))
        for i, lo in enumerate(lows):
            det.update(pd.Timestamp("2024-01-05").date(), lo + 1, lo + 2, lo, lo + 1, 100)
            if det.lows and r not in found:
                found[r] = i
    assert found[1] == 25 and found[0] == 27                        # confirmed 1 week vs 3 weeks after the low


def test_trailing_exit_style():
    from types import SimpleNamespace
    from aitrader.rsi_div import simulate
    idx = pd.date_range("2024-01-05", periods=40, freq="W-FRI")
    up = [100.0] * 12 + [100 + 4 * i for i in range(1, 15)] + [150, 140, 130, 120]     # long rise, then a fall
    c = np.array(up); o = np.r_[c[0], c[:-1]]
    b = pd.DataFrame({"open": o, "high": np.maximum(o, c) * 1.001, "low": np.minimum(o, c) * 0.999, "close": c}, index=idx[:len(c)])
    t = simulate(b, [SimpleNamespace(i=11)], style="trail")[0]
    assert t["reason"] == "trail" and t["t1"] is None and abs(t["stop"] - t["entry"] * 0.9) < 0.01
    assert t["ret"] > 25                                   # rode the rise, unlike the +15% cap of the fixed style
    f = simulate(b, [SimpleNamespace(i=11)], style="fixed")[0]
    assert f["reason"] == "target" and f["ret"] < 16


def test_daily_exits_scale_to_calendar():
    from types import SimpleNamespace
    from aitrader.rsi_div import simulate
    idx = pd.bdate_range("2024-01-01", periods=200)
    c = np.full(200, 100.0); o = c.copy()
    b = pd.DataFrame({"open": o, "high": c * 1.001, "low": c * 0.999, "close": c}, index=idx)
    t = simulate(b, [SimpleNamespace(i=0)], style="fixed", tf="daily")[0]
    assert t["reason"] == "time" and t["days"] == 75          # 15 weeks = 75 trading days
    t = simulate(b, [SimpleNamespace(i=0)], style="trail", tf="daily")[0]
    assert t["reason"] == "time" and t["days"] == 130         # flat price never closes below its 50-day average


def test_both_lows_must_be_oversold():
    from aitrader.swing import SwingDetector, SwingConfig, Pivot
    from aitrader.rsi_div import config
    assert config("weekly", 5).both_oversold
    det = SwingDetector(config("weekly", 5)); det._between_extreme = lambda *a: 105.0
    from datetime import date
    mk = lambda i, px, rsi: Pivot(i=i, day=date(2024, 1, 1), price=px, rsi=rsi)
    det.lows = [mk(10, 100, 30), mk(15, 99, 38)]
    assert det._check_setup("CE") is not None                 # 30 → 38: both ≤ 40
    det.lows = [mk(10, 100, 36), mk(15, 99, 45)]
    assert det._check_setup("CE") is None                     # latest low RSI 45 > 40


def test_oversold_choice_keys():
    from aitrader.rsi_div import variant_key, config
    assert variant_key(5) == "5" and variant_key(5, 0, False) == "5o" and variant_key(5, 2, False) == "5r2o"
    assert config("weekly", 5, 0, False).both_oversold is False


def test_sell_level_is_the_close_that_lands_on_the_average():
    from aitrader.rsi_div import sell_level
    idx = pd.date_range("2024-01-05", periods=12, freq="W-FRI")
    b = pd.DataFrame({"close": np.arange(100.0, 112.0)}, index=idx)
    s = sell_level(b, partial=True)                       # this week (the last candle) decides
    prev9 = b.close.iloc[-10:-1]
    assert s["sell_below"] == round(prev9.mean(), 2) and s["sell_for"] == "this week"
    x = s["sell_below"]                                   # closing exactly there lands on the 10-week average
    assert abs((prev9.sum() + x) / 10 - x) < 1e-6
    assert sell_level(b, partial=False)["sell_for"] == "next week"


def test_backtest_without_rebuild_never_runs(tmp_path, monkeypatch):
    import aitrader.rsi_div_backtest as bt
    monkeypatch.setattr(bt, "CACHE", tmp_path / "missing.json")
    monkeypatch.setattr(bt, "run", lambda *a, **k: (_ for _ in ()).throw(AssertionError("must not recalculate")))
    b = bt.Backtest(rebuild=False)
    assert b.get()["status"] == "off"
    (tmp_path / "saved.json").write_text('{"key": "old", "since": "2015-01-01"}')
    monkeypatch.setattr(bt, "CACHE", tmp_path / "saved.json")
    d = b.get()
    assert d["status"] == "ready" and d["since"] == "2015-01-01" and b.status == "idle"
