from datetime import datetime

import pytest

from aitrader import manual_trades as M

ON = {"enabled": True, "max_value": None, "max_per_day": None}


class Broker:
    """A fake Groww: orders get ids; the test sets each order's state and the last price."""

    def __init__(self, px=100.0, mis=50_000.0):
        self.px, self.mis, self.orders, self.n, self.refuse = px, mis, {}, 0, 0

    def funds(self):
        return self.mis, self.mis

    def ltp(self, syms):
        return {s: self.px for s in syms}

    def place(self, sym, side, qty, kind, trigger=None, price=None, ref=None):
        self.n += 1
        oid = f"O{self.n}"
        state = "EXECUTED" if kind == "MKT" else "OPEN"
        if kind == "SL" and self.refuse:                          # Groww refusing the next stop order(s)
            self.refuse -= 1
            state = "REJECTED"
        self.orders[oid] = {"sym": sym, "side": side, "qty": qty, "kind": kind, "trigger": trigger, "price": price,
                            "ref": ref, "state": state, "filled": qty if state == "EXECUTED" else 0,
                            "avg": self.px if state == "EXECUTED" else None}
        return oid, {"groww_order_id": oid}

    def status(self, oid):
        o = self.orders[oid]
        return {"state": o["state"], "filled": o["filled"], "avg": o["avg"], "raw": o}

    def modify(self, oid, kind, qty, trigger=None, price=None):
        self.orders[oid]["trigger"] = trigger
        return {"ok": True}

    def cancel(self, oid):
        self.orders[oid]["state"] = "CANCELLED"
        return {"ok": True}

    def fill(self, oid, avg, qty=None):
        o = self.orders[oid]
        o.update(state="EXECUTED", filled=qty or o["qty"], avg=avg)


def at(h, m, s=0):
    return datetime(2026, 12, 22, h, m, s)


ORDER = {"sym": "AEGISLOG", "qty": 10, "kind": "LMT", "limit": 100.0, "sl": 98.0, "target": 104.0, "trail": True}


@pytest.fixture(autouse=True)
def _dir(tmp_path, monkeypatch):
    monkeypatch.setattr(M, "DIR", tmp_path)
    monkeypatch.setattr("aitrader.live_orders.settings", lambda: ON)
    M._pending.clear()


def test_checks():
    b = Broker()
    ok, why = M.check(ORDER, b, at(10, 0), ON, 0)
    assert why is None and ok["loss_at_sl"] == 20.0 and ok["gain_at_target"] == 40.0 and ok["rr"] == 2.0
    assert "off" in M.check(ORDER, b, at(10, 0), {**ON, "enabled": False}, 0)[1]
    assert "09:15–15:00" in M.check(ORDER, b, at(15, 1), ON, 0)[1]
    assert "below the entry" in M.check({**ORDER, "sl": 101}, b, at(10, 0), ON, 0)[1]
    assert "above the entry" in M.check({**ORDER, "target": 99}, b, at(10, 0), ON, 0)[1]
    assert "10%" in M.check({**ORDER, "limit": 120}, b, at(10, 0), ON, 0)[1]
    assert M.check({**ORDER, "qty": 600}, Broker(mis=50_000), at(10, 0), ON, 0)[1] is None   # ₹60,000: 5× of 50k
    assert "at most 2500 shares" in M.check({**ORDER, "qty": 2600}, Broker(mis=50_000), at(10, 0), ON, 0)[1]
    assert "cap" in M.check(ORDER, b, at(10, 0), {**ON, "max_value": 500}, 0)[1]


def test_limit_entry_then_sl_then_trail_then_target():
    b = Broker()
    code = M.preview(ORDER, b, at(10, 0))["code"]
    assert M.place("wrong", b, at(10, 0))["ok"] is False
    t = M.place(code, b, at(10, 0))["trade"]
    assert t["status"] == "waiting" and b.orders["O1"]["kind"] == "LMT" and b.orders["O1"]["ref"] == "FM1222M01E"
    assert M.place(code, b, at(10, 0))["ok"] is False                             # a code works once
    M.watch_once(b, at(10, 1))
    assert M.view(at(10, 1))["trades"][0]["status"] == "waiting"
    b.fill("O1", 100.0)
    M.watch_once(b, at(10, 2))
    sl = b.orders["O2"]
    assert (sl["kind"], sl["side"], sl["trigger"], sl["qty"], sl["price"]) == ("SL", "SELL", 98.0, 10, 97.5)   # at once
    b.px = 102.1                                                                   # +1R: SL to entry
    M.watch_once(b, at(10, 3))
    assert b.orders["O2"]["trigger"] == 100.0
    b.px = 101.0                                                                   # back down: the SL never moves down
    M.watch_once(b, at(10, 4))
    assert b.orders["O2"]["trigger"] == 100.0
    b.px = 104.0                                                                   # target: SL cancelled, sold at market
    M.watch_once(b, at(10, 5))
    tr = M.view(at(10, 5))["trades"][0]
    assert b.orders["O2"]["state"] == "CANCELLED" and b.orders["O3"]["kind"] == "MKT" and b.orders["O3"]["side"] == "SELL"
    assert tr["status"] == "closed" and tr["why"] == "target" and tr["pnl"] == 40.0 and tr["r"] == 2.0


