from datetime import date, datetime, time, timedelta

import numpy as np
import pandas as pd

from aitrader.config import IST
from aitrader.scanner import ScanConfig, analyse, color_ok, plan, why_not


def _intra(days=22, today_mult=3.0):
    """5-min candles: flat volume profile on past days, 3x volume today, today breaks above its opening range."""
    rows, idx = [], []
    start = date(2026, 10, 1)
    d, made = start, 0
    while made < days:
        if d.weekday() < 5:
            mult = today_mult if made == days - 1 else 1.0
            for k in range(75):
                ts = datetime.combine(d, time(9, 15), IST) + timedelta(minutes=5 * k)
                base = 100.0 if made < days - 1 else 104.0
                px = base + (k * 0.1 if made == days - 1 else 0.0)
                rows.append((px, px + 0.5, px - 0.5, px, 1000.0 * mult)); idx.append(ts)
            made += 1
        d += timedelta(days=1)
    return pd.DataFrame(rows, columns=["open", "high", "low", "close", "volume"], index=pd.DatetimeIndex(idx)), d - timedelta(days=1)


def _daily(day):
    idx = pd.bdate_range(end=day - timedelta(days=1), periods=30)
    c = np.full(len(idx), 100.0)
    return pd.DataFrame({"open": c, "high": c + 1.5, "low": c - 1.5, "close": c, "volume": 1e6}, index=idx)


def test_rvol_gap_and_breakout():
    intra, _ = _intra()
    day = intra.index[-1].date()
    now = datetime.combine(day, time(10, 30), IST)
    r = analyse("TEST", intra, _daily(day), day, now, ScanConfig())
    assert abs(r["rvol"] - 3.0) < 1e-9                       # same-time-of-day comparison
    assert abs(r["gap_pct"] - 4.0) < 1e-9                    # opened 104 vs 100
    assert r["or_done"] and r["broke_up"] and not r["broke_dn"]
    assert abs(r["atr_pct"] - 3.0) < 1e-6                    # 3-point range on 100


def test_plan_sizing_risks_one_percent():
    intra, _ = _intra()
    day = intra.index[-1].date()
    r = analyse("TEST", intra, _daily(day), day, datetime.combine(day, time(10, 30), IST), ScanConfig())
    cfg = ScanConfig(capital=200_000, risk_pct=1.0, max_leverage=5)
    p = plan(r, cfg)
    assert p["side"] == "LONG" and p["entry"] > r["or_high"] and p["stop"] >= r["or_low"]
    assert p["max_loss"] <= 2000 + 1e-6                      # never more than 1% of capital
    assert abs(p["target"] - (p["entry"] + 2 * p["risk_per_share"])) < 0.02


def test_range_colour_tag_and_match_filter():
    intra, _ = _intra()
    day = intra.index[-1].date()
    r = analyse("TEST", intra, _daily(day), day, datetime.combine(day, time(10, 30), IST), ScanConfig())
    m = ScanConfig(range_color="match")
    assert r["or_color"] == "green" and r["orb_side"] == "LONG" and r["broke"]   # rising day: green range, broke up
    assert color_ok(r, m) and color_ok(r, ScanConfig())
    red = {**r, "or_color": "red"}                                               # red range that broke UP first: skipped
    assert not color_ok(red, m) and color_ok(red, ScanConfig())
    assert "red range but broke up first" in why_not(red, m)
    assert not color_ok({**r, "or_color": "flat"}, m)


def test_match_plan_waits_only_for_the_colour_side():
    r = {"or_high": 110.0, "or_low": 100.0, "gap_pct": 1.0, "atr_rs": 30.0, "or_done": True, "rng": "OR", "price": 105.0,
         "as_of": pd.Timestamp("2026-10-01 10:00"), "_hi": [108.0], "_lo": [102.0], "_t": ["09:30"], "_c": [105.0], "or_color": "red"}
    p = plan(r, ScanConfig(range_color="match"))
    assert p["side"] == "SHORT" and "only a short below" in p["status"] and p["state"] == "wait"
    assert plan(r, ScanConfig())["side"] == "LONG"                               # off: the gap's side, both levels shown


def test_only_finished_candles_count():
    intra, _ = _intra()
    day = intra.index[-1].date()
    early = analyse("TEST", intra, _daily(day), day, datetime.combine(day, time(9, 22), IST), ScanConfig())
    assert not early["or_done"]                               # 15-min range not finished at 09:22


