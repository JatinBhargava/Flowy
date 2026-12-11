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


def test_trade_times():
    from aitrader import intraday5
    bars = [{"t": t, "o": o, "h": h, "l": l, "c": c} for t, o, h, l, c in
            [("09:30", 100, 100.5, 99.8, 100.2), ("09:35", 100.2, 101.2, 100.1, 101.0),    # fills at 101 in 09:35
             ("09:40", 101.0, 101.5, 100.9, 101.4), ("09:45", 101.4, 103.2, 101.3, 103.0)]]  # target 103 in 09:45
    t = intraday5.trade({"symbol": "X", "side": "LONG", "entry": 101.0, "stop": 100.0, "target": 103.0, "candles": bars}, 200_000)
    assert (t["in_at"], t["out_at"], t["why"]) == ("09:35", "09:45", "target")
    t = intraday5.trade({"symbol": "X", "side": "LONG", "entry": 101.0, "stop": 100.0, "target": 110.0, "candles": bars}, 200_000)
    assert (t["in_at"], t["out_at"], t["why"]) == ("09:35", "15:14", "squared off 15:14")   # the last price before 15:15
    s = srsi5.trade("Y", _sig("10:30", hit="stop", exit=99.0) | {"hit_at": "11:05"}, 200_000)
    assert (s["in_at"], s["out_at"], s["why"]) == ("10:30", "11:00", "stopped")


def test_times_of_older_trades():
    from aitrader import intraday5
    bars = [{"t": t, "o": o, "h": h, "l": l, "c": c} for t, o, h, l, c in
            [("09:30", 100, 100.5, 99.8, 100.2), ("09:35", 100.2, 101.2, 100.1, 101.0),
             ("09:40", 101.0, 101.5, 100.9, 101.4), ("09:45", 101.4, 103.2, 101.3, 103.0)]]
    booked = intraday5.trade({"symbol": "X", "side": "LONG", "entry": 101.0, "stop": 100.0, "target": 103.0, "candles": bars}, 200_000)
    assert intraday5.times_of(booked, bars) == ("09:35", "09:45")              # same answer as when it was booked
    assert intraday5.times_of(booked, []) is None


def test_breakeven_book_and_its_effect():
    from aitrader import intraday5
    # long: entry 101, stop 100 (1R = 1): reaches 102 (1R) in 09:40, falls back through 101 in 09:45
    bars = [{"t": t, "o": o, "h": h, "l": l, "c": c} for t, o, h, l, c in
            [("09:30", 100.5, 101.2, 100.4, 101.1), ("09:35", 101.1, 101.6, 100.9, 101.5),
             ("09:40", 101.5, 102.2, 101.4, 102.0), ("09:45", 102.0, 102.1, 100.6, 100.7),
             ("09:50", 100.7, 100.8, 99.5, 99.6)]]
    pick = {"symbol": "X", "side": "LONG", "entry": 101.0, "stop": 100.0, "target": 103.0, "candles": bars}
    t = intraday5.trade(pick, 200_000, be_r=1.0)
    assert t["why"] == "breakeven" and t["be_at"] == "09:40" and t["out_at"] == "09:45"
    assert t["base_why"] == "stopped" and t["base_out_at"] == "09:50"      # without it: the full stop, a candle later
    assert t["effect"] > 0 and abs(t["effect"] - (t["net"] - t["base_net"])) < 0.02
    plain = intraday5.trade(pick, 200_000)
    assert plain["why"] == "stopped" and "effect" not in plain
    assert intraday5.LAB_BOOKS["orb5be"]["payload"] == intraday5.BOOKS["orb5"]["payload"]
    assert "orb5be" not in intraday5.BOOKS                                   # the Watchlist agent never sees it
    assert intraday5.LAB_BOOKS["orb2be"]["payload"] == intraday5.BOOKS["orb2"]["payload"]
    assert intraday5.LAB_BOOKS["orb2be"]["be_r"] == 1.0
    assert "orb2be" not in intraday5.BOOKS


def test_nifty_orb_day(tmp_path, monkeypatch):
    import pandas as pd
    from aitrader import nifty_orb
    monkeypatch.setattr(nifty_orb, "STATE", tmp_path / "n.json")
    idx = pd.date_range("2026-12-10 09:15", "2026-12-10 15:29", freq="1min")
    px = pd.Series(24000.0, index=idx)
    px[idx.strftime("%H:%M") < "10:15"] = [24000 + (60 if i % 2 else -60) for i in range(60)]   # range 23940–24060 (0.5%)
    px[(idx.strftime("%H:%M") >= "10:40")] = 24100.0                                           # breaks up at 10:40
    df = pd.DataFrame({"open": px, "high": px + 1, "low": px - 1, "close": px, "volume": 1})
    df.iloc[0, df.columns.get_loc("open")] = 24000.0
    p = nifty_orb.day_plan(df, "2026-12-10", final=True)
    assert p["side"] == "LONG" and p["in_at"] == "10:40" and p["trade"]["why"] == "closed 15:29"
    assert p["trade"]["pts"] == 0 and p["trade"]["net"] < 0                                     # costs only
    narrow = df.copy()
    narrow.loc[narrow.index.strftime("%H:%M") < "10:15", ["high", "low", "close"]] = 24000.0
    assert nifty_orb.day_plan(narrow, "2026-12-10", final=True)["state"] == "skip"              # range ≤ 0.5%
    st = nifty_orb.update(df, pd.Timestamp("2026-12-10 15:40", tz="Asia/Kolkata").to_pydatetime())
    st = nifty_orb.update(df, pd.Timestamp("2026-12-10 15:50", tz="Asia/Kolkata").to_pydatetime())
    assert len(st["days"]) == 1 and nifty_orb.view()["trades"] == 1


