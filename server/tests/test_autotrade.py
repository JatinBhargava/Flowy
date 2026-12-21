"""Automatic trading (aitrader/autotrade.py) against a fake broker that fills stop orders when the price crosses them."""
from datetime import datetime, time

import pytest

from aitrader import autotrade as A
from aitrader.config import IST

DAY = datetime(2026, 12, 10, tzinfo=IST)          # a Thursday
CAPS = {"max_value": 50_000, "max_per_day": 2, "max_day_loss": 2_000}
LOCK = (2.0, 0.5)


def at(h, m, s=0):
    return DAY.replace(hour=h, minute=m, second=s)


class FakeBroker:
    """Stop orders fill at the price that crosses their trigger (each move is a jump, as through a gap); candles are
    built from the prices seen."""

    def __init__(self, cash=100_000.0):
        self.cash, self.px, self.orders, self.n, self.log, self.hist = cash, {}, {}, 0, [], {}

    def funds(self):
        return self.cash, 500_000.0

    def place(self, sym, side, qty, kind, trigger=None, price=None, ref=None):
        self.n += 1
        oid = f"G{self.n}"
        self.orders[oid] = {"sym": sym, "side": side, "qty": qty, "kind": kind, "trigger": trigger, "state": "OPEN",
                            "filled": 0, "avg": None}
        self.log.append(("place", sym, side, qty, kind, trigger))
        if kind == "MKT":
            self._fill(oid, self.px.get(sym))
        return oid, {"groww_order_id": oid}

    def _fill(self, oid, px):
        o = self.orders[oid]
        o.update(state="EXECUTED", filled=o["qty"], avg=px)

    def move(self, sym, px, t):
        """The market moves: record a candle and fill every live stop order the move crosses."""
        self.px[sym] = px
        b = self.hist.setdefault(sym, {})
        c = b.setdefault(t, {"t": t, "o": px, "h": px, "l": px, "c": px})
        c.update(h=max(c["h"], px), l=min(c["l"], px), c=px)
        for oid, o in self.orders.items():
            if o["sym"] == sym and o["state"] == "OPEN" and o["kind"] in ("SL", "SLM"):
                if (o["side"] == "BUY" and px >= o["trigger"]) or (o["side"] == "SELL" and px <= o["trigger"]):
                    self._fill(oid, px)                       # a move is a jump: a stop fills at the price it jumped to

    def status(self, oid):
        o = self.orders[oid]
        return {"state": o["state"], "filled": o["filled"], "avg": o["avg"], "raw": {}}

    def modify(self, oid, kind, qty, trigger=None, price=None):
        self.orders[oid]["trigger"] = trigger
        self.log.append(("modify", self.orders[oid]["sym"], trigger))
        return {"ok": True}

    def cancel(self, oid):
        self.orders[oid]["state"] = "CANCELLED"
        self.log.append(("cancel", self.orders[oid]["sym"]))
        return {"ok": True}

    def ltp(self, syms):
        return {s: self.px[s] for s in syms if s in self.px}

    def bars(self, sym, now):
        return sorted(self.hist.get(sym, {}).values(), key=lambda b: b["t"])


def pick(sym, hi, lo, atr=10.0, rvol=4):
    return {"symbol": sym, "or_high": hi, "or_low": lo, "atr_rs": atr, "price": (hi + lo) / 2, "rvol": rvol}


@pytest.fixture(autouse=True)
def tmp(tmp_path, monkeypatch):
    from aitrader.intraday5 import BOOKS
    monkeypatch.setitem(BOOKS["orb2"], "colour", False)      # the engine tests trade both sides; the colour tests turn it on
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setattr(A, "STATE", tmp_path / "state.json")


def test_plan_both_sides_sized_like_the_book():
    b = FakeBroker()
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99), pick("BBB", 50, 49), pick("CCC", 200, 198)]}, b, CAPS, at(9, 31), "live")
    a = rec["picks"][0]["sides"]
    assert a["LONG"]["entry"] == 101.05 and a["LONG"]["stop"] == 99.0 and a["SHORT"]["entry"] == 98.95 and a["SHORT"]["stop"] == 101.0
    # 1% of ₹1L = ₹1,000 risk ÷ ₹2.05 = 487; value cap ₹1L × 5 ÷ 5 ÷ ₹101.05 = 989 → 487
    assert a["LONG"]["qty"] == 487
    assert [p["state"] for p in rec["picks"]] == ["waiting", "waiting", "skipped"]          # 2 entries a day


def run_day(live):
    """AAA breaks up at 09:40, runs to 2.6R, falls back through the 2.5R lock; BBB never breaks."""
    b = FakeBroker()
    b.move("AAA", 100.0, "09:30"); b.move("BBB", 49.5, "09:30")
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99), pick("BBB", 50, 49)]}, b, CAPS, at(9, 31), "live" if live else "shadow")
    A.step(rec, b, at(9, 31, 30), live, lock=LOCK)                                        # entries placed
    b.move("AAA", 101.2, "09:40")                                                          # breaks up: long fills
    A.step(rec, b, at(9, 41), live, lock=LOCK)
    risk = 101.05 - 99.0
    b.move("AAA", 101.05 + 2.6 * risk, "09:50")                                            # 2.6R: lock at 2.5R
    A.step(rec, b, at(9, 51), live, lock=LOCK)
    b.move("AAA", 101.05 + 2.4 * risk, "10:00")                                            # back through 2.5R: out
    A.step(rec, b, at(10, 1), live, lock=LOCK)
    return rec, b


@pytest.mark.parametrize("live", [False, True])
def test_master_moves_the_stop_to_the_entry_at_1r_and_closes_at_breakeven(live):
    """The master strategy (17 Dec 2026): orb2 plus a stop moved to the entry once a trade reaches 1R."""
    lock = A.book_of("master")["lock"]
    assert lock == (2.0, 0.5, 1.0) and A.book_of("master")["shadow_only"]
    b = FakeBroker()
    b.move("AAA", 100.0, "09:30")
    rec = A.plan_day("master", {"picks": [pick("AAA", 101, 99)]}, b, CAPS, at(9, 31), "live" if live else "shadow")
    A.step(rec, b, at(9, 31, 30), live, lock=lock)
    b.move("AAA", 101.2, "09:40")                                                          # long fills
    A.step(rec, b, at(9, 41), live, lock=lock)
    risk = 101.05 - 99.0
    b.move("AAA", 101.05 + 1.3 * risk, "09:50")                                            # 1.3R: stop to the entry
    A.step(rec, b, at(9, 51), live, lock=lock)
    a = rec["picks"][0]
    assert a["lock_r"] == 0.0 and abs(a["cur_stop"] - a["fill"]) < 0.01 and "(breakeven)" in a["status"]
    b.move("AAA", a["fill"] - 0.3, "10:00")                                                # back through the entry: out
    A.step(rec, b, at(10, 1), live, lock=lock)
    assert a["state"] == "closed" and a["why"] == "breakeven" and abs(a["exit"] - a["fill"]) < 0.35
    assert A._lock_level([{"t": "09:40", "h": 101.05 + 2.6 * risk, "l": 101}], "LONG", 101.05, risk, "09:40", lock) == 2.5
    assert A._lock_level([{"t": "09:40", "h": 101.05 + 0.9 * risk, "l": 101}], "LONG", 101.05, risk, "09:40", lock) is None


def test_live_day_orders_in_order():
    rec, b = run_day(live=True)
    a = rec["picks"][0]
    assert a["state"] == "closed" and a["side"] == "LONG" and a["why"] == "locked 2.5R" and a["net"] > 0
    kinds = [x[0] + ":" + (x[4] if x[0] == "place" else "") for x in b.log if x[1] == "AAA"]
    assert kinds[:2] == ["place:SL", "place:SL"]                       # both stop-entries
    assert "cancel:" in kinds                                          # the short entry cancelled on the long fill
    assert "place:SLM" in kinds                                        # the stop-loss
    assert any(x[0] == "modify" and abs(x[2] - (101.05 + 2.5 * 2.05)) < 0.01 for x in b.log)   # moved to 2.5R
    assert rec["picks"][1]["state"] == "pending"                       # BBB still waiting


SAME = ("state", "side", "fill", "in_at", "exit", "out_at", "why", "net", "lock_r")


def test_shadow_sends_nothing_but_decides_the_same():
    rec, b = run_day(live=False)
    assert b.log == [] and b.orders == {}
    live, _ = run_day(live=True)
    for k in SAME:                                                         # the same trade, field for field
        assert rec["picks"][0].get(k) == live["picks"][0].get(k), k


