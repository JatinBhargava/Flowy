from datetime import datetime

from aitrader import gfs5 as G
from aitrader.config import IST


def _row(sym, close, day="2026-12-07", time="11:15", d_prev=40.0, signals=()):
    return {"sym": sym, "close": close, "day": day, "time": time, "d_prev": d_prev, "signals": list(signals)}


def _sig(day, time, entry, open_=True, side="long"):
    return {"exit": "d60", "side": side, "day": day, "time": time, "entry": entry, "open": open_}


def test_buys_fresh_signals_only_from_the_start_and_fills_5_slots(tmp_path, monkeypatch):
    monkeypatch.setattr(G, "STATE", tmp_path / "g.json")
    now = datetime(2026, 12, 7, 11, 20, tzinfo=IST)
    rows = [_row(f"S{i}", 100.0, signals=[_sig("2026-12-07", f"10:{15 + i:02d}", 100.0)]) for i in range(7)]
    rows.append(_row("OLD", 100.0, signals=[_sig("2026-12-04", "10:00", 90.0)]))            # before the start: ignored
    rows.append(_row("SHORT", 100.0, signals=[_sig("2026-12-07", "09:45", 100.0, side="short")]))
    st = G.update(rows, now=now)
    assert st["started"] == "2026-12-07" and sorted(st["positions"]) == ["S0", "S1", "S2", "S3", "S4"]
    assert st["skipped"] == 2 and st["cash"] >= 0
    assert all(abs(p["qty"] * 100 - 40_000) < 200 for p in st["positions"].values())         # a fifth of ₹2L each
    again = G.update(rows, now=now)                                                         # same signals: nothing new
    assert sorted(again["positions"]) == sorted(st["positions"]) and again["skipped"] == 2


def test_exits_on_daily_rsi_above_60_next_day_and_on_the_20pct_stop(tmp_path, monkeypatch):
    monkeypatch.setattr(G, "STATE", tmp_path / "g.json")
    d1 = datetime(2026, 12, 7, 11, 20, tzinfo=IST)
    G.update([_row("A", 100.0, signals=[_sig("2026-12-07", "10:15", 100.0)]),
              _row("B", 100.0, signals=[_sig("2026-12-07", "10:30", 100.0)])], now=d1)
    # same day, RSI already high: no exit before the next session
    st = G.update([_row("A", 108.0, d_prev=65), _row("B", 100.0)], now=d1)
    assert set(st["positions"]) == {"A", "B"}
    d2 = datetime(2026, 12, 8, 9, 30, tzinfo=IST)
    st = G.update([_row("A", 110.0, day="2026-12-08", d_prev=62), _row("B", 79.0, day="2026-12-08")], now=d2)
    assert st["positions"] == {}
    why = {c["sym"]: c["why"] for c in st["closed"]}
    assert why == {"A": "daily RSI above 60", "B": "stop 20%"}
    v = G.view()
    assert v["trades"] == 2 and v["win"] == 50.0 and abs(v["value"] - st["cash"]) < 0.01
