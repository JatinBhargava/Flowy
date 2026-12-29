"""Live premiums for the website's option planner (user, 30 Dec 2026: "this show auto calculate with live data").

    WHAT    NIFTY and BANK NIFTY calls and puts, the SIDE strikes on each side of the index, of the nearest expiry; on its own
            expiry day the next one too
    WHERE   the index price from live_px (Groww's feed); the premiums from Groww's last prices, 50 a request: 2 requests,
            4 on a day both expire, every EVERY_S in market hours. After an error it rests REST_S
    SAVED   "/api/index/chain": {day, at, idx: {NIFTY: {spot, lot, exp: [[expiry, [[strike, call, put], ...]], ...]}}}; a
            premium Groww did not give is null. Prices only: nothing here places or touches an order.
"""
from __future__ import annotations

import logging
import threading
from datetime import date, datetime

from .config import IST

log = logging.getLogger("aitrader.index_chain")

KEY = "/api/index/chain"
EVERY_S, REST_S = 5.0, 60.0
SIDE = 12
BATCH = 50


def near(rows: list[list], under: str, spot: float, day: date) -> list[tuple[str, list[tuple[float, str | None, str | None, int]]]]:
    """[(expiry, [(strike, call's symbol, put's symbol, lot)])]: the strikes around ``spot``, of the expiries to show."""
    mine = [r for r in rows if r[0] == under and r[1] >= day.isoformat()]
    expiries = sorted({r[1] for r in mine})
    out = []
    for e in expiries[:2 if expiries and expiries[0] == day.isoformat() else 1]:
        by: dict[float, dict] = {}
        for _, _, k, kind, sym, lot in (r for r in mine if r[1] == e):
            by.setdefault(k, {"lot": lot})[kind] = sym
        strikes = sorted(by)
        mid = min(range(len(strikes)), key=lambda i: abs(strikes[i] - spot))
        out.append((e, [(k, by[k].get("CE"), by[k].get("PE"), by[k]["lot"]) for k in strikes[max(0, mid - SIDE):mid + SIDE + 1]]))
    return out


def snapshot(g, rows: list[list], spots: dict[str, float], now: datetime) -> dict | None:
    """The answer for these index prices; None when Groww gave no premium at all."""
    day = now.date()
    found = {u: near(rows, u, spot, day) for u, spot in spots.items()}
    names = [f"NSE_{s}" for part in found.values() for _, ks in part for k in ks for s in k[1:3] if s]
    ltp: dict = {}
    for i in range(0, len(names), BATCH):
        ltp.update(g.get_ltp(tuple(names[i:i + BATCH]), segment=g.SEGMENT_FNO, timeout=5) or {})

    def px(sym: str | None) -> float | None:
        try:
            v = float(ltp.get(f"NSE_{sym}") or 0)
        except (TypeError, ValueError):
            return None
        return round(v, 2) if v > 0 else None

    idx = {u: {"spot": round(spots[u], 2), "lot": part[0][1][0][3],
               "exp": [[e, [[k, px(c), px(p)] for k, c, p, _ in ks]] for e, ks in part]}
           for u, part in found.items() if part}
    if not any(c or p for v in idx.values() for _, ks in v["exp"] for _, c, p in ks):
        return None
    return {"day": day.isoformat(), "at": now.strftime("%H:%M:%S"), "idx": idx}


def loop(sb, stop: threading.Event, closed=lambda day: False) -> None:
    """Every EVERY_S in market hours. Never raises."""
    from . import live_px
    from .index_options import UNDER, contracts
    from .scanner import _groww
    rows: list[list] = []
    held: date | None = None
    said, wait = "", EVERY_S
    while not stop.wait(wait):
        wait = EVERY_S
        now = datetime.now(IST)
        try:
            if not live_px.push_due(now, closed(now.date().isoformat())) or live_px.PX.day != now.date():
                continue
            px = live_px.PX.snapshot()
            spots = {u: px[u][0] for u in UNDER.values() if u in px}
            if not spots:
                continue
            if held != now.date():
                full = contracts(now.date())
                keep = {u: sorted({r[1] for r in full if r[0] == u})[:2] for u in UNDER.values()}
                rows, held = [r for r in full if r[1] in keep[r[0]]], now.date()      # the far expiries are not held
            out = snapshot(_groww(), rows, spots, now)
            if out:
                sb.put(KEY, out)
            said = ""
        except Exception as exc:                                       # noqa: BLE001
            wait = REST_S
            if str(exc) != said:                                       # once, not at every try
                log.info("option premiums skipped: %s", str(exc)[:160])
                said = str(exc)


def start(sb, closed=lambda day: False) -> None:
    threading.Thread(target=loop, args=(sb, threading.Event(), closed), daemon=True, name="index-chain").start()
