"""Dr. Kungfu Panda (aitrader/agent/panda.py): the day's signals from both sources, the traces through the stages,
paper and live shadow, the promotion rule, booking once, and that it can never place an order."""
from pathlib import Path

import pytest

from aitrader.agent import learning as L
from aitrader.agent import panda as P

DAY = "2026-12-24"   # a Thursday


def orb_day(trades):
    return {"day": DAY, "trades": trades}


def orb(sym, at, net, side="LONG", rvol=6.0, entry=100.0, stop=99.5, qty=100, why="target"):
    return {"sym": sym, "side": side, "rvol": rvol, "qty": qty, "in_at": at, "out_at": "11:00", "entry": entry, "exit": 101,
            "stop": stop, "target": 101.0, "why": why, "r": net / 50, "net": net}


INDEX = {"rows": [{"name": "NIFTY 50", "tf": {"5": {"chart": {
    "t": ["23 Dec 15:25", "24 Dec 09:15", "24 Dec 09:20", "24 Dec 09:25"], "o": [1, 100.0, 100.2, 100.1], "c": [1, 100.2, 100.1, 99.8]}}}}]}
RSI = {"session": DAY, "rows": [{"sym": "MINDACORP", "today": [["11:10", 815.4, "sl", "12:35", 810.2, 825.8, 824.0],
                                                               ["14:05", 815.5, None, None, 819.0, 825.2, 819.0]]}]}


def test_nifty_moves_and_signals():
    m = P.nifty_moves(INDEX, DAY)
    assert m == {"09:20": 0.2, "09:25": 0.1, "09:30": -0.2}
    (s,) = P.orb_signals(orb_day([orb("SRF", "09:27", 100.0)]), m)
    assert s["side"] == "buy" and s["nifty"] == 0.1 and s["r"] == pytest.approx(2.0) and s["stop_pct"] == pytest.approx(0.5)
    a, b = P.rsi_signals(RSI, DAY, m)
    assert a["source"] == "rsi60" and a["r"] == pytest.approx(-1.05) and a["stop"] == pytest.approx(810.2)
    assert b["r"] == pytest.approx((819.0 - 815.5) / 4.85 - 0.05, abs=1e-3)
    assert P.rsi_signals({**RSI, "session": "2026-12-23"}, DAY, m) == []            # another day's board: nothing


def test_day_traces_paper_and_a_small_rsi60(tmp_path):
    rec = P.book_day(DAY, orb_day([orb("SRF", "09:27", 100.0), orb("TCS", "09:40", -50.0)]), RSI, INDEX, None,
                     tmp_path / "b.json", tmp_path / "s.json")
    sig = {s["sym"]: s for s in rec["signals"]}
    assert [st for st, *_ in sig["SRF"]["trace"]] == ["Scout", "Analyst", "News", "Risk guard", "Trade", "Manager", "Journal", "Coach"]
    assert sig["SRF"]["taken"] and "paper:" in sig["SRF"]["trace"][4][2]
    assert not sig["MINDACORP"]["taken"] and "not over ₹30" in sig["MINDACORP"]["why"]   # RSI 60: too little to its target
    assert [st for st, *_ in sig["MINDACORP"]["trace"]] == ["Scout", "Analyst", "Journal", "Coach"]
    b = P.load_book(tmp_path / "b.json")
    assert b["paper"]["trades"] == 2 and b["paper"]["r"] == pytest.approx(1.0)
    assert len(b["journal"]) == 2                                                   # the breakouts; a small RSI 60 signal teaches nothing
    assert P.book_day(DAY, orb_day([]), RSI, INDEX, None, tmp_path / "b.json", tmp_path / "s.json") is None   # once


def test_risk_guard_and_live_shadow(tmp_path):
    b, st = P._fresh(), L.State()
    b["live"]["on"] = True
    losers = [{**P.orb_signals(orb_day([orb(f"S{i}", f"09:{30 + i}", -55.0)]), {})[0]} for i in range(4)]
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


def test_never_places_orders():
    for f in ("panda.py", "panda_live.py", "index_agent.py", "learning.py", "traits.py"):
        src = (Path(P.__file__).parent / f).read_text()
        for word in ("place_order", "autotrade", "live_orders", "manual_trades", "broker"):
            assert word not in src.replace("no broker call is imported", ""), (f, word)