def test_replay_outcomes():
    from aitrader.scanner import _replay
    # long: entry 101, stop 99, target 105
    assert _replay("LONG", 101, 99, 105, [100.5, 100.8], [100, 100]) == "waiting"
    assert _replay("LONG", 101, 99, 105, [101.5, 103], [100.5, 101]) == "open"
    assert _replay("LONG", 101, 99, 105, [101.5, 106], [100.5, 102]) == "target"
    assert _replay("LONG", 101, 99, 105, [101.5, 106], [100.5, 98.5]) == "stopped"   # stop first in the same candle
    assert _replay("SHORT", 99, 101, 95, [100, 99.5], [98.5, 94.5]) == "target"
    assert _replay("LONG", 101, 99, 105, [100.5, 101.5, 103, 106], [100, 100.5, 101, 102], with_index=True) == ("target", 3)
    assert _replay("LONG", 101, 99, 105, [100.5, 100.8], [100, 100], with_index=True) == ("waiting", None)


def test_ema_state_and_filter():
    from datetime import datetime
    import numpy as np
    import pandas as pd
    from aitrader.config import IST
    from aitrader.scanner import ScanConfig, ema_ok, ema_state
    idx = pd.date_range("2026-11-20 09:15", periods=75, freq="5min", tz=IST).append(
        pd.date_range("2026-11-23 09:15", periods=75, freq="5min", tz=IST))
    c = np.r_[np.linspace(100, 90, 75), np.linspace(90, 110, 75)]
    df = pd.DataFrame({"open": c, "high": c + .2, "low": c - .2, "close": c, "volume": 1}, index=idx)
    now = datetime(2026, 11, 23, 15, 30, tzinfo=IST)
    st = ema_state(df, None, now.date(), now, "15m")
    assert st["ema_state"] == "bull" and st["ema9"] > st["ema21"] and st["ema_cross"] == "up"
    # a 15-min candle that has not finished is not used
    early = ema_state(df, None, now.date(), datetime(2026, 11, 23, 12, 25, tzinfo=IST), "15m")
    late = ema_state(df, None, now.date(), datetime(2026, 11, 23, 12, 35, tzinfo=IST), "15m")
    assert early["ema9"] != late["ema9"]
    r = {**st, "orb_side": "LONG"}
    assert ema_ok(r, ScanConfig(ema_filter="match")) and ema_ok(r, ScanConfig(ema_filter="bull"))
    assert not ema_ok(r, ScanConfig(ema_filter="bear"))
    assert not ema_ok({**r, "orb_side": "SHORT"}, ScanConfig(ema_filter="match"))
    assert ema_ok(r, ScanConfig(ema_filter="bull", ema_fresh=st["ema_cross_age"]))
    assert not ema_ok(r, ScanConfig(ema_filter="bull", ema_fresh=max(1, st["ema_cross_age"] - 1)))


def test_sides_split_takes_top_n_of_each_side(monkeypatch):
    import pandas as pd
    import aitrader.scanner as sc
    rows = [{"symbol": f"L{k}", "orb_side": "LONG", "rvol": 10 - k} for k in range(4)] + \
           [{"symbol": f"S{k}", "orb_side": "SHORT", "rvol": 5 - k} for k in range(3)]
    monkeypatch.setattr(sc, "universe", lambda kind, force=False: [r["symbol"] for r in rows])
    monkeypatch.setattr(sc, "fno_lots", lambda force=False: {})
    monkeypatch.setattr(sc, "ban_list", lambda force=False: set())
    monkeypatch.setattr(sc, "align_splits", lambda intra, daily, day: intra)
    by = {r["symbol"]: r for r in rows}
    monkeypatch.setattr(sc, "analyse", lambda s, i, d, day, now, cfg: {**by[s], "price": 500.0, "atr_pct": 2.0, "gap_pct": 1.0})
    monkeypatch.setattr(sc, "plan", lambda r, cfg, lot=None: {"side": r["orb_side"]})
    idx = pd.DatetimeIndex(["2026-11-30 09:15"]).tz_localize("Asia/Kolkata")
    intra = {r["symbol"]: pd.DataFrame({"close": [1.0]}, index=idx) for r in rows}
    from datetime import datetime
    at = datetime(2026, 11, 30, 12, 0, tzinfo=sc.IST)
    p, _, info = sc.scan(sc.ScanConfig(sides="split", top=2), at, (intra, {}))
    assert list(p.symbol) == ["L0", "L1", "S0", "S1"] and info["passed_long"] == 4 and info["passed_short"] == 3
    p, _, _ = sc.scan(sc.ScanConfig(sides="short", top=0), at, (intra, {}))
    assert list(p.symbol) == ["S0", "S1", "S2"]
    p, _, _ = sc.scan(sc.ScanConfig(sides="mixed", top=3), at, (intra, {}))
    assert list(p.symbol) == ["L0", "L1", "L2"]


