"""The owner's Groww positions today, every segment (cash and F&O), with their live P/L (user, 24 Dec 2026: "my live p/l
not coming in app?": options bought and sold in the Groww app itself, which Flowy never placed). READ ONLY: it never
places, changes or cancels anything.

Groww's position rows (verified on 24 Dec 2026 against the orders' fills): credit_* are the BUYS, debit_* the SELLS,
realised_pnl is signed right (+ a profit). A stock can have a row per exchange (bought on NSE, sold on BSE); those are
added up, as in green_positions.py. P/L is before charges.

    GET /orders/groww (order_service.py, the owner only)
"""

from __future__ import annotations

import logging
import threading
import time as _time
from datetime import datetime, time

from .green_positions import _realised

log = logging.getLogger(__name__)

CACHE_S = 10.0          # in market hours: the app asks every 15 s, the website maybe as well
CACHE_CLOSED_S = 120.0
_LOCK = threading.Lock()
_CACHE: dict = {"t": 0.0, "v": None}


def _f(v) -> float:
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def _avg(rows: list[dict], qty: str, price: str) -> tuple[int, float]:
    q = sum(int(_f(p.get(qty))) for p in rows)
    return q, (round(sum(int(_f(p.get(qty))) * _f(p.get(price)) for p in rows) / q, 2) if q else 0.0)


def positions(raw: dict) -> list[dict]:
    """One row per instrument and segment: the net quantity (+ long, − short), buys and sells with their average
    prices, the realised P/L, and the average price of the side still open."""
    groups: dict[tuple[str, str], list[dict]] = {}
    for p in (raw or {}).get("positions") or []:
        if p.get("trading_symbol"):
            groups.setdefault((str(p.get("segment") or "CASH").upper(), p["trading_symbol"]), []).append(p)
    out = []
    for (seg, sym), rows in groups.items():
        qty = sum(int(_f(p.get("quantity"))) for p in rows)
        bought, buy_avg = _avg(rows, "credit_quantity", "credit_price")
        sold, sell_avg = _avg(rows, "debit_quantity", "debit_price")
        same = [p for p in rows if int(_f(p.get("quantity"))) * qty > 0]           # the rows on the open side
        w = sum(abs(int(_f(p.get("quantity")))) for p in same)
        avg = round(sum(abs(int(_f(p.get("quantity")))) * (_f(p.get("net_price")) or _f(p.get("net_carry_forward_price")))
                        for p in same) / w, 2) if w else 0.0
        out.append({"sym": sym, "segment": seg, "exchange": str(rows[0].get("exchange") or "NSE").upper(),
                    "product": str(rows[0].get("product") or "").upper(), "qty": qty, "avg": avg,
                    "bought": bought, "buy_avg": buy_avg, "sold": sold, "sell_avg": sell_avg,
                    "realised": round(_realised(rows), 2)})
    return out


def priced(rows: list[dict], ltp: dict[str, float]) -> list[dict]:
    """Each row with its live price, open P/L and day P/L; open ones first, then the biggest P/L."""
    out = []
    for r in rows:
        px = ltp.get(f"{r['exchange']}_{r['sym']}")
        open_pnl = round((px - r["avg"]) * r["qty"], 2) if r["qty"] and px and r["avg"] > 0 else 0.0
        out.append({**r, "ltp": px, "open_pnl": open_pnl, "pnl": round(r["realised"] + open_pnl, 2)})
    return sorted(out, key=lambda r: (r["qty"] == 0, -abs(r["pnl"])))


def view(g=None, now: datetime | None = None, fetch=None, quote=None) -> dict:
    """The owner's positions today with live P/L; the same answer for CACHE_S seconds."""
    from .config import IST
    now = now or datetime.now(IST).replace(tzinfo=None)
    market = now.weekday() < 5 and time(9, 15) <= now.time() <= time(15, 30)
    with _LOCK:
        if _CACHE["v"] is not None and _time.time() - _CACHE["t"] < (CACHE_S if market else CACHE_CLOSED_S):
            return _CACHE["v"]
        if fetch is None:
            from .autotrade import _retry
            from .scanner import _groww
            raw = _retry(_groww().get_positions_for_user, timeout=15) or {}    # an ended login: logs in again
            g = _groww()                                                    # the newest login, for the prices
        else:
            raw = fetch()
        rows = positions(raw)
        ltp: dict[str, float] = {}
        for seg in sorted({r["segment"] for r in rows if r["qty"]}):
            names = tuple(sorted({f"{r['exchange']}_{r['sym']}" for r in rows if r["qty"] and r["segment"] == seg}))
            try:
                if quote is not None:
                    got = quote(names, seg)
                else:
                    got = g.get_ltp(names, segment=g.SEGMENT_FNO if seg == "FNO" else g.SEGMENT_CASH, timeout=10) or {}
                ltp.update({k: _f(v) for k, v in got.items() if _f(v) > 0})
            except Exception:                                              # noqa: BLE001
                log.info("groww today: no prices for %s", seg, exc_info=True)
        out = priced(rows, ltp)
        v = {"ok": True, "at": now.strftime("%H:%M:%S"), "market_open": market, "positions": out,
             "open": sum(1 for r in out if r["qty"]), "realised": round(sum(r["realised"] for r in out), 2),
             "open_pnl": round(sum(r["open_pnl"] for r in out), 2), "total": round(sum(r["pnl"] for r in out), 2)}
        _CACHE.update(t=_time.time(), v=v)
        return v
