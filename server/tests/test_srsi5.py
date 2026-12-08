from datetime import datetime

from aitrader import srsi5
from aitrader.config import IST


def _sig(at, hit=None, entry=100.0, stop=99.0, target=102.0, exit=None, side="buy", w=15):
    return {"side": side, "w": w, "at": at, "entry": entry, "stop": stop, "target": target, "hit": hit, "hit_at": "11:00",
            "exit": exit}


def _row(sym, sigs, w=60, m=60, time="12:00"):
    return {"sym": sym, "day": "2026-12-08", "time": time, "rsi_w": w, "rsi_m": m, "signals": sigs}


def test_picks_follow_the_rules():
    rows = [_row("A", [_sig("10:30")]),
            _row("B", [_sig("10:00", side="sell")]),                 # sells are not taken
            _row("C", [_sig("10:15", w=60)]),                        # only "same 15 min"
            _row("D", [_sig("09:45")], w=45),                        # weekly RSI not above 50
            _row("E", [_sig("15:15")]),                              # too late
            _row("F", [_sig("11:00"), _sig("09:30")]),               # one per stock: its first
            _row("G", [_sig("10:00", stop=None)])]                   # no levels
    assert [(p["sym"], p["sig"]["at"]) for p in srsi5.picks(rows)] == [("F", "09:30"), ("A", "10:30")]


def test_live_then_booked_once(tmp_path, monkeypatch):
    monkeypatch.setattr(srsi5, "STATE", tmp_path / "srsi5.json")
    now = datetime(2026, 12, 8, 11, 0, tzinfo=IST)
    board = {"ok": True, "rows": [_row("A", [_sig("10:30", hit="target", exit=102.0)], time="11:00")]}
    st = srsi5.update(board, now)
    assert st["today"]["plans"][0]["state"] == "target" and st["days"] == []
    done = {"ok": True, "rows": [_row("A", [_sig("10:30", hit="target", exit=102.0)], time="15:30")]}
    st = srsi5.update(done, now.replace(hour=15, minute=45))
    st = srsi5.update(done, now.replace(hour=16))                    # idempotent
    assert len(st["days"]) == 1 and st["today"] is None
    t = st["days"][0]["trades"][0]
    assert t["why"] == "target" and t["qty"] == 1999                 # risk 1% = ₹2,000 ÷ ₹1 → 2,000; value cap ₹2L ÷ ₹100.05 → 1,999
    assert t["net"] < t["gross"] and st["equity"] == round(200_000 + t["net"], 2)
    v = srsi5.view()
    assert v["trades"] == 1 and v["label"] == "RSI Reversal"
