"""Real trades from the index agent (aitrader/index_live.py) on a fake Groww: the three modes, the checks, and above all that
nothing is bought or sold twice, a lost answer is looked up, and a trade is closed only by fills."""
import json
from datetime import datetime, timedelta

import pytest

from aitrader import index_live as X
from aitrader.config import IST

T0 = datetime(2026, 12, 31, 10, 31, tzinfo=IST)
ON = {"enabled": True, "max_value": None, "max_per_day": None}


class Broker:
    """A fake Groww. A limit buy and a market sell fill at once unless told otherwise; a stop rests."""

    def __init__(self, cash=200_000.0, ix=62800.0, px=800.0):
        self.cash, self.ix, self.px, self.orders, self.fill = cash, ix, px, {}, {"LMT", "MKT"}
        self.lose = self.refuse = ""                                   # order kinds whose answer is lost / that are refused
        self.own = 0                                                   # held besides ours
        self.blind = False

    def balance(self): return self.cash
    def index(self, name): return self.ix
    def premium(self, sym): return self.px

    def place(self, sym, side, qty, kind, trigger=None, price=None, ref=None):
        assert ref not in {o["ref"] for o in self.orders.values()} and 8 <= len(ref) <= 20 and ref.isalnum()
        if kind in self.refuse.split():
            raise RuntimeError("refused")
        oid = f"G{len(self.orders) + 1}"
        full = kind in self.fill
        self.orders[oid] = {"oid": oid, "ref": ref, "side": side, "qty": qty, "kind": kind, "state": "EXECUTED" if full else "OPEN", "filled": qty if full else 0,
                            "avg": self.px if full else None, "remark": None}
        assert self.net() >= 0, "sold more than was bought"
        if kind in self.lose.split():
            raise TimeoutError("timed out")
        return oid, {}

    def status(self, oid):
        if self.blind:
            raise TimeoutError("timed out")
        return {k: self.orders[oid][k] for k in ("oid", "state", "filled", "avg", "remark")}

    def find(self, o, sym, ours):
        if self.blind:
            raise TimeoutError("timed out")
        return next((self.status(i) for i, x in self.orders.items() if x["ref"] == o["ref"]), None)

    def cancel(self, oid):
        if self.orders[oid]["state"] == "OPEN":
            self.orders[oid]["state"] = "CANCELLED"

    def net(self): return sum(o["filled"] * (1 if o["side"] == "BUY" else -1) for o in self.orders.values())
    def held(self, sym): return self.net() + self.own
    def sides(self): return [(o["side"], o["kind"]) for o in self.orders.values()]


@pytest.fixture
def b(tmp_path, monkeypatch):
    monkeypatch.setattr(X, "DIR", tmp_path)
    monkeypatch.setattr(X, "AGENT_BOOKS", (tmp_path / "nifty.json", tmp_path / "bank.json"))
    monkeypatch.setattr("aitrader.live_orders.settings", lambda: ON)
    monkeypatch.setattr(X, "_tell", lambda *a: None)
    return Broker()


def signal(sid="s1", at=T0, state="open", **k):
    r = {"id": sid, "sym": "BANK NIFTY", "px": "BANKNIFTY", "source": "macd15", "side": "buy", "at": "10:30", "entry": 62800.0, "stop": 62700.0, "target": 63000.0,
         "taken": True, "state": state, "decided": at.timestamp(), "option": {"symbol": "BANKNIFTY27JAN62800CE", "lot": 30, "strike": 62800, "kind": "CE", "expiry": "2027-01-25"}, **k}
    book = json.loads(X.AGENT_BOOKS[1].read_text()) if X.AGENT_BOOKS[1].exists() else {"today": {"day": "2026-12-31", "signals": []}}
    book["today"]["signals"] = [s for s in book["today"]["signals"] if s["id"] != sid] + [r]
    X.AGENT_BOOKS[1].write_text(json.dumps(book))


def go(b, s=0):
    X.once(b, T0 + timedelta(seconds=s))
    return X.load("2026-12-31")["trades"]


def mode(m, pct=2):
    X.set_mode(m, pct, T0 - timedelta(minutes=5))


