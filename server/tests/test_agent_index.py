"""Dr. Kungfu Panda's index agent (aitrader/agent/index_agent.py): only fresh, confirmed MACD + RSI signals on 5 and 15 minutes,
each index its own book, the trend and zones it learns from, the two SL and target plans, the day closed, the exam on its own sources."""
from datetime import datetime, timedelta

import pytest

from aitrader import live_px
from aitrader.agent import index_agent as X
from aitrader.agent import learning as L
from aitrader.agent import paper_option as O
from aitrader.agent import panda as P
from aitrader.agent import panda_live as V
from aitrader.config import IST

DAY = "2026-12-31"


def at(hh, mm, d=31):
    return datetime(2026, 12, d, hh, mm, 20, tzinfo=IST)


def s(side="buy", t="10:30", state="confirmed", day=DAY, price=62800.0, sl=62600.0, target=63200.0):
    return {"side": side, "at": t, "day": day, "state": state, "state_at": t, "state_day": day, "price": price, "sl": sl, "target": target}


def board(name="BANK NIFTY", **tf):
    chart = {"t": ["31 Dec 09:15", "31 Dec 10:20"], "o": [62500.0, 62700.0], "c": [62600.0, 62800.0], "h": [62610.0, 62810.0], "l": [62490.0, 62690.0]}
    parts = {k[1:]: {"signals": v} for k, v in tf.items()}
    parts.setdefault("5", {"signals": []})["chart"] = chart
    return {"ok": True, "rows": [{"name": name, "tf": parts}]}


GOOD = {"range": True, "adx": 18.0, "flow": True}


REAL_BUY = O.buy
OPT = {"under": "BANKNIFTY", "symbol": "X CE", "label": "BANKNIFTY 62200 CE · 25 Jan", "kind": "CE", "strike": 62200.0, "expiry": "2027-01-25", "lot": 30,
       "buy": 1000.0, "buy_at": "10:31", "cost": 30000.0, "now": 1000.0, "now_at": "10:31"}


@pytest.fixture(autouse=True)
def option(monkeypatch):
    """Every option costs ₹1,000 and is sold for ₹1,100; nothing asks Groww."""
    monkeypatch.setattr(O, "buy", lambda s, now: dict(OPT))
    monkeypatch.setattr(O, "quote", lambda s: {"bid": 1100.0, "ask": 1102.0, "last": 1101.0})
    monkeypatch.setattr(O, "prices", lambda syms: {})


@pytest.fixture(autouse=True)
def checked(monkeypatch, request):
    """The three checks agree, but for the tests of the checks themselves."""
    real = X.checks
    monkeypatch.setattr(X, "checks", lambda *a: dict(GOOD))
    return real


@pytest.fixture
def files(tmp_path, monkeypatch):
    monkeypatch.setattr(X, "DIR", tmp_path)
    monkeypatch.setattr(V, "_tell", lambda text: None)
    for k in X.BOOKS:
        P.save_book({**X._fresh(k), "started": DAY}, X.paths(k)[0])


def bank():
    return X._open("bank")[0]


def test_only_5_and_15_confirmed_and_fresh():
    b = board(_5=[s(), s("sell", state="waiting"), s(t="10:10"), s(day="2026-12-30")], _15=[s("sell", sl=63000.0, target=62400.0)],
              _30=[s()], _240=[s()], _1440=[s()])
    got = X.signals_of(b, at(10, 31))
    assert sorted((x["source"], x["side"]) for x in got) == [("macd15", "sell"), ("macd5", "buy")]
    buy = next(x for x in got if x["side"] == "buy")
    assert buy["traits"] == ["mid", "with", "buys"] and buy["cost_r"] == pytest.approx(0.0785, abs=0.001)
    assert "against" in next(x for x in got if x["side"] == "sell")["traits"]