def spike_day(live):
    """AAA trades up through its entry and back between two checks (09:45 candle), then fails through its stop on a jump."""
    b = FakeBroker()
    b.move("AAA", 100.0, "09:30"); b.move("BBB", 49.5, "09:30")
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99), pick("BBB", 50, 49)]}, b, CAPS, at(9, 31), "live" if live else "shadow")
    A.step(rec, b, at(9, 31, 30), live, lock=LOCK)
    b.move("AAA", 100.5, "09:45"); b.move("AAA", 101.05, "09:45")          # through the entry …
    b.move("AAA", 101.6, "09:45"); b.move("AAA", 100.6, "09:45")           # … a spike, and back before the next check
    A.step(rec, b, at(9, 46), live, lock=LOCK)
    b.move("AAA", 98.7, "09:50")                                            # a jump through the 99.00 stop
    A.step(rec, b, at(9, 51), live, lock=LOCK)
    return rec


def test_shadow_catches_moves_between_checks_like_a_resting_order():
    sh, lv = spike_day(live=False), spike_day(live=True)
    assert lv["picks"][0]["fill"] == 101.05 and lv["picks"][0]["exit"] == 98.7 and lv["picks"][0]["why"] == "stopped"
    for k in SAME:
        assert sh["picks"][0].get(k) == lv["picks"][0].get(k), k
    assert sh["picks"][1]["state"] == lv["picks"][1]["state"] == "pending"


def test_shadow_runs_at_live_pace():
    assert A.LIVE_EVERY == 20


def test_not_chased_cutoff_and_square_off():
    b = FakeBroker()
    b.move("AAA", 102.0, "09:30")                                      # already above the long entry at the plan
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99)]}, b, CAPS, at(9, 31), "live")
    A.step(rec, b, at(9, 31, 30), True, lock=LOCK)
    assert [x[2] for x in b.log if x[0] == "place"] == ["SELL"]        # only the short side is placed
    b.move("AAA", 98.9, "10:00")                                       # short fills
    A.step(rec, b, at(10, 1), True, lock=LOCK)
    b.move("AAA", 98.5, "15:10")
    A.step(rec, b, at(15, 14, 5), True, lock=LOCK)                     # square-off at market
    a = rec["picks"][0]
    assert a["state"] == "closed" and a["why"] == "squared off 15:14" and a["exit"] == 98.5
    late = A.plan_day("orb2", {"picks": [pick("ZZZ", 101, 99)]}, FakeBroker(), CAPS, at(15, 6), "live")
    A.step(late, FakeBroker(), at(15, 6), True, lock=LOCK)
    assert late["picks"][0]["state"] == "done"                         # after 15:05: no new entries


def test_switch_off_mid_day_cancels_entries_keeps_trades():
    b = FakeBroker()
    b.move("AAA", 100.0, "09:30"); b.move("BBB", 49.5, "09:30")
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99), pick("BBB", 50, 49)]}, b, CAPS, at(9, 31), "live")
    A.step(rec, b, at(9, 31, 30), True, lock=LOCK)
    b.move("AAA", 101.2, "09:40")
    A.step(rec, b, at(9, 41), True, lock=LOCK)                         # AAA open
    A.step(rec, b, at(10, 0), True, wind_down=True, lock=LOCK)         # switched off
    assert rec["picks"][1]["state"] == "done" and rec["picks"][0]["state"] == "open"
    b.move("AAA", 98.9, "10:10")                                       # AAA's stop still works
    A.step(rec, b, at(10, 11), True, wind_down=True, lock=LOCK)
    assert rec["picks"][0]["state"] == "closed" and rec["picks"][0]["why"] == "stopped"


def test_daily_loss_limit_stops_new_entries():
    b = FakeBroker()
    b.move("AAA", 100.0, "09:30"); b.move("BBB", 49.5, "09:30")
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99), pick("BBB", 50, 49)]}, b, {**CAPS, "max_day_loss": 500}, at(9, 31), "live")
    A.step(rec, b, at(9, 31, 30), True, lock=LOCK)
    b.move("AAA", 101.2, "09:40"); A.step(rec, b, at(9, 41), True, lock=LOCK)
    b.move("AAA", 98.9, "09:50"); A.step(rec, b, at(9, 51), True, lock=LOCK)     # stopped: −1% of ₹1L ≈ −₹1,000
    assert rec["halted"] == "09:51"
    A.step(rec, b, at(9, 52), True, lock=LOCK)
    assert rec["picks"][1]["state"] == "done"                          # BBB's entries cancelled


def test_switching_rules():
    assert A.set_state("orb2", "shadow", at(8, 50))["mode"] == "shadow"                 # before the open
    with pytest.raises(ValueError, match="outside market hours"):
        A.set_state("orb2", "live", at(10, 0), real_orders_on=True)                     # not during the market
    with pytest.raises(ValueError, match="FLOWY_REAL_ORDERS"):
        A.set_state("orb2", "live", at(16, 0), real_orders_on=False)
    assert A.set_state("orb2", "live", at(16, 0), real_orders_on=True)["mode"] == "live"
    assert A.set_state(None, "off", at(11, 0))["mode"] == "off"                          # off works any time
    assert A.set_state("orb2", "shadow", DAY.replace(day=12, hour=11))["mode"] == "shadow"   # Saturday
    with pytest.raises(ValueError):
        A.set_state("gfs15", "shadow", at(16, 0))


def test_no_extra_caps_means_the_wallet_decides(monkeypatch):
    from aitrader import live_orders as L
    for k, v in {"FLOWY_MAX_ORDER_VALUE": "0", "FLOWY_MAX_ORDERS_PER_DAY": "0", "FLOWY_REAL_ORDERS": "on"}.items():
        monkeypatch.setenv(k, v)
    s = L.settings()
    assert s["max_value"] is None and s["max_per_day"] is None
    # ₹1L cash: 1% risk ÷ ₹2.05 = 487 shares, value ≤ ₹1L — no ₹ cap; all 5 picks taken (the book's 5 slots)
    caps = {"max_value": None, "max_per_day": None, "max_day_loss": 2000}
    assert A.size(101.05, 99.0, 100_000, 500_000, caps) == (487, None)
    rec = A.plan_day("orb2", {"picks": [pick(f"S{i}", 101, 99) for i in range(7)]}, FakeBroker(), caps, at(9, 31), "shadow")
    assert [p["state"] for p in rec["picks"]].count("waiting") == 5
    monkeypatch.setenv("FLOWY_MAX_ORDER_VALUE", "")
    assert L.settings()["max_value"] == 25_000                                            # unset: the default cap


def test_plan_keeps_the_range_colour():
    """The page shows each pick's range colour: from the scan's or_color, else from the range's open and close."""
    picks = [pick("AAA", 101, 99) | {"or_color": "red"}, pick("BBB", 50, 49) | {"or_open": 49.2, "or_close": 49.8},
             pick("CCC", 200, 198)]
    rec = A.plan_day("orb2", {"picks": picks}, FakeBroker(), CAPS, at(9, 31), "shadow")
    assert [p["or_color"] for p in rec["picks"]] == ["red", "green", None]


def test_plan_keeps_the_next_five_shown_only():
    """Ranks 6–10 are kept as the bench with both levels; never traded, their prices follow each step."""
    picks = [pick(f"S{i}", 101, 99, rvol=20 - i) for i in range(12)]
    b = FakeBroker()
    rec = A.plan_day("orb2", {"picks": picks}, b, CAPS, at(9, 31), "shadow")
    assert [p["sym"] for p in rec["picks"]] == ["S0", "S1", "S2", "S3", "S4"]
    assert [x["sym"] for x in rec["bench"]] == ["S5", "S6", "S7", "S8", "S9"]
    assert [x["rank"] for x in rec["bench"]] == [6, 7, 8, 9, 10]
    assert rec["bench"][0]["sides"]["LONG"]["entry"] == 101.05
    b.px["S5"] = 102.0
    A.step(rec, b, at(9, 32), live=False, lock=LOCK)
    assert rec["bench"][0]["now"] == 102.0
    assert not b.log                                        # nothing placed for anyone in shadow, the bench included



