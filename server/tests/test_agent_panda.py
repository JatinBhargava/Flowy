"""Dr. Kungfu Panda (aitrader/agent/panda.py): the day's signals from both sources, the traces through the stages,
paper and live shadow, the promotion rule, booking once, and that it can never place an order."""
from pathlib import Path

import pytest

from aitrader.agent import learning as L
from aitrader.agent import panda as P

DAY = "2026-12-24"   # a Thursday


def brk(sym, at, r, src="orb5", **k):
    """A finished breakout: in at 100, SL 99.5."""
    return {"source": src, "sym": sym, "side": "buy", "at": at, "entry": 100.0, "stop": 99.5, "target": 101.0, "rvol": 6.0, "stop_pct": 0.5,
            "nifty": 0.1, "ended": "x", "exit": 101.0, "r": r, **k}


INDEX = {"rows": [{"name": "NIFTY 50", "tf": {"5": {"chart": {
    "t": ["23 Dec 15:25", "24 Dec 09:15", "24 Dec 09:20", "24 Dec 09:25"], "o": [1, 100.0, 100.2, 100.1], "c": [1, 100.2, 100.1, 99.8]}}}}]}
RSI = {"session": DAY, "rows": [{"sym": "MINDACORP", "today": [["11:10", 815.4, "sl", "12:35", 810.2, 825.8, 824.0],
                                                               ["14:05", 815.5, None, None, 819.0, 825.2, 819.0]]}]}


def test_nifty_moves_and_signals():
    m = P.nifty_moves(INDEX, DAY)
    assert m == {"09:20": 0.2, "09:25": 0.1, "09:30": -0.2}
    a, b = P.rsi_signals(RSI, DAY, m)
    assert a["source"] == "rsi60" and a["r"] == pytest.approx(-1.05) and a["stop"] == pytest.approx(810.2)
    assert b["r"] == pytest.approx((819.0 - 815.5) / 4.85 - 0.05, abs=1e-3)
    assert P.rsi_signals({**RSI, "session": "2026-12-23"}, DAY, m) == []            # another day's board: nothing


def test_day_traces_paper_and_a_small_rsi60(tmp_path, monkeypatch):
    monkeypatch.setattr(P.breakouts, "replay", lambda *a: [brk("SRF", "09:37", 2.0), brk("TCS", "09:40", -1.0)])
    rec = P.book_day(DAY, {}, RSI, INDEX, None,
                     tmp_path / "b.json", tmp_path / "s.json")
    sig = {s["sym"]: s for s in rec["signals"]}
    assert [st for st, *_ in sig["SRF"]["trace"]] == ["Scout", "Analyst", "News", "Risk guard", "Trade", "Manager", "Journal", "Coach"]
    assert sig["SRF"]["taken"] and "paper:" in sig["SRF"]["trace"][4][2]
    assert not sig["MINDACORP"]["taken"] and "not over ₹30" in sig["MINDACORP"]["why"]   # RSI 60: too little to its target
    assert [st for st, *_ in sig["MINDACORP"]["trace"]] == ["Scout", "Analyst", "Journal", "Coach"]
    b = P.load_book(tmp_path / "b.json")
    assert b["paper"]["trades"] == 2 and b["paper"]["r"] == pytest.approx(1.0)
    assert len(b["journal"]) == 2                                                   # the breakouts; a small RSI 60 signal teaches nothing
    assert P.book_day(DAY, {}, RSI, INDEX, None, tmp_path / "b.json", tmp_path / "s.json") is None   # once


def test_risk_guard_and_live_shadow(tmp_path):
    b, st = P._fresh(), L.State()
    b["live"]["on"] = True
    losers = [brk(f"S{i}", f"09:{35 + i}", -1.1) for i in range(4)]
    # one loss moves the score by 0.03 at most, so the next one still passes the analyst; the guard stops the day
    rec = P.run_day(b, st, DAY, losers, cash=50_000.0)
    taken = [s for s in rec["signals"] if s["taken"]]
    assert len(taken) == 2 and rec["signals"][2]["why"] == "day stopped at -2R"   # -1.1 -1.1 = -2.2: stopped
    assert "would send BUY" in taken[0]["trace"][4][2] and "(not sent)" in taken[0]["trace"][4][2]
    assert b["live"]["trades"] == 2 and rec["live"]["net"] == pytest.approx(-2.2 * 500)


