import numpy as np
import pandas as pd

from aitrader import rsi60 as R
from aitrader.gfs15 import wilder_states


def _rsi(c):
    ag, al = wilder_states(np.asarray(c, float), R.N)
    return 100 - 100 / (1 + ag[-1] / al[-1])


def test_live_reading_equals_the_full_calculation():
    rng = np.random.default_rng(1)
    c = 100 + rng.normal(0, 1, 60).cumsum()
    ag, al = wilder_states(c[:-1], R.N)
    st = [c[-2], ag[-1], al[-1]]                       # the state after the last finished period
    assert abs(R.rsi_at(st, np.array([c[-1]]))[0] - _rsi(c)) < 1e-9


def _daily(n=900, drift=0.3):
    idx = pd.bdate_range("2023-01-02", periods=n)
    rng = np.random.default_rng(2)
    c = 100 + (drift + rng.normal(0, 1, n)).cumsum()
    return pd.DataFrame({"open": c, "high": c + 1, "low": c - 1, "close": c, "volume": 1}, index=idx)


def test_states_use_only_days_before_the_session():
    d = _daily()
    session = d.index[-1].date()
    st = R.htf_states(d, session)
    # daily: the last finished day is the one before the session; its RSI is yesterday's reading
    assert abs(st["prev"]["d"] - _rsi(d["close"].to_numpy()[:-1])) < 1e-9
    # changing the session's own close changes nothing in the states
    d2 = d.copy(); d2.iloc[-1, d2.columns.get_loc("close")] = 1.0
    assert R.htf_states(d2, session) == st


def test_stock_flags_the_run_with_all_four_above_60():
    session = pd.Timestamp("2026-12-18")
    t = list(pd.date_range("2026-12-17 09:15", periods=75, freq="5min")) + list(pd.date_range("2026-12-18 09:15", periods=12, freq="5min"))
    c = np.r_[np.linspace(300, 290, 75), np.linspace(290, 291, 6), np.linspace(292, 300, 6)]   # quiet, then up from 09:45
    df = pd.DataFrame({"open": c, "high": c + .5, "low": c - .5, "close": c}, index=pd.DatetimeIndex(t))
    strong = [250.0, 0.9, 0.1]                                         # RSI 90 on month / week / day at ~250
    st = {"m": strong, "w": strong, "d": strong}
    out = R.stock(df, st, session.date(), pd.Timestamp("2026-12-18 10:15").to_pydatetime())
    assert out["open"] == 290.0 and out["all"] and out["since"] is not None and out["since"] >= "09:45"
    assert out["rsi_m"] > 60 and out["rsi_5"] > 60 and out["miss"] == []
    low = R.stock(df.assign(open=df["open"] - 150), st, session.date(), pd.Timestamp("2026-12-18 10:15").to_pydatetime())
    assert not low["all"] and "open ≤ ₹200" in low["miss"]


def test_levels_stop_under_the_last_15_minutes_and_target_2r():
    t = pd.date_range("2026-12-18 09:15", periods=8, freq="5min")
    lo = [99, 98.5, 99.2, 99.6, 100.2, 100.5, 101, 102]
    df = pd.DataFrame({"open": 100.0, "high": [x + 1 for x in lo], "low": lo, "close": [x + .5 for x in lo]}, index=t)
    lv = R.levels(df, 3)                                               # signal on the 09:30 candle, entry 100.10
    assert lv["entry"] == 100.1 and lv["sl"] == 98.45 and lv["target"] == round(100.1 + 2 * (100.1 - 98.45), 2)
    assert lv["hit"] is None                                           # 103 high < 103.40 target
    up = df.copy(); up.iloc[7, up.columns.get_loc("high")] = 104
    assert R.levels(up, 3)["hit"] == "target" and R.levels(up, 3)["hit_at"] == "09:50"
    dn = df.copy(); dn.iloc[5, dn.columns.get_loc("low")] = 98.4
    assert R.levels(dn, 3)["hit"] == "sl" and R.levels(dn, 3)["hit_at"] == "09:40"


