"""The stock agent's breakouts (aitrader/agent/breakouts.py): picked from the scan of the day, told once at the live price, skipped when they
came before the scan, and replayed; and the trailing SL that lives through the agent's save and load every 5 seconds."""
from datetime import datetime

import pytest

from aitrader.agent import breakouts as B
from aitrader.agent import learning as L
from aitrader.agent import panda as P
from aitrader.agent import panda_live as V
from aitrader.config import IST

DAY = "2027-01-04"


def at(hh, mm, ss=0, day=4):
    return datetime(2027, 1, day, hh, mm, ss, tzinfo=IST)


def bar(t, h, lo, c=None, o=None):
    c = (h + lo) / 2 if c is None else c
    return {"t": t, "o": c if o is None else o, "h": h, "l": lo, "c": c}


def stock(sym="SRF", rv=6.0, more=(), atr=4.0):
    """09:15-09:30 between 98 and 102, 09:30-09:45 between 99 and 101."""
    bars = [bar(t, 102, 98) for t in ("09:15", "09:20", "09:25")] + [bar(t, 101, 99) for t in ("09:30", "09:35", "09:40")]
    return {"symbol": sym, "atr_rs": atr, "rv": [["09:30", rv], ["09:45", rv + 1]], "candles": bars + list(more)}


def scan(*picks, day=DAY):
    return {"info": {"day": day}, "picks": list(picks)}


def test_picks_the_five_loudest_of_a_finished_window():
    many = scan(*[stock(f"S{i}", 5 + i) for i in range(7)], stock("QUIET", 2), stock("JUMPY", 9, atr=8.0), {**stock("NIFTY", 9), "is_index": True})
    assert [p["sym"] for p in B.plans(many, "orb5")] == ["S6", "S5", "S4", "S3", "S2"]
    p = B.plans(many, "orb945")[0]
    assert (p["hi"], p["lo"], p["rvol"], p["broke"]) == (101, 99, 12, None)
    half = stock()
    half["candles"] = half["candles"][:5]
    assert B.plans(scan(half), "orb945") is None and B.plans(scan(half), "orb5")      # the 09:45 candle isn't finished


def test_told_once_at_the_live_price():
    w = B.Watch()
    w.scan(scan(stock()))
    assert w.check({"SRF": [100.5]}, at(9, 51)) == []
    (s,) = w.check({"SRF": [101.2]}, at(9, 52))                                       # past 101, not past 102
    assert (s["source"], s["side"], s["entry"], s["stop"], s["skip"]) == ("orb945", "buy", 101.2, 99.05, None)   # SL half an ATR from the level
    assert w.check({"SRF": [101.3]}, at(9, 53)) == []
    (s,) = w.check({"SRF": [97.0]}, at(10, 5))                                        # the 09:30 range, the other side
    assert (s["source"], s["side"], s["entry"], s["stop"]) == ("orb5", "sell", 97.0, 99.95)


def test_a_break_before_the_scan_is_not_traded():
    w = B.Watch()
    w.scan(scan(stock(more=[bar("09:45", 101.5, 100)])))
    (s,) = w.check({"SRF": [101.4]}, at(9, 51))
    assert s["skip"] == B.SOON and s["at"] == "09:45"
    b, st = P._fresh(), L.State()
    rec = V.decide(b, st, s, at(9, 51), None)
    assert not rec["taken"] and rec["why"] == B.SOON and not rec["lesson"]


def test_another_days_scan_is_never_traded():
    """24 Dec's plan was traded on 28 Dec, 30 Dec and 1 Jan."""
    w = B.Watch()
    w.scan(scan(stock(), day="2027-01-01"))
    assert w.check({"SRF": [105.0]}, at(10, 0)) == []


def test_after_a_restart_an_old_break_is_not_entered_late():
    w = B.Watch()
    w.scan(scan(stock(more=[bar("09:45", 100.5, 99.5), bar("09:50", 101.5, 100), bar("09:55", 101.5, 100)])))
    (s,) = w.check({"SRF": [101.8]}, at(10, 4))
    assert s["source"] == "orb945" and "wasn't watching" in s["skip"]


def test_replay_follows_the_trailing_sl():
    more = [bar("09:45", 100.5, 99.5), bar("09:50", 101.5, 100.9, 101.3, 101.0), bar("09:55", 105.5, 101.2, 105.4), bar("10:00", 105.4, 104.0, 104.1, 105.4)]
    (s,) = [x for x in B.replay(scan(stock(more=more)), P.trail_r, 0.05) if x["source"] == "orb945"]
    # in at 101.05, SL 99.05: 2R at 105.05; 105.5 locks 2R, and the next candle falls through it
    assert s["entry"] == 101.05 and s["trail"] == 105.05 and "trailing stop at 10:00" == s["ended"] and s["r"] == pytest.approx(1.95)


def test_the_trail_lives_through_save_and_load(tmp_path, monkeypatch):
    from aitrader import live_px
    monkeypatch.setattr(P, "BOOK", tmp_path / "b.json"), monkeypatch.setattr(P, "STATE", tmp_path / "s.json")
    monkeypatch.setattr(P.load_book, "__defaults__", (tmp_path / "b.json",)), monkeypatch.setattr(P.save_book, "__defaults__", (tmp_path / "b.json",))
    monkeypatch.setattr(V, "SETTINGS", tmp_path / "set.json"), monkeypatch.setattr(V, "_tell", lambda text: None), monkeypatch.setattr(V, "_nifty", lambda *a: 0.0)
    w = B.Watch()
    monkeypatch.setattr(B, "WATCH", w)
    V._SEEN.clear()
    px = {}
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: dict(px))
    b = P._fresh()
    b["started"] = DAY
    P.save_book(b)
    w.scan(scan(stock()))

    def go(price, *t):
        px["SRF"] = [price]
        V.tick(at(*t))
        return P.load_book()["today"]["signals"][0]

    assert go(101.05, 9, 52)["taken"]
    V._SAVED["t"] = 1e12                                                              # no save by the minute: what it knows must not need one
    go(105.3, 9, 53), go(105.1, 9, 54)
    assert go(105.2, 9, 55)["trail"] == 105.05
    x = go(105.0, 9, 56)
    assert x["state"] == "closed" and "trailing stop" in x["ended"] and x["r"] == pytest.approx(1.925, abs=0.01)
