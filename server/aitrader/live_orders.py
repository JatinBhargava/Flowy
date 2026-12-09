"""Real orders to the owner's own Groww account (stage C, user's decision of 9 Dec 2026). Local app only.

This is the one place in Flowy that can place a real order. It runs only in the server on the owner's own computer
(127.0.0.1); the website never calls it and never touches anyone's broker account. Guard rails:

    off by default     nothing is sent unless server/.env has FLOWY_REAL_ORDERS=on
    two steps          preview() checks the order and returns a one-time code valid for 60 seconds; place() sends the
                       previewed order only with that code (another website can't read the code, so it can't place)
    limits             FLOWY_MAX_ORDER_VALUE (₹, default 25,000) per order, FLOWY_MAX_ORDERS_PER_DAY (default 10)
    scope              NSE stocks (cash segment) only; delivery (CNC) or intraday (MIS); market or limit, valid for the
                       day; market hours 09:15–15:30 on weekdays; a limit price within 10 % of the last price
    audit              every preview, order and Groww reply in runs/orders/YYYY-MM-DD.jsonl (kept on this computer)

The keys are the owner's own (GROWW_* in server/.env, the same login the scanner uses). Under SEBI's retail-algo rules
API orders need the static IP registered with Groww: that is the owner's to set up with Groww.
"""
from __future__ import annotations

import json
import os
import re
import secrets
import threading
import time as _time
from datetime import datetime, time
from pathlib import Path

from .config import IST

LOG_DIR = Path("runs/orders")
SYM_RE = re.compile(r"^[A-Z0-9&_-]{1,20}$")
CODE_TTL = 60.0
LIMIT_BAND = 0.10

_pending: dict[str, dict] = {}
_lock = threading.Lock()


def _cap(name: str, default: float) -> float | None:
    """An owner's cap from server/.env: unset = the default; 0 (or none / off) = no extra cap (None)."""
    raw = (os.environ.get(name) or "").strip().lower()
    if raw == "":
        return default
    if raw in ("0", "none", "off", "no"):
        return None
    return float(raw)


def settings() -> dict:
    """FLOWY_MAX_ORDER_VALUE (₹ a position) and FLOWY_MAX_ORDERS_PER_DAY are extra caps on top of the sizing:
    unset = ₹25,000 and 10; 0 = no extra cap (the Groww balance and the strategy's own rules decide)."""
    from .secrets import load_env
    load_env()
    mpd = _cap("FLOWY_MAX_ORDERS_PER_DAY", 10)
    return {"enabled": os.environ.get("FLOWY_REAL_ORDERS", "").strip().lower() == "on",
            "max_value": _cap("FLOWY_MAX_ORDER_VALUE", 25_000), "max_per_day": None if mpd is None else int(mpd)}


def _log(kind: str, rec: dict, now: datetime | None = None) -> None:
    now = now or datetime.now(IST)
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    with (LOG_DIR / f"{now.date().isoformat()}.jsonl").open("a") as f:
        f.write(json.dumps({"at": now.isoformat(timespec="seconds"), "kind": kind, **rec}, default=str) + "\n")


def today_log(now: datetime | None = None) -> list[dict]:
    now = now or datetime.now(IST)
    f = LOG_DIR / f"{now.date().isoformat()}.jsonl"
    if not f.exists():
        return []
    return [json.loads(x) for x in f.read_text().splitlines() if x.strip()]


def placed_today(now: datetime | None = None) -> int:
    return sum(1 for r in today_log(now) if r.get("kind") == "placed")


def check(o: dict, ltp: float | None, cfg: dict, now: datetime, placed: int) -> tuple[dict | None, str | None]:
    """The order as it would be sent, or why not. Pure: no network, no clock of its own."""
    sym = str(o.get("sym") or "").strip().upper()
    side = str(o.get("side") or "").upper()
    product = str(o.get("product") or "CNC").upper()
    otype = str(o.get("order_type") or "MARKET").upper()
    try:
        qty = int(o.get("qty") or 0)
        price = float(o.get("price") or 0)
    except (TypeError, ValueError):
        return None, "Quantity and price must be numbers"
    if not cfg["enabled"]:
        return None, "Real orders are switched off (set FLOWY_REAL_ORDERS=on in server/.env to switch them on)"
    if not SYM_RE.match(sym):
        return None, "Enter an NSE symbol, e.g. RELIANCE"
    if side not in ("BUY", "SELL"):
        return None, "Side must be BUY or SELL"
    if product not in ("CNC", "MIS"):
        return None, "Product must be CNC (delivery) or MIS (intraday)"
    if otype not in ("MARKET", "LIMIT"):
        return None, "Order type must be MARKET or LIMIT"
    if not 0 < qty <= 100_000:
        return None, "Quantity must be a whole number from 1"
    if now.weekday() >= 5 or not time(9, 15) <= now.time() <= time(15, 30):
        return None, "Orders only in market hours: 09:15–15:30, Monday to Friday"
    if ltp is None or ltp <= 0:
        return None, f"No last price for {sym} from Groww: check the symbol"
    if otype == "LIMIT":
        if price <= 0:
            return None, "A limit order needs a price"
        if abs(price / ltp - 1) > LIMIT_BAND:
            return None, f"Limit ₹{price:,.2f} is more than 10% from the last price ₹{ltp:,.2f}: check for a typo"
    est = qty * (price if otype == "LIMIT" else ltp)
    if cfg["max_value"] is not None and est > cfg["max_value"]:
        return None, f"About ₹{est:,.0f}: above the ₹{cfg['max_value']:,.0f} limit per order (FLOWY_MAX_ORDER_VALUE)"
    if cfg["max_per_day"] is not None and placed >= cfg["max_per_day"]:
        return None, f"Already {placed} real orders today: the limit is {cfg['max_per_day']} (FLOWY_MAX_ORDERS_PER_DAY)"
    return {"sym": sym, "side": side, "qty": qty, "product": product, "order_type": otype,
            "price": round(price, 2) if otype == "LIMIT" else None, "ltp": round(ltp, 2), "value": round(est, 2)}, None


