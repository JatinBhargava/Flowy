import json
from datetime import date, datetime

import numpy as np
import pandas as pd

from aitrader import index_ema as E, index_long as L, index_options as O, index_rsi as X, push


def _days(n=420, seed=2, end="2026-12-23"):
    """5-minute candles of ``n`` sessions up to ``end``."""
    rng = np.random.default_rng(seed)
    t = pd.DatetimeIndex([x for d in pd.bdate_range(end=end, periods=n) for x in pd.date_range(f"{d:%Y-%m-%d} 09:15", periods=75, freq="5min")])
    c = 25000 + np.cumsum(rng.normal(0, 14, len(t)))
    return pd.DataFrame({"open": c, "high": c + 5, "low": c - 5, "close": c}, index=t)


def _daily(d):
    y = d.resample("1D").agg({"open": "first", "high": "max", "low": "min", "close": "last"}).dropna()
    return y


def _setup(tmp_path, monkeypatch, d):
    monkeypatch.setattr(L, "KEPT", tmp_path / "4h.json")
    monkeypatch.setattr(L, "_failed", {})
    held = d[d.index >= d.index[-1].normalize() - pd.Timedelta(days=29)]
    calls = []

    def seed(name, upto):
        calls.append(name)
        return X.bars(d[d.index < upto], 240)[0]
    return {"NIFTY 50": held, "NIFTY BANK": held}, seed, calls


def test_the_long_candles_are_those_of_the_whole_history_and_are_fetched_once(tmp_path, monkeypatch):
    d = _days()
    data, seed, calls = _setup(tmp_path, monkeypatch, d)
    now = datetime(2026, 12, 23, 15, 31)
    for _ in range(2):
        got = L.history(data, now, seed, lambda n: _daily(d))
        for tf in X.SWING:
            whole = X.bars(d, tf)[0][L.COLS]
            pd.testing.assert_frame_equal(got["NIFTY 50"][tf], whole.loc[got["NIFTY 50"][tf].index], check_freq=False, atol=0.01)
            assert got["NIFTY 50"][tf].index[-1] == whole.index[-1] and got["NIFTY 50"][tf].index.is_unique
    assert calls == ["NIFTY 50", "NIFTY BANK"]
    four = got["NIFTY 50"][240]
    assert {f"{t:%H:%M}" for t in four.index} == {"09:15", "13:15"}
    assert {f"{t:%H:%M}" for t in X.ends(four.index, 240)} == {"13:15", "15:30"}
    assert {f"{t:%H:%M}" for t in X.ends(got["NIFTY 50"][1440].index, 1440)} == {"15:30"}


def test_a_day_the_source_has_wrong_or_lacks_comes_from_the_five_minute_candles():
    d = _days(40)
    y, days = _daily(d), sorted(set(d.index.normalize()))
    y.loc[days[-3], "close"] *= 1.02
    y.loc[days[-4], "close"] += 10                                       # the official close: a little off is right
    y = y.drop(days[-2])
    y.loc[days[-1], "close"] = 1.0                                       # today's is not over there: never used
    got = L.one_day(d, y, days[-1].date())["close"]
    own = _daily(d)["close"]
    assert got.iloc[-3] == own[days[-3]] and got.iloc[-2] == own[days[-2]] and got.iloc[-1] == own[days[-1]]
    assert got.iloc[-4] == own[days[-4]] + 10


def test_a_source_that_fails_leaves_out_only_its_timeframe_and_waits(tmp_path, monkeypatch):
    d = _days(60)
    data, _, _ = _setup(tmp_path, monkeypatch, d)
    n = []

    def broken(*a):
        n.append(1)
        raise RuntimeError("down")
    for _ in range(3):
        assert set(L.history(data, datetime(2026, 12, 23, 15, 31), broken, lambda _: _daily(d))["NIFTY 50"]) == {1440}
    assert len(n) == 2                                                   # once for each index, not at every board


def _boards(tmp_path, monkeypatch, now, seed=2):
    d = _days(seed=seed)
    data, fetch, _ = _setup(tmp_path, monkeypatch, d)
    long = L.history(data, now, fetch, lambda n: _daily(d))
    return X.board(data, now, None, long), E.board(data, now, None, long)


def test_both_boards_have_all_five_and_count_finished_candles_only(tmp_path, monkeypatch):
    for out in _boards(tmp_path, monkeypatch, datetime(2026, 12, 23, 13, 20)):
        json.dumps(out)
        for r in out["rows"]:
            assert list(r["tf"]) == ["5", "15", "30", "240", "1440"] and set(r["odds"]) == set(r["test"]) == set(r["tf"])
            assert (r["tf"]["240"]["day"], r["tf"]["240"]["at"]) == ("2026-12-23", "13:15")
            assert (r["tf"]["1440"]["day"], r["tf"]["1440"]["at"]) == ("2026-12-22", "15:30")


