"""Mr. Green on the owner's own Groww positions (user, 21 Dec 2026: "keep checking my positions in groww and keep me
update what to do"). Read only: it never places, changes or cancels an order. Served by the order service to the
signed-in owner only (GET /orders/green, order_service.py), never saved where the public website reads.

    WHAT     every open cash position (intraday MIS or delivery CNC), long or short, from Groww (positions every CACHE_S
             at most, last prices with them), one per stock: the NSE and BSE rows added up, so a buy on one exchange
             and a sell on the other is a closed trade; the day's realised P&L, each such pair counted once.
    LEVELS   from the stock's 5-minute candles (Yahoo, so Groww's limit is untouched): RSI 14 and the 15-minute low
             (long) / high (short) of the last three finished candles. If Mr. Green follows the stock on the RSI 60
             board (the saved board, read from Supabase like the website does), his SL and target are used instead,
             and his call and Claude's read of the news come along.
    CALL     fixed rules, first match:
               MIS and 15:10 or later                       → EXIT (Groww squares MIS off itself near 15:20, with a fee)
               price through the SL                         → EXIT
               Mr. Green says EXIT on it                    → EXIT
               5-min RSI against you (< 45 long, > 55 short) and at a loss → EXIT
               1 % or more in your favour                   → TIGHTEN: SL to at least your price
               5-min RSI fading (< 50 long, > 50 short), in profit → TIGHTEN: SL to your price
               otherwise                                    → HOLD, with the SL to keep
             Rules, not a forecast; the RSI 60 rule's own history favours the SL.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time as _time
import urllib.parse
import urllib.request
from datetime import datetime, time

log = logging.getLogger("aitrader.green_positions")

CACHE_S, CACHE_CLOSED_S = 30.0, 300.0     # the answer is kept 30 s in market hours, 5 minutes after (nothing moves)
CANDLES_S = 120.0
BOARD_S = 60.0
MIS_EXIT = "15:10"
TICK = 0.05
_LOCK = threading.Lock()
_CACHE: dict = {"t": 0.0, "v": None, "candles": (0.0, {}), "board": (0.0, None)}


# ---------------------------------------------------------------- inputs

def _by_stock(raw: dict) -> dict[str, list[dict]]:
    """Groww's NSE cash position rows, grouped by stock: one stock can have a row per exchange (bought on NSE, sold
    on BSE: two rows, +25 and −25, each carrying the pair's realised P&L)."""
    out: dict[str, list[dict]] = {}
    for p in (raw or {}).get("positions") or []:
        if str(p.get("segment") or "CASH").upper() == "CASH":
            out.setdefault(p["trading_symbol"], []).append(p)
    return out


def _realised(rows: list[dict]) -> float:
    """A stock's realised P&L: once when every exchange row repeats the same figure (Groww's cross-exchange pair),
    else their sum."""
    vals = [round(float(p.get("realised_pnl") or 0), 2) for p in rows]
    return vals[0] if len(vals) > 1 and len(set(vals)) == 1 else sum(vals)


def open_positions(raw: dict) -> list[dict]:
    """The open positions, one per stock: the exchanges' quantities added up (a buy on NSE and a sell on BSE of the
    same size is closed, not two open positions); the average price of the side still open."""
    out = []
    for sym, rows in _by_stock(raw).items():
        q = sum(int(p.get("quantity") or 0) for p in rows)
        if q == 0:
            continue
        same = [p for p in rows if int(p.get("quantity") or 0) * q > 0]        # the rows on the open side
        w = sum(abs(int(p["quantity"])) for p in same)
        avg = sum(abs(int(p["quantity"])) * (float(p.get("net_price") or 0) or float(p.get("net_carry_forward_price") or 0))
                  for p in same) / w if w else 0.0
        if avg <= 0:
            continue
        products = {str(p.get("product") or "").upper() for p in same}
        out.append({"sym": sym, "qty": q, "avg": round(avg, 2), "product": "MIS" if "MIS" in products else products.pop(),
                    "realised": _realised(rows), "exchanges": sorted({str(p.get("exchange") or "") for p in rows})})
    return out


def realised(raw: dict) -> float:
    return round(sum(_realised(rows) for rows in _by_stock(raw).values()), 2)


_FETCHING = threading.Event()


def _candles(syms: list[str], now: datetime) -> dict:
    """The 5-minute candles held for these stocks, at once: a missing stock or candles older than CANDLES_S are fetched
    from Yahoo in the background, for the next check (22 Dec 2026: waiting for Yahoo outlasted the browser's 30 s)."""
    t, got = _CACHE["candles"]
    if (_time.time() - t >= CANDLES_S or not all(s in got for s in syms)) and syms and not _FETCHING.is_set():
        _FETCHING.set()

        def run():
            try:
                _fetch_candles(syms, now)
            except Exception:                                          # noqa: BLE001
                log.info("green positions: candles not fetched", exc_info=True)
            finally:
                _FETCHING.clear()
        threading.Thread(target=run, daemon=True, name="green-candles").start()
    return got