def test_stocks_a_day_set_on_the_page_plans_that_many():
    """Real orders: 7 stocks a day by default (user, 10 Dec 2026), changed on the page (1–10). The cash is split over
    the day's slots, the next-in-line list starts after them, and the setting survives a mode change."""
    assert A.slots_now() == A.SLOTS_DEFAULT == 7
    caps = {"max_value": None, "max_per_day": None, "max_day_loss": 2000, "slots": A.slots_now()}
    picks = [pick(f"S{i}", 101, 99, rvol=20 - i) for i in range(12)]
    rec = A.plan_day("orb2", {"picks": picks}, FakeBroker(), caps, at(9, 31), "shadow")
    assert [p["sym"] for p in rec["picks"]] == [f"S{i}" for i in range(7)]
    assert [p["state"] for p in rec["picks"]].count("waiting") == 7 and rec["caps"]["slots"] == 7
    assert [x["rank"] for x in rec["bench"]] == [8, 9, 10, 11, 12]
    # a tight stop: the value cap binds, ₹1L × 5 ÷ 7 ÷ ₹101.05 = 706 (989 with 5 slots)
    assert A.size(101.05, 100.5, 100_000, None, {"slots": 7})[0] == 706
    assert A.size(101.05, 100.5, 100_000, None, {"slots": 5})[0] == 989
    A.set_slots(5)
    assert A.slots_now() == 5 and A.view()["slots"] == 5
    A.set_state("orb2", "shadow", now=DAY.replace(hour=20))
    assert A.load_state()["slots"] == 5                                 # kept through a mode change
    assert A.caps_now()["slots"] == 5
    for bad in (0, 11, "x", None):
        with pytest.raises(ValueError):
            A.set_slots(bad)


@pytest.fixture
def colour_on(monkeypatch):
    from aitrader.intraday5 import BOOKS
    monkeypatch.setitem(BOOKS["orb2"], "colour", True)
    monkeypatch.setitem(BOOKS["orb2"], "colour_until", None)          # on whatever the test's date


def test_colour_rule_plans_only_the_colours_side(colour_on):
    """ORB · RVOL ≥ 2 (colour rule): a green range gets only the buy, a red one only the sell, a flat one nothing."""
    picks = [pick("AAA", 101, 99) | {"or_color": "green"}, pick("BBB", 50, 49) | {"or_color": "red"},
             pick("CCC", 200, 198) | {"or_color": "flat"}]
    b = FakeBroker()
    rec = A.plan_day("orb2", {"picks": picks}, b, {**CAPS, "max_per_day": None}, at(9, 31), "live")
    a, bb, c = rec["picks"]
    assert a["only"] == "LONG" and a["sides"]["SHORT"]["qty"] == 0 and a["sides"]["LONG"]["qty"] > 0
    assert bb["only"] == "SHORT" and bb["sides"]["LONG"]["qty"] == 0
    assert c["state"] == "skipped" and "flat range" in c["skip"]
    b.px.update(AAA=100.0, BBB=49.5)
    A.step(rec, b, at(9, 31, 20), live=True, lock=LOCK)
    placed = [(x[1], x[2]) for x in b.log if x[0] == "place"]
    assert placed == [("AAA", "BUY"), ("BBB", "SELL")]              # one entry each, the colour's side


def test_colour_rule_skips_a_break_the_other_way_first(colour_on):
    """Live: the green range breaks down first → the waiting buy is cancelled, the stock is done for the day, and a
    later break up is not traded."""
    b = FakeBroker()
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99) | {"or_color": "green"}]}, b, CAPS, at(9, 31), "live")
    b.move("AAA", 100.0, "09:30")
    A.step(rec, b, at(9, 31, 20), live=True, lock=LOCK)
    assert rec["picks"][0]["state"] == "pending"
    b.move("AAA", 98.5, "09:35")                                    # below the sell level: the wrong side first
    A.step(rec, b, at(9, 36), live=True, lock=LOCK)
    p = rec["picks"][0]
    assert p["state"] == "done" and "against the green range" in p["status"]
    assert ("cancel", "AAA") in b.log
    b.move("AAA", 102.0, "09:40")
    A.step(rec, b, at(9, 41), live=True, lock=LOCK)
    assert rec["picks"][0]["state"] == "done" and not any(x[0] == "place" and x[2] == "SELL" for x in b.log)


def test_colour_rule_trades_the_right_break(colour_on):
    """Shadow: the green range breaks up → in the trade, long."""
    b = FakeBroker()
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99) | {"or_color": "green"}]}, b, CAPS, at(9, 31), "shadow")
    b.move("AAA", 100.0, "09:30")
    A.step(rec, b, at(9, 31, 20), live=False, lock=LOCK)
    b.move("AAA", 101.5, "09:35")
    A.step(rec, b, at(9, 36), live=False, lock=LOCK)
    assert rec["picks"][0]["state"] == "open" and rec["picks"][0]["side"] == "LONG"


def test_strong_red_rule_is_off_for_orb2_from_19_dec():
    from aitrader.intraday5 import BOOKS
    assert BOOKS["orb2"]["red_close"] is None                          # user, 18 Dec 2026: every red range's sell again


def test_strong_red_rule_skips_a_red_range_that_closed_off_its_low(colour_on, monkeypatch):
    """The rule when switched on (ORB · RVOL ≥ 2 had it 11–18 Dec 2026): a sell needs the red range to close in its
    lowest 30 %; one that closed higher is skipped (and left out of next in line); a green range is not touched by it;
    an unknown close passes."""
    from aitrader.intraday5 import BOOKS
    monkeypatch.setitem(BOOKS["orb2"], "red_close", 0.3)
    strong = pick("AAA", 101, 99) | {"or_color": "red", "or_open": 100.8, "or_close": 99.4}       # 20 % up the range
    weak = pick("BBB", 101, 99) | {"or_color": "red", "or_open": 100.9, "or_close": 99.8}         # 40 % up
    green = pick("CCC", 101, 99) | {"or_color": "green", "or_open": 99.1, "or_close": 99.5}
    unknown = pick("DDD", 101, 99) | {"or_color": "red"}
    bench = [pick(f"S{i}", 101, 99, rvol=1) | {"or_color": "red", "or_open": 100.9, "or_close": 99.9} for i in range(2)]
    rec = A.plan_day("orb2", {"picks": [strong, weak, green, unknown, pick("EEE", 101, 99) | {"or_color": "green"}] + bench},
                     FakeBroker(), {**CAPS, "max_per_day": None}, at(9, 31), "shadow")
    a, b, c, d, _ = rec["picks"]
    assert a["state"] == "waiting" and a["only"] == "SHORT"
    assert b["state"] == "skipped" and "closed off its low" in b["skip"] and "40%" in b["skip"]
    assert c["state"] == "waiting" and d["state"] == "waiting"
    assert not rec["bench"] and all("closed off its low" in x["why"] for x in rec["pool"])


def test_orb5_has_no_colour_rule():
    rec = A.plan_day("orb5", {"picks": [pick("AAA", 101, 99) | {"or_color": "green"}]}, FakeBroker(), CAPS, at(9, 31), "shadow")
    assert rec["picks"][0]["only"] is None and rec["picks"][0]["sides"]["SHORT"]["qty"] > 0


def test_noon_cutoff_cancels_waiting_entries_keeps_open_trades():
    """ORB · RVOL ≥ 2 (from 11 Dec 2026): no entry from 12:00. A waiting entry is cancelled at 12:00; a trade already
    open keeps its stop and runs to its exit."""
    from datetime import time
    b = FakeBroker()
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99), pick("BBB", 201, 199)]}, b, CAPS, at(9, 31), "live")
    A.step(rec, b, at(9, 31, 30), True, lock=LOCK, cutoff=time(12, 0))
    b.move("AAA", 101.2, "10:00")                                          # AAA fills long; BBB never breaks
    A.step(rec, b, at(10, 1), True, lock=LOCK, cutoff=time(12, 0))
    A.step(rec, b, at(12, 0, 20), True, lock=LOCK, cutoff=time(12, 0))
    a, bb = rec["picks"]
    assert a["state"] == "open" and bb["state"] == "done" and bb["status"] == "entry cancelled: no breakout before 12:00"
    assert [x[1] for x in b.log if x[0] == "cancel"].count("BBB") == 2     # both of BBB's entries cancelled
    from aitrader.intraday5 import BOOKS
    from aitrader.intraday5 import last_entry
    assert last_entry(BOOKS["orb2"], "2026-12-11") == "12:00" and last_entry(BOOKS["orb2"], "2026-12-12") == "15:00"
    assert last_entry(BOOKS["orb2"]) == "15:00" and "last_entry" not in BOOKS["orb5"]


