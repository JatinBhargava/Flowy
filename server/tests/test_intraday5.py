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
