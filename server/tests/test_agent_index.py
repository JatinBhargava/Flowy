"""Dr. Kungfu Panda's index agent (aitrader/agent/index_agent.py): only fresh, confirmed MACD + RSI signals on 5 and 15 minutes,
one trade at a time on an index, paper only, its own book, the day closed, the exam on its own sources."""
from datetime import datetime

import pytest

from aitrader import live_px
from aitrader.agent import index_agent as X
from aitrader.agent import learning as L
from aitrader.agent import panda as P
from aitrader.agent import panda_live as V
from aitrader.config import IST

DAY = "2026-12-31"


def at(hh, mm, d=31):
    return datetime(2026, 12, d, hh, mm, 20, tzinfo=IST)


def s(side="buy", t="10:30", state="confirmed", day=DAY, price=62800.0, sl=62700.0, target=63000.0):
    return {"side": side, "at": t, "day": day, "state": state, "state_at": t, "state_day": day, "price": price, "sl": sl, "target": target}


def board(name="BANK NIFTY", **tf):
    chart = {"t": ["31 Dec 09:15", "31 Dec 10:20"], "o": [62500.0, 62700.0], "c": [62600.0, 62800.0]}
    parts = {k[1:]: {"signals": v} for k, v in tf.items()}
    parts.setdefault("5", {"signals": []})["chart"] = chart
    return {"ok": True, "rows": [{"name": name, "tf": parts}]}


@pytest.fixture
def files(tmp_path, monkeypatch):
    monkeypatch.setattr(X, "BOOK", tmp_path / "index.json")
    monkeypatch.setattr(X, "STATE", tmp_path / "index_state.json")
    monkeypatch.setattr(V, "_tell", lambda text: None)
    P.save_book({**P._fresh(), "started": DAY}, X.BOOK)


def test_only_5_and_15_confirmed_and_fresh():
    b = board(_5=[s(), s("sell", state="waiting"), s(t="10:10"), s(day="2026-12-30")], _15=[s("sell", sl=62900.0, target=62600.0)],
              _30=[s()], _240=[s()], _1440=[s()])
    got = X.signals_of(b, at(10, 31))
    assert sorted((x["source"], x["side"]) for x in got) == [("macd15", "sell"), ("macd5", "buy")]
    buy = next(x for x in got if x["side"] == "buy")
    assert buy["traits"] == ["mid", "with", "banknifty", "buys"] and buy["cost_r"] == pytest.approx(0.157)
    assert "against" in next(x for x in got if x["side"] == "sell")["traits"]


def test_one_trade_an_index_then_target_after_costs(files, monkeypatch):
    X.on_board(board(_5=[s()], _15=[s("sell", sl=62900.0, target=62600.0)]), at(10, 31))
    X.on_board(board(_5=[s()]), at(10, 33))                                          # the same board again: once
    t = P.load_book(X.BOOK)["today"]
    assert [x["taken"] for x in t["signals"]] == [True, False] and t["signals"][1]["why"] == "already in a trade on BANK NIFTY"
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [63010.0, 0, 0]})
    X.tick(at(11, 0))
    b = P.load_book(X.BOOK)
    assert b["paper"]["trades"] == 1 and b["paper"]["r"] == pytest.approx(2 - 0.157)
    assert b["paper"]["equity"] == pytest.approx(200_000 + 1.843 * 2000)
    assert [e["taken"] for e in b["journal"]] == [True, False]                       # the skipped one teaches too
    assert set(X.load_state().scores) == {"macd5", "macd15"}
    X.tick(at(16, 21))
    b = P.load_book(X.BOOK)
    assert "today" not in b and b["booked"] == [DAY] and b["days"][0]["paper"]["n"] == 1


def test_guard_and_a_day_left_open(files):
    b, st = P.load_book(X.BOOK), X.fresh_state()
    sig = X.signals_of(board(_5=[s()]), at(10, 31))[0]
    V._today(b, DAY)["n"] = 3
    assert X.decide(b, st, sig, at(10, 31))["why"] == "3 trades already today"
    b["today"].update(n=1, tot=-2.1)
    assert X.decide(b, st, {**sig, "id": "b"}, at(10, 31))["why"] == "day stopped at -2R"
    b["today"]["tot"] = 0.0
    assert X.decide(b, st, {**sig, "id": "c", "at": "15:05"}, at(15, 5))["why"] == "no new trade from 15:00"
    rec = X.close_day(b, st)
    assert all(x["state"] == "closed" for x in rec["signals"]) and "today" not in b


def test_not_before_its_first_day(files):
    P.save_book({**P._fresh(), "started": "2027-01-01"}, X.BOOK)
    X.on_board(board(_5=[s()]), at(10, 31))
    assert P.load_book(X.BOOK).get("today") is None


def test_updated_in_the_evening_it_trades_the_next_morning(files):
    X.BOOK.unlink()
    X.tick(at(15, 45, 30))
    assert P.load_book(X.BOOK)["started"] == DAY
    X.on_board(board(_5=[s()]), at(10, 31))
    assert P.load_book(X.BOOK)["today"]["signals"][0]["taken"]


def test_exam_is_on_its_own_sources():
    days = [f"2026-11-{d:02d}" for d in range(1, 31)]
    journal = [{"day": d, "at": "10:00", "source": "macd5", "traits": ["mid", "nifty"], "cands": [], "r": -0.5, "taken": True} for d in days for _ in range(2)]
    (p,) = X._propose(journal, X.fresh_state().rules, days)
    assert p.source == "macd5" and p.kind == "source" and not p.rules.on and "MACD + RSI, 5 min" in p.why


def test_view_beside_the_stock_agent(files, tmp_path, monkeypatch):
    monkeypatch.setattr(P, "load_book", lambda path=tmp_path / "none.json": P._fresh())
    v = P.view()
    assert set(v["sources"]) == {"orb5", "rsi60"} and set(v["index"]["sources"]) == {"macd5", "macd15"}
    assert "News" not in v["index"]["stages"] and "live" not in v["index"]
    assert L.Rules().why_not(["buys"], 0) is None