def test_groww_rate_limit_waits_and_retries_other_errors_raise(monkeypatch):
    """Groww's 'Rate limit has breached' is waited out and retried; any other error (an order refused) is not retried."""
    monkeypatch.setattr(A._time, "sleep", lambda s: None)

    class GrowwAPIException(Exception):
        pass

    calls = []

    def flaky(x):
        calls.append(x)
        if len(calls) < 3:
            raise GrowwAPIException("Rate limit has breached for your request. Please try again later.")
        return {"ok": x}

    assert A._retry(flaky, 7) == {"ok": 7} and len(calls) == 3

    def refused():
        calls.append("r")
        raise GrowwAPIException("Order rejected: insufficient margin")

    calls.clear()
    with pytest.raises(GrowwAPIException):
        A._retry(refused)
    assert calls == ["r"]                                                  # never sent twice


def test_a_rejected_token_logs_in_again_and_later_calls_use_the_new_client(monkeypatch):
    """17 Dec 2026: another program's login made the order server's token invalid, and all ~200 one-minute candle
    requests failed. A rejected token now logs in once; the call and later calls naming the old client use the new one."""
    from aitrader import scanner

    class Client:
        def __init__(self, ok):
            self.ok, self.calls = ok, 0

        def get_ltp(self, syms):
            self.calls += 1
            if not self.ok:
                raise Exception("Authentication failed. Your API token has either expired or is invalid.")
            return {"NSE_A": 1.0}

    old, new = Client(False), Client(True)
    logins = []
    monkeypatch.setattr(scanner, "_groww", lambda relogin=False: logins.append(relogin) or new)
    monkeypatch.setattr(A, "_SWAP", {})
    assert A._retry(old.get_ltp, ("NSE_A",)) == {"NSE_A": 1.0} and logins == [True]
    assert A._retry(old.get_ltp, ("NSE_A",)) == {"NSE_A": 1.0} and old.calls == 1 and new.calls == 2   # no 2nd failure

    def candles(g, sym):                                               # candles(g, ...): the client is the first argument
        return g.get_ltp((sym,))
    assert A._retry(candles, old, "NSE_A") == {"NSE_A": 1.0} and old.calls == 1

    dead = Client(False)                                               # the new login is rejected too: the error stands
    monkeypatch.setattr(scanner, "_groww", lambda relogin=False: Client(False))
    with pytest.raises(Exception, match="Authentication failed"):
        A._retry(dead.get_ltp, ("NSE_A",))


def test_a_failed_check_reuses_the_days_scan(monkeypatch):
    """The 09:31 scan is kept: when the plan fails after it (rate limit on the cash call), the next check plans from the
    same scan instead of downloading ~220 stocks again."""
    import aitrader.scanner as SC
    import aitrader.scanner_server as SS
    monkeypatch.setattr(A, "load_state", lambda: {"mode": "shadow", "strategy": "orb2"})
    monkeypatch.setattr(A, "caps_now", lambda: CAPS)
    monkeypatch.setattr(SC, "_groww", lambda *a, **k: None)
    scans = []
    monkeypatch.setattr(SS, "run_scan", lambda m, p: scans.append(1) or {"picks": [pick("AAA", 101, 99)], "info": {}})
    monkeypatch.setattr(SS, "Market", lambda: object())
    fails = [True]

    class B(FakeBroker):
        def funds(self):
            if fails and fails.pop():
                raise RuntimeError("Rate limit has breached")
            return super().funds()

    monkeypatch.setattr(A, "GrowwBroker", lambda g: B())
    monkeypatch.setattr(A, "datetime", type("D", (), {"now": staticmethod(lambda tz=None: at(9, 32))}))
    r = A.Runner()
    with pytest.raises(RuntimeError):
        r.tick()
    r.tick()
    assert len(scans) == 1 and A.load_day(at(9, 32).date().isoformat())["picks"][0]["sym"] == "AAA"


def test_loss_limit_from_the_page(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setattr(A, "STATE", tmp_path / "state.json")
    # where the limit comes from: the page (₹ or %), else the server's setting, else 2 % of the cash
    assert A.day_loss(100_000) == (2_000, "2% of the cash (default)")
    assert A.day_loss(100_000, None, 3_000)[0] == 3_000
    assert A.day_loss(100_000, {"pct": 1.5}, 3_000)[0] == 1_500
    assert A.day_loss(100_000, {"rs": 2_500}, 3_000)[0] == 2_500
    # saving keeps the mode, and switching the mode keeps the limit
    A.set_state("orb2", "shadow", now=datetime(2026, 12, 12, 8, 0, tzinfo=A.IST))
    st = A.set_loss({"pct": "1"})
    assert st["mode"] == "shadow" and st["loss"] == {"pct": 1.0}
    assert A.set_state("orb2", "off")["loss"] == {"pct": 1.0}
    for bad in ({"pct": 20}, {"rs": 10}, {"x": 1}):
        with pytest.raises(ValueError):
            A.set_loss(bad)
    assert "loss" not in A.set_loss(None)
    assert A.set_loss({"off": True})["loss"] == {"off": True} and A.day_loss(100_000, {"off": True})[0] == 0
    # planned with the page's limit; a change mid-day applies at the next check, until the limit is reached
    b = FakeBroker()
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99)]}, b, {**CAPS, "loss": {"rs": 1_000}}, at(9, 31), "shadow")
    assert rec["caps"]["max_day_loss"] == 1_000 and rec["caps"]["loss_set"] == {"rs": 1_000}
    assert not A.apply_loss(rec, {"rs": 1_000}, 0, at(10, 0))
    assert A.apply_loss(rec, {"rs": 4_000}, 0, at(10, 0)) and rec["caps"]["max_day_loss"] == 4_000
    assert "loss limit changed" in rec["events"][-1]["event"]
    rec["halted"] = "10:30"
    assert not A.apply_loss(rec, {"rs": 9_000}, 0, at(11, 0)) and rec["caps"]["max_day_loss"] == 4_000


def test_no_loss_limit_never_halts():
    b = FakeBroker()
    b.move("AAA", 100.0, "09:30"); b.move("BBB", 49.5, "09:30")
    rec = A.plan_day("orb2", {"picks": [pick("AAA", 101, 99), pick("BBB", 50, 49)]}, b,
                     {**CAPS, "loss": {"off": True}}, at(9, 31), "live")
    assert rec["caps"]["max_day_loss"] == 0
    A.step(rec, b, at(9, 31, 30), True, lock=LOCK)
    b.move("AAA", 101.2, "09:40"); A.step(rec, b, at(9, 41), True, lock=LOCK)
    b.move("AAA", 98.9, "09:50"); A.step(rec, b, at(9, 51), True, lock=LOCK)     # the same loss halts at ₹500
    A.step(rec, b, at(9, 52), True, lock=LOCK)
    assert rec["halted"] is None and rec["picks"][1]["state"] != "done"   # BBB still waiting


def test_resume_a_stopped_shadow_day():
    b = FakeBroker()
    for s_, px in (("AAA", 100.0), ("BBB", 49.5), ("CCC", 74.5)):
        b.move(s_, px, "09:30")
    rec = A.plan_day("orb5", {"picks": [pick("AAA", 101, 99), pick("BBB", 50, 49), pick("CCC", 75, 74)]}, b,
                     {**CAPS, "max_per_day": None, "max_day_loss": 500}, at(9, 31), "shadow")
    A.step(rec, b, at(9, 31, 30), False, lock=LOCK)
    b.move("AAA", 101.2, "09:40"); A.step(rec, b, at(9, 41), False, lock=LOCK)
    b.move("AAA", 98.9, "09:50"); A.step(rec, b, at(9, 51), False, lock=LOCK)     # stopped out: −₹1,000, limit reached
    A.step(rec, b, at(9, 52), False, lock=LOCK)
    assert rec["halted"] == "09:51" and rec["picks"][1]["state"] == rec["picks"][2]["state"] == "done"
    A.save_day(rec)
    b.move("CCC", 75.2, "10:05")                                    # CCC breaks out while the day is stopped
    now = at(10, 10)
    A.set_state("orb5", "shadow", now=at(8, 0))
    A.set_loss({"rs": 500})
    with pytest.raises(ValueError, match="past the limit"):        # the limit set is still below today's loss
        A.request_resume(now)
    A.set_loss({"off": True})
    A.request_resume(now)
    A.resume_day(rec, b, now)
    assert rec["halted"] is None
    assert rec["picks"][1]["state"] == "waiting"                    # BBB never broke: back on watch
    assert rec["picks"][2]["state"] == "done" and "not chased" in rec["picks"][2]["status"]
    A.apply_loss(rec, {"off": True}, 0, now)
    A.step(rec, b, at(10, 11), False, lock=LOCK)
    assert rec["picks"][1]["state"] == "pending" and rec["halted"] is None
    b.move("BBB", 50.1, "10:15"); A.step(rec, b, at(10, 16), False, lock=LOCK)
    assert rec["picks"][1]["state"] == "open"
    with pytest.raises(ValueError, match="hasn't been reached"):
        A.request_resume(now)


