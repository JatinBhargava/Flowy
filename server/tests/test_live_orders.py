"""The owner's real-order path (aitrader/live_orders.py) with a fake Groww: nothing here can reach a broker."""
import json
import threading
import urllib.error
import urllib.request
from datetime import datetime
from http.server import ThreadingHTTPServer

import pytest

from aitrader import live_orders as L
from aitrader.config import IST

OPEN = datetime(2026, 12, 10, 11, 0, tzinfo=IST)          # a Thursday in market hours
ON = {"enabled": True, "max_value": 25_000, "max_per_day": 2}


class FakeGroww:
    VALIDITY_DAY, EXCHANGE_NSE, SEGMENT_CASH = "DAY", "NSE", "CASH"
    ORDER_TYPE_LIMIT, ORDER_TYPE_MARKET, PRODUCT_CNC, PRODUCT_MIS = "LIMIT", "MARKET", "CNC", "MIS"
    TRANSACTION_TYPE_BUY, TRANSACTION_TYPE_SELL = "BUY", "SELL"

    def __init__(self, px=100.0):
        self.px, self.sent = px, []

    def get_ltp(self, syms, segment):
        return {s: self.px for s in syms}

    def place_order(self, **kw):
        self.sent.append(kw)
        return {"groww_order_id": "GW1", "order_status": "OPEN"}


@pytest.fixture(autouse=True)
def tmp_log(tmp_path, monkeypatch):
    monkeypatch.setattr(L, "LOG_DIR", tmp_path / "orders")
    L._pending.clear()


def test_off_by_default(monkeypatch):
    monkeypatch.setattr(L, "settings", lambda: {**ON, "enabled": False})
    g = FakeGroww()
    r = L.preview({"sym": "TCS", "side": "BUY", "qty": 1}, g, OPEN)
    assert not r["ok"] and "switched off" in r["error"] and g.sent == []


def test_rules():
    ok, why = L.check({"sym": "tcs", "side": "buy", "qty": 10}, 100.0, ON, OPEN, 0)
    assert why is None and ok["sym"] == "TCS" and ok["value"] == 1000 and ok["product"] == "CNC"
    assert "market hours" in L.check({"sym": "TCS", "side": "BUY", "qty": 1}, 100, ON, OPEN.replace(hour=16), 0)[1]
    assert "market hours" in L.check({"sym": "TCS", "side": "BUY", "qty": 1}, 100, ON, datetime(2026, 12, 12, 11, tzinfo=IST), 0)[1]
    assert "limit" in L.check({"sym": "TCS", "side": "BUY", "qty": 300}, 100, ON, OPEN, 0)[1]          # ₹30,000 > ₹25,000
    assert "10%" in L.check({"sym": "TCS", "side": "BUY", "qty": 1, "order_type": "LIMIT", "price": 150}, 100, ON, OPEN, 0)[1]
    assert "Already 2" in L.check({"sym": "TCS", "side": "BUY", "qty": 1}, 100, ON, OPEN, 2)[1]
    assert "symbol" in L.check({"sym": "TCS; DROP", "side": "BUY", "qty": 1}, 100, ON, OPEN, 0)[1]
    assert "No last price" in L.check({"sym": "TCS", "side": "BUY", "qty": 1}, None, ON, OPEN, 0)[1]


def test_preview_then_place_once(monkeypatch):
    monkeypatch.setattr(L, "settings", lambda: ON)
    g = FakeGroww()
    p = L.preview({"sym": "INFY", "side": "SELL", "qty": 5, "product": "MIS"}, g, OPEN)
    assert p["ok"] and g.sent == []                                   # a preview never sends anything
    r = L.place(p["code"], g, OPEN)
    assert r["ok"] and len(g.sent) == 1
    sent = g.sent[0]
    assert (sent["trading_symbol"], sent["quantity"], sent["transaction_type"], sent["product"], sent["segment"]) == \
           ("INFY", 5, "SELL", "MIS", "CASH")
    assert not L.place(p["code"], g, OPEN)["ok"] and len(g.sent) == 1   # the code works once
    assert not L.place("made-up", g, OPEN)["ok"]
    kinds = [x["kind"] for x in L.today_log(OPEN)]
    assert kinds == ["preview", "placed"]


def test_code_expires(monkeypatch):
    monkeypatch.setattr(L, "settings", lambda: ON)
    g = FakeGroww()
    p = L.preview({"sym": "INFY", "side": "BUY", "qty": 1}, g, OPEN)
    L._pending[p["code"]]["expires"] = 0
    assert "expired" in L.place(p["code"], g, OPEN)["error"] and g.sent == []


def test_daily_cap_counts_placed(monkeypatch):
    monkeypatch.setattr(L, "settings", lambda: {**ON, "max_per_day": 1})
    g = FakeGroww()
    assert L.place(L.preview({"sym": "A", "side": "BUY", "qty": 1}, g, OPEN)["code"], g, OPEN)["ok"]
    r = L.preview({"sym": "A", "side": "BUY", "qty": 1}, g, OPEN)
    assert not r["ok"] and "Already 1" in r["error"] and len(g.sent) == 1


def test_routes_refuse_other_websites(monkeypatch):
    from aitrader.scanner_server import Market, make_handler
    from aitrader.signal_board import Board
    monkeypatch.setattr(L, "settings", lambda: {**ON, "enabled": False})
    srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(Market(), Board()))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_address[1]}/api/orders/preview"

    def post(headers, body=b'{"sym": "TCS", "side": "BUY", "qty": 1}'):
        req = urllib.request.Request(url, data=body, method="POST", headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())
    try:
        assert post({"Content-Type": "application/json", "Origin": "https://evil.example"})[0] == 403
        assert post({"Content-Type": "text/plain"})[0] == 403                       # a form-style cross-site post
        code, body = post({"Content-Type": "application/json", "Origin": "http://localhost:5173"})
        assert code == 200 and "switched off" in body["error"]                      # a local page gets through
    finally:
        srv.shutdown()