def test_one_trade_an_index_then_its_result_after_costs(files, monkeypatch):
    X.on_board(board(_5=[s()], _15=[s("sell", sl=63000.0, target=62400.0)]), at(10, 31))
    X.on_board(board(_5=[s()]), at(10, 33))                                          # the same board again: once
    t = bank()["today"]
    b = bank()
    b["today"]["signals"][0]["trail"] = 63210.0
    P.save_book(b, X.paths("bank")[0])
    assert [x["taken"] for x in t["signals"]] == [True, False] and t["signals"][1]["why"] == "already in a trade on BANK NIFTY"
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [63210.0, 0, 0]})
    X.tick(at(11, 0))
    b = bank()
    assert b["paper"]["trades"] == 1 and b["paper"]["r"] == pytest.approx(2.05 - 0.078, abs=0.001)
    assert b["paper"]["equity"] == pytest.approx(200_000 + 3000 - O.charges(1000.0, 1100.0, 30, "X CE"), abs=0.01)      # the option's money
    assert [e["taken"] for e in b["journal"]] == [True, False]                       # the skipped one teaches too
    assert set(X.load_state("bank").scores) == {"macd5", "macd15"}
    X.tick(at(16, 21))
    b = bank()
    assert "today" not in b and b["booked"] == [DAY] and b["days"][0]["paper"]["n"] == 1


def test_guard_and_a_day_left_open(files):
    b, st = bank(), X.fresh_state()
    sig = X.signals_of(board(_5=[s()]), at(10, 31))[0]
    V._today(b, DAY)["n"] = 3
    assert X.decide(b, st, sig, at(10, 31))["why"] == "3 trades already today"
    b["today"].update(n=1, tot=-2.1)
    assert X.decide(b, st, {**sig, "id": "b"}, at(10, 31))["why"] == "day stopped at -2R"
    b["today"]["tot"] = 0.0
    assert X.decide(b, st, {**sig, "id": "c", "at": "15:05"}, at(15, 5))["why"] == "no new trade from 15:00"
    rec = X.close_day(b, st)
    assert all(x["state"] == "closed" for x in rec["signals"]) and "today" not in b


def test_not_before_its_first_day(files):
    P.save_book({**X._fresh("bank"), "started": "2027-01-01"}, X.paths("bank")[0])
    X.on_board(board(_5=[s()]), at(10, 31))
    assert bank().get("today") is None


def test_updated_in_the_evening_it_trades_the_next_morning(files):
    for k in X.BOOKS:
        X.paths(k)[0].unlink()
    X.tick(at(15, 45, 30))
    assert bank()["started"] == DAY
    X.on_board(board(_5=[s()]), at(10, 31))
    assert bank()["today"]["signals"][0]["taken"]


def test_exam_is_on_its_own_sources():
    days = [f"2026-11-{d:02d}" for d in range(1, 31)]
    journal = [{"day": d, "at": "10:00", "source": "macd5", "traits": ["mid", "buys"], "cands": [], "r": -0.5, "taken": True} for d in days for _ in range(2)]
    (p,) = X._propose(journal, X.fresh_state().rules, days)
    assert p.source == "macd5" and p.kind == "source" and not p.rules.on and "MACD + RSI, 5 min" in p.why


def test_view_beside_the_stock_agent(files, tmp_path, monkeypatch):
    monkeypatch.setattr(P, "load_book", lambda path=None: P._fresh())
    v = P.view()
    assert set(v["sources"]) == {"orb5", "orb945", "rsi60"} and set(v["index"]["books"]["nifty"]["sources"]) == {"macd5", "macd15"}
    assert "News" not in v["index"]["stages"] and "live" not in v["index"]
    assert L.Rules().why_not(["buys"], 0) is None


def candles(*rows, first="10:30"):
    """The 5-minute chart: 30 quiet candles of 20 points on the day before, then ``rows`` (high, low, close) from ``first``."""
    t0 = datetime(2026, 12, 31, int(first[:2]), int(first[3:]))
    c = {"t": [f"30 Dec {9 + i // 12:02d}:{i % 12 * 5:02d}" for i in range(30)], "h": [62810.0] * 30, "l": [62790.0] * 30, "c": [62800.0] * 30}
    for i, (h, l, x) in enumerate(rows):
        c["t"].append((t0 + timedelta(minutes=5 * i)).strftime("%d %b %H:%M"))
        c["h"].append(h), c["l"].append(l), c["c"].append(x)
    c["o"] = c["c"]
    return {"ok": True, "rows": [{"name": "BANK NIFTY", "tf": {"5": {"signals": [], "chart": c}}}]}


