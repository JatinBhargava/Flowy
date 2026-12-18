from datetime import datetime

from aitrader import intraday5 as I
from aitrader.config import IST


def _bars(path, start="09:15"):
    h, m = map(int, start.split(":"))
    out = []
    for k, (o, hi, lo, c) in enumerate(path):
        t = h * 60 + m + 5 * k
        out.append({"t": f"{t // 60:02d}:{t % 60:02d}", "o": o, "h": hi, "l": lo, "c": c})
    return out


def _pick(sym, side, entry, stop, target, path):
    return {"symbol": sym, "side": side, "entry": entry, "stop": stop, "target": target, "rvol": 6.0, "candles": _bars(path)}


RANGE = [(100, 101, 99, 100)] * 3                               # 09:15–09:25: the opening range 99–101


def test_long_hits_target_short_hits_stop_untriggered_is_none():
    win = I.trade(_pick("A", "LONG", 101.05, 99, 105.15, RANGE + [(100.5, 101.5, 100.4, 101.2), (101.2, 106, 101, 105.5)]), 200_000)
    assert win["why"] == "target" and win["net"] > 0 and win["qty"] == int(min(2000 / 2.05, 200_000 * 5 / 5 / win["entry"]))
    loss = I.trade(_pick("B", "SHORT", 98.95, 101, 94.85, RANGE + [(99.2, 99.3, 98.8, 99), (99, 101.5, 98.9, 101.2)]), 200_000)
    assert loss["why"] == "stopped" and loss["net"] < 0 and abs(loss["r"] + 1) < 0.1
    assert I.trade(_pick("C", "LONG", 101.05, 99, 105.15, RANGE + [(100, 100.8, 99.5, 100.2)] * 5), 200_000) is None


def test_settle_books_once_after_the_close_and_only_from_the_start_day(tmp_path, monkeypatch):
    monkeypatch.setattr(I, "STATE", tmp_path / "i5.json")
    first_run = datetime(2026, 12, 5, 12, 0, tzinfo=IST)            # a Saturday: Friday is before the start, not booked
    friday = {"info": {"day": "2026-12-04", "as_of": "15:30", "market_open": False},
              "picks": [_pick("A", "LONG", 101.05, 99, 105.15, RANGE + [(101, 106, 101, 105.5)])]}
    st = I.settle(friday, now=first_run)
    assert st["started"] == "2026-12-05" and st["days"] == [] and st["equity"] == I.CAPITAL
    monday = {"info": {"day": "2026-12-07", "as_of": "15:30", "market_open": False},
              "picks": [_pick("A", "LONG", 101.05, 99, 105.15, RANGE + [(101, 106, 101, 105.5)]),
                        _pick("B", "SHORT", 98.95, 101, 94.85, RANGE + [(99, 101.5, 98.9, 101.2)])]}
    midday = {**monday, "info": {**monday["info"], "as_of": "11:00", "market_open": True}}
    assert I.settle(midday, now=datetime(2026, 12, 7, 11, 0, tzinfo=IST))["days"] == []          # not over yet
    st = I.settle(monday, now=datetime(2026, 12, 7, 15, 40, tzinfo=IST))
    assert len(st["days"]) == 1 and len(st["days"][0]["trades"]) == 2
    assert abs(st["equity"] - (I.CAPITAL + st["days"][0]["net"])) < 0.01
    again = I.settle(monday, now=datetime(2026, 12, 7, 16, 0, tzinfo=IST))
    assert len(again["days"]) == 1                                                                # booked once
    v = I.view()
    assert v["trades"] == 2 and v["days_traded"] == 1 and v["recent"][0]["day"] == "2026-12-07"