def _groww():
    from .scanner import _groww as shared
    return shared()


def ltp(g, sym: str) -> float | None:
    try:
        r = g.get_ltp((f"NSE_{sym}",), segment=g.SEGMENT_CASH)
        v = r.get(f"NSE_{sym}") if isinstance(r, dict) else None
        return float(v) if v else None
    except Exception:                                                     # noqa: BLE001
        return None


def preview(o: dict, g=None, now: datetime | None = None) -> dict:
    now = now or datetime.now(IST)
    cfg = settings()
    if not cfg["enabled"]:
        return {"ok": False, "error": check(o, None, cfg, now, 0)[1], "settings": cfg}
    g = g or _groww()
    sym = str(o.get("sym") or "").strip().upper()
    order, why = check(o, ltp(g, sym) if SYM_RE.match(sym) else None, cfg, now, placed_today(now))
    if order is None:
        return {"ok": False, "error": why, "settings": cfg}
    code = secrets.token_hex(8)
    with _lock:
        for k in [k for k, v in _pending.items() if v["expires"] < _time.time()]:
            _pending.pop(k, None)
        _pending[code] = {"order": order, "expires": _time.time() + CODE_TTL}
    _log("preview", {"order": order}, now)
    return {"ok": True, "order": order, "code": code, "expires_in": int(CODE_TTL), "settings": cfg}


def place(code: str, g=None, now: datetime | None = None) -> dict:
    """Send the previewed order. The code works once, within 60 seconds of its preview."""
    now = now or datetime.now(IST)
    with _lock:
        p = _pending.pop(str(code or ""), None)
    if p is None or p["expires"] < _time.time():
        return {"ok": False, "error": "This preview has expired or was already used: preview the order again"}
    cfg = settings()
    order = p["order"]
    again, why = check({**order, "price": order["price"] or 0}, order["ltp"], cfg, now, placed_today(now))
    if again is None:                                                     # switched off, hours over, or the day's limit
        return {"ok": False, "error": why}
    g = g or _groww()
    ref = f"FLOWY{code[:10]}"
    try:
        resp = g.place_order(validity=g.VALIDITY_DAY, exchange=g.EXCHANGE_NSE, segment=g.SEGMENT_CASH,
                             order_type=g.ORDER_TYPE_LIMIT if order["order_type"] == "LIMIT" else g.ORDER_TYPE_MARKET,
                             product=g.PRODUCT_CNC if order["product"] == "CNC" else g.PRODUCT_MIS,
                             transaction_type=g.TRANSACTION_TYPE_BUY if order["side"] == "BUY" else g.TRANSACTION_TYPE_SELL,
                             quantity=order["qty"], trading_symbol=order["sym"], order_reference_id=ref,
                             price=order["price"] or 0.0, timeout=30)
    except Exception as exc:                                              # noqa: BLE001
        _log("failed", {"order": order, "ref": ref, "error": f"{type(exc).__name__}: {exc}"}, now)
        return {"ok": False, "error": f"Groww refused or didn't answer: {exc}", "order": order}
    _log("placed", {"order": order, "ref": ref, "groww": resp}, now)
    return {"ok": True, "order": order, "ref": ref, "groww": resp}


def status(g=None) -> dict:
    """Settings, today's log, and (when switched on) the day's orders as Groww reports them."""
    cfg = settings()
    out = {"ok": True, "settings": cfg, "placed_today": placed_today(), "log": today_log()[-50:][::-1]}
    if cfg["enabled"]:
        try:
            g = g or _groww()
            out["groww_orders"] = g.get_order_list(page=0, page_size=25, segment=g.SEGMENT_CASH, timeout=20)
        except Exception as exc:                                          # noqa: BLE001
            out["groww_error"] = f"{type(exc).__name__}: {exc}"
    return out
