"""Claude's picks on the ORB page (aitrader/orb_claude.py): who is offered, what a reply may do, paper trades that never
use a candle from before the pick, one decision a range a day, and the money cap."""
from datetime import date, datetime

import pytest

from aitrader import orb_claude as O
from aitrader import rsi60_green_ai as A
from aitrader.config import IST

DAY = "2026-12-23"


def _bars(n, px=100.0, move=None):
    """n flat 5-minute candles from 09:15 (high +0.5, low −0.5); ``move``: {index: (o, h, l, c)}."""
    out = []
    for k in range(n):
        o, h, l, c = (move or {}).get(k, (px, px + 0.5, px - 0.5, px))
        m = 555 + 5 * k
        out.append({"t": f"{m // 60:02d}:{m % 60:02d}", "o": o, "h": h, "l": l, "c": c, "v": 1000})
    return out


def _stock(sym="AAA", n=6, rvol=6.0, **kw):
    b = kw.pop("bars", None) or _bars(n)
    return {"symbol": sym, "price": b[-1]["c"], "chg_pct": 0.5, "gap_pct": 0.3, "rvol": rvol, "atr_pct": 3.0, "atr_rs": 3.0,
            "ema_state": "bull", "banned": False, "rv": [["09:30", rvol]], "candles": b, **kw}


def _scan(picks, as_of="09:46"):
    return {"info": {"day": DAY, "as_of": as_of}, "picks": picks}


def _at(hh, mm):
    return datetime(2026, 12, 23, hh, mm, 30, tzinfo=IST)


@pytest.fixture
def desk(tmp_path, monkeypatch):
    monkeypatch.setattr(O, "FILE", tmp_path / "orb_claude.json")
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setattr(A, "_STATE", {})
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(O, "_news", lambda syms: {})
    calls = []
    reply = {"market": "Flat.", "picks": [{"symbol": "AAA", "reason": "Loud.", "risk": "May fade."}], "skipped": []}

    def ask(text):
        calls.append(text)
        return reply, 0.002, {"in": 100, "out": 50}, ""
    monkeypatch.setattr(O, "ask", ask)
    return calls


def test_the_two_ranges_use_their_own_candles():
    b = _bars(9, move={1: (100, 104, 100, 100), 4: (100, 101, 100, 100)})     # 09:20 spikes, 09:35 a little
    p = _stock(bars=b)
    assert O.plan_on(p, "09:30", DAY)["or_high"] == 104 and O.plan_on(p, "09:45", DAY)["or_high"] == 101
    assert O.plan_on(_stock(n=5), "09:45", DAY) is None                       # its last candle (09:40) isn't in


def test_only_passing_stocks_that_can_still_be_taken_are_offered():
    ok = _stock()
    over = _stock("DONE", bars=_bars(8, move={6: (100, 101.5, 100, 101), 7: (101, 101, 98, 98)}))    # broke out, stopped
    got = O.candidates(_scan([ok, _stock("QUIET", rvol=1.9), _stock("BAN", banned=True), _stock("WILD", atr_pct=7.0),
                              _stock("CHEAP", price=90.0), _stock("DEAR", price=39_500.0), _stock("LOUD", rvol=9.0), over]), "09:45")
    assert [c["sym"] for c in got] == ["LOUD", "AAA"]                         # loudest first
    assert (got[0]["entry"], got[0]["stop"], got[0]["target"]) == (100.55, 99.5, 101.56)      # the candle's low; T1 = 1 %
    near = _stock("NEAR", bars=_bars(8, move={6: (100, 101, 100, 101), 7: (101, 101.2, 100.6, 101)}))
    far = _stock("FAR", bars=_bars(8, move={6: (100, 101, 100, 101), 7: (101, 102.5, 101, 102)}))
    back = _stock("BACK", bars=_bars(8, move={6: (100, 101, 100, 101), 7: (101, 101, 100, 100.2)}))
    assert [(c["sym"], c["state"]) for c in O.candidates(_scan([near, far, back]), "09:45")] == [("NEAR", "active")]   # past T1, or back inside: too late


def test_a_reply_can_only_choose_from_the_list():
    cands = [{"sym": s} for s in "ABCDEFG"]
    d = {"market": "m", "picks": [{"symbol": s, "reason": "r", "risk": "x"} for s in ["a", "A", "ZZZ", "B", "C", "D", "E", "F"]],
         "skipped": [{"symbol": "G", "reason": "news"}]}
    got = O.checked(d, cands)
    assert [p["sym"] for p in got["picks"]] == ["A", "B", "C", "D", "E"]
    assert got["skipped"] == [{"sym": "F", "reason": ""}, {"sym": "G", "reason": "news"}]


def _cand(**kw):
    return {"state": "wait", "side": "LONG", "or_high": 100.5, "or_low": 99.5, "atr_rs": 3.0, "entry": 100.55, "stop": 99.5,
            "target": 102.65, **kw}


