import numpy as np
import pandas as pd

from aitrader.scanner_server import SYM_RE
from aitrader.signal_board import ema_status, swing_status
from aitrader.swing import SwingConfig, backtest
from test_swing import _double_bottom_series

CFG = SwingConfig(pivot=3, rsi_bottom_max=50)


def test_swing_status_armed_signal_holding():
    df = _double_bottom_series()
    sig = backtest(df, CFG)[1][0]
    at = lambda i: swing_status(df.iloc[:i + 1], 3, CFG)        # the board's view after bar i closes
    s = at(sig.i)
    assert s["state"] == "signal" and s["rsi_ok"] and s["vol_ok"]
    assert s["stop"] < s["p2"][1] and s["p2"][2] > s["p1"][2]
    assert at(sig.i - 1)["state"] == "armed" and at(sig.i - 1)["left"] > 0
    h = at(sig.i + 2)
    assert h["state"] == "holding" and h["day"] == 2 and h["entry_day"] > sig.day.isoformat()


def _df(close):
    close = np.asarray(close, float)
    idx = pd.bdate_range("2024-01-01", periods=len(close))
    return pd.DataFrame({"open": close, "high": close + 1, "low": close - 1, "close": close, "volume": 1000.0}, index=idx)


def test_ema_status_buy_holding_exit():
    close = np.r_[np.linspace(120, 100, 40), np.linspace(100, 130, 30), np.linspace(130, 95, 30)]
    df = _df(close)
    states = [ema_status(df.iloc[:i + 1])["state"] for i in range(30, len(df))]
    assert "buy" in states and "holding" in states and "exit" in states
    b, x = states.index("buy"), states.index("exit")
    assert b < states.index("holding") < x                    # buy → hold → exit, in that order
    assert all(s in ("up", "down") for s in states[x + 1:])   # flat again after the exit
    e = ema_status(df.iloc[:30 + b + 1])
    assert e["bull"] and e["e9"] > e["e21"] and e["rsi"] > 50 and e["hist"]["n"] == 0


def test_simulator_route_only_accepts_symbols():
    assert SYM_RE.match("M&M") and SYM_RE.match("BAJAJ-AUTO")
    assert not SYM_RE.match("../.env") and not SYM_RE.match("a/b")


def test_golden_status_cross_hold_death():
    from aitrader.signal_board import golden_status
    close = np.r_[np.linspace(150, 100, 260), np.linspace(100, 160, 160), np.linspace(160, 90, 200)]
    df = _df(close)
    states = [golden_status(df.iloc[:i + 1])["state"] for i in range(240, len(df))]
    assert states.count("golden") == 1 and states.count("death") == 1
    g, d = states.index("golden"), states.index("death")
    assert g < states.index("holding") < d and all(s == "below" for s in states[d + 1:])
    s = golden_status(df.iloc[:240 + g + 1])
    assert s["sma50"] > s["sma200"] and s["cross"][0] == "up" and s["cross"][1] == 0
    assert golden_status(df.iloc[:150]) is None                 # under 220 bars: not enough for a 200-day average


def test_rsi_ma_rule_buys_above_ma_and_40_sells_below_ma_and_60():
    from aitrader.rsi_ma import RsiMaConfig, backtest
    from aitrader.signal_board import rsi_ma_status
    rng = np.random.default_rng(3)
    close = 100 * np.exp(np.cumsum(rng.normal(0, 0.015, 600)))
    df = _df(close)
    r = backtest(df, RsiMaConfig())
    rsi, ma = r["rsi"], r["ma"]
    assert r["trades"]
    for t in r["trades"]:
        i = t["sig"]
        assert rsi[i] > ma[i] and rsi[i] > 40 and not (rsi[i - 1] > ma[i - 1] and rsi[i - 1] > 40)   # fresh buy
        assert t["in"] == i + 1
        if t["reason"] != "open":
            j = t["out"] - 1                                    # the close that triggered the sale
            assert rsi[j] < ma[j] and rsi[j] < 60
    lv = backtest(df, RsiMaConfig(mode="levels"))
    for t in lv["trades"]:
        assert lv["rsi"][t["sig"]] > 40 >= lv["rsi"][t["sig"] - 1]
    s = rsi_ma_status(df)
    assert s["state"] in ("buy", "sell", "holding", "flat") and s["hist"]["n"] == sum(t["reason"] != "open" for t in r["trades"])