def _fetch_candles(syms: list[str], now: datetime) -> dict:
    """Finished 5-minute candles of today and the days before (Yahoo), per stock."""
    import pandas as pd
    from .scanner import fetch_intraday
    raw = fetch_intraday(syms, 2, period="5d", source="yahoo") if syms else {}
    out = {}
    for s, df in raw.items():
        d = df[["open", "high", "low", "close"]].astype(float)
        if d.index.tz is not None:
            d = d.tz_convert("Asia/Kolkata").tz_localize(None)
        d = d[~d.index.duplicated()].sort_index()
        out[s] = d[d.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now)]
    _CACHE["candles"] = (_time.time(), out)
    return out


def levels(d, side: int) -> dict:
    """RSI 14 on the last finished 5-minute candle, and the 15-minute low (long) / high (short) of the last three."""
    import numpy as np
    from .gfs15 import wilder_states
    if d is None or len(d) < 16:
        return {}
    ag, al = wilder_states(d["close"].to_numpy(float), 14)
    rsi = 100.0 if al[-1] == 0 else 100 - 100 / (1 + ag[-1] / al[-1])
    last3 = d.iloc[-3:]
    ext = float(last3["low"].min()) if side > 0 else float(last3["high"].max())
    return {"rsi5": round(float(np.round(rsi, 1)), 1), "ext15": round(ext, 2), "at": d.index[-1].strftime("%H:%M")}


def board() -> dict | None:
    """The saved RSI 60 board (with Mr. Green's cards), as the website reads it; kept BOARD_S seconds. None if
    Supabase isn't set up here or doesn't answer."""
    t, b = _CACHE["board"]
    if _time.time() - t < BOARD_S:
        return b
    url, key = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_ANON_KEY", "")
    b = _CACHE["board"][1]                                             # the last one, if Supabase is slow now
    if url and key:
        q = urllib.parse.urlencode({"select": "data", "key": "eq./api/rsi60/live"})
        h = {"apikey": key} | ({"Authorization": f"Bearer {key}"} if key.startswith("eyJ") else {})
        try:
            with urllib.request.urlopen(urllib.request.Request(f"{url}/rest/v1/snapshots?{q}", headers=h), timeout=6) as r:
                rows = json.loads(r.read())
            b = rows[0]["data"] if rows else None
        except Exception as exc:                                       # noqa: BLE001
            log.info("green positions: no board (%s)", exc)
    _CACHE["board"] = (_time.time(), b)
    return b


# ---------------------------------------------------------------- the call

def call(p: dict, px: float, lv: dict, card: dict | None, row: dict | None, t: str) -> dict:
    """Mr. Green's call on one position at price ``px``: verdict, why, the SL to keep, the notes."""
    side = 1 if p["qty"] > 0 else -1
    avg, qty = p["avg"], p["qty"]
    pnl = round((px - avg) * qty, 2)
    pct = round(side * 100 * (px / avg - 1), 2)
    rsi = lv.get("rsi5")
    followed = bool(card) and card.get("verdict") not in ("BOOKED", "OUT")
    if followed:
        sl, target, sl_from = float(card.get("sl_now") or card["sl"]), card.get("target"), "Mr. Green's SL"
    elif lv.get("ext15"):
        sl, target, sl_from = round(lv["ext15"] - side * TICK, 2), None, "the 15-minute " + ("low" if side > 0 else "high")
    else:
        sl, target, sl_from = None, None, None
    locked = sl is not None and side * (sl - avg) >= 0                 # the SL is already at or past your price
    word = "under" if side > 0 else "over"
    fmt = lambda v: f"{v:,.2f}"                                         # noqa: E731

    def out(verdict, why, sl_keep=sl):
        notes = []
        if sl_keep is not None:
            notes.append(f"SL {fmt(sl_keep)} ({sl_from if sl_keep == sl else 'your price'}): "
                         f"{abs(100 * (px - sl_keep) / px):.2f}% away.")
        if target:
            notes.append(f"Mr. Green's target {fmt(target)}: {abs(100 * (target - px) / px):.2f}% away.")
        if rsi is not None:
            notes.append(f"5-min RSI {rsi:.0f} at {lv.get('at')}.")
        if row is not None and not followed:
            notes.append("On the RSI 60 board: " + ("passes now." if row.get("all") else
                                                    f"not passing ({', '.join(row.get('miss') or [])})."))
        if p["product"] == "CNC":
            notes.append("Delivery (CNC): no square-off needed; these are intraday levels, a multi-day hold needs a "
                         "daily stop.")
        return {"sym": p["sym"], "qty": qty, "side": "long" if side > 0 else "short", "product": p["product"],
                "avg": avg, "px": round(px, 2), "pnl": pnl, "pct": pct, "verdict": verdict, "why": why,
                "sl": sl_keep, "target": target, "rsi5": rsi, "followed": followed, "notes": notes,
                "green": {k: card.get(k) for k in ("verdict", "why", "ai")} if card else None}

    if p["product"] == "MIS" and t >= "15:30":
        return out("EXIT", f"The market has closed and this intraday (MIS) position still shows open ({pct:+.2f}%, "
                           f"₹{pnl:,.0f}): Groww squares these off itself; check the order book that it did.")
    if p["product"] == "MIS" and t >= MIS_EXIT:
        return out("EXIT", f"{t}: square off now ({pct:+.2f}%, ₹{pnl:,.0f}). Groww closes MIS itself near 15:20, "
                           f"with a fee.")
    if sl is not None and side * (px - sl) <= 0:
        return out("EXIT", f"Price {fmt(px)} is {word} the SL {fmt(sl)} ({sl_from}): get out ({pct:+.2f}%).")
    if followed and card.get("verdict") == "EXIT":
        return out("EXIT", f"Mr. Green's call on it: {card.get('why')}")
    if rsi is not None and pnl < 0 and (rsi < 45 if side > 0 else rsi > 55):
        return out("EXIT", f"5-min RSI {rsi:.0f}: the move is against you and you're at {pct:+.2f}%. The reason to "
                           f"hold is gone.")
    if pct >= 1.0 and not locked:
        keep = max(sl, avg) if side > 0 and sl is not None else (min(sl, avg) if sl is not None else avg)
        return out("TIGHTEN", f"{pct:+.2f}% in your favour: move the SL to {fmt(keep)}, at least your price, so it "
                              f"can't turn into a loss.", keep)
    if rsi is not None and pnl >= 0 and (rsi < 50 if side > 0 else rsi > 50) and not locked:
        return out("TIGHTEN", f"5-min RSI {rsi:.0f}: momentum is fading while you're {pct:+.2f}%. SL to your price "
                              f"{fmt(avg)}.", avg)
    if sl is None:
        return out("HOLD", f"{pct:+.2f}%. No candles for a stop yet: watch it by hand.")
    return out("HOLD", f"{pct:+.2f}% (₹{pnl:,.0f}). Keep the SL at {fmt(sl)}"
                       + (f"; 5-min RSI {rsi:.0f} still with you." if rsi is not None else "."))