def test_a_0915_signal_takes_only_that_candles_low():
    t = list(pd.date_range("2026-12-17 15:20", periods=2, freq="5min")) + list(pd.date_range("2026-12-18 09:15", periods=3, freq="5min"))
    df = pd.DataFrame({"open": 100.0, "high": [96, 96, 103, 104, 105], "low": [90, 90, 100, 101, 102],
                       "close": [95, 95, 102, 103, 104]}, index=pd.DatetimeIndex(t))
    assert R.levels(df, 2, 2)["sl"] == 99.95                           # not yesterday's 90


def test_odds_take_the_group_then_fall_back(tmp_path, monkeypatch):
    import json
    tab = {"sessions": 58, "all": {"n": 900, "target": .2, "sl": .55, "none": .25, "avg_r": -.06},
           "by_time": {"09:30–11:00": {"n": 300, "target": .25, "sl": .6, "none": .15, "avg_r": -.02}},
           "cells": {"09:30–11:00": {"< 0.3%": {"n": 100, "target": .37, "sl": .62, "none": .01, "avg_r": .1},
                                     "≥ 1%": {"n": 12, "target": .5, "sl": .1, "none": .4, "avg_r": .9}}}}
    f = tmp_path / "odds.json"
    f.write_text(json.dumps(tab))
    monkeypatch.setattr(R, "ODDS", f)
    monkeypatch.setattr(R, "_ODDS", {})
    assert R.odds("10:05", 0.2)["p_target"] == .37                     # its own group
    o = R.odds("10:05", 1.5)                                           # group too small (12): its time of day
    assert o["p_target"] == .25 and o["p_basis"] == "09:30–11:00"
    assert R.odds("14:00", 0.5)["p_basis"] == "all signals"           # nothing for that time: all signals


def test_the_55_switch_passes_a_5min_rsi_between_55_and_60():
    session = pd.Timestamp("2026-12-18")
    t = list(pd.date_range("2026-12-17 09:15", periods=75, freq="5min")) + list(pd.date_range("2026-12-18 09:15", periods=12, freq="5min"))
    rng = np.random.default_rng(3)
    c = 300 + np.r_[rng.normal(0, .4, 75).cumsum(), np.zeros(12)]
    up = np.r_[np.zeros(75), np.tile([.42, -.38], 6)].cumsum()        # a gentle drift up today: 5-min RSI in the 50s
    c = c + up
    df = pd.DataFrame({"open": c, "high": c + .3, "low": c - .3, "close": c}, index=pd.DatetimeIndex(t))
    strong = [250.0, 0.9, 0.1]
    st = {"m": strong, "w": strong, "d": strong}
    out = R.stock(df, st, session.date(), pd.Timestamp("2026-12-18 10:15").to_pydatetime())
    r5 = out["rsi_5"]
    alt = out["r5_55"]
    assert alt["all"] == (r5 > 55) and out["all"] == (r5 > 60)
    if 55 < r5 <= 60:                                                  # the case the switch is for
        assert not out["all"] and "5-min" in out["miss"] and alt["all"] and alt["miss"] == []


def _day(bars):
    """(open, high, low, close) 5-minute candles from 09:15."""
    idx = pd.date_range("2026-12-21 09:15", periods=len(bars), freq="5min")
    return pd.DataFrame(bars, columns=["open", "high", "low", "close"], index=idx, dtype=float)


def test_orb2_levels_cap_the_stop_at_half_atr_and_lock_at_2r():
    rng = [(100, 101, 99, 100.5), (100.5, 102, 100, 101), (101, 103, 100.5, 102.5)]   # green, 99–103
    assert R.orb2(_day(rng[:2]), 4.0) is None                          # range not finished
    o = R.orb2(_day(rng), 4.0)
    assert (o["hi"], o["lo"], o["color"], o["entry"]) == (103, 99, "green", 103.05)
    assert o["sl"] == 101.05 and o["capped"]                            # entry − 0.5 × ATR 4, above the range low
    assert o["lock"] == 107.05 and o["step"] == 1.0 and o["state"] == "wait"
    assert R.orb2(_day(rng), None)["sl"] == 99 and not R.orb2(_day(rng), None)["capped"]