def test_next_in_line_moves_up_at_each_5_minute_close():
    b = FakeBroker()
    ps = [pick(f"S{k}", 101, 99, rvol=20 - k) for k in range(12)]          # S5…S11 are next in line, by RVOL
    for p_ in ps:
        b.move(p_["symbol"], 100.0, "09:25")
    rec = A.plan_day("orb5", {"picks": ps}, b, CAPS, at(9, 31), "shadow")
    assert [x["sym"] for x in rec["bench"]] == ["S5", "S6", "S7", "S8", "S9"] and rec["bench_out"] == 0
    b.move("S6", 101.3, "09:40")                                       # S6 breaks above, S8 below
    b.move("S8", 98.8, "09:45")
    assert A.refresh_bench(rec, b, at(9, 50, 5), time(12, 0))
    assert [x["sym"] for x in rec["bench"]] == ["S5", "S7", "S9", "S10", "S11"]
    assert rec["bench_out"] == 2 and rec["bench_at"] == "09:50"
    assert [x["why"] for x in rec["pool"] if x["state"] == "out"] == ["broke above the range at 09:40",
                                                                      "broke below the range at 09:45"]
    assert not A.refresh_bench(rec, b, at(9, 52), time(12, 0))       # once per candle
    assert not A.refresh_bench(rec, b, at(12, 0, 5), time(12, 0))    # not after the last entry time
    assert not b.log                                                   # shown only: nothing placed


def test_refill_is_opt_in_and_fills_a_freed_slot_from_next_in_line(monkeypatch):
    monkeypatch.setattr(A, "RERANK_RVOL", 3.5)                         # the rule, whatever bar the server is set to
    b = FakeBroker()
    ps = [pick(f"S{k}", 101, 99, rvol=20 - k) for k in range(9)]
    for p_ in ps:
        b.move(p_["symbol"], 100.0, "09:25")
    off = A.plan_day("orb5", {"picks": ps}, b, {**CAPS, "max_per_day": None}, at(9, 31), "shadow")
    assert off["refill"] == {"on": False, "max": 0, "used": 0}
    rec = A.plan_day("orb5", {"picks": ps}, b, {**CAPS, "max_per_day": None, "refill": {"on": True, "max": 1}},
                     at(9, 31), "shadow")
    A.step(rec, b, at(9, 31, 30), False, lock=LOCK)
    assert not A.refill_slot(rec, b, at(9, 35), time(12, 0))           # all five slots busy
    b.move("S0", 101.2, "09:40"); A.step(rec, b, at(9, 41), False, lock=LOCK)
    b.move("S0", 98.9, "09:45"); A.step(rec, b, at(9, 46), False, lock=LOCK)   # S0 stopped out: a slot frees
    assert rec["picks"][0]["state"] == "closed"
    b.move("S8", 101.3, "09:45")                                       # S8 already broke: skipped
    assert not A.refill_slot(rec, b, at(9, 46, 30), time(12, 0))       # no list re-ranked by RVOL to now yet
    # the 09:45 rescan by RVOL to now: S0 is today's (left out), S7 went quiet (under 3.5), S6 got loud
    scan = [pick("S0", 101, 99, rvol=12), pick("S8", 101, 99, rvol=9), pick("S6", 101, 99, rvol=7),
            pick("S5", 101, 99, rvol=5), pick("S7", 101, 99, rvol=3)]
    A.rerank_pool(rec, scan, "09:45", "09:45")
    assert [(x["sym"], x["rank"], x["rvol"]) for x in rec["pool"]] == [("S8", 1, 9.0), ("S6", 2, 7.0), ("S5", 3, 5.0)]
    assert not A.refill_slot(off, b, at(9, 47), time(12, 0))           # off: nothing
    assert A.refill_slot(rec, b, at(9, 47), time(12, 0))
    new = rec["picks"][-1]
    assert new["sym"] == "S6" and new["refill"] and new["state"] == "waiting" and new["sides"]["LONG"]["qty"] > 0
    assert rec["picks"][0]["freed"] and rec["refill"]["used"] == 1
    assert rec["pool"][0]["state"] == "out" and [x["sym"] for x in rec["bench"]] == ["S5"]
    A.rerank_pool(rec, scan, "09:50")                                  # a broken range stays out; S6 is taken now
    assert [(x["sym"], x["state"]) for x in rec["pool"]] == [("S8", "out"), ("S5", "waiting")]
    A.step(rec, b, at(9, 47, 30), False, lock=LOCK)
    assert rec["picks"][-1]["state"] == "pending"                      # its entries are watched like the others
    b.move("S1", 101.2, "09:50"); A.step(rec, b, at(9, 51), False, lock=LOCK)
    b.move("S1", 98.9, "09:55"); A.step(rec, b, at(9, 56), False, lock=LOCK)
    assert not A.refill_slot(rec, b, at(9, 57), time(12, 0))           # the day's cap (1) is used
    rec["refill"]["max"] = 3
    assert not A.refill_slot(rec, b, at(12, 0), time(12, 0))           # not from the last entry time


def test_refill_switching_rules():
    with pytest.raises(ValueError, match="outside market hours"):
        A.set_refill(True, 3, now=at(10, 0))
    assert A.set_refill(True, 3, now=at(8, 0))["refill"] == {"on": True, "max": 3}
    with pytest.raises(ValueError, match="outside market hours"):
        A.set_refill(True, 5, now=at(10, 0))                           # raising the cap waits too
    assert A.set_refill(True, 2, now=at(10, 0))["refill"]["max"] == 2  # lowering it works any time
    assert "refill" not in A.set_refill(False, now=at(10, 0))          # off any time
    with pytest.raises(ValueError):
        A.set_refill(True, 9, now=at(8, 0))


def test_refill_is_shadow_only_and_rerank_drops_broken_ranges():
    b = FakeBroker()
    ps = [pick(f"S{k}", 101, 99, rvol=20 - k) for k in range(6)]
    live = A.plan_day("orb5", {"picks": ps}, b, {**CAPS, "refill": {"on": True, "max": 3}}, at(9, 31), "live")
    assert live["refill"]["on"] is False                               # real orders never refill
    rec = A.plan_day("orb5", {"picks": ps}, b, {**CAPS, "refill": {"on": True, "max": 3}}, at(9, 31), "shadow")
    late = {**pick("L1", 101, 99, rvol=6), "candles": [{"t": "09:30", "o": 100, "h": 100.5, "l": 99.5, "c": 100},
                                                       {"t": "09:35", "o": 100, "h": 101.2, "l": 100, "c": 101}]}
    A.rerank_pool(rec, [late, pick("L2", 101, 99, rvol=4)], "09:40")
    assert rec["pool"][0]["state"] == "out" and rec["pool"][0]["why"].startswith("broke above")
    assert [x["sym"] for x in rec["bench"]] == ["L2"] and rec["rerank"]["min"] == A.RERANK_RVOL


def test_rerank_range_is_each_stocks_last_15_minutes(monkeypatch):
    from aitrader.intraday5 import BOOKS
    monkeypatch.setitem(BOOKS["orb2"], "colour", True)
    monkeypatch.setitem(BOOKS["orb2"], "colour_until", None)
    monkeypatch.setitem(BOOKS["orb2"], "red_close", 0.3)               # the window's strong-red check, when on
    b = FakeBroker()
    rec = A.plan_day("orb2", {"picks": [pick(f"S{k}", 101, 99) for k in range(5)]}, b,
                     {**CAPS, "max_per_day": None, "refill": {"on": True, "max": 3}}, at(9, 31), "shadow")

    def c(t, o, h, l, cl):
        return {"t": t, "o": o, "h": h, "l": l, "c": cl}
    # broke its 09:15 range long ago, but quiet inside 10:55–11:10 now: on the list, with that window as its range
    early = [c("09:30", 100, 103, 99.5, 102.5), c("10:00", 102, 106, 102, 105)]
    m1 = {**pick("M1", 101, 99, rvol=9), "candles": early + [c("10:55", 104, 105.5, 103.8, 104.2),
                                                             c("11:00", 104.2, 105, 104, 104.6),
                                                             c("11:05", 104.6, 105.2, 104.1, 105)]}
    # a red window that closed off its low: the strong-red rule on the window
    m2 = {**pick("M2", 101, 99, rvol=8), "candles": [c("10:55", 50, 50.5, 48, 49), c("11:00", 49, 49.6, 48.2, 49.4),
                                                     c("11:05", 49.4, 49.9, 49, 49.8)]}
    m3 = pick("M3", 101, 99, rvol=7)                                  # no candles: its 09:15 range, as before
    A.rerank_pool(rec, [m1, m2, m3], "11:10", "11:10")
    one = rec["pool"][0]
    assert (one["or_high"], one["or_low"], one["win"], one["win_end"], one["or_color"]) == (105.5, 103.8, "10:55–11:10", "11:10", "green")
    assert one["state"] == "waiting" and one["sides"]["LONG"]["entry"] == 105.55 and one["only"] == "LONG"
    assert rec["pool"][1]["state"] == "out" and "closed off its low" in rec["pool"][1]["why"]
    assert "win" not in rec["pool"][2] and rec["rerank"]["win_min"] == 15
    assert rec["bench"][0]["win"] == "10:55–11:10"
    # between rescans the price now rules a moving range out (not the day's high, which is far above it)
    b.px["M1"] = 105.6
    assert A.refresh_bench(rec, b, at(11, 12), time(12, 0))
    assert one["state"] == "out" and one["why"].startswith("above the range now") and "10:55–11:10" in one["why"]
    # the next rescan builds the window again: back on the list
    m1["candles"] = m1["candles"] + [c("11:10", 105, 106, 104.9, 105.4)]
    A.rerank_pool(rec, [m1], "11:15")
    assert rec["pool"][0]["state"] == "waiting" and rec["pool"][0]["win"] == "11:00–11:15"


