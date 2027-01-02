"""Dr. Kungfu Panda in market hours (aitrader/agent/panda_live.py): decided at the signal, followed on the live price,
settled at the stop, the target or 15:14, live shadow only, and the day closed after the close."""
from datetime import datetime

import pytest

from aitrader.agent import learning as L
from aitrader.agent import panda as P
from aitrader.agent import panda_live as V
from aitrader.config import IST


def at(hh, mm, ss=0):
    return datetime(2026, 12, 24, hh, mm, ss, tzinfo=IST)


def sig(i="a", sym="SRF", side="buy", entry=100.0, stop=99.0, target=102.0, src="orb5", t="10:05"):
    return {"id": i, "source": src, "sym": sym, "side": side, "at": t, "entry": entry, "stop": stop, "target": target,
            "rvol": 6.0 if src == "orb5" else None, "stop_pct": 1.0, "nifty": 0.2}


def test_decided_at_the_signal_then_trailed_from_2r():
    b, st = P._fresh(), L.State()
    rec = V.decide(b, st, sig(), at(10, 5, 3), None)
    assert rec["taken"] and rec["state"] == "open"
    assert [s for s, *_ in rec["trace"]] == ["Scout", "Analyst", "News", "Risk guard", "Trade"]
    assert "10:05:03" in rec["trace"][-1][2]
    assert V.decide(b, st, sig(), at(10, 6), None) == {}                       # the same event twice: once
    go = lambda px, hh, mm: V.watch(b, st, {"SRF": [px]}, at(hh, mm))            # noqa: E731
    assert go(101.0, 10, 20) == [] and rec["now"] == 101.0
    assert go(102.6, 10, 21) == [] and "trail" not in rec                      # past the target: not sold, the SL waits for the candle's end
    assert go(102.3, 10, 24) == [] and "trail" not in rec
    assert go(102.55, 10, 25) == [] and rec["trail"] == 102.5                  # 2.6R reached: 2.5R locked
    assert rec["trace"][-1][0] == "Trailing SL"
    (done,) = go(102.4, 10, 26)
    assert done["state"] == "closed" and done["r"] == pytest.approx(2.35) and "trailing stop" in done["ended"]
    assert [s for s, *_ in done["trace"]][-3:] == ["Manager", "Journal", "Coach"]
    assert b["paper"]["trades"] == 1 and b["paper"]["equity"] == pytest.approx(200_000 + 2.35 * 2000)
    assert b["journal"][-1]["taken"]


def test_where_the_trailing_sl_stands():
    assert P.trail_r("orb5", 1.99) is None and [P.trail_r("orb5", x) for x in (2.0, 2.49, 2.5, 3.2)] == [2.0, 2.0, 2.5, 3.0]
    assert P.trail_r("rsi60", 0.9) is None and P.trail_r("rsi60", 1.0) == 0 and P.trail_r("rsi60", 3.3) == pytest.approx(2.3)


def test_a_sells_sl_trails_down_and_never_back():
    b, st = P._fresh(), L.State()
    rec = V.decide(b, st, {**sig(), "side": "sell", "stop": 101.0, "target": 98.0}, at(10, 5), None)
    for px, mm in ((97.4, 10), (97.45, 15), (97.48, 20)):
        assert V.watch(b, st, {"SRF": [px]}, at(10, mm)) == []
    assert rec["trail"] == 97.5
    assert rec["trail"] == 97.5
    (done,) = V.watch(b, st, {"SRF": [97.6]}, at(10, 21))
    assert done["r"] == pytest.approx(2.35)


