"""outlook: Claude's view of the next session."""

import json
import threading
from datetime import date, datetime

import pytest

from aitrader import outlook as O
from aitrader import world as W
from aitrader.config import IST

NOW = datetime(2026, 12, 29, 20, 0, tzinfo=IST)
D30 = date(2026, 12, 30)
IDX = {"timestamp": "29-Dec-2026 15:40", "data": [{"index": "NIFTY 50", "high": 25400, "low": 25140, "last": 25275},
                                                   {"index": "NIFTY BANK", "high": 63500, "low": 62540, "last": 62850}]}


def leg(k, c, p):
    return {"CE": {"strikePrice": k, "openInterest": c}, "PE": {"strikePrice": k, "openInterest": p}}


def chain(spot, gap):
    mid = round(spot / gap) * gap
    return {"records": {"underlyingValue": spot, "data": [leg(mid + i * gap, 1000 + 500 * (i == 5) + 200 * (i == 3), 900 + 700 * (i == -4) + 100 * (i == -2)) for i in range(-10, 11)]}}


def get(path):
    if path.startswith("option-chain-contract-info"):
        return {"expiryDates": ["29-Dec-2026", "30-Dec-2026", "05-Jan-2027"]}
    if path.startswith("option-chain-v3"):
        assert path.endswith("05-Jan-2027")                            # not one that ends on the day itself
        return chain(62850, 100) if "BANKNIFTY" in path else chain(25275, 50)
    return {"allIndices": IDX, "holiday-master?type=trading": {"FO": [{"tradingDate": "26-Jan-2027"}]}}[path]


def bars(symbol):
    c = 63000.0 if symbol == "^NSEBANK" else 25300.0
    return [[f"2026-12-{d:02d}", c * 1.01, c * .985, c] for d in range(1, 29)]     # Yahoo has no 29th yet


def nums():
    day, sess = O.session(IDX, NOW)
    return O.numbers(D30, NOW, {day: sess}, get, bars)


def test_a_running_session_is_not_a_finished_one():
    assert O.session(IDX, NOW)[0] == "2026-12-29"
    assert O.session({**IDX, "timestamp": "29-Dec-2026 11:00"}, NOW.replace(hour=11)) == ("", {})


def test_next_day_skips_weekends_and_holidays():
    assert O.next_day(date(2026, 12, 31), set()) == date(2027, 1, 1) and O.next_day(date(2027, 1, 1), set()) == date(2027, 1, 4)
    assert O.next_day(date(2027, 1, 25), {"2027-01-26"}) == date(2027, 1, 27)


def test_numbers_use_nse_for_the_day_yahoo_lacks_and_an_expiry_after_the_day():
    n = nums()
    assert n["NIFTY"]["day"] == "2026-12-29" and n["NIFTY"]["close"] == 25275 and n["NIFTY"]["expiry"] == "2027-01-05"
    assert n["NIFTY"]["walls"]["call"][0] == [25550.0, 1500] and n["NIFTY"]["walls"]["put"][0][0] == 25100.0


def test_no_view_on_old_prices():
    with pytest.raises(ValueError):
        O.numbers(D30, NOW, {}, get, lambda s: bars(s)[:5])


def test_levels_are_nearest_first_and_close_ones_are_one():
    lv = O.levels([["d", 101.0, 97.0, 100.0]] * 20, {"call": [[101.05, 5]], "put": [[95.0, 5]]})
    assert [x["price"] for x in lv["resistance"]] == sorted(x["price"] for x in lv["resistance"])
    first = next(x for x in lv["resistance"] if "20-day high" in x["why"])
    assert "most open calls" in first["why"] and all(x["price"] < 100 for x in lv["support"])
    assert [x["id"] for x in lv["support"]] == [f"S{i}" for i in range(1, len(lv["support"]) + 1)]


