from datetime import datetime

import pytest

from aitrader import orb_alerts as A
from aitrader import push as P
from tests.test_push import phone, user  # noqa: F401

DAY = "2026-12-24"
F = {"range": "09:30", "volume": 2, "sides": "mixed", "max_stop": 0, "trend": False}


def at(t):
    return datetime.fromisoformat(f"{DAY}T{t}:00")


def bar(t, h=101.0, lo=99.0):
    return {"t": t, "o": 100.0, "h": h, "l": lo, "c": 100.0}


FIRST = [bar("09:15"), bar("09:20"), bar("09:25")]


def dear(sym):
    """A stock 100 rupees higher: a fall keeps it above the page's least price of 100."""
    c = [{**b, **{k: b[k] + 100 for k in "ohlc"}} for b in FIRST]
    return {**stock(sym), "candles": c, "price": 200.0}


def stock(sym="AAA", more=(), **kw):
    return {"symbol": sym, "or_done": True, "candles": FIRST + list(more), "atr_rs": 3.0, "atr_pct": 3.0, "rvol": 3.0,
            "rv": [["09:15", 3.0]], "ema_state": "bull", "price": 100.0, **kw}


def scan(*p):
    return {"info": {"day": DAY}, "picks": list(p)}


@pytest.fixture(autouse=True)
def clean_memory(monkeypatch):
    monkeypatch.setattr(A, "_mem", {"day": None, "stocks": {}})


def test_a_break_in_the_live_prices_is_sent_once(phone):
    users, sent = phone
    users.append(user(orb=F))
    A.note(scan(stock(), dear("BBB")))
    assert A.check({"AAA": [100, 101, 99], "BBB": [200, 201, 199]}, at("10:00")) == 0
    assert A.check({"AAA": [101.2, 101.2, 99]}, at("10:01")) == 1
    assert sent == [("AAA · Buy breakout", "Entry 101.05 · Stop loss 99.00 · T1 102.06 · 10:01", "breakouts", "/orb")]
    assert A.check({"AAA": [101.3, 101.3, 99]}, at("10:05")) == 0
    assert A.check({"BBB": [198.5, 201, 198.5]}, at("10:06")) == 1 and sent[1][0] == "BBB · Sell breakout"
    A.note(scan(stock(more=[bar("10:00", h=101.4)])))                   # the next scan has the same break
    assert A.check({"AAA": [101.3, 101.4, 99]}, at("10:16")) == 0


def test_what_was_out_when_it_was_turned_on_is_not_news(phone):
    users, sent = phone
    A.note(scan(stock(more=[bar("09:55", h=101.5)])))
    users.append(user(orb=F))
    assert A.check({"AAA": [101.2, 101.5, 99]}, at("10:00")) == 0 and A.check({"AAA": [101.2, 101.5, 99]}, at("10:02")) == 0


def test_too_late_to_enter_and_old_breaks(phone):
    users, sent = phone
    users.append(user(orb=F))
    A.check({}, at("09:40"))
    A.note(scan(stock("FAR"), stock("OLD", more=[bar("09:35", h=101.5)]), stock("BACK")))
    assert A.check({"FAR": [102.5, 102.5, 99], "OLD": [101.2, 101.5, 99], "BACK": [98.0, 101.5, 98.0]}, at("10:10")) == 0


@pytest.mark.parametrize("f, kw, n", [
    ({}, {}, 1), ({"volume": 5}, {}, 0), ({"volume": 5}, {"rvol": 6.0, "rv": [["09:15", 6.0]]}, 1),
    ({"volume": 5}, {"rvol": 6.0, "rv": [["09:15", 6.0]], "atr_pct": 2.0}, 0), ({}, {"atr_pct": 7.0}, 0), ({"volume": 0}, {"rvol": 0.5, "atr_pct": 9.0}, 1),
    ({"sides": "short"}, {}, 0), ({"sides": "long"}, {}, 1), ({"trend": True}, {}, 1), ({"trend": True}, {"ema_state": "mixed"}, 0),
    ({"max_stop": 2}, {}, 0), ({"max_stop": 3}, {}, 1), ({"range": "09:45"}, {}, 0)])