def test_state_filter_applies_before_top_n(monkeypatch):
    import pandas as pd
    import aitrader.scanner as sc
    from datetime import datetime
    st = ["late", "active", "late", "active", "skip", "wait"]
    rows = [{"symbol": f"X{k}", "orb_side": "LONG", "rvol": 10 - k} for k in range(len(st))]
    by = {r["symbol"]: r for r in rows}
    monkeypatch.setattr(sc, "universe", lambda kind, force=False: list(by))
    monkeypatch.setattr(sc, "fno_lots", lambda force=False: {})
    monkeypatch.setattr(sc, "ban_list", lambda force=False: set())
    monkeypatch.setattr(sc, "align_splits", lambda intra, daily, day: intra)
    monkeypatch.setattr(sc, "analyse", lambda s, i, d, day, now, cfg: {**by[s], "price": 500.0, "atr_pct": 2.0, "gap_pct": 1.0})
    monkeypatch.setattr(sc, "plan", lambda r, cfg, lot=None: {"side": "LONG", "state": st[int(r["symbol"][1:])]})
    idx = pd.DatetimeIndex(["2026-11-30 09:15"]).tz_localize("Asia/Kolkata")
    intra = {s: pd.DataFrame({"close": [1.0]}, index=idx) for s in by}
    at = datetime(2026, 11, 30, 12, 0, tzinfo=sc.IST)
    p, _, info = sc.scan(sc.ScanConfig(states="active,wait", top=2), at, (intra, {}))
    assert list(p.symbol) == ["X1", "X3"]                    # top 2 among in-progress / waiting, not among all
    assert info["states"] == {"late": 2, "active": 2, "skip": 1, "wait": 1}
    assert sc.plan_state("broke above OR high · target hit at 12:55 (+2R): trade over, don't re-enter") == "target"
    assert sc.plan_state("broke above OR high · already 1.4R past entry: too late, don't chase") == "late"
    assert sc.plan_state("broke below OR low, then stopped out at 10:05 (−1R): trade over") == "stopped"
    assert sc.plan_state("broke below OR low but fell back inside the range: failed breakout, skip") == "skip"


def test_range_to_uses_the_days_range_and_rvol_at_the_check_time():
    import numpy as np
    import pandas as pd
    from datetime import datetime
    import aitrader.scanner as sc
    days = pd.bdate_range("2026-11-02", periods=22)
    rows = []
    for k, d in enumerate(days):
        idx = pd.date_range(f"{d.date()} 09:15", f"{d.date()} 15:25", freq="5min", tz="Asia/Kolkata")
        last = k == len(days) - 1
        c = 100 + (np.where(idx.hour * 60 + idx.minute < 11 * 60 + 25, 0, 3) if last else np.zeros(len(idx)))
        v = np.full(len(idx), 1000.0) * (5 if last else 1)
        rows.append(pd.DataFrame({"open": c, "high": c + 0.5, "low": c - 0.5, "close": c, "volume": v}, index=idx))
    intra = pd.concat(rows)
    dd = pd.DataFrame({"open": 100.0, "high": 102.0, "low": 98.0, "close": 100.0}, index=pd.DatetimeIndex(days))
    now = datetime.combine(days[-1].date(), datetime.min.time().replace(hour=15, minute=30), sc.IST)
    r = sc.analyse("X", intra, dd, days[-1].date(), now, sc.ScanConfig(range_to="11:25"))
    assert r["or_high"] == 100.5 and r["or_low"] == 99.5          # day's range before 11:25, not the 15-min range
    assert abs(r["rvol"] - 5.0) < 1e-9 and r["rng"] == "11:25 range"
    p = sc.plan(r, sc.ScanConfig(range_to="11:25"))
    assert p["side"] == "LONG" and "11:25 range high" in p["status"]


