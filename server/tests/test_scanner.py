from datetime import date, datetime, time, timedelta

import numpy as np
import pandas as pd

from aitrader.config import IST
from aitrader.scanner import ScanConfig, analyse, plan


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