def test_orb2_buy_fills_locks_at_2r_and_exits_there():
    bars = [(100, 101, 99, 100.5), (100.5, 102, 100, 101), (101, 103, 100.5, 102.5),
            (102.5, 103.5, 102, 103.2),                                # 09:30 fills at 103.05
            (103.2, 107.5, 103, 107),                                  # 09:35 reaches 2.2R: stop to 2R (107.05)
            (107, 107.2, 106.5, 106.8)]                                # 09:40 falls through it
    o = R.orb2(_day(bars), 4.0)
    assert (o["state"], o["in_at"], o["out_at"], o["locked_r"], o["exit"], o["r"]) == ("locked", "09:30", "09:40", 2.0, 107.0, 1.98)
    o = R.orb2(_day(bars[:5]), 4.0)
    assert o["state"] == "in" and o["stop_now"] == 107.05 and o["first"] == "up"


def test_orb2_says_when_the_range_broke_down_first():
    bars = [(100, 101, 99, 100.5), (100.5, 102, 100, 101), (101, 103, 100.5, 102.5), (102, 102.2, 98.5, 98.8)]
    o = R.orb2(_day(bars), 4.0)
    assert o["first"] == "down" and o["state"] == "wait"


def _daily_files(folder, last: str, written: str, n=20):
    import os
    from aitrader.config import IST
    days = pd.bdate_range(end=last, periods=900)
    k = np.busday_count("2023-01-02", days.values.astype("datetime64[D]"))   # a price by date, not by row
    c = 200 + k / 3 + (k % 2)                                          # rising, with small falls: RSI high on all three
    d = pd.DataFrame({"open": c, "high": c + 1, "low": c - 1, "close": c, "volume": 1.0, "close_raw": c}, index=days)
    ts = pd.Timestamp(written).tz_localize(IST).timestamp()
    for k in range(n):
        p = folder / f"S{k}.csv"
        d.to_csv(p)
        os.utime(p, (ts, ts))


def _setup(tmp_path, monkeypatch):
    from aitrader import signal_board as SB
    stocks = tmp_path / "stocks"
    stocks.mkdir()
    monkeypatch.setattr(SB, "STOCKS", stocks)
    monkeypatch.setattr(SB, "universe", lambda: pd.DataFrame({"name": "x"}, index=[f"S{k}" for k in range(20)]))
    monkeypatch.setattr(R, "DIR", tmp_path / "rsi60")
    return stocks


def test_shortlist_is_built_again_once_the_last_close_is_downloaded(tmp_path, monkeypatch):
    from datetime import date, datetime
    stocks = _setup(tmp_path, monkeypatch)
    tue = date(2026, 12, 22)
    _daily_files(stocks, "2026-12-18", "2026-12-18 16:30")
    old = R.shortlist(tue, datetime(2026, 12, 21, 15, 31))             # Monday 15:31: only Friday's closes yet
    assert len(old) == 20 and {r["asof"] for r in old} == {"2026-12-18"}
    _daily_files(stocks, "2026-12-21", "2026-12-21 16:33")
    new = R.shortlist(tue, datetime(2026, 12, 21, 16, 40))
    assert {r["asof"] for r in new} == {"2026-12-21"} and new[0]["d"] != old[0]["d"]
    monkeypatch.setattr(R, "htf_states", None)                         # same closes: read from the file, not built
    assert R.shortlist(tue, datetime(2026, 12, 22, 9, 20)) == new


def test_shortlist_stays_as_used_once_the_session_is_under_way(tmp_path, monkeypatch):
    from datetime import date, datetime
    stocks = _setup(tmp_path, monkeypatch)
    tue = date(2026, 12, 22)
    _daily_files(stocks, "2026-12-18", "2026-12-18 16:30")
    old = R.shortlist(tue, datetime(2026, 12, 21, 15, 31))
    _daily_files(stocks, "2026-12-21", "2026-12-21 16:33")
    assert R.shortlist(tue, datetime(2026, 12, 22, 11, 0)) == old