def test_refill_checks_a_moving_range_on_candles_since_the_window():
    b = FakeBroker()
    rec = A.plan_day("orb5", {"picks": [pick("AAA", 101, 99)]}, b, {**CAPS, "max_per_day": None, "refill": {"on": True, "max": 3}},
                     at(9, 31), "shadow")
    b.move("AAA", 100.0, "09:25")
    A.step(rec, b, at(9, 31, 30), False, lock=LOCK)
    b.move("AAA", 101.2, "09:40"); A.step(rec, b, at(9, 41), False, lock=LOCK)
    b.move("AAA", 98.9, "09:45"); A.step(rec, b, at(9, 46), False, lock=LOCK)        # stopped: the slot frees

    def win(sym, rvol, lo):
        return {**pick(sym, 101, 99, rvol=rvol), "candles": [{"t": t, "o": lo + .5, "h": lo + 1, "l": lo, "c": lo + .5}
                                                             for t in ("09:30", "09:35", "09:40")]}
    for sym, px in (("W1", 200.0), ("W2", 300.5)):
        b.move(sym, 250.0, "09:00")                                    # far outside its window before it: no matter
        b.move(sym, px, "09:45")
    A.rerank_pool(rec, [win("W1", 9, 300), win("W2", 8, 300)], "09:45")  # both windows 300–301
    assert A.refill_slot(rec, b, at(9, 47), time(12, 0))
    assert rec["pool"][0]["state"] == "out" and "09:30–09:45" in rec["pool"][0]["why"]   # W1 fell out at 09:45
    new = rec["picks"][-1]
    assert new["sym"] == "W2" and new["win"] == "09:30–09:45" and new["sides"]["LONG"]["entry"] == 301.05


def test_runner_rescans_in_the_background_after_each_5_minute_close(monkeypatch):
    import aitrader.scanner_server as SS
    calls = []

    def fake_scan(market, payload):
        calls.append(payload)
        return {"picks": [pick("L1", 101, 99, rvol=5)], "info": {"as_of": "09:45"}}

    monkeypatch.setattr(SS, "run_scan", fake_scan)
    monkeypatch.setattr(SS, "Market", lambda: object())
    clock = [at(9, 50, 10)]

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock[0]

    monkeypatch.setattr(A, "datetime", Clock)
    monkeypatch.setattr(A.threading, "Thread", lambda target, args, **kw: type("T", (), {"start": lambda s: target(*args)})())
    rec = A.plan_day("orb5", {"picks": [pick(f"S{k}", 101, 99) for k in range(5)]}, FakeBroker(), CAPS, at(9, 31), "shadow")
    r = A.Runner()
    r._rerank(rec, DAY.date().isoformat(), time(12, 0))
    assert not calls                                                   # under 30 s after the close: wait
    clock[0] = at(9, 50, 40)
    r._rerank(rec, DAY.date().isoformat(), time(12, 0))
    assert calls[0]["rvol_window"] == "now" and calls[0]["min_rvol"] == A.RERANK_RVOL and calls[0]["source"] == "yahoo"
    r._rerank(rec, DAY.date().isoformat(), time(12, 0))                # the list comes in; no second scan this candle
    assert len(calls) == 1 and rec["pool_at"] == "09:50" and rec["bench"][0]["sym"] == "L1"
    clock[0] = at(12, 0, 40)
    r._rerank(rec, DAY.date().isoformat(), time(12, 0))
    assert len(calls) == 1                                             # none from the last entry time


def test_next_in_line_check_is_one_batch_request_with_candles_as_fallback():
    class Batch(FakeBroker):
        def __init__(self):
            super().__init__()
            self.batches, self.bar_calls, self.fail = [], [], False

        def day_ranges(self, syms):                                    # Groww get_ohlc: today's high and low
            self.batches.append(list(syms))
            if self.fail:
                raise RuntimeError("Rate limit has breached")
            return {s: (max(c["h"] for c in self.hist[s].values()), min(c["l"] for c in self.hist[s].values()))
                    for s in syms if s in self.hist and s != "S9"}         # S9 missing from the answer

        def bars(self, sym, now):
            self.bar_calls.append(sym)
            return super().bars(sym, now)

    b = Batch()
    ps = [pick(f"S{k}", 101, 99, rvol=20 - k) for k in range(12)]
    for p_ in ps:
        b.move(p_["symbol"], 100.0, "09:25")
        b.move(p_["symbol"], 100.9, "09:20")                         # the range's own candles never reach an entry
    b.move("S6", 101.3, "09:40")
    b.move("S8", 98.8, "09:45")
    rec = A.plan_day("orb5", {"picks": ps}, b, CAPS, at(9, 31), "shadow")
    b.bar_calls.clear()
    assert A.refresh_bench(rec, b, at(9, 50, 5), time(12, 0))
    assert len(b.batches) == 1 and b.bar_calls == ["S9"]              # one request; candles only for the missing one
    assert [x["sym"] for x in rec["bench"]] == ["S5", "S7", "S9", "S10", "S11"]
    assert [x["why"] for x in rec["pool"] if x["state"] == "out"] == ["broke above the range by 09:50",
                                                                      "broke below the range by 09:50"]
    b.fail, b.bar_calls = True, []
    b.move("S7", 98.5, "09:55")
    assert A.refresh_bench(rec, b, at(9, 55, 5), time(12, 0))         # the batch failed: candles, same answer
    assert "S7" in b.bar_calls and [x["sym"] for x in rec["bench"]][:2] == ["S5", "S9"]


class FakeGroww:
    SEGMENT_CASH, EXCHANGE_NSE, CANDLE_INTERVAL_MIN_5 = "CASH", "NSE", "5"

    def __init__(self, ohlc=None):
        self.candle_calls, self.ohlc_calls, self.ohlc = [], [], ohlc or {}

    def get_historical_candles(self, exchange, segment, sym, start, end, interval):
        self.candle_calls.append(sym)
        return {"candles": [[1765338300, 100, 101, 99, 100.5, 1000]]}  # 10 Dec 2026 09:15 IST

    def get_ohlc(self, syms, segment, timeout=None):
        self.ohlc_calls.append(list(syms))
        return {k: v for k, v in self.ohlc.items() if k in syms}


def test_groww_broker_fetches_a_stocks_candles_once_per_check():
    g = FakeGroww()
    br = A.GrowwBroker(g)
    first = br.bars("SAIL", at(9, 40))
    assert br.bars("SAIL", at(9, 40, 3)) == first and br.bars("HAL", at(9, 40)) and g.candle_calls == ["NSE-SAIL", "NSE-HAL"]
    assert first[0]["t"] == "09:15" and first[0]["h"] == 101
    assert A.GrowwBroker(g).bars("SAIL", at(9, 40, 20)) and g.candle_calls.count("NSE-SAIL") == 2   # next check: fresh