def test_trailing_begins_at_1r_follows_and_never_moves_back(files, monkeypatch):
    X.on_board(board(_5=[s()]), at(10, 31))
    one = lambda: bank()["today"]["signals"][0]                          # noqa: E731
    assert one()["target"] is None and "trail" not in one()
    up = [(62999.0, 62979.0, 62990.0)]
    X.on_board(candles(*up), at(10, 36))
    assert "trail" not in one()                                                      # 199 of the 200 points of risk
    up.append((63060.0, 63040.0, 63055.0))
    X.on_board(candles(*up), at(10, 41))
    first = one()["trail"]
    assert 62800 < first < 63055
    X.on_board(candles(*up, (63050.0, 62970.0, 62980.0)), at(10, 46))                 # wider candles, no new best: stays
    assert one()["trail"] == first and [x[0] for x in one()["trace"]].count("Trailing SL") == 1
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [first - 4, 0, 0]})
    X.tick(at(10, 47))
    r = one()
    assert r["ended"] == "trailing stop at 10:47" and r["exit"] == first - 4
    assert r["r"] == pytest.approx((first - 4 - 62800) / 200 - 0.0785, abs=0.001) and r["stop"] == 62600.0


def test_trailing_is_the_studys_and_mirrors_for_a_sell():
    import numpy as np
    import pandas as pd

    from aitrader import index_ema as E
    rng = np.random.default_rng(3)
    x = 62800 + rng.normal(6, 25, 40).cumsum()
    rows = [(round(v + 15, 2), round(v - 15, 2), round(v, 2)) for v in x]
    chart = candles(*rows)["rows"][0]["tf"]["5"]["chart"]
    d = pd.DataFrame({"high": chart["h"], "low": chart["l"], "close": chart["c"]}, index=pd.to_datetime(["2026 " + t for t in chart["t"]], format="%Y %d %b %H:%M"))
    a, sl, best = E.atr(d), 62700.0, 62800.0
    for k in range(30, len(d)):
        best = max(best, d.high.iloc[k])
        if best - 62800 >= 100:
            sl = max(sl, min(best - 3 * a[k], d.close.iloc[k]))
    rec = {"id": f"{DAY}:x", "at": "10:30", "side": "buy", "entry": 62800.0, "stop": 62700.0}
    assert sl > 62800 and X.trail_of(rec, chart) == pytest.approx(sl, abs=0.01)
    m = {"t": chart["t"], "h": [125600 - v for v in chart["l"]], "l": [125600 - v for v in chart["h"]], "c": [125600 - v for v in chart["c"]]}
    assert X.trail_of({**rec, "side": "sell", "stop": 62900.0}, m) == pytest.approx(125600 - sl, abs=0.01)


def sig(**k):
    x = X.signals_of(board(_5=[s()]), at(10, 31))[0]
    return {**x, **k}


def test_each_index_has_its_own_book(files, monkeypatch):
    both = board(_5=[s()])
    both["rows"] += board("NIFTY 50", _5=[s(price=25000.0, sl=24900.0, target=25200.0)])["rows"]
    X.on_board(both, at(10, 31))
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [62500.0, 0, 0], "NIFTY": [25040.0, 0, 0]})
    X.tick(at(11, 0))
    n, b = X._open("nifty")[0], bank()
    assert [x["sym"] for x in n["today"]["signals"]] == ["NIFTY 50"] and n["today"]["signals"][0]["taken"] and b["today"]["signals"][0]["taken"]
    assert b["paper"]["equity"] != 200_000 and n["paper"]["equity"] == 200_000 and n["paper"]["trades"] == 0
    assert X.load_state("nifty").scores["macd5"].g == 0 > X.load_state("bank").scores["macd5"].g
    v = X.view()                                                                     # and both as one, for the apps already out
    assert v["paper"]["capital"] == 400_000 and v["paper"]["trades"] == 1 and len(v["today"]["signals"]) == 2
    assert v["books"]["bank"]["paper"]["win_rate"] == 100 and v["books"]["nifty"]["today"]["paper"]["n"] == 0      # its option was sold dearer