def test_off_at_first_and_only_signals_after_the_switch(b):
    signal()
    assert X.settings()["mode"] == "off" and go(b) == []
    X.set_mode("auto", now=T0 + timedelta(seconds=1))
    assert go(b, 2) == [] and not b.orders                              # taken before the switch: not touched
    for bad in ({"mode": "on"}, {"risk_pct": 50}):
        with pytest.raises(ValueError):
            X.set_mode(**bad)


def test_confirm_buys_only_on_the_tap_and_once(b):
    mode("confirm")
    signal()
    (t,) = go(b)
    assert t["status"] == "offered" and t["qty"] == 30 and t["est_loss"] == 1950 and not b.orders
    assert X.act("place", "01", b, T0 + timedelta(seconds=20)) is None
    assert X.act("place", "01", b, T0 + timedelta(seconds=21)) == "this trade is waiting"
    assert b.sides() == [("BUY", "LMT")]
    (t,) = go(b, 24)
    assert t["status"] == "open" and t["sl"] == 737.5 and b.sides()[1:] == [("SELL", "SL")]


def test_an_offer_expires_or_is_skipped(b):
    mode("confirm")
    signal()
    go(b)
    assert X.act("place", "01", b, T0 + timedelta(seconds=200)) == "the offer has expired"
    signal("s2", sym="NIFTY 50")
    go(b, 5)
    assert X.act("skip", "02", b, T0 + timedelta(seconds=9)) is None and go(b, 12)[1]["why"] == "skipped by you" and not b.orders


def test_auto_to_target_cancels_the_stop_then_sells(b):
    mode("auto")
    signal()
    go(b)
    go(b, 3)
    b.ix, b.px = 63001.0, 900.0
    t = go(b, 60)[0]
    assert t["status"] == "closed" and t["why"] == "target" and b.net() == 0
    assert [o["state"] for o in b.orders.values()] == ["EXECUTED", "CANCELLED", "EXECUTED"]
    assert t["pnl"] == 3000 and 2800 < t["net"] < 3000
    go(b, 63)
    assert len(b.orders) == 3


def test_a_put_exits_the_other_way_and_the_exchange_stop_closes(b):
    mode("auto")
    signal(side="sell", stop=62900.0, target=62600.0)
    go(b)
    go(b, 3)
    b.ix = 62850.0
    assert go(b, 6)[0]["status"] == "open"
    b.orders["G2"].update(state="EXECUTED", filled=30, avg=735.0)
    t = go(b, 9)[0]
    assert t["status"] == "closed" and t["why"] == "stop" and t["exit"] == 735.0 and len(b.orders) == 2


def test_the_stop_fills_while_it_is_being_cancelled(b):
    mode("auto")
    signal()
    go(b)
    go(b, 3)
    b.ix = 62690.0
    b.cancel = lambda oid: b.orders[oid].update(state="EXECUTED", filled=30, avg=737.0)
    t = go(b, 6)[0]
    assert t["status"] == "closed" and len(b.orders) == 2 and b.net() == 0


@pytest.mark.parametrize("kind", ["LMT", "SL", "MKT"])
def test_a_lost_answer_is_looked_up_never_sent_again(b, kind):
    mode("auto")
    signal()
    b.lose = kind
    for s in (0, 3, 6, 9):
        go(b, s)
    b.ix = 63001.0
    for s in (12, 15, 18):
        t = go(b, s)[0]
    assert t["status"] == "closed" and b.net() == 0 and b.sides() == [("BUY", "LMT"), ("SELL", "SL"), ("SELL", "MKT")]


def test_blind_nothing_is_sent_until_groww_answers(b):
    mode("auto")
    signal()
    go(b)
    go(b, 3)
    b.blind, b.ix = True, 62600.0
    go(b, 6)
    go(b, 30)
    assert len(b.orders) == 2
    b.blind = False
    assert go(b, 33)[0]["status"] == "closed" and b.net() == 0


