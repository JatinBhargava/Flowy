"""world: the global market status."""

import json
import threading
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from aitrader import world as W
from aitrader.config import IST

NY = ZoneInfo("America/New_York")
FII = [{"buyValue": "14085.27", "category": "DII", "date": "29-Dec-2026", "netValue": "-2094.09", "sellValue": "16179.36"},
       {"buyValue": "13,090.16", "category": "FII/FPI", "date": "29-Dec-2026", "netValue": "4731.02", "sellValue": "8359.14"}]
STATUS = {"giftnifty": {"LASTPRICE": 25502, "PERCHANGE": 0.49, "DAYCHANGE": 123.5, "EXPIRYDATE": "25-Jan-2027", "TIMESTMP": "30-Dec-2026 00:57"}}
IDX = {"timestamp": "29-Dec-2026 15:30", "data": [{"index": "NIFTY 50"}, {"index": "INDIA VIX", "last": 13.1, "percentChange": 1.17, "previousClose": 12.95, "yearLow": 8.72, "yearHigh": 28.91}]}
NOW = datetime(2026, 12, 30, 8, 0, tzinfo=IST)


def test_flows_keep_the_days_newest_first():
    old = [{"day": "2026-12-28", "fii": {"net": 1.0}, "dii": {"net": 2.0}}, {"day": "2026-12-29", "fii": {"net": 0.0}, "dii": {"net": 0.0}}]
    d = W.flows(FII, old)
    assert [x["day"] for x in d] == ["2026-12-29", "2026-12-28"]
    assert d[0]["fii"] == {"buy": 13090.16, "sell": 8359.14, "net": 4731.02} and d[0]["dii"]["net"] == -2094.09
    assert len(W.flows(FII, [{"day": f"2026-11-{i:02d}"} for i in range(1, 25)])) == W.KEEP


def test_a_day_with_only_one_of_them_is_not_shown():
    assert W.flows(FII[:1], []) == []


def test_india_keeps_what_failed(tmp_path):
    get = {"marketStatus": STATUS, "allIndices": IDX, "fiidiiTradeReact": FII}.__getitem__
    one = W.india({}, NOW, get, tmp_path / "f.json")
    assert one["gift"]["price"] == 25502 and one["gift"]["at"] == "2026-12-30 00:57" and one["gift"]["expiry"] == "2027-01-25"
    assert one["vix"]["price"] == 13.1 and one["vix"]["at"] == "2026-12-29 15:30" and one["flows"][0]["day"] == "2026-12-29"

    def down(path):
        raise OSError("403")
    assert W.india(one, NOW + timedelta(hours=1), down, tmp_path / "f.json") == one
    assert W.india({}, NOW, down, tmp_path / "f.json")["flows"] == one["flows"]           # after a restart: from the file


def test_nse_in_another_shape_shows_nothing():
    assert W.gift({}) is None and W.gift({"giftnifty": {"LASTPRICE": "-"}}) is None and W.vix({"data": []}) is None


def test_change_is_from_the_close_before_the_prices_own_day():
    daily = [(date(2026, 12, 25), 60245.0), (date(2026, 12, 28), 59947.0)]                # Yahoo has no row for the 29th yet
    assert W.previous(False, datetime(2026, 12, 29, 15, 45), daily, []) == 59947.0
    daily.append((date(2026, 12, 29), 60755.0))                                           # and once it has
    assert W.previous(False, datetime(2026, 12, 29, 15, 45), daily, []) == 59947.0
    assert W.previous(False, datetime(2026, 12, 25, 15, 45), daily, []) is None


def test_the_rupee_counts_from_the_last_hour_of_the_day_before():
    hours = [(date(2026, 12, 28), 93.45), (date(2026, 12, 28), 93.48), (date(2026, 12, 29), 93.71), (date(2026, 12, 29), 93.57)]
    assert W.previous(False, datetime(2026, 12, 29, 18, 38), hours, []) == 93.48


def test_a_future_counts_from_before_its_evening_session():
    h = lambda d, hh, c: (datetime(2026, 12, d, hh, tzinfo=NY), c)                        # noqa: E731
    hourly = [h(28, 15, 100.0), h(28, 16, 101.0), h(28, 18, 102.0), h(29, 10, 103.0), h(29, 16, 104.0), h(29, 18, 105.0), h(29, 21, 106.0)]
    assert W.previous(True, datetime(2026, 12, 29, 21, 30, tzinfo=NY), [], hourly) == 104.0     # 08:00 in India: overnight
    assert W.previous(True, datetime(2026, 12, 29, 10, 30, tzinfo=NY), [], hourly) == 101.0


def test_open_needs_the_hours_and_a_fresh_price():
    m = {"currentTradingPeriod": {"regular": {"start": NOW - timedelta(hours=1), "end": NOW + timedelta(hours=1)}}}
    assert W.is_open(m, NOW - timedelta(minutes=20), NOW)
    assert not W.is_open(m, NOW - timedelta(hours=15), NOW)                               # a holiday
    assert not W.is_open(m, NOW, NOW + timedelta(hours=1)) and not W.is_open({}, NOW, NOW)


Q = {"price": 1.0, "chg": 0.5, "pts": 0.1, "at": "x", "open": True}


def test_world_keeps_a_failed_market_closed():
    first = W.world([], NOW, lambda s, n: dict(Q), 0)
    assert [r["sym"] for r in first] == [s for s, _, _ in W.WORLD]

    def one_down(s, n):
        if s == "^HSI":
            raise OSError
        return {**Q, "price": 2.0}
    second = {r["sym"]: r for r in W.world(first, NOW, one_down, 0)}
    assert second["^HSI"]["price"] == 1.0 and not second["^HSI"]["open"] and second["^N225"]["price"] == 2.0


def test_yahoo_refusing_stops_the_round():
    first, asked = W.world([], NOW, lambda s, n: dict(Q), 0), []
    with pytest.raises(W.Refused) as e:
        W.world(first, NOW, lambda s, n: asked.append(s), 0)
    assert len(asked) == 4 and [r["sym"] for r in e.value.rows] == [s for s, _, _ in W.WORLD]


def run(monkeypatch, now, rounds=3, world=None):
    saved, calls = [], {"nse": 0, "yahoo": 0}

    class Stop(threading.Event):
        n = 0

        def wait(self, s=None):
            self.n += 1
            return self.n > rounds

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now

    def india(last, n):
        calls["nse"] += 1
        return {"vix": 1}

    def rows(last, n):
        calls["yahoo"] += 1
        if world:
            raise world
        return [1]
    monkeypatch.setattr(W, "datetime", Clock)
    monkeypatch.setattr(W, "india", india)
    monkeypatch.setattr(W, "world", rows)
    W.loop(type("SB", (), {"put": lambda self, k, v: saved.append((k, json.loads(json.dumps(v))))})(), Stop())
    return saved, calls


def test_loop_saves_once_a_turn_and_never_at_the_order_plan(monkeypatch):
    saved, calls = run(monkeypatch, NOW)
    assert calls == {"nse": 1, "yahoo": 1} and saved == [("/api/world", {"at": "2026-12-30 08:00", "india": {"vix": 1}, "world": [1]})]
    assert run(monkeypatch, datetime(2026, 12, 30, 9, 31, tzinfo=IST))[1] == {"nse": 0, "yahoo": 0}


def test_loop_goes_on_when_yahoo_refuses(monkeypatch):
    saved, _ = run(monkeypatch, NOW, world=W.Refused([2]))
    assert saved[0][1]["world"] == [2] and saved[0][1]["india"] == {"vix": 1}