def test_a_stop_too_close_is_not_traded_and_teaches_nothing(files, monkeypatch):
    X.on_board(board(_5=[s(sl=62700.0, target=63000.0)]), at(10, 31))
    r = bank()["today"]["signals"][0]
    assert not r["taken"] and r["why"] == "its stop is only 0.159% away, under 0.2%"
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [62690.0, 0, 0]})
    X.tick(at(11, 0))
    b = bank()
    assert b["today"]["signals"][0]["state"] == "closed" and b["journal"] == [] and X.load_state("bank").scores["macd5"].g == 0


def history(close=62800.0):
    import pandas as pd
    days = pd.bdate_range(end="2026-12-31", periods=20)
    idx = pd.DatetimeIndex([d + pd.Timedelta(hours=9, minutes=15 + 5 * i) for d in days for i in range(75)])
    c = pd.Series([close - (len(idx) - i) * 0.2 for i in range(len(idx))], index=idx)
    daily = pd.DataFrame({"close": range(60_000, 60_060)}, index=pd.bdate_range(end="2026-12-31", periods=60) + pd.Timedelta(hours=9, minutes=15), dtype=float)
    return pd.DataFrame({"open": c, "high": c + 5, "low": c - 5, "close": c}), daily


def test_the_map_reads_trend_and_zones_and_only_the_past(monkeypatch):
    import pandas as pd

    from aitrader import supply_demand
    df, daily = history()
    zs = [{"kind": "supply", "low": 63200.0, "high": 63260.0}, {"kind": "demand", "low": 62500.0, "high": 62560.0}, {"kind": "demand", "low": 62700.0, "high": 62720.0, "broke": "10:00"}]
    seen = []
    monkeypatch.setattr(supply_demand, "board", lambda d, t: seen.append(d.index[-1]) or zs)
    t = pd.Timestamp("2026-12-31 10:30")
    m = X.look(df, daily, t, "buy", 62800.0, 62600.0)
    assert seen == [pd.Timestamp("2026-12-31 10:25")]                                # nothing after the signal
    assert m["h1"] == 1 and m["d1"] == 1 and m["ahead"] == [63200.0, 63260.0] and m["behind"] == [62500.0, 62560.0] and m["room"] == 2.0
    assert m["plan"] == {"stop": pytest.approx(62500 - 12.56), "target": 63200.0}
    assert X._traits(m, "buy") == ["h1_with", "d1_with", "room", "backed"] and X._traits(m, "sell")[:2] == ["h1_against", "d1_against"]
    near = X.look(df, daily, t, "buy", 62800.0, 62300.0)                              # the zone ahead nearer than 1.5 x the SL
    assert "crowded" in X._traits(near, "buy")
    sell = X.look(df, daily, t, "sell", 62800.0, 63000.0)
    assert sell["ahead"] == [62500.0, 62560.0] and sell["plan"] == {"stop": pytest.approx(63260 + 12.56), "target": None}      # 240 points away, the SL 473
    assert X.look(None, None, t, "buy", 1.0, 0.9) == {} and X._traits({}, "buy") == []
    daily.loc[daily.index[-1], "close"] = 1.0                                        # today's own daily candle is not read
    assert X.look(df, daily, t, "buy", 62800.0, 62600.0)["d1"] == 1