def test_not_filled_is_cancelled_and_a_part_fill_protected(b):
    mode("auto")
    signal()
    b.fill = {"MKT"}
    go(b)
    assert go(b, 30)[0]["status"] == "waiting"
    b.orders["G1"]["filled"], b.orders["G1"]["avg"] = 15, 801.0
    go(b, 46)
    t = go(b, 49)[0]
    assert t["status"] == "open" and t["filled"] == 15 and b.orders["G2"]["qty"] == 15
    signal("s2", at=T0 + timedelta(seconds=50), sym="NIFTY 50")
    go(b, 51)
    go(b, 100)
    assert go(b, 103)[1]["status"] == "failed"


def test_refused_stop_three_times_gets_out_and_market_refused_goes_limit(b):
    mode("auto")
    signal()
    b.refuse = "SL MKT"
    for s in range(0, 300, 11):
        t = go(b, s)[0]
    assert t["status"] == "closed" and t["why"] == "Groww refused its stop" and b.net() == 0
    assert b.sides() == [("BUY", "LMT"), ("SELL", "LMT")]


def test_exit_now_works_with_the_mode_off_and_sells_only_what_is_held(b):
    mode("auto")
    signal()
    go(b)
    go(b, 3)
    X.set_mode("off")
    assert X.act("exit", "01", b, T0) is None
    b.own = -30                                                        # sold in the Groww app already
    t = go(b, 6)[0]
    assert t["status"] == "closed" and t["elsewhere"] == 30 and len(b.orders) == 2


def test_out_at_the_end_of_the_day(b):
    mode("auto")
    signal()
    go(b)
    go(b, 3)
    X.once(b, T0.replace(hour=15, minute=12))
    assert X.load("2026-12-31")["trades"][0]["why"] == "end of the day" and b.net() == 0


@pytest.mark.parametrize("change,why", [
    ({"cash": 20_000.0}, "one lot costs"), ({"cash": 60_000.0}, "more than 2%"), ({"ix": 62699.0}, "at its stop"), ({"ix": 62860.0}, "too far"), ({"px": None}, "no live price")])
def test_not_bought(b, change, why):
    mode("auto")
    signal()
    for k, v in change.items():
        setattr(b, k, v)
    t = go(b)[0]
    assert t["status"] == "skipped" and why in t["why"] and not b.orders


def test_limits_of_the_day(b, monkeypatch):
    mode("auto")
    signal()
    go(b)
    signal("s2", at=T0 + timedelta(seconds=2))
    assert go(b, 3)[1]["why"] == "already in a real trade on BANK NIFTY"
    rec = X.load("2026-12-31")
    rec["trades"][0].update(status="closed", net=-8001.0)
    X.save(rec)
    signal("s3", at=T0 + timedelta(seconds=5))
    assert "no more today" in go(b, 6)[2]["why"]
    signal("s4", at=T0 + timedelta(seconds=7), option=None)
    assert go(b, 8)[3]["why"] == "the signal names no option"
    rec = X.load("2026-12-31")
    for t in rec["trades"][:3]:
        t.update(status="closed", net=0, orders=[{}])
    X.save(rec)
    signal("s5", at=T0 + timedelta(seconds=9))
    assert go(b, 10)[4]["why"] == "3 real trades already today"
    monkeypatch.setattr("aitrader.live_orders.settings", lambda: {**ON, "enabled": False})
    signal("s6", at=T0 + timedelta(seconds=11))
    assert "real orders are off" in go(b, 12)[5]["why"] and len(b.orders) == 2


def test_a_broken_file_stops_everything(b):
    mode("auto")
    signal()
    (X.DIR / "index-live-2026-12-31.json").write_text("{")
    with pytest.raises(ValueError):
        X.once(b, T0)
    assert not b.orders


def test_view(b):
    mode("confirm")
    signal()
    go(b)
    v = X.view(T0 + timedelta(seconds=30))
    assert v["mode"] == "confirm" and v["trades"][0]["left_s"] == 150 and "orders" not in v["trades"][0]