def test_the_strikes_and_a_target_with_room():
    z = lambda i, p: {"id": i, "price": p, "why": ["x"]}                                      # noqa: E731
    lv = {"support": [z("S1", 25141.8), z("S2", 25110), z("S3", 25000)], "resistance": [z("R1", 25429)]}
    p = O.strike_plan(lv, "S1", "R1", [25100, 25150, 25400, 25450])
    assert p["up"] == {"kind": "CE", "level": 25429, "why": ["x"], "strike": 25450, "target": None}
    assert p["down"]["strike"] == 25150 and p["down"]["target"] == 25000


def test_claude_can_only_name_a_given_level():
    n = nums()
    s = O.schema(n)["properties"]["NIFTY"]["properties"]
    assert s["support"]["enum"] == [x["id"] for x in n["NIFTY"]["levels"]["support"]] and s["lean"]["enum"] == ["up", "down", "sideways"]


GOT = {"summary": "s", "risk": "r", "reasons": [{"text": "t", "side": "up", "refs": [1, 1, 99]}],
       **{k: {"lean": "up", "confidence": "low", "support": "S1", "resistance": "R1"} for k in O.INDEX}}


def test_build_drops_headlines_that_do_not_exist():
    v = O.build(D30, NOW, nums(), GOT, [{"title": "A", "url": "u"}])
    assert v["reasons"][0]["refs"] == [{"title": "A", "url": "u"}] and v["idx"]["BANKNIFTY"]["up"]["kind"] == "CE"


def test_score_and_tally():
    v = O.build(D30, NOW, nums(), GOT, [])
    st = {"views": [v], "sessions": {}}
    assert O.note_session(st, "2026-12-30", {"NIFTY": [25900, 25260, 25275 * 1.01], "BANKNIFTY": [62900, 62000, 62850]})
    s = v["score"]
    assert s["NIFTY"]["was"] == "up" and s["NIFTY"]["right"] and not s["NIFTY"]["resistance"]
    assert s["BANKNIFTY"]["was"] == "sideways" and not s["BANKNIFTY"]["right"] and not s["BANKNIFTY"]["support"]
    assert O.page(st)["tally"] == {"n": 2, "right": 1, "sideways": 1}
    assert not O.note_session(st, "2026-12-30", st["sessions"]["2026-12-30"])


def test_when_it_is_due():
    st = {"views": []}
    assert O.due(NOW, st, set(), set()) == D30
    assert O.due(NOW, st, {(NOW.date(), "evening")}, set()) is None and O.due(NOW, st, set(), {"2026-12-29"}) is None
    m = datetime(2026, 12, 30, 8, 50, tzinfo=IST)
    made = {"views": [{"day": "2026-12-30", "at": "2026-12-29 19:46"}]}
    assert O.due(m, made, set(), set()) == D30                                                 # again, with the night's news
    assert O.due(m, {"views": [{"day": "2026-12-30", "at": "2026-12-30 08:49"}]}, set(), set()) is None
    assert O.due(m.replace(hour=9, minute=20), st, set(), set()) is None


def test_a_failure_after_the_paid_call_is_not_asked_again(monkeypatch, tmp_path):
    calls, saved = [], []

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return NOW

    class Stop(threading.Event):
        n = 0

        def wait(self, s=None):
            self.n += 1
            return self.n > 4
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    monkeypatch.setattr(O, "datetime", Clock)
    monkeypatch.setattr(O, "FILE", tmp_path / "o.json")
    monkeypatch.setattr(O, "load", lambda: {"views": [], "sessions": {}})
    monkeypatch.setattr(O, "save", lambda st: None)
    ticks = iter(range(1000, 100000, 1000))
    monkeypatch.setattr(O._time, "time", lambda: next(ticks))
    monkeypatch.setattr(W, "_nse", get)

    def make(target, now, st, glob, asking):
        asking()
        calls.append(target)
        raise KeyError("a reply in another shape")
    monkeypatch.setattr(O, "make", make)
    O.loop(type("SB", (), {"put": lambda self, k, v: saved.append(json.dumps(v))})(), Stop())
    assert calls == [D30]