def test_both_plans_are_followed_and_the_better_one_taken_up_on_a_friday(files, monkeypatch):
    b, st = bank(), X.fresh_state()
    m = {"plan": {"stop": 62500.0, "target": 63200.0}}
    r = X.decide(b, st, sig(map=m), at(10, 31))
    assert r["plan"] == "candle" and r["stop"] == 62600.0 and r["target"] is None and r["alt"]["plan"] == "zone" and r["alt"]["target"] == 63200.0
    px = {"BANKNIFTY": [63205.0, 0, 0]}
    V.watch(b, st, px, at(11, 0))
    assert X.watch_alt(b, px, at(11, 0)) and r["state"] == "open" and r["alt"]["r"] == pytest.approx(400 / 300 - 0.052, abs=0.001)
    X.close_day(b, st)
    assert len(b["plans"]) == 1 and b["plans"][0]["zone"] > 1
    b["plan"] = "zone"
    b.pop("today", None)
    r = X.decide(b, st, sig(id="z", map=m), at(10, 31))
    assert r["plan"] == "zone" and r["stop"] == 62500.0 and r["target"] == 63200.0 and r["alt"]["plan"] == "candle" and r["alt"]["stop"] == 62600.0
    b["plan"], b["journal"] = "candle", []
    b["plans"] = [{"day": "2027-01-01", "candle": 0.0, "zone": 0.1}] * 23
    assert X.plan_exam(b, "2027-01-01") is None                                      # too few
    b["plans"] *= 2
    assert X.plan_exam(b, "2027-01-01")["adopted"] and b["plan"] == "zone" and b["history"][0]["kind"] == "plan"
    b["plan"], b["plans"] = "candle", [{"day": "2027-01-01", "candle": 0.0, "zone": z} for z in [0.5] * 12 + [-0.01] * 12]
    assert not X.plan_exam(b, "2027-01-01")["adopted"] and b["plan"] == "candle"     # all of it in one half


def test_the_old_book_is_split_once_and_left_alone(files):
    import json
    for k in X.BOOKS:
        X.paths(k)[0].unlink()
    one = lambda i, sym, r, taken, pct=0.3, **k: {"id": i, "source": "macd5", "sym": sym, "side": "buy", "at": i, "entry": 100.0, "stop": 99.7, "stop_pct": pct, "risk_rs": 1900.0,   # noqa: E731
                                                  "traits": ["mid", "with", "nifty" if sym == "NIFTY 50" else "banknifty", "buys"], "taken": taken, "state": "closed", "r": r, "ended": f"stopped out at {i}",
                                                  "trace": [["Trade", True, "paper: ₹1,900 at risk on the index"]], **k}
    old = {**P._fresh(), "started": "2026-12-30", "booked": ["2026-12-30"], "days": [{"day": "2026-12-30", "paper": {"r": 0, "net": 0, "n": 3}, "live": {"on": False}, "signals": [
        one("10:00", "NIFTY 50", -1.0, True), one("10:05", "BANK NIFTY", 2.0, True), one("10:10", "NIFTY 50", -1.0, True, pct=0.1), one("10:20", "NIFTY 50", 0.5, False)]}]}
    P.save_book(old, X.DIR / "index.json")
    was = (X.DIR / "index.json").read_text()
    assert X.view()["books"]["nifty"]["before"]["trades"] == 2 and not X.paths("nifty")[0].exists()     # looking writes nothing
    X.tick(at(9, 0))
    n, b = json.loads(X.paths("nifty")[0].read_text()), bank()
    assert n["before"]["equity"] == pytest.approx(200_000 * .99 * .99) and n["before"]["r"] == -2.0 and b["before"]["equity"] == 204_000 and b["before"]["wins"] == 1
    assert n["paper"]["equity"] == 200_000 and n["options_from"] == "2026-12-31"
    assert n["started"] == "2026-12-30" and n["booked"] == ["2026-12-30"] and n["days"][0]["paper"]["n"] == 2
    assert "₹1,980 at risk" in n["days"][0]["signals"][1]["trace"][0][2]
    assert n["journal"] == [] and X.load_state("nifty").scores["macd5"].g == 0        # taken without the checks: no lesson
    assert (X.DIR / "index.json").read_text() == was


def test_the_three_checks(checked):
    import pandas as pd
    df, _ = history()
    t = pd.Timestamp("2026-12-31 11:00")
    vol = pd.Series(100.0, index=df.index)
    df["open"], df["high"], df["low"] = df["close"] - 1, df["close"] + .1, df["close"] - .1      # every candle up
    got = checked(df, vol, t, "buy")
    assert got["range"] and got["flow"] and got["adx"] > 25 and X._failed(got) == f"checks: ADX {got['adx']:.1f}, not under 25"
    sell = checked(df, vol, t, "sell")
    assert not sell["range"] and not sell["flow"] and "inside the first 30 minutes' range" in X._failed(sell)
    assert not checked(df, vol, pd.Timestamp("2026-12-31 09:40"), "buy")["range"]      # the range isn't made yet
    later = df.copy()
    later.loc[later.index >= t, "close"] = 1.0                                       # what comes after is not read
    assert checked(later, vol, t, "buy") == got
    assert checked(df, vol[vol.index < t - pd.Timedelta(minutes=5)], t, "buy")["flow"] is None
    assert checked(df, vol.drop(pd.Timestamp("2026-12-31 10:40")), t, "buy")["flow"] is True      # one candle without a trade
    assert checked(df, vol.drop(pd.to_datetime(["2026-12-31 10:40", "2026-12-31 10:45"])), t, "buy")["flow"] is None
    assert X._failed({**GOOD, "flow": None}) == "checks: no futures volume to check it with"
    assert X._failed(checked(None, None, t, "buy")) == "checks: no candles to check it with" and X._failed(GOOD) is None
    assert checked(df[df.index < "2026-12-31 10:30"], vol, t, "buy")["range"] is None  # candles that stop short of the signal