def test_swing_levels_are_followed_over_days_until_one_is_reached():
    t = pd.DatetimeIndex([f"2026-12-{d:02d} 09:15" for d in range(1, 21)])
    c = np.full(20, 100.0)
    b = pd.DataFrame({"open": c, "high": c + 1, "low": c - 1, "close": c}, index=t)
    b.loc[t[2], "low"] = 98.0
    p = X.swing_plan(b, 12, "buy")                                       # the last 10 candles only: 99, not 98
    assert (p["sl"], p["target"], p["hit"], p["best"]) == (99.0, 102.0, "sl", 100.0) and p["hit_day"] == "2026-12-14"
    assert X.swing_plan(b, 11, "buy")["sl"] == 98.0
    b2 = b.copy()
    b2.iloc[13:, b2.columns.get_loc("low")] = 99.5
    b2.loc[t[18], "high"] = 103.0
    p = X.swing_plan(b2, 12, "buy")
    assert (p["hit"], p["hit_day"], p["exit"], p["best"]) == ("target", "2026-12-19", 102.0, 102.0)
    open_ = X.swing_plan(b2.iloc[:15], 12, "buy")
    assert open_["hit"] is None and open_["best"] == 101.0
    assert X.swing_plan(b2.iloc[:15], 12, "buy", (98.5, 100.0))["hit"] == "sl"   # today, on a candle not finished
    b2.loc[t[18], "low"] = 98.0
    assert X.swing_plan(b2, 12, "buy")["hit"] == "sl"                    # both in one candle: the SL


def test_a_swing_signal_may_wait_overnight(tmp_path, monkeypatch):
    seen = set()
    for s in range(2, 8):
        _, out = _boards(tmp_path / str(s), monkeypatch, datetime(2026, 12, 23, 15, 31), s)
        for r in out["rows"][:1]:
            for tf in ("240", "1440"):
                for g in r["tf"][tf]["signals"]:
                    assert g["state_day"] >= g["day"]
                    seen.add((g["state"], g["state_day"] > g["day"]))
    assert ("confirmed", False) in seen and ("confirmed", True) in seen


def test_a_swing_signal_names_an_option_that_lasts():
    rows = [["NIFTY", e, 25000.0, "CE", f"N{e}", 65] for e in ("2026-12-29", "2027-01-05", "2027-01-12", "2027-01-27", "2027-02-23")]
    day = date(2026, 12, 28)
    at = lambda tf: O.pick("NIFTY 50", "buy", 25010, day, rows, O.HOLD.get(tf, 0))["expiry"]  # noqa: E731
    assert (at("5"), at("240"), at("1440")) == ("2026-12-29", "2027-01-12", "2027-01-27")
    assert O.pick("NIFTY 50", "buy", 25010, day, rows[:2], 30)["expiry"] == "2027-01-05"


def test_a_daily_signal_confirmed_today_is_told_with_its_dates():
    s = {"side": "buy", "at": "15:30", "day": "2026-12-22", "state": "confirmed", "state_at": "15:30", "state_day": "2026-12-23", "price": 25000.0, "sl": 24800.0, "target": 25400.0}
    board, who = {"rows": [{"name": "NIFTY 50", "tf": {"1440": {"signals": [s]}}}]}, {"ema": ["1440"]}
    x, = push.ema_new(board, who, datetime(2026, 12, 23, 15, 32))
    title, text = push.ema_text(x, "en")
    assert title == "NIFTY 50 · Buy signal · EMA + RSI · 1 day" and "22 Dec" in text and "Confirmed on the 23 Dec candle" in text
    assert push.ema_new(board, who, datetime(2026, 12, 24, 15, 32)) == []
    assert push._candle("13:15", "240", "2026-12-23") == "23 Dec 09:15–13:15" and push.frame_name("240", "en") == "4 hr"


def test_the_daily_candles_are_groww_s_once_a_day_and_yahoos_only_when_it_fails(monkeypatch):
    monkeypatch.setattr(L, "_failed", {})
    monkeypatch.setattr(L, "_days", {})
    asked = []

    def groww(name, today):
        asked.append(today)
        if len(asked) == 1:
            raise RuntimeError("down")
        return "groww"
    get = lambda day: L.daily_candles("NIFTY 50", day, groww, lambda n: "yahoo")  # noqa: E731
    a, b = date(2026, 12, 28), date(2026, 12, 29)
    assert [get(a), get(a)] == ["yahoo", "yahoo"] and len(asked) == 1    # not asked again at once
    L._failed.clear()
    assert [get(a), get(a), get(b)] == ["groww"] * 3 and asked == [a, a, b]