def test_groww_broker_day_ranges_reads_both_answer_forms_50_a_request():
    syms = [f"S{k}" for k in range(60)]
    ohlc = {f"NSE_S{k}": {"open": 100, "high": 102.5, "low": 98, "close": 101} for k in range(59)}
    ohlc["NSE_S0"] = "{open: 100.0, high: 103.25, low: 97.5, close: 101.0}"   # the text form
    ohlc["NSE_S1"] = {"open": 0, "high": 0, "low": 0, "close": 0}             # no trade yet: left out
    g = FakeGroww(ohlc)
    got = A.GrowwBroker(g).day_ranges(syms)
    assert [len(c) for c in g.ohlc_calls] == [50, 10] and g.ohlc_calls[0][0] == "NSE_S0"
    assert got["S0"] == (103.25, 97.5) and got["S2"] == (102.5, 98.0)
    assert "S1" not in got and "S59" not in got and len(got) == 58


@pytest.mark.parametrize("live", [False, True])
def test_a_side_past_its_trigger_at_the_plan_re_enters_on_a_later_breakout(live, monkeypatch):
    """JSWENERGY, 11 Dec 2026: green range, already above the buy trigger at the 09:31 plan. It is not chased: it waits,
    the buy goes in once the price is back below the trigger, and the next breakout through it fills (12 Dec 2026)."""
    from aitrader.intraday5 import BOOKS
    monkeypatch.setitem(BOOKS["orb2"], "colour", True)               # the live book's colour rule: a buy only
    monkeypatch.setitem(BOOKS["orb2"], "colour_until", None)
    b = FakeBroker()
    green = pick("JSW", 101, 99) | {"or_color": "green", "or_open": 99.2, "or_close": 100.8}
    b.move("JSW", 101.6, "09:30")                                     # broke out before the plan
    rec = A.plan_day("orb2", {"picks": [green]}, b, CAPS, at(9, 31), "live" if live else "shadow")
    A.step(rec, b, at(9, 31, 30), live, lock=LOCK, cutoff=time(15, 0))
    p = rec["picks"][0]
    assert p["state"] == "waiting" and "goes in once the price is back below" in p["status"] and not b.log
    A.step(rec, b, at(9, 40), live, lock=LOCK, cutoff=time(15, 0))    # still above: still waiting, one event only
    assert p["state"] == "waiting" and sum("not chased" in e["event"] for e in rec["events"]) == 1
    b.move("JSW", 100.4, "09:55")                                      # back inside the range
    A.step(rec, b, at(9, 56), live, lock=LOCK, cutoff=time(15, 0))
    assert p["state"] == "pending" and any("re-entry order" in e["event"] for e in rec["events"])
    if live:
        assert b.log[0][:5] == ("place", "JSW", "BUY", p["sides"]["LONG"]["qty"], "SL")
    b.move("JSW", 101.3, "10:20")                                      # the second breakout
    A.step(rec, b, at(10, 21), live, lock=LOCK, cutoff=time(15, 0))
    assert p["state"] == "open" and p["side"] == "LONG"


def test_close_entry_waits_for_a_5_minute_close_and_enters_at_the_next_open():
    b = FakeBroker()
    rec = A.plan_day("orb2c", {"picks": [pick("AAA", 101, 99), pick("BBB", 101, 99)]}, b, {**CAPS, "max_per_day": None},
                     at(9, 31), "shadow")
    assert rec["entry"] == "close" and rec["label"].endswith("close entry")
    for s in ("AAA", "BBB"):
        b.move(s, 100.0, "09:25")
    A.step(rec, b, at(9, 31, 30), False, lock=LOCK)
    assert [p["state"] for p in rec["picks"]] == ["pending", "pending"] and not b.log    # no order rests anywhere
    b.move("AAA", 101.2, "09:30"); b.move("AAA", 100.6, "09:30")       # touched the trigger, closed back inside
    b.move("BBB", 99.4, "09:30"); b.move("BBB", 98.8, "09:30"); b.move("BBB", 99.2, "09:30")   # BBB: same below
    A.step(rec, b, at(9, 35, 20), False, lock=LOCK)
    assert [p["state"] for p in rec["picks"]] == ["pending", "pending"]                   # a touch is not a close
    b.move("AAA", 101.5, "09:35")                                      # the 09:35 candle closes above 101.05
    A.step(rec, b, at(9, 39, 50), False, lock=LOCK)
    assert rec["picks"][0]["state"] == "pending"                       # the 09:35 candle isn't finished yet
    b.move("AAA", 101.7, "09:40")
    A.step(rec, b, at(9, 40, 10), False, lock=LOCK)
    a = rec["picks"][0]
    assert a["state"] == "open" and a["side"] == "LONG" and a["fill"] == 101.7 and a["entry"] == 101.7
    assert a["close_at"] == "09:35" and a["in_at"] == "09:40" and a["stop"] == 99.0 and a["past_r"] > 0
    q, _ = A.size(101.7, 99.0, rec["purse"], 500_000.0, rec["caps"])
    assert a["qty"] == q                                               # sized from the actual entry
    b.move("BBB", 98.5, "09:40"); b.move("BBB", 101.3, "09:45")       # closes below at 09:40, the next opens past the stop
    A.step(rec, b, at(9, 50, 5), False, lock=LOCK)
    assert rec["picks"][1]["state"] == "done" and "through the stop" in rec["picks"][1]["status"]


def test_close_entry_is_shadow_only_and_stops_at_the_last_entry_time():
    with pytest.raises(ValueError, match="shadow only"):
        A.set_state("orb2c", "live", now=at(8, 0), real_orders_on=True)
    assert A.set_state("orb2c", "shadow", now=at(8, 0))["strategy"] == "orb2c"
    v = A.view()
    assert next(s for s in v["strategies"] if s["key"] == "orb2c")["shadow_only"]
    b = FakeBroker()
    rec = A.plan_day("orb2c", {"picks": [pick("AAA", 101, 99), pick("BBB", 101, 99)]}, b,
                     {**CAPS, "max_per_day": None}, at(9, 31), "shadow")
    for s in ("AAA", "BBB"):
        b.move(s, 100.0, "09:25")
    A.step(rec, b, at(9, 31, 30), False, lock=LOCK)
    b.move("AAA", 101.5, "14:55")                                      # a close before 15:00: still taken, at 15:00
    b.move("BBB", 100.2, "14:55")
    A.step(rec, b, at(15, 0, 10), False, lock=LOCK, cutoff=time(15, 0))
    assert rec["picks"][0]["state"] == "open" and rec["picks"][0]["close_at"] == "14:55"
    assert rec["picks"][1]["state"] == "done" and rec["picks"][1]["status"] == "entry cancelled: no breakout before 15:00"


def test_ten_minute_range_strategy_plans_at_0926_and_is_shadow_only():
    bk = A.book_of("orb2_10")
    assert bk["payload"]["or_minutes"] == 10 and bk["payload"]["rvol_window"] == "or" and bk["plan_at"] == "09:26"
    assert A.book_of("orb2")["payload"].get("or_minutes", 15) == 15                    # orb2 itself unchanged
    with pytest.raises(ValueError, match="shadow only"):
        A.set_state("orb2_10", "live", now=at(8, 0), real_orders_on=True)
    b = FakeBroker()
    rec = A.plan_day("orb2_10", {"picks": [pick("AAA", 101, 99)]}, b, CAPS, at(9, 26), "shadow")
    assert rec["or_end"] == "09:25" and rec["label"].endswith("10-min range")
    b.move("AAA", 100.0, "09:20")
    A.step(rec, b, at(9, 26, 20), False, lock=LOCK)
    assert rec["picks"][0]["state"] == "pending"
    b.move("AAA", 101.2, "09:25")                                      # a break in the 09:25 candle counts here
    A.step(rec, b, at(9, 27), False, lock=LOCK)
    assert rec["picks"][0]["state"] == "open" and rec["picks"][0]["side"] == "LONG"