def test_books_keep_separate_purses(tmp_path, monkeypatch):
    monkeypatch.setattr(I, "STATE", tmp_path / "a.json")
    monkeypatch.setitem(I.BOOKS["orb2"], "state", tmp_path / "b.json")
    day = {"info": {"day": "2026-12-07", "as_of": "15:30", "market_open": False},
           "picks": [_pick("A", "LONG", 101.05, 99, 105.15, RANGE + [(101, 106, 101, 105.5)])]}
    now = datetime(2026, 12, 7, 15, 40, tzinfo=IST)
    I.settle(day, now=now, book="orb2")
    assert I.load("orb2")["days"] and not I.load("orb5")["days"]
    assert I.view("orb2")["label"] == "ORB · RVOL ≥ 2" and I.BOOKS["orb2"]["payload"]["min_rvol"] == 2


def _c(pick, colour):
    return pick | {"or_high": 101, "or_low": 99, "or_color": colour, "atr_rs": 10.0, "price": 100}


def test_colour_rule_books_only_breaks_the_colours_way(tmp_path, monkeypatch):
    """ORB · RVOL ≥ 2: a green range broken up is traded; a green range broken down first, a red range broken up first,
    and a flat range are skipped (kept in the day's 'skipped'); its slot stays empty."""
    monkeypatch.setitem(I.BOOKS["orb2"], "state", tmp_path / "b.json")
    up = RANGE + [(101, 106, 101, 105.5)]
    down_then_up = RANGE + [(99.5, 99.8, 98.5, 98.8), (98.8, 106, 98.7, 105.5)]
    day = {"info": {"day": "2026-12-10", "as_of": "15:30", "market_open": False},
           "picks": [_c(_pick("A", "LONG", 101.05, 99, 105.15, up), "green"),
                     _c(_pick("B", "SHORT", 98.95, 101, 94.85, down_then_up), "green"),
                     _c(_pick("C", "LONG", 101.05, 99, 105.15, up), "red"),
                     _c(_pick("D", "LONG", 101.05, 99, 105.15, up), "flat")]}
    st = I.settle(day, now=datetime(2026, 12, 10, 15, 40, tzinfo=IST), book="orb2")
    d = st["days"][0]
    assert [t["sym"] for t in d["trades"]] == ["A"]
    assert set(d["skipped"]) == {"B", "C", "D"} and "against the green range" in d["skipped"]["B"]
    assert "flat range" in d["skipped"]["D"]


def test_strong_red_rule_books_no_sell_after_a_weak_red_range(tmp_path, monkeypatch):
    """The strong-red rule when on (ORB · RVOL ≥ 2 had it 11–18 Dec 2026): a red range that closed off its low (above
    its lowest 30 %) books no sell, even on a clean break down; a strong one does."""
    monkeypatch.setitem(I.BOOKS["orb2"], "state", tmp_path / "b.json")
    monkeypatch.setitem(I.BOOKS["orb2"], "red_close", 0.3)
    down = RANGE + [(99.5, 99.8, 98.5, 98.8)]
    strong = _c(_pick("S", "SHORT", 98.95, 101, 94.85, down), "red") | {"or_open": 100.8, "or_close": 99.3}
    weak = _c(_pick("W", "SHORT", 98.95, 101, 94.85, down), "red") | {"or_open": 100.8, "or_close": 100.2}
    day = {"info": {"day": "2026-12-11", "as_of": "15:30", "market_open": False}, "picks": [strong, weak]}
    d = I.settle(day, now=datetime(2026, 12, 11, 15, 40, tzinfo=IST), book="orb2")["days"][0]
    assert [t["sym"] for t in d["trades"]] == ["S"]
    assert "closed off its low (60% up the range" in d["skipped"]["W"]
    assert I.red_close_skip(weak, None) is None and I.red_close_skip(_c({}, "green") | {"or_close": 101}, 0.3) is None


