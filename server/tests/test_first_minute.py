from datetime import date, datetime, time

import pandas as pd
import pytest

from aitrader import autotrade as A
from aitrader import first_minute as F
from aitrader.config import IST


def _df(rows):
    idx = pd.DatetimeIndex([pd.Timestamp(t, tz=IST) for t, *_ in rows])
    return pd.DataFrame([r[1:] for r in rows], columns=["open", "high", "low", "close", "volume"], index=idx)


def test_first_rows_keep_only_the_0915_minute():
    df = _df([("2026-12-14 09:15", 100, 101, 99, 100.5, 5000), ("2026-12-14 09:16", 100.5, 102, 100, 101, 800),
              ("2026-12-15 09:15", 101, 103, 100, 102, 9000)])
    assert F.first_rows(df) == {"2026-12-14": [100, 101, 99, 100.5, 5000], "2026-12-15": [101, 103, 100, 102, 9000]}


def test_scan_ranks_by_the_first_minutes_rvol(tmp_path, monkeypatch):
    import aitrader.scanner as S
    store = tmp_path / "fm.json"
    past = {f"2026-11-{d:02d}": [100, 101, 99, 100, 1000.0] for d in range(10, 30)}
    F.save_store({"AAA": dict(past), "BBB": dict(past), "CCC": dict(past), "NEW": {}}, store)
    today = {"AAA": [100, 102, 99.5, 101.5, 5000.0], "BBB": [102, 103, 100, 100.5, 3000.0],
             "CCC": [100, 101, 99, 100.5, 1500.0], "NEW": [100, 101, 99, 100, 9000.0]}
    monkeypatch.setattr(S, "universe", lambda k: ["AAA", "BBB", "CCC", "NEW", "BAN"])
    monkeypatch.setattr(S, "ban_list", lambda: {"BAN"})
    monkeypatch.setattr(S, "fetch_daily", lambda syms: {s: pd.DataFrame({"close": [1.0]}) for s in syms})
    monkeypatch.setattr(S, "atr_pct", lambda d, day: (3.0, 3.0))
    monkeypatch.setattr(F, "_minutes", lambda g, s, a, b: _df([("2026-12-16 09:15", *today[s])]))
    out = F.scan(None, {"min_rvol": 2, "atr_min": 1.5, "atr_max": 6}, now=datetime(2026, 12, 16, 9, 16, 20, tzinfo=IST),
                 store=store)
    assert [(p["symbol"], p["rvol"], p["or_color"]) for p in out["picks"]] == [("AAA", 5.0, "green"), ("BBB", 3.0, "red")]
    assert out["info"]["fetched"] == 4                                 # CCC 1.5× is under 2; NEW has no history
    assert F.load_store(store)["AAA"]["2026-12-16"] == today["AAA"]   # today's minute kept for tomorrow's average


def test_shadow_fills_on_one_minute_candles_count_from_the_minute_placed():
    bars = [{"t": "09:15", "o": 100, "h": 101, "l": 99, "c": 100}, {"t": "09:16", "o": 100, "h": 101.5, "l": 100, "c": 101},
            {"t": "09:17", "o": 101, "h": 101.2, "l": 100.5, "c": 101}, {"t": "09:18", "o": 101, "h": 101.6, "l": 101, "c": 101.5}]
    assert A._shadow_cross(None, bars, "09:17", 101.4, True) == 101.4   # 09:16's high was before the order: not counted
    five = [{"t": "09:15", "o": 100, "h": 101.5, "l": 99, "c": 100}, {"t": "09:20", "o": 100, "h": 101.6, "l": 100, "c": 101}]
    assert A._shadow_cross(None, five, "09:17", 101.4, True) == 101.4   # 5-minute candles: as before (from 09:20)


def test_the_one_minute_strategy_plans_at_0916_on_its_own_scan(monkeypatch, tmp_path):
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setattr(A, "STATE", tmp_path / "state.json")
    bk = A.book_of("orb2_1m")
    assert bk["shadow_only"] and A.plan_time("orb2_1m") == time(9, 16, 15) and bk["or_end"] == "09:16"
    with pytest.raises(ValueError, match="shadow only"):
        A.set_state("orb2_1m", "live", now=datetime(2026, 12, 16, 8, 0, tzinfo=IST), real_orders_on=True)
    r = A.Runner()
    asked = []

    def fm(today, payload):
        asked.append(payload["min_rvol"])
        return {"picks": [{"symbol": "AAA", "rvol": 5.0, "or_open": 100, "or_high": 101, "or_low": 99, "or_close": 100.8,
                           "or_color": "green", "atr_rs": 10.0, "price": 100.8}], "info": {"as_of": "09:16"}}

    monkeypatch.setattr(r, "_first_minute", fm)

    class B:
        def funds(self):
            return 100_000.0, 500_000.0

    r._broker = B()
    rec = A.plan_day("orb2_1m", fm("x", {"min_rvol": 2}), r._broker, {"max_value": None, "max_per_day": None},
                     datetime(2026, 12, 16, 9, 16, 30, tzinfo=IST), "shadow", extra=True)
    assert rec["or_end"] == "09:16" and rec["picks"][0]["only"] == "LONG" and rec["extra"] == "orb2_1m"
    assert isinstance(A.MinuteBars(r._broker).funds(), tuple)          # everything but candles is the broker's own
