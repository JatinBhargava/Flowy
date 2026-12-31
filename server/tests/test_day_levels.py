"""The day's map (aitrader/day_levels.py): the lines, how likely they are reached, what became of them, and nothing from later."""
import json
from datetime import datetime

import numpy as np
import pandas as pd
import pytest

from aitrader import day_levels as D
from aitrader.config import IST


def candles(days=30, start="2026-11-20", name=0):
    out = []
    for n, d in enumerate(pd.bdate_range(start, periods=days)):
        for i, t in enumerate(pd.date_range(f"{d.date()} 09:15", f"{d.date()} 15:25", freq="5min")):
            c = 25000 + 10 * n + 80 * np.sin(i / 12) + name
            out.append((t, c - 2, c + 5, c - 5, c))
    return pd.DataFrame(out, columns=["t", "open", "high", "low", "close"]).set_index("t")


def test_the_pivot_and_cpr():
    d = pd.DataFrame({"open": 100.0, "high": 110.0, "low": 90.0, "close": 106.0}, index=pd.bdate_range("2026-12-01", periods=21))
    v = dict(D.lines(d, 100))
    assert v["pivot"] == 102 and v["R1"] == 114 and v["S1"] == 94 and v["R2"] == 122 and v["S2"] == 82 and (v["CPR bottom"], v["CPR top"]) == (100, 104)
    z = D.zones([("a", 100.0), ("b", 101.0), ("c", 103.0)], 20)
    assert [x["why"] for x in z] == [["a", "b"], ["c"]] and z[0]["price"] == 100.5
    assert D.zones([("R1", 101.0), ("round number", 100.0), ("round number", 200.0)], 20) == [{"price": 101.0, "why": ["R1"]}, {"price": 200.0, "why": ["round number"]}]


def test_touch():
    up = lambda h, l: D.touch(100, np.array(h, float), np.array(l, float), 110, 5)  # noqa: E731
    assert up([105], [99]) == (None, None) and up([111], [104]) == ("testing", 0)             # the touching candle's own low proves nothing
    assert up([111, 112], [104, 105]) == ("held", 0) and up([105, 116], [99, 104]) == ("broke", 1) and up([111, 116], [109, 104]) == ("broke", 0)
    assert D.touch(100, np.array([101.0, 96]), np.array([89.0, 88]), 90, 5) == ("held", 0)


def test_reach_falls_with_the_distance():
    for k in ("close", "open"):
        for w in ("up", "down"):
            assert len(D.REACH[k][w]) == 21 and D.reach(k, w, 0.2) > D.reach(k, w, 0.5) > D.reach(k, w, 1.2) and D.reach(k, w, 9) <= 3


def test_after_the_close_the_next_days_map_and_during_it_the_days_own():
    df = candles(40, "2026-11-06")
    last = df.index[-1].normalize()                                                             # 31 Dec 2026, a Thursday
    data = {"NIFTY 50": df, "NIFTY BANK": candles(40, "2026-11-06", 37000)}
    eve = D.board(data, {}, datetime(2026, 12, 31, 16, 0, tzinfo=IST), holidays={"2027-01-01"})
    r = eve["rows"][0]
    assert r["day"] == "2027-01-04" and r["last_day"] == "2026-12-31" and r["from"] == "close" and "now" not in r and len(r["past"]) == 10 and r["past"][0]["day"] == "2026-12-31"
    noon = D.board(data, {}, datetime(2026, 12, 31, 12, 0, tzinfo=IST))["rows"][0]
    assert noon["day"] == "2026-12-31" and noon["last_day"] == "2026-12-30" and noon["from"] == "open" and noon["now"]["at"] == "12:00" and noon["past"][0]["day"] == "2026-12-30"
    assert any(z.get("state") for z in noon["zones"]) and [z["price"] for z in noon["zones"]] == sorted((z["price"] for z in noon["zones"]), reverse=True)
    cut = {k: v[v.index < last + pd.Timedelta(hours=12)] for k, v in data.items()}              # no candle from later is read
    assert D.board(cut, {}, datetime(2026, 12, 31, 12, 0, tzinfo=IST))["rows"][0] == noon
    morning = D.board(data, {}, datetime(2027, 1, 4, 8, 30, tzinfo=IST), holidays={"2027-01-01"})["rows"][0]
    assert morning["day"] == "2027-01-04" and morning["zones"] == r["zones"]
    json.dumps(eve, allow_nan=False)


