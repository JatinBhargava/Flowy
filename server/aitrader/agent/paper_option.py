"""The call or put the index agent buys on paper (user, 2 Jan 2027: "but i am trading in options"). Nothing here places an order.

    WHICH     a buy signal: a call, a sell: a put, about ITM of the index's price in the money; the nearest expiry, the next one on its
              own expiry day (index_options.pick). On real 2020-26 premiums that made more than at the money, neither proven:
              runs/index_option_trades.py, index_option_pct.py, README.md. ONE lot
    BUY/SELL  at Groww's live ask, sold at its bid. Without them: the last price, SLIP worse
    WHEN      the index decides: its SL, trailing SL and 15:14 (index_agent.py). No price at the end: the last one seen, and the trace says so
    CHARGES   Groww's own rates (groww_today.charges)
"""
from __future__ import annotations

import logging
from datetime import date, datetime

log = logging.getLogger("aitrader.agent.option")

ITM = 0.01
SLIP = {"NIFTY": 0.3, "BANKNIFTY": 1.5}       # points, when there is no bid or ask


def _client():
    from ..scanner import _groww
    return _groww()


def choose(s: dict, day: date, rows: list[list] | None = None) -> dict | None:
    from .. import index_options as O
    way = 1 if s["side"] == "buy" else -1
    o = O.pick(s["sym"], s["side"], s["entry"] * (1 - way * ITM), day, O.contracts(day) if rows is None else rows)
    return {**o, "label": O.label(o)} if o and o.get("lot") else None


def quote(symbol: str) -> dict | None:
    """{"bid", "ask", "last"}, None for what isn't there; None: no answer. Asked twice."""
    for _ in range(2):
        try:
            g = _client()
            q = g.get_quote(trading_symbol=symbol, exchange=g.EXCHANGE_NSE, segment=g.SEGMENT_FNO, timeout=8) or {}
            got = {k: float(q.get(f) or 0) or None for k, f in (("bid", "bid_price"), ("ask", "offer_price"), ("last", "last_price"))}
            if any(got.values()):
                return got
        except Exception as exc:                              # noqa: BLE001
            log.warning("no quote of %s: %s", symbol, str(exc)[:120])
    return None


def charges(buy: float, sell: float, lot: int, symbol: str) -> float:
    from ..groww_today import charges as of
    return of({"segment": "FNO", "sym": symbol, "product": "MIS", "bought": lot, "buy_avg": buy, "sold": lot, "sell_avg": sell}, [])


def buy(s: dict, now: datetime) -> dict | None:
    """One lot of the signal's option at its live price; None when there is no option or no price."""
    try:
        o = choose(s, now.date())
        q = quote(o["symbol"]) if o else None
    except Exception:                                         # noqa: BLE001
        log.warning("no option for %s", s.get("id"), exc_info=True)
        return None
    if not q or not (q["ask"] or q["last"]):
        return None
    px = round(q["ask"] or q["last"] + SLIP[o["under"]], 2)
    at = now.strftime("%H:%M")
    return {**o, "buy": px, "buy_at": at, "cost": round(px * o["lot"], 2), "now": q["bid"] or q["last"] or px, "now_at": at}


def sell(rec: dict, now: datetime | None = None) -> float:
    """The lot sold: writes its price, charges and ₹ into ``rec["opt"]`` and returns the ₹ after charges. ``now`` None: the day is over, the last
    price seen counts."""
    o = rec["opt"]
    q = quote(o["symbol"]) if now else None
    seen = not q or not (q["bid"] or q["last"])
    px = o["now"] if seen else q["bid"] or q["last"] - SLIP[o["under"]]
    px = round(max(0.05, px), 2)
    fee = charges(o["buy"], px, o["lot"], o["symbol"])
    o.update(sell=px, sell_at=o["now_at"] if seen else now.strftime("%H:%M"), last_seen=seen, charges=fee, net=round((px - o["buy"]) * o["lot"] - fee, 2))
    return o["net"]


def prices(symbols: list[str]) -> dict[str, float]:
    """The last prices of open trades' options, for the page; {} when Groww doesn't answer."""
    if not symbols:
        return {}
    try:
        g = _client()
        got = g.get_ltp(tuple(f"NSE_{s}" for s in symbols), segment=g.SEGMENT_FNO, timeout=8) or {}
        return {s: float(v) for s in symbols if (v := got.get(f"NSE_{s}"))}
    except Exception as exc:                                  # noqa: BLE001
        log.info("no option prices: %s", str(exc)[:120])
        return {}