def test_refresh_skips_the_download_when_there_is_no_session(monkeypatch):
    import aitrader.scanner as sc
    calls = []
    monkeypatch.setattr(sc, "fetch_intraday", lambda *a, **k: calls.append(a) or {})
    base = {"X": pd.DataFrame({"close": [1.0]})}
    sat = datetime(2026, 12, 5, 12, 0, tzinfo=IST)
    early = datetime(2026, 12, 7, 8, 30, tzinfo=IST)
    assert sc.refresh_intraday(base, ["X"], now=sat) == base and sc.refresh_intraday(base, ["X"], now=early) == base
    assert calls == []
    sc.refresh_intraday(base, ["X"], now=datetime(2026, 12, 7, 10, 0, tzinfo=IST))
    assert len(calls) == 1                                     # a weekday session: today's candles are fetched


def test_analysis_cache_matches_a_fresh_analysis_and_returns_copies():
    import aitrader.scanner as sc
    intra, _ = _intra()
    day = intra.index[-1].date()
    now = datetime.combine(day, time(10, 32), IST)
    sc._ANALYSED.clear()
    a = sc.analyse_cached("T", intra, _daily(day), day, now, ScanConfig())
    a["banned"] = True                                               # scan() writes into the row it gets
    b = sc.analyse_cached("T", intra, _daily(day), day, datetime.combine(day, time(10, 34), IST), ScanConfig())   # same 5-min mark
    fresh = analyse("T", intra, _daily(day), day, now, ScanConfig())
    assert "banned" not in b and b["rvol"] == fresh["rvol"] and b["or_high"] == fresh["or_high"]
    assert sc._ANALYSED["T"][0][-5] == pd.Timestamp(now).floor("5min")
    c = sc.analyse_cached("T", intra, _daily(day), day, datetime.combine(day, time(10, 36), IST), ScanConfig())  # a new candle closed
    assert sc._ANALYSED["T"][0][-5] == pd.Timestamp(datetime.combine(day, time(10, 35), IST))
    assert c is not None


def test_rvol_window_or_ranks_on_the_opening_range_and_never_changes_later():
    """rvol_window "or": the opening range's volume vs the same window of past days, as the backtests rank. Volume that
    comes after 09:30 (a stock that got loud after its breakout) moves "now" but not "or"."""
    import aitrader.scanner as sc
    intra, _ = _intra(today_mult=2.0)                                # today: 2x the usual volume in every candle
    day = intra.index[-1].date()
    late = (intra.index.date == day) & (intra.index.time >= time(10, 0))
    intra.loc[late, "volume"] *= 10                                  # very loud from 10:00 on
    sc._ANALYSED.clear()
    at = lambda h, m, w: sc.analyse_cached("T", intra, _daily(day), day, datetime.combine(day, time(h, m), IST),
                                           ScanConfig(rvol_window=w))
    assert abs(at(9, 31, "or")["rvol"] - 2.0) < 1e-9
    assert abs(at(13, 0, "or")["rvol"] - 2.0) < 1e-9                 # fixed once the range is done
    assert at(13, 0, "now")["rvol"] > 10                             # the same stock on volume so far: loud
    assert abs(at(13, 0, "or")["rvol"] - 2.0) < 1e-9                 # its own cache slot: no mix-up after a "now" scan


def test_rvol_window_is_validated_from_the_payload():
    from aitrader.scanner_server import config_from
    assert config_from({"rvol_window": "or"}).rvol_window == "or"
    assert config_from({"rvol_window": "x"}).rvol_window == "now" and config_from({}).rvol_window == "now"