def test_data_asof_skips_unfinished_candles_and_half_done_downloads(tmp_path, monkeypatch):
    from datetime import date
    stocks = _setup(tmp_path, monkeypatch)
    tue = date(2026, 12, 22)
    assert R.data_asof(tue) is None
    _daily_files(stocks, "2026-12-21", "2026-12-21 10:28")             # written in market hours: Monday not finished
    assert R.data_asof(tue) == date(2026, 12, 18)
    _daily_files(stocks, "2026-12-21", "2026-12-21 16:33", n=10)       # half of the files downloaded
    assert R.data_asof(tue) == date(2026, 12, 18)
    _daily_files(stocks, "2026-12-21", "2026-12-21 16:33")
    assert R.data_asof(tue) == date(2026, 12, 21)
    assert R.data_asof(date(2026, 12, 21)) == date(2026, 12, 18)       # the session's own candle never counts


def test_shortlist_cleanup_deletes_the_oldest_lists_first(tmp_path, monkeypatch):
    from datetime import date, datetime
    from pathlib import Path
    _daily_files(_setup(tmp_path, monkeypatch), "2026-12-22", "2026-12-22 16:33", n=1)
    R.DIR.mkdir()
    for d in ("20261217", "20261218", "20261221", "20261222"):
        (R.DIR / f"shortlist-{d}.json").write_text("[]")
    real = Path.glob                                                   # the disk may list them in any order: newest first
    monkeypatch.setattr(Path, "glob", lambda self, pat: iter(sorted(real(self, pat), reverse=True)))
    R.shortlist(date(2026, 12, 23), datetime(2026, 12, 22, 16, 40))
    assert sorted(p.name[10:18] for p in real(R.DIR, "shortlist-*.json")) == ["20261221", "20261222", "20261223"]


def test_hold_price_is_where_the_rsi_reads_60():
    for st in ([100.0, 1.0, 1.0], [100.0, 2.0, 0.5], [250.0, 0.9, 0.6]):   # below 60 now, above it, exactly on it
        p = R.hold_price(st)
        assert abs(float(R.rsi_at(st, np.array([p]))[0]) - 60) < 1e-6
        assert R.rsi_at(st, np.array([p + 1]))[0] > 60 > R.rsi_at(st, np.array([p - 1]))[0]


def test_picks_need_all_three_above_60_and_lead_with_the_widest_day():
    from datetime import date
    st = [300.0, 2.0, 0.5]

    def row(sym, m=65, atr=9.0, close=300.0):
        return {"sym": sym, "name": sym, "prev": {"m": m, "w": 65, "d": 65}, "m": st, "w": st,
                "d": [close, 2.0, 0.5], "atr": atr, "asof": "2026-12-22"}
    got = R.picks([row("CALM", atr=3.0), row("WIDE", atr=15.0), row("SHORT", m=58), row("CHEAP", close=150.0),
                   row("NOATR", atr=None)], date(2026, 12, 23))
    assert [x["sym"] for x in got["rows"]] == ["WIDE", "CALM"] and got["of"] == 2
    assert got["for"] == "2026-12-23" and got["asof"] == "2026-12-22"
    assert got["rows"][0]["range_pct"] == 5.0 and got["rows"][0]["above"] < 300
    many = R.picks([row(f"S{k}", atr=1.0 + k) for k in range(15)], date(2026, 12, 23))
    assert len(many["rows"]) == R.PICKS_N and many["of"] == 15


def test_pivots_come_from_the_last_finished_day_at_traded_prices():
    from datetime import date
    d = pd.DataFrame({"open": 0.0, "high": [50.0, 110.0, 999.0], "low": [40.0, 100.0, 1.0], "close": [45.0, 105.0, 500.0]},
                     index=pd.to_datetime(["2026-12-21", "2026-12-22", "2026-12-23"]))
    v = R.pivots(d, date(2026, 12, 23))                                # the session's own candle is not used
    assert v == {"day": "2026-12-22", "p": 105.0, "r1": 110.0, "r2": 115.0, "s1": 100.0, "s2": 95.0}
    half = d.assign(**{k: d[k] / 2 for k in ("high", "low", "close")}, close_raw=d["close"])   # lowered for a dividend since
    assert R.pivots(half, date(2026, 12, 23)) == v
    assert R.pivots(d, date(2026, 12, 21)) is None


