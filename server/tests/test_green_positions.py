from datetime import datetime

import numpy as np
import pandas as pd

from aitrader import green_positions as P

RAW = {"positions": [
    {"trading_symbol": "AAA", "segment": "CASH", "quantity": 10, "net_price": 100.0, "product": "MIS", "realised_pnl": 0},
    {"trading_symbol": "BBB", "segment": "CASH", "quantity": -5, "net_price": 200.0, "product": "MIS", "realised_pnl": 0},
    {"trading_symbol": "CCC", "segment": "CASH", "quantity": 0, "net_price": 50.0, "product": "MIS", "realised_pnl": 120.5},
    {"trading_symbol": "NIFTY", "segment": "FNO", "quantity": 50, "net_price": 10.0, "product": "NRML", "realised_pnl": 0},
]}


def test_open_positions_and_realised():
    pos = P.open_positions(RAW)
    assert [(p["sym"], p["qty"]) for p in pos] == [("AAA", 10), ("BBB", -5)]        # closed and F&O left out
    assert P.realised(RAW) == 120.5


def test_a_buy_on_nse_and_a_sell_on_bse_is_one_closed_trade():
    # 21 Dec 2026, the owner's account: DRREDDY bought 25 on NSE at 1345.10, sold 25 on BSE at 1340; both rows carry
    # the pair's realised P&L
    raw = {"positions": [
        {"trading_symbol": "DRREDDY", "exchange": "BSE", "segment": "CASH", "product": "MIS", "quantity": -25,
         "net_price": 1340.0, "realised_pnl": -127.5},
        {"trading_symbol": "DRREDDY", "exchange": "NSE", "segment": "CASH", "product": "MIS", "quantity": 25,
         "net_price": 1345.1, "realised_pnl": -127.5},
        {"trading_symbol": "XYZ", "exchange": "NSE", "segment": "CASH", "product": "MIS", "quantity": 15,
         "net_price": 100.0, "realised_pnl": 0},
        {"trading_symbol": "XYZ", "exchange": "BSE", "segment": "CASH", "product": "MIS", "quantity": -5,
         "net_price": 101.0, "realised_pnl": 0}]}
    pos = P.open_positions(raw)
    assert [(p["sym"], p["qty"], p["avg"]) for p in pos] == [("XYZ", 10, 100.0)]
    assert P.realised(raw) == -127.5                                                  # once, not twice


def _p(qty=10, avg=100.0, product="MIS"):
    return {"sym": "AAA", "qty": qty, "avg": avg, "product": product, "realised": 0}


def test_calls_long():
    lv = {"rsi5": 62, "ext15": 99.0, "at": "11:00"}
    assert P.call(_p(), 100.5, lv, None, None, "11:00")["verdict"] == "HOLD"
    c = P.call(_p(), 100.5, lv, None, None, "11:00")
    assert c["sl"] == 98.95 and c["pnl"] == 5.0                                      # 15-min low − 0.05
    assert P.call(_p(), 98.9, lv, None, None, "11:00")["verdict"] == "EXIT"           # through the SL
    assert P.call(_p(), 100.5, lv, None, None, "15:10")["verdict"] == "EXIT"          # MIS square-off
    assert P.call(_p(product="CNC"), 100.5, lv, None, None, "15:10")["verdict"] == "HOLD"
    t = P.call(_p(), 101.2, lv, None, None, "11:00")
    assert t["verdict"] == "TIGHTEN" and t["sl"] == 100.0                            # +1.2 %: SL to your price
    assert P.call(_p(), 99.5, {**lv, "rsi5": 40}, None, None, "11:00")["verdict"] == "EXIT"   # RSI against, at a loss
    assert P.call(_p(), 100.3, {**lv, "rsi5": 48}, None, None, "11:00")["verdict"] == "TIGHTEN"


def test_calls_short_and_mr_greens_levels():
    lv = {"rsi5": 40, "ext15": 201.0, "at": "11:00"}
    c = P.call(_p(qty=-5, avg=200.0), 199.0, lv, None, None, "11:00")
    assert c["side"] == "short" and c["pnl"] == 5.0 and c["sl"] == 201.05 and c["verdict"] == "HOLD"
    assert P.call(_p(qty=-5, avg=200.0), 201.1, lv, None, None, "11:00")["verdict"] == "EXIT"
    card = {"verdict": "HOLD", "sl": 99.5, "sl_now": None, "target": 102.0, "why": "x"}
    c = P.call(_p(), 100.2, {"rsi5": 60, "ext15": 99.0, "at": "11:00"}, card, None, "11:00")
    assert c["sl"] == 99.5 and c["target"] == 102.0 and c["followed"]
    out = P.call(_p(), 100.2, {"rsi5": 60}, {**card, "verdict": "EXIT", "why": "setup broke"}, None, "11:00")
    assert out["verdict"] == "EXIT" and "setup broke" in out["why"]


def test_view_with_fake_groww(monkeypatch):
    idx = pd.date_range("2026-12-21 09:15", periods=30, freq="5min")
    c = 100 + np.linspace(0, 1, 30)
    d = pd.DataFrame({"open": c, "high": c + 0.1, "low": c - 0.1, "close": c}, index=idx)
    monkeypatch.setattr(P, "_CACHE", {"t": 0.0, "v": None, "candles": (0.0, {}), "board": (0.0, None)})
    monkeypatch.setattr(P, "_candles", lambda syms, now: {"AAA": d, "BBB": d * 2})
    monkeypatch.setattr(P, "board", lambda: None)

    class G:
        SEGMENT_CASH = "CASH"

        def get_ltp(self, names, segment, timeout):
            return {"NSE_AAA": 100.9, "NSE_BBB": 201.0}

    v = P.view(G(), datetime(2026, 12, 21, 11, 45), fetch=lambda: RAW)
    assert v["ok"] and v["open"] == 2 and v["realised"] == 120.5
    assert {c["sym"] for c in v["positions"]} == {"AAA", "BBB"}
    assert P.view(G(), datetime(2026, 12, 21, 11, 46), fetch=lambda: {}) is v      # cached for CACHE_S


def test_candles_never_make_the_check_wait(monkeypatch):
    import time as T
    monkeypatch.setattr(P, "_CACHE", {"t": 0.0, "v": None, "candles": (0.0, {"OLD": "held"}), "board": (0.0, None)})
    calls = []
    monkeypatch.setattr(P, "_fetch_candles", lambda syms, now: (calls.append(syms), T.sleep(0.5)))
    t0 = T.time()
    got = P._candles(["AAA"], datetime(2026, 12, 22, 11, 0))
    assert T.time() - t0 < 0.2 and got == {"OLD": "held"}                     # answered at once with what's held
    T.sleep(0.05)
    P._candles(["AAA"], datetime(2026, 12, 22, 11, 0))                         # a fetch is running: not a second
    T.sleep(0.6)
    assert calls == [["AAA"]]