def test_cards_show_when_the_stock_joined_the_list_and_when_it_broke_out():
    """A stock quiet in its range (RVOL 1) that gets loud from 10:00: it joins an RVOL ≥ 2 list at the 10:10 close
    (cumulative 29,000 vs 11,000 usual = 2.6) and an RVOL ≥ 5 list at 10:40; it broke above its range in the 09:30
    candle. The curve's last point is the RVOL the scan shows."""
    intra, _ = _intra(today_mult=1.0)
    day = intra.index[-1].date()
    loud = (intra.index.date == day) & (intra.index.time >= time(10, 0))
    intra.loc[loud, "volume"] *= 10
    now = datetime.combine(day, time(11, 0), IST)
    r = analyse("T", intra, _daily(day), day, now, ScanConfig())
    assert r["_rv"][0] == ("09:30", 1.0) and abs(r["_rv"][-1][1] - r["rvol"]) < 0.01
    p2 = plan(r, ScanConfig(min_rvol=2))
    assert p2["listed_at"] == "10:10" and p2["break_at"] == "09:30" and p2["side"] == "LONG"
    assert p2["state"] == "late" and "before it was listed at 10:10" in p2["status"]   # not a trade from the list
    assert plan(r, ScanConfig(min_rvol=5))["listed_at"] == "10:40"
    assert p2["break_rvol"] == 1.0                                      # quiet (RVOL 1) as it broke out at 09:30
    assert plan(r, ScanConfig(min_rvol=50))["listed_at"] is None        # never reached the bar
    quiet = analyse("T", _intra(today_mult=3.0)[0], _daily(day), day, now, ScanConfig())
    q = plan(quiet, ScanConfig(min_rvol=2))
    assert q["listed_at"] == "09:30" and q["break_at"] == "09:30"       # loud from the open: listed when the range ends
    assert q["state"] != "late" and "before it was listed" not in q["status"]   # listed by its breakout: a real trade


def test_the_rvol_curve_on_each_plan_gives_the_page_the_same_listing_as_the_server():
    """The website reads one scan of every stock and lists each for its own RVOL setting from plan["rv"]: the first
    close at that RVOL must be the server's listed_at for the same bar (production/src/lib/scanner.ts listedFor)."""
    intra, _ = _intra(today_mult=1.0)
    day = intra.index[-1].date()
    intra.loc[(intra.index.date == day) & (intra.index.time >= time(10, 0)), "volume"] *= 10
    r = analyse("T", intra, _daily(day), day, datetime.combine(day, time(11, 0), IST), ScanConfig())
    every = plan(r, ScanConfig(min_rvol=0))                             # what the website gets
    for bar in (0, 2, 3, 5, 50):
        page = next((t for t, v in every["rv"] if v >= bar), None)
        assert page == plan(r, ScanConfig(min_rvol=bar))["listed_at"]


def test_past_sessions_saved_after_the_close_feed_the_next_mornings_load(tmp_path, monkeypatch):
    from datetime import datetime as _dt
    import aitrader.scanner as S
    monkeypatch.setattr(S, "CACHE", tmp_path)
    monkeypatch.setattr(S, "resolve_source", lambda s: "groww")

    def days(n_days, last):
        idx = []
        d = last
        while len(idx) < n_days * 75:
            if d.weekday() < 5:
                idx = list(pd.date_range(f"{d} 09:15", f"{d} 15:25", freq="5min", tz="Asia/Kolkata")) + idx
            d = d - pd.Timedelta(days=1)
        i = pd.DatetimeIndex(idx)
        return pd.DataFrame({"open": 1.0, "high": 1.0, "low": 1.0, "close": 1.0, "volume": 1.0}, index=i)

    tue = pd.Timestamp("2026-12-15").date()
    intra = {"AAA": days(22, tue), "BBB": days(22, tue)[:-1]}           # BBB stops before the close: left out
    assert S.save_next_hist(intra, "groww", 20, now=_dt(2026, 12, 15, 16, 40, tzinfo=S.IST)) == 1
    calls = []
    monkeypatch.setattr(S, "fetch_intraday", lambda syms, n, period=None, source="yahoo": calls.append(list(syms)) or {})
    monkeypatch.setattr(S, "refresh_intraday", lambda base, syms, src, now=None: dict(base))

    class Wed(_dt):
        @classmethod
        def now(cls, tz=None):
            return _dt(2026, 12, 16, 9, 5, tzinfo=S.IST)

    monkeypatch.setattr(S, "datetime", Wed)
    out = S.load_intraday(["AAA", "BBB"], 20, "groww")
    assert calls == [["BBB"]]                                          # AAA from the file; only BBB downloaded
    assert len(set(out["AAA"].index.date)) == 20 and max(out["AAA"].index.date) == tue

    class Fri(_dt):                                                     # the file is from Tuesday: Wed and Thu missing
        @classmethod
        def now(cls, tz=None):
            return _dt(2026, 12, 18, 9, 5, tzinfo=S.IST)

    monkeypatch.setattr(S, "datetime", Fri)
    calls.clear()
    S.load_intraday(["AAA"], 20, "groww")
    assert calls == [["AAA"]]                                          # a gap: downloaded, never a stale history