def test_lab_is_apart_from_the_watchlist(tmp_path, monkeypatch):
    from aitrader import lab, picks
    assert not hasattr(picks.Picker, "update_nifty_orb")
    calls = []
    lb = lab.Lab(scan=lambda cached: (_ for _ in ()).throw(RuntimeError("no scan")), nifty1m=lambda: calls.append(1))
    lb.update()                                     # each experiment fails on its own; nothing raises
    v = lb.view()
    assert v["ok"] and "breakeven" in v and "nifty_orb" in v


def test_lock_at_2r_steps_up():
    """The ORB · RVOL ≥ 2 exit (user, 9 Dec 2026): no sale at 2R; the stop moves to 2R, then to each 0.5R reached."""
    from aitrader import intraday5
    bars = [{"t": t, "o": o, "h": h, "l": l, "c": c} for t, o, h, l, c in
            [("09:30", 99.9, 100.4, 99.8, 100.3),       # fill at 100.0
             ("09:35", 100.3, 102.1, 100.2, 102.0),     # 2.1R: stop → 2R (102.0) from the next candle
             ("09:40", 102.0, 102.7, 102.1, 102.6),     # 2.7R: stop → 2.5R (102.5)
             ("09:45", 102.6, 102.6, 102.3, 102.4)]]    # low 102.3 ≤ 102.5: locked at 2.5R
    pick = {"symbol": "X", "side": "LONG", "entry": 100.0, "stop": 99.0, "target": 102.0, "candles": bars}
    t = intraday5.trade(pick, 200_000, lock=intraday5.BOOKS["orb2"]["lock"])
    assert t["why"] == "locked 2.5R" and t["out_at"] == "09:45" and abs(t["exit"] - 102.5 * (1 - intraday5.SLIP)) < 0.01
    plain = intraday5.trade(pick, 200_000)                                  # the books without a lock: sold at 2R
    assert plain["why"] == "target" and plain["out_at"] == "09:35"
    for book in ("orb5", "orb5be"):                                         # only the RVOL 2 books lock
        assert "lock" not in intraday5._cfg(book)
    assert intraday5.LAB_BOOKS["orb2be"]["lock"] == intraday5.LAB_BOOKS["orb2be"]["base_lock"] == intraday5.BOOKS["orb2"]["lock"]


def test_no_morning_list_before_the_range_is_complete(tmp_path, monkeypatch):
    from datetime import datetime
    from aitrader import intraday5, picks
    from aitrader.config import IST
    monkeypatch.setattr(intraday5, "STATE", tmp_path / "b.json")
    partial = {"info": {"day": "2026-12-10", "as_of": "09:30"},
               "picks": [{"symbol": "DMART", "side": "LONG", "entry": 3495.05, "stop": 3458, "target": 3569, "or_done": False}]}
    intraday5.live(partial, datetime(2026, 12, 10, 9, 30, 30, tzinfo=IST), book="orb5")
    st = intraday5.load("orb5")
    assert st["today"]["plans"] == [] and "forming" in st["today"]["status"]
    assert picks.today_list(partial) == []


def test_weekly_and_monthly_rsi_use_the_close_groww_shows_when_the_file_has_it():
    """Dividend-adjusted closes read high for big dividend payers (PETRONET monthly 64.2 vs Groww's 61.3): the board
    uses close_raw (adjusted for splits and bonuses only) when the daily file has it (user, 11 Dec 2026)."""
    import numpy as np
    import pandas as pd
    from aitrader.srsi import htf_rsi
    idx = pd.bdate_range("2023-01-02", periods=500)
    raw = pd.Series(100 + np.sin(np.arange(500) / 9) * 8, index=idx)
    adj = raw * np.linspace(0.8, 1.0, 500)                    # dividends: older prices shrunk, a steeper climb
    d = pd.DataFrame({"open": adj, "high": adj, "low": adj, "close": adj, "volume": 1, "close_raw": raw})
    with_raw, without = htf_rsi(d), htf_rsi(d.drop(columns=["close_raw"]))
    assert with_raw == htf_rsi(d.assign(close=raw).drop(columns=["close_raw"]))   # the raw close, not the adjusted one
    assert with_raw != without and without[1] > with_raw[1]                        # adjusted reads higher
