"""Which option to buy on an index signal (user, 24 Dec 2026: "in index when signal come also mention which call or put
to buy"). Information only, as the Index tab's signals themselves (tested: no reliable edge).

    WHAT     a buy signal: a call (CE); a sell signal: a put (PE). At the money: the listed strike nearest the index at
             the signal. The nearest expiry, or the next one on its own expiry day (an option that ends today loses most
             of its value by the hour). NIFTY has weekly expiries, BANK NIFTY monthly only: the list says which exist.
             On 4 hours and 1 day a signal runs for days or weeks, so there the first expiry at least HOLD days away
    LIST     Groww's instrument list, streamed once a day (row by row: the whole list is too big for the 1 GB droplet),
             keeping NIFTY / BANKNIFTY calls and puts not expired: runs/index_options-YYYYMMDD.json
    PREMIUM  the option's last price when the signal is first seen (kept for the day: runs/index_options_seen-
             YYYYMMDD.json), and now, at each index board
"""
from __future__ import annotations

import csv
import io
import json
import logging
import threading
import urllib.request
from datetime import date, datetime
from pathlib import Path

log = logging.getLogger("aitrader.index_options")

UNDER = {"NIFTY 50": "NIFTY", "BANK NIFTY": "BANKNIFTY"}
DIR = Path("runs")
_ONE = threading.Lock()
HOLD = {"240": 14, "1440": 30}         # days: about what half of the past signals took to their SL or target (index_ema.py)


def contracts(day: date, fetch=None, folder: Path = DIR) -> list[list]:
    with _ONE:                                                         # the boards and index_chain ask from two threads: one download
        return _contracts(day, fetch, folder)


def _contracts(day: date, fetch, folder: Path) -> list[list]:
    """[underlying, expiry, strike, CE/PE, trading symbol, lot] of NIFTY / BANKNIFTY options not expired on ``day``."""
    f = folder / f"index_options-{day:%Y%m%d}.json"
    try:
        return json.loads(f.read_text())
    except Exception:                                                  # noqa: BLE001 - not made today yet
        pass
    if fetch is None:
        from growwapi import GrowwAPI

        def fetch():
            return io.TextIOWrapper(urllib.request.urlopen(GrowwAPI.INSTRUMENT_CSV_URL, timeout=90), encoding="utf-8")
    rows = []
    for r in csv.DictReader(fetch()):
        u = r.get("underlying_symbol")
        if r.get("segment") == "FNO" and u in UNDER.values() and r.get("instrument_type") in ("CE", "PE") \
                and (r.get("expiry_date") or "") >= day.isoformat():
            try:
                rows.append([u, r["expiry_date"], float(r["strike_price"]), r["instrument_type"], r["trading_symbol"],
                             int(float(r.get("lot_size") or 0))])
            except (KeyError, ValueError):
                continue
    folder.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(rows))
    for old in folder.glob("index_options-*.json"):                    # only today's list is kept
        if old != f:
            old.unlink(missing_ok=True)
    log.info("index options: %s contracts listed for %s", len(rows), day)
    return rows


def pick(name: str, side: str, price: float, day: date, rows: list[list], hold: int = 0) -> dict | None:
    """The option for a signal: {under, kind, strike, expiry, symbol, lot}; None when the index or the list has none."""
    u = UNDER.get(name)
    kind = "CE" if side == "buy" else "PE"
    mine = [r for r in rows if r[0] == u and r[3] == kind and r[1] >= day.isoformat()]
    if not u or not mine or not price:
        return None
    expiries = sorted({r[1] for r in mine})
    expiry = expiries[1] if expiries[0] == day.isoformat() and len(expiries) > 1 else expiries[0]
    if hold:
        expiry = next((e for e in expiries if (date.fromisoformat(e) - day).days >= hold), expiries[-1])
    best = min((r for r in mine if r[1] == expiry), key=lambda r: (abs(r[2] - price), r[2]))
    return {"under": u, "kind": kind, "strike": best[2], "expiry": expiry, "symbol": best[4], "lot": best[5]}


def attach(board: dict, now: datetime, g=None, folder: Path = DIR) -> int:
    """Every cross of today on the index board gets its option, in its part's "options" ({"13:30:sell": option}): the
    pages' signals at the user's own limits are made from the crosses, so each can find its own. The board's signals
    (the usual limits) get theirs as "option" too. With its premium when first seen, and now. Returns how many."""
    day = now.date()
    rows = contracts(day, folder=folder)
    seen_f = folder / f"index_options_seen-{day:%Y%m%d}.json"
    try:
        seen = json.loads(seen_f.read_text())
    except Exception:                                                  # noqa: BLE001
        seen = {}
    picked: list[tuple[dict, str]] = []
    for row in board.get("rows") or []:
        name = row.get("name")
        for tf, f in (row.get("tf") or {}).items():
            opts: dict[str, dict] = {}
            for c in [*(f.get("crosses") or []), *(f.get("macd") or [])]:   # with MACD: often a later candle
                _, side, cday, at, price = c[:5]
                cday = c[19] if c[18:] else cday                              # on 4 hours and 1 day it can be confirmed later
                if cday != day.isoformat() or (c[18:] and c[18] != "confirmed") or f"{at}:{side}" in opts:
                    continue
                o = pick(name, side, price, day, rows, HOLD.get(tf, 0))
                if o:
                    key = f"{name}:{tf}:{cday}:{at}:{side}"
                    o = {**o, **(seen.get(key) or {})}
                    opts[f"{at}:{side}"] = o
                    picked.append((o, key))
            f["options"] = opts
            for s in f.get("signals") or []:
                if s.get("today") and f"{s.get('at')}:{s.get('side')}" in opts:
                    s["option"] = opts[f"{s['at']}:{s['side']}"]
    if picked and g is not None:
        names = tuple(sorted({f"NSE_{o['symbol']}" for o, _ in picked}))
        try:
            ltp = g.get_ltp(names, segment=g.SEGMENT_FNO, timeout=10) or {}
        except Exception:                                              # noqa: BLE001 - the option still shows, without a price
            log.info("index options: no premiums", exc_info=True)
            ltp = {}
        for o, key in picked:
            px = ltp.get(f"NSE_{o['symbol']}")
            if px:
                o["now"], o["now_at"] = round(float(px), 2), now.strftime("%H:%M")
                if key not in seen:                                    # the premium when the signal was first seen: kept
                    seen[key] = {"premium": round(float(px), 2), "premium_at": now.strftime("%H:%M")}
                    o.update(seen[key])
        seen_f.write_text(json.dumps(seen))
    return len(picked)


def label(o: dict | None) -> str:
    """"NIFTY 25350 CE · 29 Dec" for a message; "" without an option."""
    if not o:
        return ""
    d = date.fromisoformat(o["expiry"])
    strike = int(o["strike"]) if float(o["strike"]).is_integer() else o["strike"]
    return f"{o['under']} {strike} {o['kind']} · {d.day} {d:%b}"
