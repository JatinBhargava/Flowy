from datetime import date, datetime

import numpy as np
import pandas as pd

from aitrader import rsi60_green as G


def _lv(**kw):
    lv = {"entry": 100.0, "sl": 99.0, "target": 102.0, "risk_pct": 1.0, "hit": None, "hit_at": None, "r_now": 0.2,
          "best_r": 0.2, "best_at": "10:00", "now": 100.2, "since": "09:50"}
    lv.update(kw)
    return lv


ROW = {"all": True, "miss": [], "rsi_5": 65, "rsi_d": 70}


def test_calls():
    assert G.call(_lv(hit="target", hit_at="11:00"), ROW, "11:05")[0] == "BOOKED"
    assert G.call(_lv(hit="sl", hit_at="11:00"), ROW, "11:05")[0] == "OUT"
    assert G.call(_lv(), ROW, "15:10")[0] == "EXIT"                              # intraday: out by the close
    assert G.call(_lv(r_now=-0.3), {"all": False, "miss": ["5-min"]}, "11:00")[0] == "EXIT"
    v, _, sl = G.call(_lv(r_now=0.4), {"all": False, "miss": ["5-min"]}, "11:00")
    assert (v, sl) == ("TIGHTEN", 100.0)                                         # broke in profit: SL to entry
    assert G.call(_lv(r_now=1.6), ROW, "11:00")[2] == 101.0                      # +1.5R: trail to +1R
    assert G.call(_lv(r_now=1.1), ROW, "11:00")[2] == 100.0                      # +1R: breakeven
    assert G.call(_lv(r_now=0.1, best_r=1.2), ROW, "11:00")[0] == "TIGHTEN"      # gave it back
    assert G.call(_lv(r_now=0.2), ROW, "11:00")[0] == "HOLD"


def test_tone():
    assert G._tone("Bharat Electronics bags order worth Rs 500 crore") == "+"
    assert G._tone("SEBI imposes penalty on XYZ promoters") == "-"
    assert G._tone("XYZ share price today") == ""
    assert G._short("ABB India Ltd.") == "ABB India"
    assert G._about("Aegis shares rally on LPG deal", "AEGISLOG", "Aegis Logistics Ltd.")
    assert not G._about("India's M&A hits $68 billion", "AEGISLOG", "Aegis Logistics Ltd.")
    assert G._about("360 ONE WAM Q3 profit rises", "360ONE", "360 ONE WAM Ltd.")
    assert not G._about("Sensex falls 360 points", "360ONE", "360 ONE WAM Ltd.")


def _day(path):
    idx = pd.date_range("2026-12-21 09:15", periods=len(path), freq="5min")
    c = np.asarray(path, float)
    return pd.DataFrame({"open": c, "high": c + 0.1, "low": c - 0.1, "close": c, "volume": 1}, index=idx)


def test_track_and_advise_follow_a_pick_after_it_drops_out(tmp_path, monkeypatch):
    monkeypatch.setattr(G, "DIR", tmp_path)
    monkeypatch.setattr(G, "nifty", lambda *a: None)
    d = _day([100, 100.5, 101, 101.2, 101.4, 101.3, 101.0, 100.9])
    lv = G.track(d, "09:20", date(2026, 12, 21))
    assert lv["entry"] == 100.5 and lv["sl"] == 99.85                            # 09:15–09:20 low 99.9 − 0.05
    assert lv["best_at"] == "09:35"
    rows = [{"sym": "AAA", "name": "Aaa Ltd.", "all": True, "since": "09:20", "time": "09:25", "miss": [],
             "rsi_5": 70, "rsi_d": 65, "entry": 100.5, "target": 101.8}]
    now = datetime(2026, 12, 21, 9, 30)
    g = G.advise(rows, {"AAA": d}, date(2026, 12, 21), now, fetch_news=False)
    assert [c["sym"] for c in g["cards"]] == ["AAA"]
    # later it no longer passes and is off the top: still followed, with an exit call
    rows2 = [{"sym": "AAA", "name": "Aaa Ltd.", "all": False, "since": None, "miss": ["5-min"], "rsi_5": 50,
              "rsi_d": 62}]
    g2 = G.advise(rows2, {"AAA": d}, date(2026, 12, 21), datetime(2026, 12, 21, 9, 55), fetch_news=False)
    c = g2["cards"][0]
    assert c["sym"] == "AAA" and not c["in_top"] and c["verdict"] == "TIGHTEN"   # broke, still above entry