def test_the_official_close_wins_and_older_days_fill_in():
    df = candles(5)
    d = D.daily(df, pd.DataFrame({"open": 1, "high": 2, "low": 0, "close": 1}, index=pd.bdate_range("2026-10-01", periods=40)), {"2026-11-26": [25100.0, 24950.0, 25130.0]})
    assert d.loc["2026-11-26", "close"] == 25130 and d.loc["2026-11-26", "high"] == 25130 and d.index.is_monotonic_increasing and d.index.is_unique
    assert D.board({"NIFTY 50": df}, {}, datetime(2026, 11, 26, 16, 0, tzinfo=IST))["ok"] is False


def test_the_score():
    d = pd.DataFrame({"open": 100.0, "high": 110.0, "low": 90.0, "close": 100.0}, index=pd.bdate_range("2026-12-01", periods=21))
    day = pd.DataFrame({"open": [100.0, 118], "high": [101.0, 130], "low": [99.0, 117], "close": [100.0, 129]}, index=pd.to_datetime(["2026-12-30 09:15", "2026-12-30 09:20"]))
    s = D.score(d, 100, day)
    assert s["up"] is False and s["down"] is True and s["broke"] >= 1 and s["used"] == pytest.approx(155)
    assert s["map"] == [81.2, 90, 100, 110, 118.4] and s["prev"] == [90, 110] and (s["low"], s["high"], s["close"], s["chg"]) == (99, 130, 129, 29)       # the levels as they stood before the open
    assert len(s["met"]) >= s["held"] + s["broke"] and {x[1] for x in s["met"]} <= {"held", "broke"} and ["R1", "broke"] in s["met"]
    e = D.score(d, 100, day, pd.Series({"open": 100.0, "high": 131.0, "low": 80.0, "close": 131.0}))                           # the day's official candle wins
    assert (e["low"], e["high"], e["close"], e["down"]) == (80, 131, 131, False)


def test_fibonacci_counts_from_the_end_of_the_last_days_move():
    t = pd.date_range("2026-12-30 09:15", periods=3, freq="5min")
    fell = pd.DataFrame({"open": 0.0, "high": [200.0, 160, 120], "low": [180.0, 130, 100], "close": 0.0}, index=t)
    rose = pd.DataFrame({"open": 0.0, "high": [120.0, 160, 200], "low": [100.0, 130, 180], "close": 0.0}, index=t)
    assert D.fib(fell, 200, 100) == ("fell", [123.6, 138.2, 150, 161.8, 178.6]) and D.fib(rose, 200, 100) == ("rose", [176.4, 161.8, 150, 138.2, 121.4])


def test_the_board_carries_fibonacci_apart_from_the_lines():
    data = {"NIFTY 50": candles(40, "2026-11-06")}
    eve = D.board(data, {}, datetime(2026, 12, 31, 16, 0, tzinfo=IST))["rows"][0]
    noon = D.board(data, {}, datetime(2026, 12, 31, 12, 0, tzinfo=IST))["rows"][0]
    day = lambda n: data["NIFTY 50"][data["NIFTY 50"].index.normalize() == pd.Timestamp(n)]  # noqa: E731
    assert eve["fib"]["high"] == round(day("2026-12-31")["high"].max(), 2) and noon["fib"]["high"] == round(day("2026-12-30")["high"].max(), 2)   # the day before, never the running one
    assert not any("state" in z for z in eve["fib"]["levels"]) and [z["pct"] for z in noon["fib"]["levels"]] == list(D.FIB)
    assert [x[0] for x in eve["past"][0]["fib"]["levels"]] == [z["price"] for z in noon["fib"]["levels"]]                      # a finished day keeps the levels it had
    assert not any("fib" in w for z in noon["zones"] for w in z["why"])