def test_a_break_before_the_pick_is_never_counted():
    b = _bars(12, move={6: (100, 103, 100, 100)})                             # 09:45: broke out, then fell back
    assert O.follow(_cand(), b, "09:48:10") == {"state": "wait"}
    assert O.follow(_cand(), b, "09:45:00")["in_at"] == "09:45"
    assert O.follow(_cand(), b, "09:45:01") == {"state": "wait"}              # the candle had already started


def test_percent_steps():
    # T2 (102.56) reached: the stop goes to the breakout price from the next candle; T4 (104.57): to T2
    t = O.follow(_cand(), _bars(12, move={8: (100, 102.6, 100, 102.6), 9: (102.6, 104.6, 102.6, 104.5), 10: (104.5, 104.5, 102, 102.2)}), "09:48:00")
    assert (t["why"], t["top"], t["stop0"], t["stop"], t["exit"], t["out_at"]) == ("trail", 4, 99.5, 102.56, 102.56, "10:05") and t["net"] > 0
    # T1 alone moves nothing, and a candle never uses the stop its own high raised
    t = O.follow(_cand(), _bars(12, move={8: (100, 101.7, 100, 101), 9: (101, 101, 99.6, 100), 10: (100, 100, 99, 99)}), "09:48:00")
    assert (t["why"], t["top"], t["exit"]) == ("stop", 1, 99.5)
    t = O.follow(_cand(), _bars(9, move={8: (100, 103, 100, 103)}), "09:48:00")
    assert (t["state"], t["top"], t["stop"], t["target"]) == ("open", 2, 100.55, 103.57)
    # sells count down, with the candle's high as the stop
    t = O.follow(_cand(), _bars(12, move={8: (100, 100, 97, 97.2), 9: (97.2, 97.4, 96, 96.2), 10: (96, 99, 96, 99)}), "09:48:00")
    assert (t["side"], t["entry"], t["stop0"], t["top"], t["why"], t["exit"]) == ("SHORT", 99.45, 100.5, 3, "trail", 98.46)
    # a gap through the stop is filled at the open; already past the stop: no trade
    t = O.follow(_cand(), _bars(12, move={8: (100, 101, 100, 101), 9: (98, 98, 98, 98)}), "09:48:00")
    assert (t["exit"], t["why"]) == (98, "stop")
    a = _cand(state="active")
    assert O.follow(a, _bars(12, move={7: (99, 99, 99, 99)}), "09:48:00")["state"] == "none"
    t = O.follow(a, _bars(12, move={k: (101, 101.2, 100.9, 101) for k in range(7, 12)}), "09:48:00")
    assert (t["state"], t["entry"], t["level"]) == ("open", 101, 100.55)      # the Ts count from the breakout, not the fill
    # the day's end
    day = _bars(75)
    assert O.follow(_cand(), day, "09:48:00") == {"state": "none", "why": "no break"}
    day[20] = {**day[20], "h": 101.0, "l": 100.0, "c": 100.9}
    day[21:] = [{**x, "o": 101, "h": 101.2, "l": 100.8, "c": 101.0} for x in day[21:]]
    t = O.follow(_cand(), day, "09:48:00")
    assert (t["state"], t["why"], t["out_at"], t["exit"]) == ("done", "15:15", "15:10", 101.0)


def test_a_day_keeps_the_rule_it_was_picked_with(desk):
    b = _bars(12, move={8: (100, 103, 100, 103)})
    O._save({"days": {DAY: {"09:45": {"status": "ok", "at": "09:48:00", "tries": 1, "picks": [{"sym": "AAA"}], "skipped": [], "cands": [{**_cand(), "sym": "AAA"}]}}}})
    x = O.update(_scan([_stock(bars=b)], "10:16"), None, _at(10, 20))["ranges"]["09:45"]
    assert x["trades"]["AAA"]["why"] == "target"                              # no "rule": the 2R days
    O.FILE.unlink()
    assert O.update(_scan([_stock()]), None, _at(9, 47))["ranges"]["09:45"]["rule"] == "steps"


def test_paper_trades_before_24_dec():
    # sells too; the stop first when one candle touches both; costs make a stop worse than −1R
    t = O.follow(_cand(), _bars(12, move={8: (100, 100, 99, 99.2), 9: (99, 99, 97, 97.2)}), "09:48:00", None)
    assert (t["side"], t["entry"], t["why"], t["in_at"], t["out_at"]) == ("SHORT", 99.45, "target", "09:55", "10:00") and 1.7 < t["r"] < 2
    t = O.follow(_cand(), _bars(12, move={8: (100, 103, 99, 100)}), "09:48:00", None)
    assert t["why"] == "stop" and -1.3 < t["r"] < -1
    # already broken: in at the next candle's open, its own risk; past the target by then: no trade
    a = _cand(state="active")
    t = O.follow(a, _bars(12, move={7: (101, 101.4, 100.9, 101.2)}), "09:48:00", None)
    assert t["state"] == "open" or t["why"] == "stop"
    assert t["in_at"] == "09:50" and t["entry"] == 101
    assert O.follow(a, _bars(12, move={7: (103, 103, 103, 103)}), "09:48:00", None)["state"] == "none"
    # a gap through the stop is filled at the open, not at the stop
    t = O.follow(_cand(), _bars(12, move={8: (100, 101, 100, 101), 9: (98, 98, 98, 98)}), "09:48:00", None)
    assert t["exit"] == 98 and t["r"] < -2
    # the day's end
    day = _bars(75)
    assert O.follow(_cand(), day, "09:48:00", None) == {"state": "none", "why": "no break"}
    day[20] = {**day[20], "h": 101.0, "l": 100.0, "c": 100.9}
    day[21:] = [{**x, "o": 101, "h": 101.2, "l": 100.8, "c": 101.0} for x in day[21:]]
    t = O.follow(_cand(), day, "09:48:00", None)
    assert (t["why"], t["out_at"], t["exit"]) == ("15:15", "15:10", 101.0)


