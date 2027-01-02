"""The Levels chart's volume by price and open interest by strike (aitrader/index_chart.py)."""
from datetime import date, datetime

import pandas as pd
import pytest

from aitrader import index_chart as X
from aitrader.config import IST


def df(rows, day="2027-01-04"):
    i = pd.DatetimeIndex([pd.Timestamp(f"{day} {t}") for t, *_ in rows])
    return pd.DataFrame([r[1:] for r in rows], columns=["open", "high", "low", "close", "volume"], index=i).astype(float)


def test_volume_lands_at_the_indexs_price():
    fut = df([("09:15", 125, 130, 110, 125, 200), ("09:16", 125, 125, 125, 125, 50), ("15:45", 999, 999, 999, 999, 999)])
    idx = df([("09:15", 25, 30, 10, 25, 0), ("09:16", 25, 25, 25, 25, 0)])          # the future stands 100 above
    got = X.by_price(fut, idx, 10)
    assert got == {1: (100, 50), 2: (150, 75), 3: (0, 0)}                                            # 10-20 and 20-30 share the first; the second is all at 25
    assert X.by_price(pd.DataFrame(columns=fut.columns), idx, 10) == {}             # Groww's answer for a day it does not have
    assert X.by_price(fut, idx[:0], 10) == {}                                       # no index candles: no price to put it at


def test_which_part_rose():
    f = df([("09:15", 10, 10, 10, 10, 1), ("09:16", 10, 12, 10, 12, 1), ("09:17", 12, 12, 11, 11, 1), ("09:18", 12, 12, 12, 12, 1), ("09:19", 11, 11, 11, 11, 1)])
    assert X.rose(f).tolist() == [0.5, 1, 0, 1, 0]                                  # the last two did not move: with their step from the one before


def test_profile_value_area():
    p = X.profile([{10: (65, 0), 11: (650, 325)}, {}, {12: (325, 65), 14: (65, 65)}], 10, 65)
    assert p == {"low": 100, "step": 10, "vol": [1, 10, 5, 0, 1], "up": [0, 5, 1, 0, 1], "poc": 115, "area": [110, 130], "days": 2}
    assert X.profile([{}, {}], 10, 65) is None


@pytest.mark.parametrize("px,oi,read", [(110, 110, "long"), (90, 110, "short"), (110, 90, "cover"), (90, 90, "unwind"), (100.5, 150, "flat"), (150, 101, "flat")])
def test_buildup(px, oi, read):
    assert X.buildup(px, 100, oi, 100)["read"] == read


def test_strikes_round_the_index():
    leg = lambda s: {"trading_symbol": s, "ltp": 110, "open_interest": 129.3}  # noqa: E731
    chain = {"underlying_ltp": 25275, "strikes": {str(k): {"CE": leg(f"C{k}"), "PE": leg(f"P{k}")} for k in range(24900, 25700, 50)}}
    got = X.strikes(chain, lambda s: None if s == "P25300" else (100, 100))
    assert [r["strike"] for r in got] == [25500, 25450, 25400, 25350, 25300, 25250, 25200, 25150, 25100, 25050]      # 5 above 25,275, 5 below
    assert "put" not in got[4] and got[4]["call"] == {"px": 110, "chg": 10.0, "oi": 129, "oi_chg": 29.3, "read": "long"}
    assert got[0]["call"]["read"] == got[0]["put"]["read"] == "both"                # both dearer: volatility, not buyers of either
    assert [X.strikes(chain, lambda s: (100 if s[0] == "C" else 120, 100))[0][k]["read"] for k in ("call", "put")] == ["long", "short"]
    assert X.strikes({}, lambda s: None) == []
    assert X.buildup(0, 100, 5, 5) is None                                          # never traded


C = {"NIFTY": {"sym": "s", "token": "1", "gsym": "NSE-NIFTY-25Jan27-FUT", "expiry": "2027-01-25", "lot": 65}}


def test_each_day_from_its_own_contract():
    m = X.Maker(date(2027, 1, 4), C, {"NIFTY": ["2026-12-22", "2026-12-29", "2027-01-05", "2027-01-25"]})
    assert m.future("NIFTY", date(2026, 12, 28)) == "NSE-NIFTY-29Dec26-FUT"
    assert m.future("NIFTY", date(2026, 12, 29)) == m.future("NIFTY", date(2027, 1, 4)) == "NSE-NIFTY-25Jan27-FUT"      # its last day: the next one


def test_finished_days_are_asked_once_and_a_missing_one_is_told(monkeypatch):
    asked = []
    m = X.Maker(date(2027, 1, 4), C)
    monkeypatch.setattr(m, "one_day", lambda g, u, t, fut: asked.append(t) or ({} if t.day == 31 else {2500: (650, 325)}))
    days = [date(2026, 12, 30), date(2026, 12, 31), date(2027, 1, 1), date(2027, 1, 4)]
    r = m.row(None, "NIFTY", days, None)
    assert r["profile"]["5"]["days"] == 3 and r["asked"] == {"1": 1, "5": 4} and r["profile"]["1"]["vol"] == [10]
    m.row(None, "NIFTY", days, None)
    assert asked == [*days, days[-1]]                                               # only the running day again


def test_one_index_failing_leaves_the_other(monkeypatch):
    from aitrader import index_options
    monkeypatch.setattr(index_options, "contracts", lambda d: [])
    m = X.Maker(date(2027, 1, 4), {**C, "BANKNIFTY": {**C["NIFTY"], "lot": 30}})
    monkeypatch.setattr(m, "one_day", lambda g, u, t, fut: {2500: (650, 325)} if u == "NIFTY" else 1 / 0)
    out = X.make(None, m, {u: [date(2027, 1, 4)] for u in m.c}, datetime(2027, 1, 4, 10, 0, tzinfo=IST))
    assert out["ok"] and [r["name"] for r in out["rows"]] == ["NIFTY 50"]


@pytest.mark.parametrize("now,saves", [(datetime(2027, 1, 2, 20, 0), 1), (datetime(2027, 1, 4, 10, 1), 2)])
def test_the_loop_saves_once_a_candle_and_once_at_rest(monkeypatch, now, saves):
    """A Saturday evening: once. In the market: again with the next candle, not before."""
    import threading
    from datetime import timedelta

    from aitrader import index_delta, scanner
    clock, put, stop = [now.replace(tzinfo=IST)], [], threading.Event()

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock[0]

    ticks = []

    def wait(s):
        ticks.append(s)
        clock[0] += timedelta(seconds=60 if len(ticks) > 1 else 0)
        return len(ticks) > 6
    monkeypatch.setattr(stop, "wait", wait)
    monkeypatch.setattr(X, "datetime", Clock)
    monkeypatch.setattr(scanner, "_groww", lambda: None)
    monkeypatch.setattr(index_delta, "contracts", lambda d: C)
    monkeypatch.setattr(X, "past_expiries", lambda g, d: {})
    monkeypatch.setattr(X, "make", lambda g, m, s, n: {"ok": True})
    X.loop(type("SB", (), {"put": lambda self, k, v: put.append(k)})(), type("I", (), {"get": lambda self: {}})(), stop)
    assert put == [X.KEY] * saves