def test_picks_the_55_version_top_10_by_target_delta(tmp_path, monkeypatch):
    monkeypatch.setattr(G, "DIR", tmp_path)
    monkeypatch.setattr(G, "nifty", lambda *a: None)
    d = _day([100, 100.5, 101, 101.2, 101.4, 101.3, 101.0, 100.9])
    frames, rows = {}, []
    for k in range(12):                                   # 12 pass at > 55 only, with gaps of 1.0 … 2.1 %
        sym = f"S{k:02d}"
        frames[sym] = d
        rows.append({"sym": sym, "name": sym, "all": False, "since": None, "miss": ["5-min"], "rsi_5": 58, "rsi_d": 65,
                     "r5_55": {"all": True, "since": "09:20", "miss": [], "entry": 100.0, "target": 101.0 + k / 10}})
    rows.append({"sym": "NOPE", "name": "NOPE", "all": True, "since": "09:20", "miss": [], "rsi_5": 70, "rsi_d": 65,
                 "entry": 100.0, "target": 109.0, "r5_55": {"all": False, "since": None, "miss": ["daily"]}})
    g = G.advise(rows, frames, date(2026, 12, 21), datetime(2026, 12, 21, 9, 30), fetch_news=False)
    picked = {c["sym"] for c in g["cards"]}
    assert len(picked) == G.TOP == 10 and "NOPE" not in picked             # the > 55 version decides
    assert picked == {f"S{k:02d}" for k in range(2, 12)}                    # the widest 10 gaps: S11 … S02


def _x(sym, d):
    return {"sym": sym, "entry": 100.0, "sl": 99.0, "target": 100.0 + d, "since": "10:00"}


def test_top5_message_only_on_a_change_of_members():
    top = [_x(s, d) for s, d in (("A", 5), ("B", 4), ("C", 3), ("D", 2), ("E", 1), ("F", 0.5))]
    head, text = G.top5_message([], top, "09:25")
    assert head == "Mr. Green 09:25: first top 5" and "+ A: entry 100.00" in text and "F" not in text.split("now")[1]
    assert G.top5_message(["E", "D", "C", "B", "A"], top, "09:30") is None           # same five, new order: nothing
    head, text = G.top5_message(["A", "B", "C", "D", "Z"], top, "09:35")
    assert head == "Mr. Green 09:35: +E, −Z" and "− Z" in text


def test_top5_alert_in_market_hours_on_the_day_only(monkeypatch):
    sent = []
    import aitrader.notify as N
    monkeypatch.setattr(N, "channel", lambda: "telegram")
    monkeypatch.setattr(N, "send", lambda s, t: sent.append(s))
    monkeypatch.setattr("threading.Thread", lambda target, args, **k: type("T", (), {"start": lambda self: target(*args)})())
    top = [_x("A", 2), _x("B", 1)]
    st = {}
    G.top5_changed(st, top, date(2026, 12, 22), datetime(2026, 12, 22, 16, 30))     # after hours: nothing, no state
    assert sent == [] and "top5" not in st
    G.top5_changed(st, top, date(2026, 12, 22), datetime(2026, 12, 22, 9, 25))
    G.top5_changed(st, top, date(2026, 12, 22), datetime(2026, 12, 22, 9, 30))      # unchanged: no second message
    assert sent == ["Mr. Green 09:25: first top 5"] and st["top5"] == ["A", "B"]