def test_a_failed_check_is_followed_not_traded_and_teaches_nothing(files, monkeypatch):
    monkeypatch.setattr(X, "checks", lambda *a: {**GOOD, "flow": False})
    X.on_board(board(_5=[s()]), at(10, 31))
    r = bank()["today"]["signals"][0]
    assert not r["taken"] and r["why"] == "checks: the last 30 minutes' volume against it" and "Analyst" not in [x[0] for x in r["trace"]]
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [62500.0, 0, 0]})
    X.tick(at(11, 0))
    b = bank()
    assert b["today"]["signals"][0]["r"] < -1 and b["journal"] == [] and b["paper"]["trades"] == 0
    line = X.checks_line(b, DAY)
    assert "passed no signals; refused 1 signals, -1.08R each" in line["why"] and not line["adopted"]


def test_volume_is_asked_once_for_new_signals_only(files, monkeypatch):
    import pandas as pd
    monkeypatch.setattr(X._time, "sleep", lambda n: None)
    asked, late = [], pd.Series(1.0, index=[pd.Timestamp("2026-12-31 10:20")])
    full = pd.Series(1.0, index=pd.to_datetime(["2026-12-31 10:20", "2026-12-31 10:25"]))
    fetch = lambda name: asked.append(name) or (late if len(asked) == 1 else full)     # noqa: E731
    X.on_board(board(), at(10, 26), None, None, fetch)
    assert asked == []
    X.on_board(board(_5=[s()], _15=[s()]), at(10, 31), None, None, fetch)
    assert asked == ["NIFTY BANK"] * 2                                               # its last candle hadn't landed: once more
    X.on_board(board(_5=[s()], _15=[s()]), at(10, 34), None, None, fetch)
    assert len(asked) == 2 and len(bank()["today"]["signals"]) == 2

    def broken(name):
        raise RuntimeError("no")
    X.on_board(board(_5=[s("sell", sl=63000.0)]), at(10, 31), None, None, broken)      # never raises
    assert len(bank()["today"]["signals"]) == 3


# ---- bought as options (paper_option.py)

def test_it_buys_one_lot_in_the_money_at_the_ask(monkeypatch):
    rows = [["BANKNIFTY", "2026-12-31", k, t, f"BN{k}{t}", 30] for k in (62100, 62200, 62800, 63400) for t in ("CE", "PE")]
    rows += [["BANKNIFTY", "2027-01-25", *r[2:4], "JAN" + r[4], 30] for r in rows]
    monkeypatch.setattr(O, "quote", lambda s: {"bid": 1000.0, "ask": 1004.0, "last": 1001.0})
    from aitrader import index_options
    monkeypatch.setattr(index_options, "contracts", lambda day: rows)
    o = REAL_BUY({"sym": "BANK NIFTY", "side": "buy", "entry": 62800.0}, at(10, 31))
    assert o["symbol"] == "JANBN62200CE" and o["expiry"] == "2027-01-25"              # not the one that ends today
    assert o["buy"] == 1004.0 and o["cost"] == 30120 and o["now"] == 1000.0
    assert O.choose({"sym": "BANK NIFTY", "side": "sell", "entry": 62800.0}, at(10, 31).date())["symbol"] == "JANBN63400PE"
    monkeypatch.setattr(O, "quote", lambda s: {"bid": None, "ask": None, "last": 1001.0})
    assert REAL_BUY({"sym": "BANK NIFTY", "side": "buy", "entry": 62800.0}, at(10, 31))["buy"] == 1002.5
    monkeypatch.setattr(O, "quote", lambda s: None)
    assert REAL_BUY({"sym": "BANK NIFTY", "side": "buy", "entry": 62800.0}, at(10, 31)) is None