def test_promote_and_demote():
    b = P._fresh()
    b["paper"].update(trades=30, r=4.0)
    b["days"] = [{"paper": {"r": 0.2}, "live": {"on": False, "r": 0}} for _ in range(20)]
    assert "Live switched on" in P.promote(b, DAY) and b["live"]["on"]
    b["days"] = [{"paper": {"r": 0}, "live": {"on": True, "r": -0.2}} for _ in range(20)]
    assert "Live switched off" in P.promote(b, DAY) and not b["live"]["on"]
    b2 = P._fresh()
    b2["live"]["mode"] = "off"
    b2["paper"].update(trades=30, r=4.0)
    b2["days"] = [{"paper": {"r": 0.2}, "live": {"on": False, "r": 0}} for _ in range(20)]
    assert P.promote(b2, DAY) is None                                               # the owner's off stays off


def test_each_strategy_has_its_own_result_and_a_replayed_day_is_no_proof_for_live():
    b, st = P._fresh(), L.State()
    sigs = [brk("A", "09:40", 2.0), brk("B", "09:55", 1.0, "orb945"), brk("C", "09:56", -1.0, "orb945"), brk("D", "09:46", 3.0, "orb945", skip="too soon")]
    b["days"] = [{**P.run_day(b, st, DAY, sigs, None), "replay": True}]
    x = P.results(b)
    assert (x["orb5"]["trades"], x["orb5"]["net"]) == (1, 4000.0) and x["rsi60"]["trades"] == 0
    assert (x["orb945"]["trades"], x["orb945"]["wins"], x["orb945"]["r"], x["orb945"]["skipped"], x["orb945"]["replay"]) == (2, 1, 0.0, 1, 2)
    assert sum(v["net"] for v in x.values()) == b["paper"]["net"] and P.lived(b) == 0
    assert "first 5 minutes" not in st.scores["orb945"].w and len(b["journal"]) == 3      # the skipped one teaches nothing


def test_each_strategy_trades_its_own_money(tmp_path):
    P.save_book({**P._fresh(), "days": [{"day": DAY, "signals": [{**brk("A", "09:40", -5.0), "taken": True, "risk_rs": 2000.0}], "paper": {"r": -5.0, "net": -10000.0, "n": 1}}]},
                tmp_path / "b.json")
    b = P.load_book(tmp_path / "b.json")                                            # a book from before: each begins with what its own trades made
    assert b["purses"] == {"orb5": 190_000, "orb945": 200_000, "rsi60": 200_000}
    assert (b["paper"]["capital"], b["paper"]["equity"]) == (600_000, 590_000)
    rec = P.run_day(b, L.State(), "2026-12-28", [brk("B", "09:40", 1.0), brk("C", "09:55", 1.0, "orb945")], None)
    assert [s["risk_rs"] for s in rec["signals"]] == [1900, 2000]
    assert b["purses"] == {"orb5": 191_900, "orb945": 202_000, "rsi60": 200_000} and b["paper"]["equity"] == 593_900
    assert P.results(b)["orb5"]["equity"] == 191_900
    P.save_book(b, tmp_path / "b.json")
    assert P.load_book(tmp_path / "b.json")["purses"] == b["purses"]                 # split once


def test_live_sizes_and_books_on_the_strategys_own_money():
    from datetime import datetime
    from aitrader.agent import panda_live as V
    from aitrader.config import IST
    b, st = P.own_purses(P._fresh()), L.State()
    b["purses"]["orb945"] = 100_000.0
    b["paper"]["equity"] = 500_000.0
    now = datetime(2026, 12, 24, 10, 0, tzinfo=IST)
    rec = V.decide(b, st, {**brk("C", "09:55", 0, "orb945"), "id": "c"}, now, None)
    assert rec["taken"] and rec["risk_rs"] == 1000 and rec["qty"] == 2000
    V.settle(b, st, rec, 99.5, "stopped out", "10:05")
    assert b["purses"]["orb945"] == 98_950 and b["purses"]["orb5"] == 200_000 and b["paper"]["equity"] == 498_950


def test_never_places_orders():
    for f in ("panda.py", "panda_live.py", "breakouts.py", "index_agent.py", "learning.py", "traits.py"):
        src = (Path(P.__file__).parent / f).read_text()
        for word in ("place_order", "autotrade", "live_orders", "manual_trades", "broker"):
            assert word not in src.replace("no broker call is imported", ""), (f, word)
