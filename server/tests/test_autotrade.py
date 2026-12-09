"""Automatic trading in shadow mode (aitrader/autotrade.py): sized from the real balance, the book's exact exits, no order."""
from datetime import datetime

import pytest

from aitrader import autotrade as A
from aitrader import intraday5
from aitrader.config import IST

NOW = datetime(2026, 12, 10, 9, 31, tzinfo=IST)
CAPS = {"max_value": 50_000, "max_per_day": 2}


class FakeGroww:
    def __init__(self, cash=100_000.0, mis=500_000.0):
        self.cash, self.mis, self.orders = cash, mis, []

    def get_available_margin_details(self, timeout=None):
        return {"clear_cash": self.cash, "equity_margin_details": {"mis_balance_available": self.mis}}

    def place_order(self, **kw):                                          # must never be called in shadow
        self.orders.append(kw)


def scan(*a, **k):
    mk = lambda s, side, e, st: {"symbol": s, "side": side, "entry": e, "stop": st, "target": None, "rvol": 3}  # noqa: E731
    return {"info": {"as_of": "09:30"}, "picks": [mk("AAA", "LONG", 101.0, 100.0), mk("BBB", "SHORT", 50.0, 51.0),
                                                  mk("CCC", "LONG", 200.0, 198.0)]}


@pytest.fixture(autouse=True)
def tmp(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setattr(A, "STATE", tmp_path / "state.json")


def test_sizing_like_the_book_then_caps():
    # 1% of ₹1L = ₹1,000 risk ÷ ₹1 = 1,000 shares; value cap ₹1L × 5 ÷ 5 ÷ ₹101 = 990 → 990; then the ₹50k cap → 495
    qty, cut = A.size({"entry": 101.0, "stop": 100.0}, 100_000, 500_000, CAPS)
    assert (qty, cut) == (495, "your ₹50,000 limit an order")
    assert A.size({"entry": 101.0, "stop": 100.0}, 100_000, 10_000, CAPS) == (99, "Groww's intraday balance")


def test_plan_follow_and_match_the_book():
    g = FakeGroww()
    rec = A.plan_day("orb2", None, g, CAPS, NOW, scan)
    assert [p["state"] for p in rec["picks"]] == ["waiting", "waiting", "skipped"]          # 2 entries a day
    assert "2 entries a day" in rec["picks"][2]["skip"] and rec["purse"] == 100_000
    bars = [{"t": t, "o": o, "h": h, "l": l, "c": c} for t, o, h, l, c in
            [("09:30", 100.5, 100.9, 100.4, 100.8), ("09:35", 100.8, 101.6, 100.7, 101.5),    # AAA fills at 101
             ("09:40", 101.5, 103.4, 101.4, 103.2), ("09:45", 103.2, 103.3, 102.6, 102.7)]]   # 2R reached, then back
    done = A.follow(rec, g, NOW.replace(hour=15, minute=20), fetch=lambda s: bars if s == "AAA" else [])
    a = done["picks"][0]
    book = intraday5.trade({"symbol": "AAA", "side": "LONG", "entry": 101.0, "stop": 100.0, "target": None, "candles": bars},
                           100_000, lock=intraday5.BOOKS["orb2"]["lock"])
    assert a["state"] == "closed" and a["why"] == book["why"] and a["exit"] == book["exit"]   # the same exit as the book
    assert done["picks"][1]["state"] == "waiting"
    assert g.orders == []                                                                    # shadow: nothing sent
    assert any("would" not in e and e["event"] == "closed" for e in done["events"])


def test_state_rules():
    assert A.load_state()["mode"] == "off"
    assert A.set_state("orb2", "shadow")["mode"] == "shadow"
    with pytest.raises(ValueError):
        A.set_state("orb2", "live")                                                          # not until reviewed
    with pytest.raises(ValueError):
        A.set_state("gfs15", "shadow")