class Groww:
    """The SDK's answers as they were on 30 Dec 2026: no reference in the order list, GA004 for one it doesn't know."""
    SEGMENT_FNO = "FNO"

    def __init__(self, rows, refs=None, code="GA004"):
        self.rows, self.refs, self.code = rows, refs or {}, code

    def _no(self):
        e = RuntimeError("only for orders placed today")
        e.code = self.code
        raise e

    def get_order_list(self, page, page_size, segment, timeout): return {"order_list": self.rows[page * 25:page * 25 + 25]}
    def get_order_status_by_reference(self, segment, order_reference_id, timeout): return self.refs.get(order_reference_id) or self._no()
    def get_order_status(self, segment, groww_order_id, timeout): self._no()


def test_finding_an_order_whose_answer_was_lost():
    row = {"groww_order_id": "G7", "trading_symbol": "OPT", "transaction_type": "BUY", "quantity": 30, "product": "MIS", "order_status": "EXECUTED", "filled_quantity": 30, "average_fill_price": 801.5}
    other = [{**row, "groww_order_id": f"A{i}", "product": "NRML"} for i in range(30)]      # the owner's own, from the Groww app
    o = {"ref": "FX123101E01", "side": "BUY", "qty": 30}
    got = X.OptionBroker(Groww([*other, row])).find(o, "OPT", set())
    assert got == {"oid": "G7", "state": "EXECUTED", "filled": 30, "avg": 801.5, "remark": None}
    assert X.OptionBroker(Groww([*other, row])).find(o, "OPT", {"G7"}) is None                # ours already: another order
    assert X.OptionBroker(Groww(other)).find(o, "OPT", set()) is None
    known = Groww([{**row, "order_status": "OPEN", "filled_quantity": 0}], {"FX123101E01": {"groww_order_id": "G7", "order_status": "OPEN", "filled_quantity": 0}})
    assert X.OptionBroker(known).find(o, "OPT", set())["state"] == "OPEN"
    with pytest.raises(RuntimeError):
        X.OptionBroker(Groww([{**row, "average_fill_price": 0}])).status("G7")                  # filled at no price: ask again
    with pytest.raises(RuntimeError):
        X.OptionBroker(Groww([], code="504")).find(o, "OPT", set())                            # unsure is not "none"


def test_the_stop_follows_the_paper_trades_trailing_one(b):
    mode("auto")
    signal(target=None, trails=True)
    go(b)
    go(b, 3)
    signal(target=None, trails=True, trail=62850.0)
    b.ix = 63100.0                                                       # past the old target: there is none now
    assert go(b, 6)[0]["status"] == "open" and go(b, 9)[0]["trail"] == 62850.0
    signal(target=None, trails=True, trail=62820.0)
    assert go(b, 12)[0]["trail"] == 62850.0                              # never back
    X.AGENT_BOOKS[1].write_text("{")
    assert go(b, 15)[0]["status"] == "open"                              # an unreadable book: the last stop still holds
    b.ix, b.px = 62849.0, 820.0
    t = go(b, 18)[0]
    assert t["status"] == "closed" and t["why"] == "trailing stop" and b.net() == 0


def test_out_when_the_paper_trade_was_stopped(b):
    mode("auto")
    signal(target=None, trails=True)
    go(b)
    go(b, 3)
    signal(target=None, trails=True, trail=62850.0, state="closed", ended="trailing stop at 10:50")
    b.ix = 62870.0                                                       # touched and back: out as well
    assert go(b, 6)[0]["why"] == "trailing stop" and b.net() == 0


def test_both_of_the_agents_books_are_read_and_a_broken_one_stops_only_its_own(b):
    mode("auto")
    signal()
    bank = json.loads(X.AGENT_BOOKS[1].read_text())
    one = {**bank["today"]["signals"][0], "id": "n1", "sym": "NIFTY 50", "decided": T0.timestamp() - 1}
    X.AGENT_BOOKS[0].write_text(json.dumps({"today": {"day": "2026-12-31", "signals": [one]}}))
    got, bad = X._signals("2026-12-31")
    assert {s["id"] for s in got} == {"n1", "s1"} and not bad and X._paper("n1", "2026-12-31")["sym"] == "NIFTY 50"
    X.AGENT_BOOKS[0].write_text("{")
    assert X._paper("s1", "2026-12-31")["id"] == "s1"
    with pytest.raises(ValueError):
        X._paper("n1", "2026-12-31")