def test_the_users_filter(phone, f, kw, n):
    users, _ = phone
    users.append(user(orb={**F, **f}))
    A.check({}, at("09:40"))
    A.note(scan(stock(**kw)))
    assert A.check({"AAA": [101.2, 101.2, 99]}, at("10:00")) == n


def test_volume_that_came_after_the_break_is_too_late(phone):
    users, _ = phone
    users.append(user(orb=F))
    A.check({}, at("09:40"))
    A.note(scan(stock(rvol=1.5, rv=[["09:15", 1.5]])))
    assert A.check({"AAA": [101.2, 101.2, 99]}, at("10:02")) == 0
    A.note(scan(stock(more=[bar("10:00", h=101.3)], rv=[["09:15", 1.5], ["10:10", 2.2]])))
    assert A.check({"AAA": [101.2, 101.3, 99]}, at("10:16")) == 0
    A.note(scan(stock(more=[bar("10:00", h=101.3)], rv=[["09:15", 1.5], ["10:00", 2.2]])))   # it had it in that candle
    assert A.check({"AAA": [101.2, 101.3, 99]}, at("10:17")) == 1


def test_the_second_range_does_not_use_the_days_high(phone):
    users, sent = phone
    users.append(user(orb={**F, "range": "09:45"}))
    A.check({}, at("09:40"))
    A.note(scan(stock(more=[bar(t, h=100.5, lo=99.5) for t in ("09:30", "09:35", "09:40")])))
    assert A.check({"AAA": [100.2, 101.0, 99.0]}, at("09:50")) == 0
    assert A.check({"AAA": [100.6, 101.0, 99.0]}, at("09:51")) == 1 and "Entry 100.55 · Stop loss 99.50" in sent[0][1]


def test_several_come_in_one_message_and_at_most_one_a_minute(phone):
    users, sent = phone
    users.append(user(orb=F))
    A.check({}, at("09:35"))
    A.note(scan(stock("A"), dear("B"), stock("C")))
    assert A.check({"A": [101.2, 101.2, 99], "B": [198.9, 201, 198.9]}, at("10:00")) == 1
    assert sent[0][:2] == ("2 new breakouts", "↑ A, ↓ B")
    assert A.check({"C": [101.2, 101.2, 99]}, at("10:00").replace(second=20)) == 0
    assert A.check({"C": [101.2, 101.2, 99]}, at("10:01")) == 1 and sent[1][0].startswith("C")


def test_quiet_outside_hours_and_without_the_choice(phone):
    users, sent = phone
    users.append(user())
    A.note(scan(stock()))
    assert A.check({"AAA": [101.2, 101.2, 99]}, at("10:00")) == 0
    users[0] = user(orb=F)
    assert A.check({"AAA": [101.2, 101.2, 99]}, at("15:05")) == 0 and sent == []


def test_yesterdays_ranges_are_not_used(phone):
    users, _ = phone
    users.append(user(orb=F))
    A.note(scan(stock()))
    assert A.check({"AAA": [101.2, 101.2, 99]}, datetime(2026, 12, 28, 9, 20)) == 0
    assert A.check({"AAA": [101.2, 101.2, 99]}, datetime(2026, 12, 28, 9, 21)) == 0


@pytest.mark.parametrize("bad", ["x", {}, {"range": "10:00"}, {"range": ["09:30"]}])
def test_a_bad_choice_is_no_choice(bad):
    assert P.clean(user(orb=bad))["orb"] is None


def test_odd_values_become_the_usual_ones():
    assert P.clean(user(orb={"range": "09:30", "volume": True, "sides": [], "max_stop": 99, "trend": 1}))["orb"] == F