def test_colour_rule_today_shows_only_the_colours_side(tmp_path, monkeypatch):
    monkeypatch.setitem(I.BOOKS["orb2"], "state", tmp_path / "b.json")
    waiting = _c({"symbol": "R", "side": "LONG", "entry": 101.05, "stop": 99, "target": 105.15, "state": "wait",
                  "rvol": 4.0, "candles": _bars(RANGE + [(100, 100.5, 99.5, 100.2)])}, "red")
    wrong = _c(_pick("W", "LONG", 101.05, 99, 105.15, RANGE + [(101, 102, 100.9, 101.8)]), "red")
    scan = {"info": {"day": "2026-12-10", "as_of": "09:40", "market_open": True}, "picks": [waiting, wrong]}
    I.live(scan, now=datetime(2026, 12, 10, 9, 40, tzinfo=IST), book="orb2")
    r, w = I.load("orb2")["today"]["plans"]
    assert r["side"] == "SHORT" and r["entry"] == 98.95 and "only a sell below" in r["status"]
    assert w["state"] == "skip" and "against the red range" in w["status"]


def test_order_book_records_entries_through_the_day_and_exits(tmp_path, monkeypatch):
    """ORB · RVOL ≥ 2's order book: an entry is written by the first run that sees it (with that run's time), an exit once
    the trade is out; the square-off only after the close. A skipped stock writes nothing."""
    monkeypatch.setitem(I.BOOKS["orb2"], "state", tmp_path / "b.json")
    morning = RANGE + [(100.5, 101.5, 100.4, 101.2), (101.2, 101.6, 101, 101.4)]          # A filled 09:30, still running
    a = _c(_pick("A", "LONG", 101.05, 99, 105.15, morning), "green")
    b = _c(_pick("B", "SHORT", 98.95, 101, 94.85, RANGE + [(99.2, 99.3, 98.8, 99), (99, 101.5, 98.9, 101.2)]), "red")
    skip = _c(_pick("S", "LONG", 101.05, 99, 105.15, RANGE + [(101, 102, 100.9, 101.8)]), "red")
    day = "2026-12-10"
    I.live({"info": {"day": day, "as_of": "09:40", "market_open": True}, "picks": [a, b, skip]},
           now=datetime(2026, 12, 10, 9, 41, tzinfo=IST), book="orb2")
    rows = I.orders("orb2")
    assert [(r["sym"], r["kind"], r["side"], r["at"]) for r in rows] == [
        ("A", "ENTRY", "BUY", "09:30"), ("B", "ENTRY", "SELL", "09:30"), ("B", "EXIT", "BUY", "09:35")]
    assert rows[0]["seen_at"].startswith("2026-12-10T09:41") and rows[0]["qty"] > 0 and rows[2]["reason"] == "stopped"
    # later: the same entries again (seen_at kept), then after the close A is squared off
    I.live({"info": {"day": day, "as_of": "11:00", "market_open": True}, "picks": [a, b, skip]},
           now=datetime(2026, 12, 10, 11, 0, tzinfo=IST), book="orb2")
    assert len(I.orders("orb2")) == 3 and I.orders("orb2")[0]["seen_at"].startswith("2026-12-10T09:41")
    I.settle({"info": {"day": day, "as_of": "15:30", "market_open": False}, "picks": [a, b, skip]},
             now=datetime(2026, 12, 10, 15, 40, tzinfo=IST), book="orb2")
    rows = I.orders("orb2", day)
    assert ("A", "EXIT", "15:14") in [(r["sym"], r["kind"], r["at"]) for r in rows] and len(rows) == 4
    assert I.view("orb2")["orders"] == rows and I.view("orb5")["orders"] is None


