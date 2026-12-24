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