def test_rsi60_needs_more_than_30_rupees_to_its_target():
    b, st = P._fresh(), L.State()
    rec = V.decide(b, st, sig("r", "MINDACORP", src="rsi60", t="11:10"), at(11, 10), None)
    assert not rec["taken"] and rec["why"] == "potential ₹2.00, not over ₹30"
    (done,) = V.watch(b, st, {"MINDACORP": [98.5]}, at(12, 0))                 # stopped: would have made -1.05R
    assert done["r"] == pytest.approx(-1.05) and b["paper"]["trades"] == 0
    assert b["journal"] == [] and st.scores["rsi60"].g == 0 and "not used to learn" in done["trace"][-1][2]
    big = lambda i, gap, t="11:20": {**sig(i, i, src="rsi60", t=t), "entry": 1000.0, "stop": 1000 - gap / 2, "target": 1000.0 + gap}   # noqa: E731
    assert not V.decide(b, st, big("a", 30.0), at(11, 20), None)["taken"]                        # 30 is not more than 30
    assert [V.decide(b, st, big(i, 30.05), at(11, 21), None)["taken"] for i in "cdef"] == [True, True, True, False]
    assert b["today"]["signals"][-1]["why"] == "3 trades already today"
    assert V.decide(b, st, sig("o", "SRF", t="11:30"), at(11, 30), None)["taken"]                # the breakouts keep their own 3


def test_guard_last_entry_and_square_off():
    b, st = P._fresh(), L.State()
    late = V.decide(b, st, sig("l", t="15:02"), at(15, 2), None)
    assert not late["taken"] and late["why"] == "no new trade from 15:00"
    ok = V.decide(b, st, sig("k", "TCS", t="14:30"), at(14, 30), None)
    (done,) = [x for x in V.watch(b, st, {"TCS": [100.4], "SRF": [100.0]}, at(15, 14)) if x["sym"] == "TCS"]
    assert done["ended"] == "squared off at 15:14" and done["r"] == pytest.approx(0.35)


def test_live_shadow_logs_the_order_and_never_sends():
    b, st = P._fresh(), L.State()
    b["live"]["on"] = True
    rec = V.decide(b, st, sig(), at(10, 5), cash=80_000.0)
    note = rec["trace"][-1][2]
    assert "would send BUY 800 at 100.0" in note and "(not sent)" in note
    V.watch(b, st, {"SRF": [98.0]}, at(10, 30))
    assert b["live"]["trades"] == 1 and b["live"]["net"] == pytest.approx(-1.05 * 800)


def test_close_day_records_and_promotes(tmp_path, monkeypatch):
    monkeypatch.setattr(V, "SETTINGS", tmp_path / "settings.json")
    b, st = P._fresh(), L.State()
    V.decide(b, st, sig(), at(10, 5), None)
    V.watch(b, st, {"SRF": [102.1]}, at(10, 30))
    V.watch(b, st, {"SRF": [102.1]}, at(10, 35))
    V.watch(b, st, {"SRF": [102.0]}, at(10, 36))                                # back to the 2R it locked
    rec = V.close_day(b, st, "2026-12-24")
    assert "today" not in b and b["days"][-1] is rec and rec["live_run"] and "2026-12-24" in b["booked"]
    assert len(rec["signals"]) == 1 and rec["paper"]["n"] == 1
    (tmp_path / "settings.json").write_text('{"live": "off"}')
    assert V.live_mode(tmp_path / "settings.json") == "off"


def test_starts_at_the_next_open_without_the_past(tmp_path):
    assert P.start_day(at(9, 0)) == "2026-12-24" and P.start_day(at(22, 15)) == "2026-12-25"
    b = P._fresh()
    b["started"] = "2026-12-26"
    P.save_book(b, tmp_path / "b.json")
    old = {"day": "2026-12-23", "trades": [{"sym": "SRF", "side": "LONG", "rvol": 6, "qty": 10, "in_at": "10:00", "out_at": "11:00",
                                            "entry": 100.0, "exit": 101, "stop": 99.0, "target": 102.0, "why": "target", "r": 1, "net": 20.0}]}
    assert P.book_day("2026-12-23", old, None, None, None, tmp_path / "b.json", tmp_path / "s.json") is None
    assert P.load_book(tmp_path / "b.json")["paper"]["trades"] == 0
