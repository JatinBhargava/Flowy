from datetime import datetime

import numpy as np
import pandas as pd
import pytest

from aitrader import gapsell5 as G
from aitrader import intraday5 as I
from aitrader.config import IST

DAYS = [d.strftime("%Y-%m-%d") for d in pd.bdate_range("2026-11-10", periods=22)]
D, T = DAYS[-2], DAYS[-1]


def _day(day, path, vol=1000.0, upto="15:25"):
    """A session of 5-minute candles following `path` (closes, linearly between points), 09:15–upto."""
    idx = pd.date_range(f"{day} 09:15", f"{day} {upto}", freq="5min", tz=IST)
    full = pd.date_range(f"{day} 09:15", f"{day} 15:25", freq="5min", tz=IST)
    xs = np.linspace(0, 1, len(path))
    c = np.interp(np.linspace(0, 1, len(full)), xs, path)[: len(idx)]
    o = np.r_[path[0], c[:-1]]
    return pd.DataFrame({"open": o, "high": np.maximum(o, c) + 0.2, "low": np.minimum(o, c) - 0.2, "close": c,
                         "volume": vol}, index=idx)


def _frame(d_path, d_vol, t_path, t_upto="15:25"):
    quiet = [_day(d, [100, 101, 99, 100]) for d in DAYS[:-2]]
    return pd.concat(quiet + [_day(D, d_path, d_vol), _day(T, t_path, upto=t_upto)])


@pytest.fixture(autouse=True)
def tmp(tmp_path, monkeypatch):
    monkeypatch.setattr(G, "STATE", tmp_path / "g.json")
    monkeypatch.setattr(G, "START", DAYS[0])
    monkeypatch.setitem(I.OTHER_BOOKS["gapsell"], "state", tmp_path / "g.json")


def _intra(t_upto="15:25"):
    weak = [100, 110, 104, 100.5]                                   # up to 110, closed near the low (100.3–110.2)
    return {"AAA": _frame(weak, 3000.0, [101.5, 99, 96, 95], t_upto),             # gaps up ~1 %, falls
            "BBB": _frame(weak, 3000.0, [100.3, 99, 98, 97], t_upto),             # opens below the close: left alone
            "CCC": _frame([100, 104, 101, 109.8], 3000.0, [111, 105, 104, 103], t_upto),   # closed at the high
            "DDD": _frame(weak, 1000.0, [101.5, 99, 96, 95], t_upto)}             # ordinary volume


def test_watch_list_is_weak_closes_on_heavy_volume():
    rows = G.watch(_intra(), D)
    assert [r["symbol"] for r in rows] == ["AAA", "BBB"]
    a = rows[0]
    assert a["clv"] <= 0.3 and a["rvol"] >= 2 and 1.5 <= a["atr_pct"] <= 6
    assert a["trigger"] == round(a["close"] * 1.003, 2)


def test_books_the_gap_up_short_after_the_close():
    intra = _intra()
    st = G.update(lambda: (intra, {}), now=datetime.fromisoformat(f"{T}T16:00:00").replace(tzinfo=IST))
    d = st["days"][-1]
    assert d["day"] == T and d["picked"] == ["AAA"] and [x["symbol"] for x in d["no_gap"]] == ["BBB"]
    t = d["trades"][0]
    assert t["side"] == "SHORT" and t["in_at"] == "09:15" and t["net"] > 0 and t["r"] > 1
    assert st["watch"]["from"] == T                                 # the next session's list, judged on today
    rows = I.orders("gapsell", T)
    assert [(r["sym"], r["kind"], r["side"]) for r in rows] == [("AAA", "ENTRY", "SELL"), ("AAA", "EXIT", "BUY")]
    again = G.update(lambda: (intra, {}), now=datetime.fromisoformat(f"{T}T16:30:00").replace(tzinfo=IST))
    assert len(again["days"]) == 1                                  # booked once


def test_live_shows_the_open_short_and_the_skipped_stock():
    intra = _intra(t_upto="09:55")
    st = G.update(lambda: (intra, {}), now=datetime.fromisoformat(f"{T}T10:01:00").replace(tzinfo=IST))
    assert not st["days"] and st["watch"]["from"] == D
    plans = {p["symbol"]: p for p in st["today"]["plans"]}
    assert plans["AAA"]["state"] in ("active", "closed") and plans["BBB"]["state"] == "skip"
    assert "no gap up" in plans["BBB"]["status"]
    assert [(r["sym"], r["kind"]) for r in I.orders("gapsell", T)][0] == ("AAA", "ENTRY")


def test_nothing_traded_before_the_start(monkeypatch):
    monkeypatch.setattr(G, "START", "2099-01-01")
    st = G.load()
    assert st["started"] == "2099-01-01"
    st = G.update(lambda: (_intra(), {}), now=datetime.fromisoformat(f"{T}T16:00:00").replace(tzinfo=IST))
    assert not st["days"] and st["watch"]["from"] == T and G.view()["watch"]["rows"] == []      # T closed on ordinary volume
