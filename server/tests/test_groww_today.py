"""groww_today: the owner's Groww positions with live P/L (credit = buys, debit = sells)."""

from datetime import datetime

from aitrader import groww_today as gt

# 24 Dec 2026, as Groww gave it: both closed
RAW = {"positions": [
    {"trading_symbol": "ABB26DEC7700CE", "segment": "FNO", "exchange": "NSE", "product": "NRML", "quantity": 0,
     "credit_quantity": 1375, "credit_price": 25.61, "debit_quantity": 1375, "debit_price": 25.49, "net_price": 25.49, "realised_pnl": -162.5},
    {"trading_symbol": "FORCEMOT26DEC26750PE", "segment": "FNO", "exchange": "NSE", "product": "NRML", "quantity": 0,
     "credit_quantity": 25, "credit_price": 381.55, "debit_quantity": 25, "debit_price": 449.6, "net_price": 449.6, "realised_pnl": 1701.25},
    {"trading_symbol": "INFY", "segment": "CASH", "exchange": "NSE", "product": "MIS", "quantity": 10,
     "credit_quantity": 10, "credit_price": 1500, "debit_quantity": 0, "debit_price": 0, "net_price": 1500, "realised_pnl": 0},
    {"trading_symbol": "TCS", "segment": "CASH", "exchange": "NSE", "product": "MIS", "quantity": -5,
     "credit_quantity": 0, "credit_price": 0, "debit_quantity": 5, "debit_price": 4000, "net_price": 4000, "realised_pnl": 0},
]}


def _view(quote):
    gt._CACHE.update(t=0.0, v=None)
    return gt.view(now=datetime(2026, 12, 24, 10, 30), fetch=lambda: RAW, quote=quote)


def test_buys_are_credit_and_the_realised_sign_is_kept():
    rows = {r["sym"]: r for r in gt.positions(RAW)}
    f = rows["FORCEMOT26DEC26750PE"]
    assert (f["bought"], f["buy_avg"], f["sold"], f["sell_avg"], f["realised"]) == (25, 381.55, 25, 449.6, 1701.25)
    assert rows["ABB26DEC7700CE"]["realised"] == -162.5


def test_open_pnl_long_and_short_and_total():
    asked = []
    def quote(names, seg):
        asked.append((seg, names))
        return {"NSE_INFY": 1510, "NSE_TCS": 3990}
    v = _view(quote)
    rows = {r["sym"]: r for r in v["positions"]}
    assert rows["INFY"]["open_pnl"] == 100.0           # long 10: +10 a share
    assert rows["TCS"]["open_pnl"] == 50.0             # short 5: price down 10
    assert v["open"] == 2 and v["realised"] == 1538.75 and v["total"] == 1688.75
    assert asked == [("CASH", ("NSE_INFY", "NSE_TCS"))]   # closed rows are not priced
    assert [r["sym"] for r in v["positions"]][:2] == ["INFY", "TCS"]   # open first


def test_no_price_leaves_open_pnl_at_zero():
    def quote(names, seg):
        raise RuntimeError("Groww down")
    v = _view(quote)
    assert v["ok"] and v["open_pnl"] == 0.0 and v["total"] == 1538.75


def test_cross_exchange_pair_is_one_closed_row():
    raw = {"positions": [
        {"trading_symbol": "SBIN", "segment": "CASH", "exchange": "NSE", "quantity": 25, "credit_quantity": 25, "credit_price": 800, "net_price": 800, "realised_pnl": 50},
        {"trading_symbol": "SBIN", "segment": "CASH", "exchange": "BSE", "quantity": -25, "debit_quantity": 25, "debit_price": 802, "net_price": 802, "realised_pnl": 50},
    ]}
    (r,) = gt.positions(raw)
    assert r["qty"] == 0 and r["realised"] == 50 and r["bought"] == 25 and r["sold"] == 25


def test_charges_of_today_s_options():
    # 24 Dec 2026: FORCEMOT PE in 2 orders, ABB CE in 8 (7 buys and one sell)
    rows = {r["sym"]: r for r in gt.positions(RAW)}
    f = gt.charges(rows["FORCEMOT26DEC26750PE"], [9538.75, 11240.0])
    # ₹40 brokerage, STT 0.15 % of 11,240, exchange 0.03503 % and IPFT 0.0005 % of 20,778.75, stamp 0.003 % of 9,538.75,
    # SEBI, GST 18 %
    assert abs(f - 73.08) < 0.02
    a = gt.charges(rows["ABB26DEC7700CE"], [1.0] * 8)
    assert abs(a - 271.97) < 0.05
    assert abs(f + a - 345.43) < 0.5                                   # Groww's own for the two: ₹345.43
    assert gt.charges(rows["FORCEMOT26DEC26750PE"], []) == f        # no orders read: one a side


def test_cash_brokerage_is_the_lower_of_20_and_0_1_percent_at_least_5():
    r = {"sym": "INFY", "segment": "CASH", "product": "MIS", "bought": 1, "buy_avg": 3000.0, "sold": 1, "sell_avg": 3000.0}
    small = gt.charges(r, [3000.0, 3000.0])
    assert 2 * 5.0 < small < 2 * 5.0 + 3                                # ₹5 floor (0.1 % is ₹3)
    big = {**r, "bought": 100, "sold": 100}
    assert gt.charges(big, [300000.0, 300000.0]) > 40                    # capped at ₹20 an order, plus the rest


def test_view_has_charges_and_net():
    gt._CACHE.update(t=0.0, v=None)
    lists = {"FNO": [{"trading_symbol": "FORCEMOT26DEC26750PE", "filled_quantity": 25, "average_fill_price": 381.55},
                     {"trading_symbol": "FORCEMOT26DEC26750PE", "filled_quantity": 25, "average_fill_price": 449.6}]}
    v = gt.view(now=datetime(2026, 12, 24, 16, 0), fetch=lambda: RAW, quote=lambda n, s: {}, order_lists=lambda: lists)
    f = next(r for r in v["positions"] if r["sym"] == "FORCEMOT26DEC26750PE")
    assert f["orders"] == 2 and abs(f["net"] - (1701.25 - 73.08)) < 0.02
    assert abs(v["net"] - (v["total"] - v["charges"])) < 0.01
