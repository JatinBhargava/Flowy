import json

import numpy as np

from aitrader import picks
from aitrader.picks import long_list, rsi_lows, save_day, swing_list, today_list, track_record


def _wave(lows, tail):
    """An RSI-like series dipping to each value in ``lows`` (with bumps between), then ``tail``."""
    out = []
    for lo in lows:
        out += [lo + 15, lo + 8, lo + 3, lo, lo + 4, lo + 10]
    return out + tail


def test_rsi_lows_rising_needs_higher_lows_and_a_rise():
    s = _wave([30, 38, 45], [52, 55])
    r = rsi_lows(s, lookback=60)
    assert r["lows"] == [30.0, 38.0, 45.0] and r["higher"] and r["rising"]


def test_rsi_lows_not_rising_when_lows_fall_or_last_bar_falls():
    assert not rsi_lows(_wave([45, 38, 30], [40, 44]), lookback=60)["rising"]      # lower lows
    assert not rsi_lows(_wave([30, 38, 45], [60, 55]), lookback=60)["rising"]      # down on the latest bar
    assert not rsi_lows(_wave([30, 38, 45], [46.0, 46.5]), lookback=60)["rising"]  # not 3 points above the last low


def test_rsi_lows_ignores_nan_and_short_series():
    assert rsi_lows([np.nan, 50.0]) is None
    assert rsi_lows([float("nan")] * 5 + _wave([30, 38, 45], [52, 55]), lookback=60)["rising"]


def _row(sym, **kw):
    base = {"sym": sym, "name": sym, "close": 100.0, "atr": 2.0, "gfs": {"m": 50, "w": 50, "d": 50}, "golden": {}, "rsidiv": {}}
    base.update(kw)
    return base


def test_swing_list_ranks_gfs_setup_above_screen(monkeypatch):
    rising = np.array(_wave([30, 38, 45], [62, 63]), float)
    monkeypatch.setattr(picks, "_rsi_series", lambda sym: (rising, rising))
    board = {"rows": [
        _row("SCREEN", gfs={"m": 55, "w": 40, "d": 63}),
        _row("GFS", gfs={"m": 70, "w": 65, "d": 40, "long": {"swing": {"state": "entry"}}}),
        _row("NOTHING"),
        _row("STALE", stale=True, gfs={"m": 70, "w": 65, "d": 40, "long": {"swing": {"state": "entry"}}}),
    ]}
    out = swing_list(board, [{"sym": "GFS", "state": "buy"}])
    assert [p["sym"] for p in out] == ["GFS", "SCREEN"]
    assert out[0]["evidence"] == "thin" and out[1]["evidence"] == "screen"
    assert out[0]["score"] > out[1]["score"]
    assert out[0]["plan"]["stop"] == 96.0 and out[0]["plan"]["target"] == 108.0


def test_long_list_rewards_up_trend_and_marks_down_trend(monkeypatch):
    monkeypatch.setattr(picks, "_rsi_series", lambda sym: None)
    pull = {"m": 65, "w": 40, "d": 50}                                   # weekly pull-back in a monthly up-trend
    board = {"rows": [
        _row("UP", gfs=pull, golden={"vs200": 8.0, "state": "holding"}),
        _row("DOWN", gfs=pull, golden={"vs200": -5.0, "state": "below"}),
        _row("DIV", rsidiv={"w5ot": {"state": "signal"}}),               # RSI-Divergence removed (18 Dec 2026): no pick
    ]}
    out = long_list(board)
    assert [p["sym"] for p in out] == ["UP", "DOWN"]
    assert out[0]["score"] == 2.5 and out[1]["score"] == 0.5


def test_today_list_marks_actionable_plans():
    scan = {"picks": [
        {"symbol": "A", "price": 10, "rvol": 6, "atr_pct": 3, "state": "wait", "side": "LONG", "entry": 10.5, "stop": 10, "target": 11.5},
        {"symbol": "B", "price": 20, "rvol": 7, "atr_pct": 3, "state": "stopped", "side": "LONG", "entry": 21, "stop": 20, "target": 23},
    ]}
    out = today_list(scan)
    assert [p["sym"] for p in out] == ["A", "B"]
    assert out[0]["actionable"] and not out[1]["actionable"]
    assert out[0]["score"] > out[1]["score"] and out[0]["evidence"] == "edge"
    assert today_list(None) == [] and today_list({"picks": []}) == []