# ---------------------------------------------------------------- the view

def view(g=None, now: datetime | None = None, fetch=None) -> dict:
    """The owner's open positions with Mr. Green's calls; the same answer for CACHE_S seconds."""
    from .config import IST
    now = now or datetime.now(IST).replace(tzinfo=None)
    keep = CACHE_S if now.weekday() < 5 and time(9, 15) <= now.time() <= time(15, 30) else CACHE_CLOSED_S
    with _LOCK:
        if _CACHE["v"] is not None and _time.time() - _CACHE["t"] < keep:
            return _CACHE["v"]
        if fetch is None:
            if g is None:
                from .autotrade import _retry
                from .scanner import _groww
                raw = _retry(_groww().get_positions_for_user, timeout=15) or {}   # an ended login: logs in again
                g = _groww()                                           # the newest login, for the prices below
            else:
                raw = g.get_positions_for_user(timeout=15) or {}
        else:
            raw = fetch()
        pos = open_positions(raw)
        syms = sorted({p["sym"] for p in pos})
        px = {}
        if syms and g is not None:
            names = tuple(f"NSE_{s}" for s in syms)
            ltp = g.get_ltp(names, segment=g.SEGMENT_CASH, timeout=10) or {}
            px = {s: float(ltp[f"NSE_{s}"]) for s in syms if ltp.get(f"NSE_{s}")}
        try:
            cs = _candles(syms, now) if syms else {}
        except Exception:                                              # noqa: BLE001
            log.info("green positions: no candles", exc_info=True)
            cs = {}
        b = board() or {}
        g_cards = {c["sym"]: c for c in ((b.get("green") or {}).get("cards") or [])}
        rows = {}
        for r in b.get("rows") or []:
            rows[r["sym"]] = {**r, **r["r5_55"]} if r.get("r5_55") else r
        t = now.strftime("%H:%M")
        cards = []
        for p in pos:
            d = cs.get(p["sym"])
            price = px.get(p["sym"]) or (float(d["close"].iloc[-1]) if d is not None and len(d) else None)
            if price is None:
                continue
            lv = levels(d, 1 if p["qty"] > 0 else -1)
            cards.append(call(p, price, lv, g_cards.get(p["sym"]), rows.get(p["sym"]), t))
        order = {"EXIT": 0, "TIGHTEN": 1, "HOLD": 2}
        cards.sort(key=lambda c: (order[c["verdict"]], -abs(c["pnl"])))
        v = {"ok": True, "at": now.strftime("%H:%M:%S"),
             "positions": cards, "open": len(cards), "pnl_open": round(sum(c["pnl"] for c in cards), 2),
             "realised": realised(raw), "market_open": time(9, 15) <= now.time() <= time(15, 30)}
        _CACHE.update(t=_time.time(), v=v)
        return v