def test_the_chart_is_the_last_two_days_in_15_minute_candles():
    t = [x for day in ("2026-12-18", "2026-12-21", "2026-12-22") for x in pd.date_range(f"{day} 09:15", periods=6, freq="5min")]
    c = np.arange(18.0) + 100
    out = R.chart(pd.DataFrame({"open": c, "high": c + 2, "low": c - 2, "close": c + 1}, index=pd.DatetimeIndex(t)))
    assert out["t"] == ["21 Dec 09:15", "21 Dec 09:30", "22 Dec 09:15", "22 Dec 09:30"]
    assert (out["o"][0], out["h"][0], out["l"][0], out["c"][0]) == (106, 110, 104, 109)


def test_the_board_keeps_its_charts_apart(monkeypatch):
    monkeypatch.setattr(R, "build", lambda now: {"session": "2026-12-23", "rows": [], "charts": {"A": {"c": [1]}}})
    b = R.Board()
    assert "charts" not in b.refresh() and b.charts["charts"] == {"A": {"c": [1]}}


def test_weekly_levels_leave_this_week_out_and_keep_the_day_of_the_cross():
    from datetime import date
    days = ["2025-12-01", "2026-02-18", "2026-12-14", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23"]
    d = pd.DataFrame({"high": [900.0, 264.5, 262.0, 255.0, 261.0, 267.0, 999.0], "low": [1.0, 250.0, 247.0, 249.0, 251.0, 254.0, 2.0],
                      "close": 255.0}, index=pd.to_datetime(days))
    w = R.weekly(d, date(2026, 12, 23))                                # Wednesday: its own candle is not used
    assert (w["hi"], w["hi_day"], w["pl"], w["pl_day"]) == (264.5, "2026-02-18", 247.0, "2026-12-14")   # 900: over 52 weeks ago
    assert (w["wh"], w["wl"], w["up"], w["dn"]) == (267.0, 251.0, "2026-12-22", None)
    t = R.week_day(w, "2026-12-23", 271.0, 246.0)
    assert (t["wh"], t["wl"], t["up"], t["dn"], t["hi"], t["pl"]) == (271.0, 246.0, "2026-12-22", "2026-12-23", 264.5, 247.0)
    half = d.assign(**{k: d[k] / 2 for k in ("high", "low", "close")}, close_raw=d["close"])            # lowered for a dividend
    assert R.weekly(half, date(2026, 12, 23)) == w
    m = R.weekly(d, date(2026, 12, 21))                                # Monday: nothing of this week yet
    assert m["wh"] is None and m["up"] is None and R.week_day(m, "2026-12-21", 261.0, 251.0)["wh"] == 261.0
    assert R.weekly(d, date(2025, 12, 1)) is None


def test_every_signal_of_the_day_is_kept_with_its_own_result():
    t = pd.DatetimeIndex(list(pd.date_range("2026-12-22 15:20", periods=2, freq="5min")) + list(pd.date_range("2026-12-23 09:15", periods=9, freq="5min")))
    c = [50, 50, 100, 100, 104, 104, 104, 100, 100, 100, 100]
    d = pd.DataFrame({"open": c, "high": [x + .5 for x in c], "low": [x - 1.0 for x in c], "close": c}, index=t, dtype=float)
    ok = np.array([False, True, True, False, True, False, False, True, True])
    out = R._signals(ok, t[2:].strftime("%H:%M"), d, 9)
    # 09:20 at 100 (SL 98.95, target 102.10): 104.5 on the next candle; 09:35 at 104 falls to 99 on the next one; the
    # run from 09:50 is one signal, still open. Then the target, and the highest price on the way: the target once reached;
    # 09:35 fell on the very next candle, so nothing above its entry counts; 09:50 has been up to 100.5
    assert out == [["09:20", 100.0, "target", "09:25", 102.1, 102.1, 102.1], ["09:35", 104.0, "sl", "09:40", 102.95, 106.1, 104.0],
                   ["09:50", 100.0, None, None, 100.0, 102.1, 100.5]]
    assert R._signals(np.zeros(9, bool), t[2:].strftime("%H:%M"), d, 9) == []