def test_trail_steps_and_sl_hit():
    b = Broker()
    M.place(M.preview({**ORDER, "kind": "MKT", "limit": None, "target": 120}, b, at(10, 0))["code"], b, at(10, 0))
    M.watch_once(b, at(10, 1))                                                     # market: filled at 100
    b.px = 104.2                                                                   # +2R at once: SL to +1R
    M.watch_once(b, at(10, 2))
    assert b.orders["O2"]["trigger"] == 102.0
    b.fill("O2", 102.0)                                                            # the stop fills at the exchange
    M.watch_once(b, at(10, 3))
    tr = M.view(at(10, 3))["trades"][0]
    assert tr["why"] == "SL" and tr["pnl"] == 20.0 and tr["r"] == 1.0


def test_cutoffs_partial_fill_square_off_and_exit_now():
    b = Broker()
    M.place(M.preview(ORDER, b, at(14, 50))["code"], b, at(14, 50))
    M.watch_once(b, at(15, 0))                                                     # 15:00, nothing filled: cancelled
    assert M.view(at(15, 0))["trades"][0]["why"] == "15:00, not filled"
    M.place(M.preview(ORDER, b, at(14, 55))["code"], b, at(14, 55))
    b.orders["O2"].update(filled=4, avg=99.9)                                      # part filled at the cutoff
    M.watch_once(b, at(15, 0, 30))
    t = next(x for x in M.view(at(15, 1))["trades"] if x["id"] == "M02")
    assert t["status"] == "open" and t["filled"] == 4 and b.orders["O3"]["qty"] == 4
    M.watch_once(b, at(15, 14))                                                    # 15:14: out at market
    t = next(x for x in M.view(at(15, 14))["trades"] if x["id"] == "M02")
    assert t["why"] == "15:14" and b.orders["O3"]["state"] == "CANCELLED"


def test_cancel_and_exit_requests(monkeypatch):
    monkeypatch.setattr(M.threading, "Thread", lambda **k: type("T", (), {"start": lambda self: None})())
    b = Broker()
    M.place(M.preview(ORDER, b, at(10, 0))["code"], b, at(10, 0))
    assert M.request("M01", "exit", at(10, 1))["ok"] is False                       # not open yet
    assert M.request("M01", "cancel", at(10, 1))["ok"]
    M.watch_once(b, at(10, 1, 5))
    assert M.view(at(10, 2))["trades"][0]["why"] == "by you"
    M.place(M.preview({**ORDER, "kind": "MKT", "limit": None}, b, at(10, 3))["code"], b, at(10, 3))
    M.watch_once(b, at(10, 3, 5))
    assert M.request("M02", "exit", at(10, 4))["ok"]
    M.watch_once(b, at(10, 4, 5))
    t = M.view(at(10, 5))["trades"][0]
    assert t["id"] == "M02" and t["why"] == "exit now"


def test_price_steps_by_band():
    assert M._tick(5242.15) == 5242.0 and M._tick(2799.93) == 2799.9 and M._tick(450.87) == 450.85
    assert M._tick(25891.0) == 25890.0 and M._tick(5304.6, up=True) == 5305.0
    assert M._sl_limit(5242.0) == 5215.5                                         # 0.5 % under, on the ₹0.50 step


def test_a_refused_sl_is_sent_again_and_shown_when_it_keeps_failing():
    b = Broker(px=5264.0, mis=50_000)
    o = {"sym": "DATAPATTNS", "qty": 3, "kind": "MKT", "limit": None, "sl": 5242.15, "target": 5304.7, "trail": True}
    b.refuse = 1                                                                 # the first stop refused (22 Dec 2026)
    M.place(M.preview(o, b, at(12, 12))["code"], b, at(12, 12))
    M.watch_once(b, at(12, 12, 5))
    t = M.view(at(12, 13))["trades"][0]
    assert t["status"] == "open" and not t["unprotected"] and t["sl_now"] == 5242.0
    assert b.orders[t["sl_oid"]]["state"] == "OPEN" and b.orders[t["sl_oid"]]["kind"] == "SL"
    b.orders[t["sl_oid"]]["state"] = "CANCELLED"                                 # cancelled in the Groww app
    b.refuse = 2
    M.watch_once(b, at(12, 14))
    assert M.view(at(12, 14))["trades"][0]["unprotected"] is True                # shown in red; tried each check
    M.watch_once(b, at(12, 14, 5))
    t = M.view(at(12, 15))["trades"][0]
    assert t["unprotected"] is False and b.orders[t["sl_oid"]]["state"] == "OPEN"



