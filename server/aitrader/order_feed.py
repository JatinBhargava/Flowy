"""The owner's order updates from Groww's streaming feed, as events (events.py, plan phase 4: "an order fills: SL +
target at once"). In the order service's process, on its own bus ("orders").

    FEED     GrowwFeed.subscribe_equity_order_updates: Groww pushes each change of the owner's cash orders (placed, open,
             partly / fully executed, cancelled, rejected)
    EVENT    order.update, scope "owner" (never shown to anyone else), id from Groww's order id, its status and the
             quantity filled: the same change twice is one event
    LISTEN   watch-now: manual_trades' watcher looks NOW (fill → SL + target as one OCO at once); its 5 s check stays as
             the net, so a missed update costs at most 5 s, as before. cloud: into table events (owner only)
Market hours only (09:00–15:40); a feed that fails is opened again after 30 s. Nothing here places an order.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading
import time as _time
from datetime import datetime, time

from .config import IST

log = logging.getLogger("aitrader.order_feed")

FROM, TO = time(9, 0), time(15, 40)


def event_of(d: dict) -> tuple[str, dict] | None:
    """An order update (Groww's fields, which vary by version) → (id, data). None: nothing to tell."""
    if not isinstance(d, dict) or not d:
        return None
    g = lambda *ks: next((d[k] for k in ks if d.get(k) not in (None, "")), None)       # noqa: E731
    oid = g("growwOrderId", "groww_order_id", "orderId", "order_id")
    status = g("orderStatus", "order_status", "status")
    filled = g("filledQuantity", "filled_quantity", "executedQuantity") or 0
    data = {"sym": g("tradingSymbol", "trading_symbol", "symbol"), "status": status, "filled": filled,
            "side": g("transactionType", "transaction_type"), "ref": g("orderReferenceId", "order_reference_id")}
    if oid is None:
        oid = hashlib.sha1(json.dumps(d, sort_keys=True, default=str).encode()).hexdigest()[:16]
    return f"order:{oid}:{status}:{filled}", data


def start() -> None:
    """The feed on its own thread, and the order service's listeners."""
    from . import events, manual_trades
    b = events.bus("orders")
    b.listen("order.update", "watch-now", lambda ev: manual_trades.WAKE.set())
    b.listen("order.update", "cloud", _to_cloud)
    b.catch_up()
    threading.Thread(target=_loop, daemon=True, name="order-feed").start()


def _to_cloud(ev: dict) -> None:
    from .cloud import Supabase
    d = ev.get("data") or {}
    Supabase().put_rows("events", [{"id": ev["id"], "topic": ev["topic"], "day": ev["at"][:10], "at": ev["at"], "sym": d.get("sym"),
                                    "scope": "owner", "data": d}], "id", ignore=True)


def _loop() -> None:
    from . import events
    feed = None
    while True:
        now = datetime.now(IST)
        if now.weekday() >= 5 or not FROM <= now.time() <= TO:
            feed = None
            _time.sleep(30)
            continue
        if feed is None:
            try:
                from growwapi import GrowwFeed
                from .autotrade import _retry
                from .scanner import _groww
                _retry(_groww().get_available_margin_details, timeout=10)   # an ended login is made again first
                feed = GrowwFeed(_groww())

                def on_update(meta=None, f=feed):
                    try:
                        got = event_of(f.get_equity_order_update() or {})
                        if got:
                            events.post("order.update", got[0], got[1], scope="owner")
                    except Exception:                                  # noqa: BLE001 - the library's thread must not die
                        log.exception("order feed: an update not read")

                feed.subscribe_equity_order_updates(on_data_received=on_update)
                log.info("order feed: the owner's order updates subscribed")
            except Exception as exc:                                   # noqa: BLE001
                log.warning("order feed: not open (%s); again in 30 s", str(exc)[:120])
                feed = None
                _time.sleep(30)
                continue
        _time.sleep(5)