def test_fix_scale_only_flags_adjusted_prices(tmp_path, monkeypatch):
    import aitrader.signal_board as sb
    import aitrader.scanner as sc
    monkeypatch.setattr(sb, "STOCKS", tmp_path)
    monkeypatch.setattr(sb, "FIXES", tmp_path / "_fixes.json")
    idx = pd.bdate_range("2026-11-20", periods=6)
    for s, px in (("SPLIT", 900.0), ("OK", 1000.0)):
        pd.DataFrame({"open": px, "high": px, "low": px, "close": px, "volume": 1.0}, index=idx).to_csv(tmp_path / f"{s}.csv")
    t = pd.DatetimeIndex([idx[-1] + pd.Timedelta(hours=15, minutes=25)]).tz_localize("Asia/Kolkata")
    live = {"SPLIT": pd.DataFrame({"close": [1800.0]}, index=t), "OK": pd.DataFrame({"close": [1020.0]}, index=t)}
    monkeypatch.setattr(sc, "fetch_intraday", lambda syms, n, period=None, source="yahoo": live)
    assert sb.fix_scale(["SPLIT", "OK"]) == {"SPLIT": 2.0}          # flagged; a 2% (dividend) gap is not
    assert pd.read_csv(tmp_path / "SPLIT.csv")["close"].iloc[-1] == 900.0   # the adjusted file is left as it is


def test_align_splits_puts_old_candles_on_the_adjusted_basis():
    from datetime import date
    from aitrader.scanner import align_splits
    t = pd.DatetimeIndex(["2026-11-27 15:25", "2026-11-30 09:15", "2026-11-30 09:20"]).tz_localize("Asia/Kolkata")
    x = pd.DataFrame({"open": [1810.0, 950, 952], "high": [1815.0, 955, 953], "low": [1800.0, 945, 949],
                      "close": [1813.9, 950, 951], "volume": [1000.0, 4000, 3000]}, index=t)
    daily = pd.DataFrame({"close": [906.95]}, index=pd.to_datetime(["2026-11-27"]))
    y = align_splits({"TECHM": x}, {"TECHM": daily}, date(2026, 11, 30))["TECHM"]
    assert abs(y["close"].iloc[0] - 906.95) < 0.01 and y["volume"].iloc[0] == 2000      # ×0.5 price, ×2 volume
    assert y["close"].iloc[1] == 950                                                   # today's candles untouched


def test_beta_1y_vs_nifty(monkeypatch):
    import aitrader.signal_board as sb
    rng = np.random.default_rng(2)
    idx = pd.bdate_range("2025-01-01", periods=300)
    m = pd.Series(rng.normal(0, 0.01, 300), index=idx)
    monkeypatch.setattr(sb, "_NIFTY_RET", m)
    c = 100 * np.exp(np.cumsum(2 * m.values + rng.normal(0, 0.002, 300)))      # moves ~2× NIFTY
    b = sb.beta_1y(pd.DataFrame({"close": c}, index=idx))
    assert 1.8 < b < 2.2
    assert sb.beta_1y(pd.DataFrame({"close": c[:50]}, index=idx[:50])) is None    # too little history


def test_top_picks_ranks_fresh_signals():
    from aitrader.signal_board import top_picks
    base = {"close": 100.0, "atr": 2.0, "name": "", "gfs": {"m": 65, "w": 65}}
    rows = [{**base, "sym": "A", "ema": {"state": "buy"}},
            {**base, "sym": "B", "ema": {"state": "buy"}, "golden": {"state": "golden"}},
            {**base, "sym": "C", "ema": {"state": "exit"}, "gfs": {"m": 30, "w": 30}},
            {**base, "sym": "D"}]
    t = top_picks({"rows": rows, "asof": "2026-12-01"})
    assert [p["sym"] for p in t["buy"]] == ["B", "A"] and t["buy"][0]["stop"] == 96.0 and t["buy"][0]["target"] == 108.0
    assert [p["sym"] for p in t["sell"]] == ["C"] and t["sell"][0]["stop"] == 104.0 and t["sell"][0]["trend"] == "down"
