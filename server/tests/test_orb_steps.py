"""The ORB page's percent rule (aitrader/orb_steps.py) and the paper book that trades it (intraday5 "orb2")."""
from datetime import datetime

import pytest

from aitrader import autotrade
from aitrader import intraday5 as I
from aitrader import orb_steps as S
from aitrader.config import IST

# BOSCHLTD, 23 Dec 2026, 5-minute candles: 09:35 dipped under the old 0.5 ATR stop, never under the range's low
BOSCH = [(2790, 2830, 2770, 2800), (2800, 2825, 2770, 2820), (2820, 2900, 2820, 2890), (2895, 2935, 2885, 2890), (2895, 2900, 2845, 2875),
         (2880, 2905, 2880, 2895), (2905, 3000, 2905, 2980), (2990, 3115, 2985, 3100), (3100, 3105, 3040, 3050)]


def _bars(path):
    return [{"t": f"{(555 + 5 * k) // 60:02d}:{(555 + 5 * k) % 60:02d}", "o": o, "h": h, "l": l, "c": c} for k, (o, h, l, c) in enumerate(path)]


def _pick(path=BOSCH, **kw):
    return {"symbol": "BOSCHLTD", "side": "LONG", "entry": 2900.05, "stop": 2862.41, "target": 2975.34, "rvol": 3.5, "atr_pct": 2.75, "atr_rs": 75.3,
            "or_high": 2900, "or_low": 2770, "or_color": "green", "price": path[-1][3], "status": "", "state": "active", "candles": _bars(path), **kw}


def test_levels_and_steps():
    assert S.levels(2900, 2770, True) == (2900.05, 2770) and S.levels(2900, 2770, False) == (2769.95, 2900)
    assert [S.at(1000, True, n) for n in (0, 1, 2)] == [1000, 1010, 1020] and S.at(1000, False, 2) == 980
    assert [S.reached(1000, True, p) for p in (990, 1009.9, 1010, 1035)] == [0, 0, 1, 3] and S.reached(1000, False, 980) == 2
    assert S.reached(2900.05, True, S.at(2900.05, True, 1) + 0.01) == 1
    assert [S.raised(1000, 950, True, n) for n in (0, 1, 2, 3)] == [950, 950, 1000, 1010] and S.raised(1000, 1050, False, 3) == 990


def test_bosch_is_not_stopped_at_09_35():
    t = I.step_trade(_pick(), 200_000)
    assert (t["in_at"], t["out_at"], t["top"], t["why"], t["stop"]) == ("09:30", "09:55", 7, "out at T5", 2770) and t["net"] > 1500
    assert t["qty"] == 15                                                     # 1 % of the purse over the ₹130 to the stop
    assert I.trade(_pick(), 200_000)["why"] == "stopped"                      # the old rule on the same candles


def test_the_book_changes_on_its_date_only(tmp_path, monkeypatch):
    monkeypatch.setitem(I.BOOKS["orb2"], "state", tmp_path / "b.json")
    for day, why in (("2026-12-23", "stopped"), ("2026-12-24", "out at T5")):
        scan = {"info": {"day": day, "as_of": "15:30", "market_open": False}, "picks": [_pick()]}
        I.settle(scan, now=datetime(2026, 12, int(day[-2:]), 15, 40, tzinfo=IST), book="orb2")
        assert I.load("orb2")["days"][-1]["trades"][0]["why"] == why
    assert not I.steps_on(I.BOOKS["orb5"], "2026-12-24") and not I.steps_on(I.LAB_BOOKS["orb2be"], "2026-12-24")


@pytest.mark.parametrize("n,state,says", [(3, "wait", "waiting for a break"), (4, "active", "T1 hit"), (7, "active", "T3 hit, stop now ₹2,929.05"),
                                          (9, "closed", "out at T5 at 09:55")])
def test_the_page_says_where_the_trade_is(tmp_path, monkeypatch, n, state, says):
    monkeypatch.setitem(I.BOOKS["orb2"], "state", tmp_path / "b.json")
    scan = {"info": {"day": "2026-12-24", "as_of": "10:00", "market_open": True}, "picks": [_pick(BOSCH[:n])]}
    I.live(scan, now=datetime(2026, 12, 24, 10, 0, tzinfo=IST), book="orb2")
    x = I.load("orb2")["today"]["plans"][0]
    assert x["state"] == state and says in x["status"]


def test_automatic_orders_keep_their_own_rule():
    """autotrade.py reads this book's settings: the percent rule must not reach it."""
    import inspect
    src = inspect.getsource(autotrade)
    assert "steps_from" not in src and "orb_steps" not in src and "step_trade" not in src
    assert I.BOOKS["orb2"]["lock"] == (2.0, 0.5) and autotrade.sides(_pick())["LONG"]["stop"] == 2862.4