def test_cutoff_is_12_00_through_11_dec_then_15_00(tmp_path, monkeypatch):
    """ORB · RVOL ≥ 2: through 11 Dec 2026 a break in the 11:55 candle is traded, one in the 12:00 candle is not; from
    12 Dec entries run to 15:00 (user, 11 Dec), so the 12:00 break is traded too (paper book and plans)."""
    monkeypatch.setitem(I.BOOKS["orb2"], "state", tmp_path / "b.json")
    quiet = [(100, 100.8, 99.2, 100)] * 30                               # 09:30 … 11:55-ish: inside the range
    early = _c(_pick("E", "LONG", 101.05, 99, 105.15, RANGE + quiet[:29] + [(100.5, 102, 100.4, 101.8)] * 3), "green")
    late = _c(_pick("L", "LONG", 101.05, 99, 105.15, RANGE + quiet + [(100.5, 102, 100.4, 101.8)] * 3), "green")
    assert [b["t"] for b in early["candles"] if b["h"] >= 101.05][0] == "11:55"
    assert [b["t"] for b in late["candles"] if b["h"] >= 101.05][0] == "12:00"
    day = {"info": {"day": "2026-12-11", "as_of": "15:30", "market_open": False}, "picks": [early, late]}
    st = I.settle(day, now=datetime(2026, 12, 11, 15, 40, tzinfo=IST), book="orb2")
    assert [t["sym"] for t in st["days"][0]["trades"]] == ["E"]
    I.live({"info": {"day": "2026-12-12", "as_of": "12:10", "market_open": True},
            "picks": [{**early, "state": "active"}, {**late, "state": "active"}]},
           now=datetime(2026, 12, 12, 12, 10, tzinfo=IST), book="orb2")
    e, l = I.load("orb2")["today"]["plans"]
    assert e["state"] != "skip" and l["state"] != "skip"                # 12 Dec: entries until 15:00
    st = I.settle({"info": {"day": "2026-12-12", "as_of": "15:30", "market_open": False}, "picks": [early, late]},
                  now=datetime(2026, 12, 12, 15, 40, tzinfo=IST), book="orb2")
    assert [t["sym"] for t in st["days"][-1]["trades"]] == ["E", "L"]


def test_books_rank_on_the_opening_range_like_real_orders():
    for b in (*I.BOOKS.values(), *I.LAB_BOOKS.values()):
        assert b["payload"]["rvol_window"] == "or"


def test_the_days_list_is_fixed_at_the_first_run_and_late_movers_are_shown_not_traded(tmp_path, monkeypatch):
    monkeypatch.setattr(I, "STATE", tmp_path / "i5.json")
    a = {**_pick("A", "LONG", 101.05, 99, 105.15, RANGE + [(101, 106, 101, 105.5)]), "or_color": "green", "atr_pct": 3.0}
    b = {**_pick("B", "SHORT", 98.95, 101, 94.85, RANGE + [(99, 99.2, 98.8, 99)]), "or_color": "red", "atr_pct": 2.0}
    late = {**_pick("L", "SHORT", 49.95, 51, 47.85, RANGE), "rvol": 12.0, "status": "broke below OR low"}
    info = {"day": "2026-12-11", "as_of": "09:35", "market_open": True}
    I.live({"info": info, "picks": [a, b]}, now=datetime(2026, 12, 11, 9, 36, tzinfo=IST),
           now_scan={"picks": [late, a]})
    t = I.load()["today"]
    assert [x["symbol"] for x in t["list"]] == ["A", "B"] and t["list"][0]["rank"] == 1
    assert [x["symbol"] for x in t["late"]] == ["L"] and t["late"][0]["rvol"] == 12.0
    # a later run sees another order (it can't with rvol_window "or", but the record must not move either way)
    I.live({"info": {**info, "as_of": "11:00"}, "picks": [b, a]}, now=datetime(2026, 12, 11, 11, 1, tzinfo=IST))
    t = I.load()["today"]
    assert [x["symbol"] for x in t["list"]] == ["A", "B"] and [x["symbol"] for x in t["late"]] == ["L"]
    st = I.settle({"info": {**info, "as_of": "15:30", "market_open": False}, "picks": [a, b]},
                  now=datetime(2026, 12, 11, 15, 40, tzinfo=IST))
    d = st["days"][-1]
    assert [x["symbol"] for x in d["list"]] == ["A", "B"] and d["late"][0]["symbol"] == "L"
    assert {t["sym"] for t in d["trades"]} <= {"A", "B"}             # a late mover is never booked
