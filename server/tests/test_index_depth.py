"""What stands behind an index signal (aitrader/index_depth.py): the shares, the option chain, who holds the futures."""
from datetime import date, datetime

import pandas as pd
import pytest

from aitrader import index_depth as D
from aitrader.config import IST

NOW = datetime(2026, 12, 30, 10, 0, 10, tzinfo=IST)
OPT = {"under": "NIFTY", "kind": "CE", "strike": 25100.0, "expiry": "2027-01-05", "symbol": "X", "lot": 65}
SIG = {"side": "buy", "price": 25080.0, "sl": 25060.0, "target": 25120.0, "option": OPT}


def candles(last=99.0):
    t = pd.date_range("2026-12-29 09:15", "2026-12-29 15:25", freq="5min").append(pd.date_range("2026-12-30 09:15", "2026-12-30 10:10", freq="5min"))
    c = [100.0] * 75 + [100.0] * 6 + [last] * 3 + [500.0] * 3
    return pd.DataFrame({"open": c, "high": c, "low": c, "close": c}, index=t)


def leg(oi, ltp=100.0, **k):
    return {"open_interest": oi, "ltp": ltp, "greeks": {"delta": 0.53, "gamma": 0.001, "theta": -12.65, "vega": 12.8, "iv": 11.83}, **k}


CHAIN = {"underlying_ltp": 25080.0, "strikes": {"25000": {"CE": leg(5), "PE": leg(40)}, "25100": {"CE": leg(20, 168.0), "PE": leg(10, 138.7)}, "25200": {"CE": leg(75), "PE": leg(0)},
                                               "20000": {"PE": leg(10_000)}, "30000": {"CE": leg(20_000)}}}
CSV = """\"\"Participant wise Open Interest as on Dec 29, 2026\"\",,,
Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short       ,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short
Client,165015,54618,1,2,2237041,1597092,2092863,2068392
DII,35577,28653,1,2,1993,43576,210,270
FII,32416,117633,1,2,323678,583509,502717,272939
Pro,17517,49621,1,2,570419,562237,537340,444813
TOTAL,250525,250525,1,2,3,4,5,6
"""


def test_a_share_as_it_stood_at_the_signal():
    v = D.share(candles(), NOW)
    assert v == {"day": -1.0, "m15": -1.0, "above": False}                       # the 500s come after the signal
    assert D.share(candles().iloc[:75], NOW) is None                              # nothing of today


def test_shares_by_weight_one_missing_is_left_out():
    class G:
        SEGMENT_CASH = "CASH"

    def get(g, sym, a, b, segment):
        if sym == "NSE-SBIN":
            raise RuntimeError("no answer")
        return candles()
    got = D.shares(G(), "BANK NIFTY", NOW, get)
    assert [r["sym"] for r in got] == ["HDFCBANK", "ICICIBANK", "KOTAKBANK", "AXISBANK"] and D.pull(got) == pytest.approx(-0.55, abs=0.01)


def test_the_chain():
    o = D.chain(CHAIN, OPT, date(2026, 12, 30))
    assert o["left"] == 6 and o["calls"] == [25200.0, 25100.0] and o["puts"] == [25000.0]     # far strikes and those behind the index: not
    assert o["pcr"] == 0.5 and o["mine"]["delta"] == 0.53 and o["mine"]["px"] == 168.0 and o["move"] == pytest.approx(1.22)
    assert D.chain({}, OPT, date(2026, 12, 30)) is None and D.options(None, {}, date(2026, 12, 30)) is None and D.options(None, SIG, date(2026, 12, 30)) is None


def test_who_holds_the_futures(tmp_path, monkeypatch):
    asked = []

    def get(d):
        asked.append(d.isoformat())
        if d == date(2026, 12, 28):
            raise OSError("404")
        return CSV
    monkeypatch.setitem(D._ASKED, "t", 0.0)
    h = D.held(NOW, get, tmp_path / "p.json")
    assert [x["day"] for x in h] == ["2026-12-29", "2026-12-25"] and h[0]["fii"] == {"fut": [32416, 117633], "call": [323678, 502717], "put": [583509, 272939]}
    assert D.held(NOW, get, tmp_path / "p.json") == h and len(asked) == 3
    t = "\n".join(D.lines({"held": h, "options": D.chain(CHAIN, OPT, date(2026, 12, 30)), "shares": [{"sym": "HDFCBANK", "w": 19.36, "day": -2.32, "m15": -0.01, "above": False}]}, SIG))
    assert "FII: futures 32416 / 117633 (22% long, 22% the day before)" in t and "delta 0.53" in t and "about Rs 11 and the target makes about Rs 21" in t and "HDFCBANK 19.36%: -2.32%, -0.01%, below" in t
    assert D.card({"held": h})["held"] == {"day": "2026-12-29", "fii": 22, "dii": 55, "fii_was": 22} and D.lines({}, SIG) == [] and D.card({}) == {}
