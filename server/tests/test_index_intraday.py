import numpy as np
import pandas as pd

from aitrader.index_intraday import gfs15_row, orb_row


def _five_min(days=25, drift=0.0, seed=1):
    rng = np.random.default_rng(seed)
    idx = []
    for d in pd.bdate_range("2026-11-02", periods=days):
        idx += list(pd.date_range(d + pd.Timedelta(hours=9, minutes=15), periods=75, freq="5min"))
    idx = pd.DatetimeIndex(idx)
    c = 25000 + np.cumsum(rng.normal(drift, 8, len(idx)))
    return pd.DataFrame({"open": c, "high": c + 6, "low": c - 6, "close": c, "volume": 0.0}, index=idx)


def _daily(n=400, seed=2):
    rng = np.random.default_rng(seed)
    c = 20000 + np.cumsum(rng.normal(5, 80, n))
    idx = pd.bdate_range(end="2026-12-04", periods=n)
    return pd.DataFrame({"open": c, "high": c + 100, "low": c - 100, "close": c, "volume": 0.0}, index=idx)


def test_orb_row_uses_the_scanner_plan_on_the_last_session():
    df5 = _five_min()
    r = orb_row("NIFTY 50", df5, _daily(), now=pd.Timestamp("2026-12-05 18:00"))
    day = df5[df5.index.normalize() == df5.index[-1].normalize()]
    rng = day.iloc[:12]                                           # first 60 minutes (INDEX_OR_MINUTES)
    assert r["is_index"] and r["rvol"] is None and r["qty"] == 0 and r["or_minutes"] == 60
    assert r["or_high"] == round(float(rng["high"].max()), 2) and r["or_low"] == round(float(rng["low"].min()), 2)
    assert r["side"] in ("LONG", "SHORT") and r["state"] in ("wait", "active", "target", "stopped", "closed", "late", "skip", "forming")
    assert len(r["candles"]) == 75 and r["or_done"]


def test_orb_row_marks_the_range_as_forming_early_in_the_day():
    df5 = _five_min()
    last_day = df5.index[-1].normalize()
    early = df5[df5.index < last_day + pd.Timedelta(hours=9, minutes=25)]
    r = orb_row("NIFTY 50", early, _daily(), now=last_day + pd.Timedelta(hours=9, minutes=25))
    assert not r["or_done"] and r["state"] == "forming"


def test_gfs15_row_has_the_live_board_shape():
    r = gfs15_row("NIFTY BANK", _five_min(), _daily(), now=pd.Timestamp("2026-12-05 18:00"))
    assert r is not None and r["is_index"] and r["sym"] == "NIFTY BANK"
    assert {"m", "w", "d", "rsi", "ma", "state", "spark", "spark_setup"} <= set(r)
    assert len(r["spark"][0]) == 50


def test_monthly_contracts_keep_the_last_expiry_of_each_month_in_the_window():
    from datetime import date
    from aitrader.index_intraday import monthly_contracts
    exps = ["2026-10-20", "2026-10-27", "2026-11-03", "2026-11-24", "2026-12-01", "2026-12-29", "2027-01-26", "2027-03-30"]
    got = monthly_contracts(exps, date(2026, 12, 4))
    # Oct expired before the 29-day window; Nov expired inside it (its volume is the baseline); Dec and Jan trade now
    assert got == [date(2026, 11, 24), date(2026, 12, 29), date(2027, 1, 26)]


def test_window_rvol_compares_the_range_window_with_the_last_20_sessions():
    from aitrader.index_intraday import window_rvol
    days = pd.bdate_range("2026-10-01", periods=22)
    idx = pd.DatetimeIndex([d + pd.Timedelta(hours=9, minutes=15) + pd.Timedelta(minutes=5 * k) for d in days for k in range(75)])
    v = pd.Series(100.0, index=idx)
    last = days[-1].date()
    v[(v.index.date == last) & (v.index.hour * 60 + v.index.minute < 555 + 60)] = 250.0     # 2.5× in today's 09:15–10:15
    v[(v.index.date == last) & (v.index.hour * 60 + v.index.minute >= 555 + 60)] = 9999.0   # after the range: ignored
    assert abs(window_rvol(v, last) - 2.5) < 1e-9
    assert window_rvol(v.iloc[: 75 * 10], days[9].date()) is None                         # under 16 sessions of history


def test_fut_rvol_is_fetched_once_a_session_and_not_before_the_range_ends(monkeypatch):
    from datetime import date, datetime
    from aitrader.config import IST
    from aitrader.index_intraday import IndexIntraday
    ix, calls = IndexIntraday(), []
    days = pd.bdate_range("2026-11-05", periods=21)
    idx = pd.DatetimeIndex([d + pd.Timedelta(hours=9, minutes=15) + pd.Timedelta(minutes=5 * k) for d in days for k in range(75)])
    v = pd.Series(100.0, index=idx)
    v[(v.index.date == days[-1].date()) & (v.index.hour < 10)] = 50.0                       # quiet morning
    monkeypatch.setattr(ix, "_fut_fetch", lambda und, day: calls.append(und) or v)
    day = days[-1].date()
    assert ix.fut_rvol("NIFTY 50", day, datetime.combine(day, datetime.min.time().replace(hour=10, minute=0), IST)) == {"forming": True}
    later = datetime.combine(day, datetime.min.time().replace(hour=12), IST)
    r = ix.fut_rvol("NIFTY 50", day, later)
    assert r["label"] == "quiet" and r["rvol"] < 0.8
    ix.fut_rvol("NIFTY 50", day, later)
    assert calls == ["NIFTY"]                                                                 # cached: one fetch a session
    assert ix.fut_rvol("NIFTY FIN SERVICE", day, later) is None                               # no futures history
