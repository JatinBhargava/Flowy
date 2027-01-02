"""Demand and supply zones (aitrader/supply_demand.py): found where price paused and left, and what became of them, with nothing from later."""
import json

import numpy as np
import pandas as pd

from aitrader import supply_demand as S

T = pd.DatetimeIndex([t for d in pd.bdate_range("2026-12-01", periods=6) for t in pd.date_range(f"{d.date()} 09:15", f"{d.date()} 15:25", freq="5min")])


def market(after):
    """Three days of 15-minute candles 20 points high, a quiet pause at 100-104, then ``after``: a close for each later 15 minutes."""
    rows = [(110.0, 90.0, 100.0)] * 75 * 3 + [(104.0, 100.0, 102.0)] * 3
    for c in after:
        rows += [(c + 1, c - 1, c)] * 3
    a = np.array(rows)
    return pd.DataFrame({"open": a[:, 2], "high": a[:, 0], "low": a[:, 1], "close": a[:, 2]}, index=T[:len(a)])


def run(after):
    df = market(after)
    return S.board(df, df.index[-1] + pd.Timedelta(minutes=5))


def test_a_pause_and_a_fast_rise_make_a_fresh_demand_zone():
    z = run([150, 160])
    assert [(x["kind"], x["low"], x["high"], x["back"]) for x in z] == [("demand", 100, 104, 0)] and "last" not in z[0] and "broke" not in z[0]
    assert run([120, 125]) == []                                                                # left too slowly
    json.dumps(z, allow_nan=False)


def test_a_fast_fall_makes_a_supply_zone():
    assert [(x["kind"], x["low"], x["high"]) for x in run([50, 45])] == [("supply", 100, 104)]


def test_a_return_is_counted_and_a_close_beyond_breaks_it():
    back = next(x for x in run([150, 103, 130]) if x["kind"] == "demand")                       # the fall from 150 makes a supply zone of its own
    assert back["back"] == 1 and back["last"] == back["formed"]
    broke = [x for x in run([150, 95]) if "broke" in x]
    assert [(x["kind"], x["low"]) for x in broke] == [("demand", 100)]


def test_an_unfinished_candle_makes_no_zone():
    df = market([150])
    cut = df.iloc[:-1]
    assert S.board(cut, cut.index[-1] + pd.Timedelta(minutes=5)) == [] and len(S.board(df, df.index[-1] + pd.Timedelta(minutes=5))) == 1


def test_the_chart_has_the_running_candle_and_the_zone_says_where_it_starts():
    df = market([150, 160])
    c = S.chart(df)
    assert len(c) == 75 + 3 and c[75] == ["2026-12-04 09:15", 102, 104, 100, 102] and c[-1] == ["2026-12-04 09:45", 160, 161, 159, 160]
    assert S.board(df, df.index[-1] + pd.Timedelta(minutes=5))[0]["from"] == "2026-12-04 09:15"
    assert len(S.chart(df.iloc[:-2])) == len(c)                                                 # the last one still running


def test_no_candles():
    assert S.chart(market([]).iloc[:0]) == []
    assert S.board(market([]).iloc[:0], pd.Timestamp("2026-12-01")) == []