def test_extra_shadow_strategies_run_beside_the_main_one(monkeypatch):
    with pytest.raises(ValueError, match="unknown"):
        A.set_also(["nope"], now=at(8, 0))
    A.set_state("orb2", "shadow", now=at(8, 0))
    A.set_also(["orb2c", "orb2_10", "orb2"], now=at(8, 0))
    st = A.load_state()
    assert st["strategy"] == "orb2" and A.also_keys(st) == ["orb2c", "orb2_10"]       # the main one never twice
    with pytest.raises(ValueError, match="outside market hours"):
        A.set_also(["orb2c", "orb2_10", "orb5"], now=at(10, 0))                      # adding waits
    assert A.set_also(["orb2c"], now=at(10, 0))["also"] == ["orb2c"]                 # dropping works any time
    assert A.set_state("orb2", "shadow", now=at(8, 1))["also"] == ["orb2c"]          # kept when the mode is set
    A.set_also(["orb2c", "orb2_10"], now=at(8, 2))
    assert A.plan_time("orb2_10") == time(9, 26) and A.plan_time("orb2c") == time(9, 31)

    clock = [at(9, 26, 30)]

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock[0]

    monkeypatch.setattr(A, "datetime", Clock)
    b = FakeBroker()
    scans = []

    def fake_scan(today, payload):
        scans.append(payload.get("or_minutes", 15))
        return {"picks": [pick("AAA", 101, 99), pick("BBB", 101, 99)]}

    r = A.Runner()
    r._broker = b
    monkeypatch.setattr(r, "_scan", fake_scan)
    day = DAY.date().isoformat()
    st = A.load_state()
    assert r._extra("orb2c", st, day) == A.SHADOW_EVERY and not scans           # 09:26: not its time yet
    r._extra("orb2_10", st, day)
    ten = A.load_day(day, "orb2_10")
    assert scans == [10] and ten["extra"] == "orb2_10" and ten["or_end"] == "09:25" and ten["mode"] == "shadow"
    assert A.load_day(day) is None and A.load_day(day, "orb2c") is None             # nothing else written
    clock[0] = at(9, 31, 30)
    r._extra("orb2c", st, day)
    c = A.load_day(day, "orb2c")
    assert c["entry"] == "close" and c["refill"]["on"] is False and [p["state"] for p in c["picks"]] == ["pending", "pending"]
    assert not any(x[0] == "place" for x in b.log)                                   # shadow: no order anywhere
    v = A.view()
    assert [x["key"] for x in v["also"]] == ["orb2c", "orb2_10"] and v["also"][1]["today"]["extra"] == "orb2_10"


def test_a_check_runs_the_main_strategy_then_the_extras(monkeypatch):
    A.set_state("orb2", "shadow", now=at(8, 0))
    A.set_also(["orb2c", "orb2_10"], now=at(8, 0))
    clock = [at(9, 26, 30)]

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock[0]

    monkeypatch.setattr(A, "datetime", Clock)
    b = FakeBroker()
    for s in ("AAA", "BBB"):
        b.move(s, 100.0, "09:25")
    scans = []

    def fake_scan(self, today, payload):
        scans.append(payload.get("or_minutes", 15))
        return {"picks": [pick("AAA", 101, 99), pick("BBB", 101, 99)]}

    monkeypatch.setattr(A.Runner, "_scan", fake_scan)
    monkeypatch.setattr(A.Runner, "broker", lambda self: b)
    r = A.Runner()
    r.warmed = DAY.date().isoformat()
    day = DAY.date().isoformat()
    assert r.tick() == A.LIVE_EVERY
    assert scans == [10] and A.load_day(day) is None and A.load_day(day, "orb2_10") is not None   # 09:26: only orb2_10
    clock[0] = at(9, 31, 30)
    r.tick()
    assert scans == [10, 15, 15] and A.load_day(day)["strategy"] == "orb2" and A.load_day(day, "orb2c")["entry"] == "close"
    b.move("AAA", 101.3, "09:30")                                      # AAA breaks out: the stop-entry books take it
    clock[0] = at(9, 32)
    r.tick()
    assert A.load_day(day)["picks"][0]["state"] == "open"
    assert A.load_day(day, "orb2_10")["picks"][0]["state"] == "open"
    assert A.load_day(day, "orb2c")["picks"][0]["state"] == "pending"              # the close-entry one waits for 09:35
    assert not any(x[0] == "place" for x in b.log)


def test_strategies_on_one_payload_share_one_scan(monkeypatch):
    import aitrader.scanner_server as SS
    calls = []

    def run_scan(market, payload):
        calls.append(payload.get("or_minutes", 15))
        return {"picks": [{**pick("AAA", 101, 99), "or_done": len(calls) > 1}]}  # the first try: range not in yet

    monkeypatch.setattr(SS, "run_scan", run_scan)
    monkeypatch.setattr(SS, "Market", lambda: object())
    r = A.Runner()
    day = DAY.date().isoformat()
    main = {**A.book_of("orb2")["payload"], "top": A.POOL}
    assert r._scan(day, main) is None                                  # not in yet: asked again next check
    assert r._scan(day, main) is not None and r._scan(day, {**A.book_of("orb2c")["payload"], "top": A.POOL}) is not None
    assert calls == [15, 15]                                           # orb2c reused orb2's scan
    r._scan(day, {**A.book_of("orb2_10")["payload"], "top": A.POOL})
    assert calls == [15, 15, 10]


def test_refill_searches_the_whole_list_with_one_batch_request(monkeypatch):
    monkeypatch.setattr(A, "RERANK_RVOL", 0.1)

    class Batch(FakeBroker):
        def __init__(self):
            super().__init__()
            self.batches, self.candle_asks = 0, 0

        def day_ranges(self, syms):
            self.batches += 1
            return {s: (max(b["h"] for b in self.hist[s].values()), min(b["l"] for b in self.hist[s].values()))
                    for s in syms if s in self.hist}

        def bars(self, sym, now):
            self.candle_asks += 1
            return super().bars(sym, now)

    b = Batch()
    rec = A.plan_day("orb5", {"picks": [pick("AAA", 101, 99)]}, b, {**CAPS, "max_per_day": None, "refill": {"on": True, "max": 3}},
                     at(9, 31), "shadow")
    b.move("AAA", 100.0, "09:25")
    A.step(rec, b, at(9, 31, 30), False, lock=LOCK)
    b.move("AAA", 101.2, "09:40"); A.step(rec, b, at(9, 41), False, lock=LOCK)
    b.move("AAA", 98.9, "09:45"); A.step(rec, b, at(9, 46), False, lock=LOCK)        # stopped: the slot frees
    scan = [pick(f"L{k}", 101, 99, rvol=40 - k) for k in range(30)]                 # 30 on the list
    for k in range(30):
        b.move(f"L{k}", 101.5 if k < 27 else 100.0, "09:40")                        # the 27 loudest already broke out
    A.rerank_pool(rec, scan, "09:45")
    n = b.candle_asks
    assert A.refill_slot(rec, b, at(9, 47), time(12, 0))
    new = rec["picks"][-1]
    assert new["sym"] == "L27" and new["rank"] == 28                                 # found past the top 25
    assert b.batches == 1 and b.candle_asks == n                                     # one request, no candles per stock


def test_close_entry_asks_for_candles_once_per_finished_candle():
    class Count(FakeBroker):
        asks = 0

        def bars(self, sym, now):
            Count.asks += 1
            return super().bars(sym, now)

    b = Count()
    rec = A.plan_day("orb2c", {"picks": [pick("AAA", 101, 99)]}, b, CAPS, at(9, 31), "shadow")
    b.move("AAA", 100.0, "09:25")
    A.step(rec, b, at(9, 31, 30), False, lock=LOCK)
    b.move("AAA", 100.2, "09:30")
    for sec in (5, 25, 45):
        A.step(rec, b, at(9, 35, sec), False, lock=LOCK)
    assert Count.asks == 1                                             # the 09:30 candle looked at once
    b.move("AAA", 101.6, "09:35"); b.move("AAA", 101.8, "09:40")
    A.step(rec, b, at(9, 40, 5), False, lock=LOCK)
    assert Count.asks == 2 and rec["picks"][0]["state"] == "open" and rec["picks"][0]["fill"] == 101.8


def test_candle_requests_are_spaced(monkeypatch):
    clock, slept = [100.0], []
    monkeypatch.setattr(A._time, "monotonic", lambda: clock[0])

    def sleep(s):
        slept.append(round(s, 2))
        clock[0] += s

    monkeypatch.setattr(A._time, "sleep", sleep)
    A._PACE["t"] = 0.0
    A._pace(); A._pace(); clock[0] += 0.1; A._pace(); clock[0] += 1.0; A._pace()
    assert slept == [0.35, 0.25]                                       # a burst is spread; a later call waits for nothing


def test_orb2_colour_rule_is_off_from_22_dec_and_master_keeps_it(monkeypatch):
    from aitrader.autotrade import book_of
    from aitrader.intraday5 import BOOKS, colour_on
    monkeypatch.setitem(BOOKS["orb2"], "colour", True)               # the file's fixture turns it off for the engine tests
    assert colour_on(BOOKS["orb2"], "2026-12-21") and not colour_on(BOOKS["orb2"], "2026-12-22")
    assert colour_on(BOOKS["orb2"], "2026-12-10")                      # days booked with it keep it
    assert not colour_on(book_of("orb2c"), "2026-12-22")               # the orb2 forward tests follow orb2
    assert colour_on(book_of("master"), "2026-12-22")                  # the master keeps every rule that held up
    assert not colour_on(BOOKS["orb5"], "2026-12-10")