def test_the_money_is_the_options_and_r_the_indexs(files, monkeypatch):
    X.on_board(board(_5=[s()]), at(10, 31))
    monkeypatch.setattr(O, "quote", lambda s: {"bid": 900.0, "ask": 905.0, "last": 902.0})
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [62590.0, 0, 0]})
    X.tick(at(11, 0))
    b = bank()
    r = b["today"]["signals"][0]
    fee = O.charges(1000.0, 900.0, 30, "X CE")
    assert 60 < fee < 120 and r["opt"]["net"] == pytest.approx(-3000 - fee, abs=0.01) and r["r"] == pytest.approx(-1.078, abs=0.001)
    assert b["paper"]["net"] == r["opt"]["net"] and b["paper"]["equity"] == pytest.approx(200_000 - 3000 - fee, abs=0.01) and b["today"]["paper"]["net"] == r["opt"]["net"]
    assert "sold at ₹900.00: −₹3,1" in next(t[2] for t in r["trace"] if t[0] == "Manager")


def test_a_win_on_the_index_can_lose_on_the_option(files, monkeypatch):
    X.on_board(board(_5=[s()]), at(10, 31))
    monkeypatch.setattr(O, "quote", lambda s: {"bid": 1001.0, "ask": 1003.0, "last": 1002.0})
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [62830.0, 0, 0]})
    X.tick(at(15, 14))
    b = bank()
    assert b["paper"]["r"] > 0 and b["paper"]["net"] < 0 and b["paper"]["wins"] == 0


def test_no_price_no_trade_and_a_lost_price_at_the_end(files, monkeypatch):
    monkeypatch.setattr(O, "buy", lambda s, now: None)
    X.on_board(board(_5=[s()]), at(10, 31))
    r = bank()["today"]["signals"][0]
    assert not r["taken"] and r["why"] == "no live price for its option" and r["trace"][-1][:2] == ["Trade", False] and r["lesson"]
    monkeypatch.setattr(O, "buy", lambda s, now: {**OPT, "cost": 250_000.0})
    X.on_board(board(_5=[s(t="10:35")]), at(10, 36))
    assert "more than the capital" in bank()["today"]["signals"][1]["why"] and bank()["today"]["n"] == 0
    monkeypatch.setattr(O, "buy", lambda s, now: dict(OPT))
    X.on_board(board(_5=[s(t="10:40")]), at(10, 41))
    monkeypatch.setattr(live_px.PX, "snapshot", lambda: {"BANKNIFTY": [62810.0, 0, 0]})
    monkeypatch.setattr(O, "prices", lambda syms: {x: 1050.0 for x in syms})
    X._SAVED["t"] = 0
    X.tick(at(10, 50))
    assert bank()["today"]["signals"][2]["opt"]["now"] == 1050.0
    monkeypatch.setattr(O, "quote", lambda s: None)
    X.tick(at(15, 14))
    o = bank()["today"]["signals"][2]["opt"]
    assert o["sell"] == 1050.0 and o["last_seen"] and o["sell_at"] == "10:50"


def test_a_book_from_before_options_keeps_its_record_and_starts_its_money_again(files):
    b = {**X._fresh("bank"), "started": "2026-12-30", "booked": ["2026-12-30", "2027-01-01"]}
    b["paper"].update(trades=5, wins=1, r=-4.16, net=-8202.0, equity=191798.0)
    b.pop("options_from"), b.pop("before")
    P.save_book(b, X.paths("bank")[0])
    got = bank()
    assert got["options_from"] == "2027-01-02" and got["before"]["equity"] == 191798.0 and got["paper"]["equity"] == 200_000 and got["paper"]["trades"] == 0
    P.save_book(got, X.paths("bank")[0])
    assert bank() == got                                                              # once
    assert X.view()["books"]["bank"]["before"]["trades"] == 5