class OcoBroker(Broker):
    """The fake Groww with OCO smart orders and positions."""

    def __init__(self, *a, oco_ok=True, **k):
        super().__init__(*a, **k)
        self.ocos, self.oco_ok, self.pos = {}, oco_ok, {}

    def place(self, sym, side, qty, kind, trigger=None, price=None, ref=None):
        oid, r = super().place(sym, side, qty, kind, trigger, price, ref)
        if self.orders[oid]["state"] == "EXECUTED":
            self.pos[sym] = self.pos.get(sym, 0) + (qty if side == "BUY" else -qty)
        return oid, r

    def fill(self, oid, avg, qty=None):
        super().fill(oid, avg, qty)
        o = self.orders[oid]
        self.pos[o["sym"]] = self.pos.get(o["sym"], 0) + (o["filled"] if o["side"] == "BUY" else -o["filled"])

    def oco_create(self, sym, qty, target, sl):
        if not self.oco_ok:
            raise RuntimeError("smart orders not allowed for MIS")
        sid = f"oco_{len(self.ocos) + 1}"
        self.ocos[sid] = {"sym": sym, "qty": qty, "target": target, "sl": sl, "state": "ACTIVE"}
        return sid, {"smart_order_id": sid, "status": "ACTIVE"}

    def oco_status(self, sid):
        return {"state": self.ocos[sid]["state"], "raw": self.ocos[sid]}

    def oco_modify(self, sid, qty, target, sl):
        self.ocos[sid].update(target=target, sl=sl)
        return {"ok": True}

    def oco_cancel(self, sid):
        self.ocos[sid]["state"] = "CANCELLED"
        return {"ok": True}

    def held(self, sym):
        return self.pos.get(sym, 0)


MKT = {**ORDER, "kind": "MKT", "limit": None}


def test_oco_holds_both_exits_and_the_1r_rule_moves_its_stop():
    b = OcoBroker()
    M.place(M.preview(MKT, b, at(10, 0))["code"], b, at(10, 0))
    M.watch_once(b, at(10, 0, 5))                                                  # filled: one OCO, no stop order
    t = M.view(at(10, 1))["trades"][0]
    assert t["exits"] == "oco" and b.ocos["oco_1"] == {"sym": "AEGISLOG", "qty": 10, "target": 104.0, "sl": 98.0,
                                                         "state": "ACTIVE"}
    assert not any(o["kind"] == "SL" for o in b.orders.values())
    b.px = 102.2                                                                   # +1R: the OCO's stop to entry
    M.watch_once(b, at(10, 2))
    assert b.ocos["oco_1"]["sl"] == 100.0 and b.ocos["oco_1"]["target"] == 104.0
    b.ocos["oco_1"]["state"] = "TRIGGERED"                                         # Groww sells at the target
    b.pos["AEGISLOG"] = 0
    b.px = 104.0
    M.watch_once(b, at(10, 3))
    t = M.view(at(10, 3))["trades"][0]
    assert t["status"] == "closed" and t["why"] == "target" and t["pnl"] == 40.0


def test_oco_refused_falls_back_to_the_stop_at_the_exchange():
    b = OcoBroker(oco_ok=False)
    M.place(M.preview(MKT, b, at(10, 0))["code"], b, at(10, 0))
    M.watch_once(b, at(10, 0, 5))
    t = M.view(at(10, 1))["trades"][0]
    assert t["exits"] == "watch" and b.orders[t["sl_oid"]]["kind"] == "SL"
    assert any("OCO refused" in e["what"] for e in t["events"])


def test_exit_now_with_oco_sells_only_what_is_still_held(monkeypatch):
    monkeypatch.setattr(M.threading, "Thread", lambda **k: type("T", (), {"start": lambda self: None})())
    b = OcoBroker()
    M.place(M.preview(MKT, b, at(10, 0))["code"], b, at(10, 0))
    M.watch_once(b, at(10, 0, 5))
    M.request("M01", "exit", at(10, 1))
    M.watch_once(b, at(10, 1, 5))
    sells = [o for o in b.orders.values() if o["side"] == "SELL"]
    assert b.ocos["oco_1"]["state"] == "CANCELLED" and [o["qty"] for o in sells] == [10]
    assert M.view(at(10, 2))["trades"][0]["why"] == "exit now"
    # the OCO already sold everything: exit now sells nothing (no short)
    M.place(M.preview({**MKT, "sym": "HONASA"}, b, at(10, 3))["code"], b, at(10, 3))
    M.watch_once(b, at(10, 3, 5))
    b.pos["HONASA"] = 0
    b.ocos["oco_2"]["state"] = "TRIGGERED"
    M.request("M02", "exit", at(10, 4))
    M.watch_once(b, at(10, 4, 5))
    assert [o["qty"] for o in b.orders.values() if o["side"] == "SELL" and o["sym"] == "HONASA"] == []


def test_groww_margin_decides_when_it_answers():
    class Margin(Broker):
        def margin(self, sym, qty, price):
            return qty * price * 0.5 + 10                                   # a stock with only 2× intraday
    ok, why = M.check({**ORDER, "qty": 900}, Margin(mis=50_000), at(10, 0), ON, 0)
    assert ok["margin"] == 45_010.0 and why is None
    assert "at most" in M.check({**ORDER, "qty": 1100}, Margin(mis=50_000), at(10, 0), ON, 0)[1]