def test_one_decision_a_range_a_day(desk):
    scan = _scan([_stock(n=6), _stock("BBB", n=6, rvol=5.5)])
    v = O.update(scan, {"chg_pct": -0.4, "gap_pct": 0.1}, _at(9, 47))
    x = v["ranges"]["09:45"]
    assert x["status"] == "ok" and [p["sym"] for p in x["picks"]] == ["AAA"] and x["skipped"][0]["sym"] == "BBB"
    assert len(desk) == 2 and "NIFTY 50: -0.40%" in desk[0]                   # one for each range (the first run was late)
    O.update(_scan([_stock(n=9)], "10:01"), None, _at(10, 2))
    assert len(desk) == 2 and A._state(date(2026, 12, 23))["usd"] == 0.004    # and counted in Mr. Green's day


def test_no_pick_for_a_time_that_has_passed(desk):
    O.update(_scan([_stock(n=30)], "11:46"), None, _at(11, 47))               # too late in the day
    O.update(_scan([_stock(n=6)]), None, datetime(2026, 12, 24, 9, 47, tzinfo=IST))      # an old session's scan
    O.update(_scan([_stock(n=6)]), None, _at(16, 40))                         # a scan re-read in the evening
    assert desk == [] and O.load()["days"] == {}


def test_failures_and_the_cap(desk, monkeypatch):
    monkeypatch.setattr(O, "ask", lambda t: (desk.append(t), (None, 0.001, {}, "rate limited"))[1])
    for m in (47, 50, 53):
        v = O.update(_scan([_stock(n=6)]), None, _at(9, m))
    assert v["ranges"]["09:45"]["why"] == "rate limited" and v["ranges"]["09:45"]["tries"] == 2 and len(desk) == 4
    monkeypatch.setattr(A, "AI_MAX_USD", 0.004)                               # all spent: not asked at all
    O.FILE.unlink()
    v = O.update(_scan([_stock(n=6)]), None, _at(9, 47))
    assert len(desk) == 4 and "budget" in v["ranges"]["09:45"]["why"]
    v = O.update(_scan([_stock(n=6, rvol=1.0)]), None, _at(9, 55))            # nothing passes later: the failure stays or empties
    assert len(desk) == 4


def test_the_record_compares_on_the_same_candidates():
    names = [f"S{k}" for k in range(7)]
    rec = {"status": "ok", "picks": [{"sym": "S0"}, {"sym": "S6"}], "cands": [{"sym": s} for s in names],
           "trades": {s: {"state": "done", "net": 10.0 * k, "qty": 10, "entry": 100.0} for k, s in enumerate(names[:-1])} | {"S6": {"state": "open", "net": 9.0}}}
    r = O.record({"days": {DAY: {"09:45": rec, "09:30": {"status": "empty"}}}}, "09:45")
    assert r["days"] == 1 and r["claude"]["n"] == 1 and r["loudest"]["avg_pct"] == 2.0 and r["skipped"]["n"] == 5


def test_the_portfolio_adds_up():
    def day(net, state="done", status="ok"):
        return {"09:30": {"status": status, "picks": [{"sym": "A"}, {"sym": "B"}], "cands": [],
                          "trades": {"A": {"state": state, "net": net, "r": 1}, "B": {"state": "none"}, "C": {"state": "done", "net": 9e9}}}}
    b = O.books({"days": {"2026-12-22": day(500.5), "2026-12-23": day(-200.25), "2026-12-24": {"09:30": {"status": "empty", "picks": []}}}})["09:30"]
    assert b["balance"] == 200_300.25 and [r["balance"] for r in b["days"]] == [200_300.25, 200_300.25, 200_500.5]
    assert b["days"][1] == {"day": "2026-12-23", "status": "ok", "picks": 2, "trades": 1, "won": 0, "open": 0, "net": -200.25, "balance": 200_300.25}
    t = O.follow(_cand(), _bars(12, move={8: (100, 103, 100, 103)}), "09:48:00", None)    # ₹40,000 of shares, no leverage
    assert t["qty"] == 397 and 397 * 2.1 - t["charges"] == pytest.approx(t["net"], abs=0.02)


def test_nothing_here_reaches_the_order_service():
    src = open(O.__file__).read()
    assert not any(w in src for w in ("autotrade", "manual_trades", ".place(", "growwapi"))