def test_save_and_track_record(tmp_path, monkeypatch):
    import pandas as pd
    monkeypatch.setattr(picks, "PICKS", tmp_path)
    save_day("2026-12-01", {"asof": "2026-12-01", "swing": [{"sym": "A", "close": 100.0, "score": 2}], "long": []})
    save_day("2026-12-01", {"today": [{"sym": "B", "plan": {"state": "target", "status": "hit"}}]})   # merges
    assert set(json.loads((tmp_path / "2026-12-01.json").read_text())) >= {"swing", "today", "asof"}
    board = {"asof": "2026-12-03", "rows": [{"sym": "A", "close": 110.0}]}
    nifty = pd.Series([100.0, 102.0], index=pd.to_datetime(["2026-12-01", "2026-12-03"]))
    rec = track_record(board, nifty)
    r = rec["rows"][0]
    assert r["ret"] == 10.0 and r["nifty"] == 2.0 and r["vs_nifty"] == 8.0
    assert rec["summary"]["swing"]["won"] == 100 and rec["summary"]["today"]["targets"] == 1


def _index_df(trend=1.0, n=600):
    import pandas as pd
    idx = pd.bdate_range("2024-01-01", periods=n)
    base = 100 + trend * np.arange(n) * 0.2 + 3 * np.sin(np.arange(n) / 7)
    return pd.DataFrame({"open": base, "high": base + 1, "low": base - 1, "close": base, "volume": 0}, index=idx)


def test_index_view_reads_trend_and_rsi():
    up = picks.index_view("UP", "^UP", "sector", df=_index_df(1.0))
    down = picks.index_view("DOWN", "^DOWN", "sector", df=_index_df(-1.0))
    assert up["trend"] == "up" and up["vs200"] > 0 and up["golden"]
    assert down["trend"] == "down" and down["vs200"] < 0 and not down["golden"]
    assert set(up["rsi"]) == {"m", "w", "d"} and 0 <= up["rsi"]["d"] <= 100


def test_backdrop_nudges_by_sector_and_market():
    market = {"nifty": {"trend": "down", "vs200": -4.0},
              "by": {"NIFTY IT": {"trend": "up", "vs200": 6.0}, "NIFTY BANK": {"trend": "down", "vs200": -3.0}}}
    it = picks._backdrop({"industry": "Information Technology", "name": "Infosys"}, market)
    bank = picks._backdrop({"industry": "Financial Services", "name": "Some Bank Ltd."}, market)
    assert [h["points"] for h in it] == [0.25, -0.5]
    assert [h["points"] for h in bank] == [-0.25, -0.5]
    assert all(h["evidence"] is None for h in it + bank)                         # nudges never carry an evidence badge
    assert picks._backdrop({"industry": "Textiles"}, None) == []


def test_today_list_first_3_are_the_rule_and_the_rest_are_extras():
    from aitrader.picks import ORB_PAYLOAD, TODAY_RULE, today_list
    assert TODAY_RULE == 3 and ORB_PAYLOAD["sides"] == "mixed" and ORB_PAYLOAD["top"] == 6
    picks = [{"symbol": s, "side": side, "rvol": rv, "atr_pct": 3, "price": 100, "state": "wait"}
             for s, side, rv in [("A", "SHORT", 9), ("B", "LONG", 8), ("C", "SHORT", 7), ("D", "LONG", 6), ("E", "LONG", 5.5)]]
    out = today_list({"picks": picks})
    assert [p["sym"] for p in out] == ["A", "B", "C", "D", "E"]              # buys and sells together, loudest first
    assert [p["plan"]["side"] for p in out[:3]] == ["SHORT", "LONG", "SHORT"]
    assert [p["extra"] for p in out] == [False, False, False, True, True]
    assert out[0]["actionable"] and not out[3]["actionable"]
    assert out[3]["score"] < out[2]["score"]
