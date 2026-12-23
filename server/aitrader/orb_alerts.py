"""Breakouts on the phone (user, 24 Dec 2026: "add notification setting in breakouts also"): a stock leaves its range while
it passes the user's own filter on the Breakouts page. Off until its user turns it on (user_metadata "push" → "orb").

    LEVELS   from each saved scan (every 15 minutes; cloud.claude_picks → note): both ranges, volume, daily move, trend
    BREAK    from the live prices (every 20 s; publisher.side_loop → check), or from the scan's own candles, which also
             see a spike between two looks. The first side counts, as on the page
    RULE     the page's: production/src/lib/orb-second.ts, android/src/lib/orb.ts (ruleOf, filterOk, listedFor). A stock
             that broke before its volume was reached is "too late" there and is not sent here
    NOT SENT already at T1 (too late to enter), an old break, twice a day, or what was already out when it was turned on

It only sends messages: nothing here places, changes or cancels an order.
"""
from __future__ import annotations

import logging
import threading
import time as _time
from datetime import datetime

from . import orb_steps, push

log = logging.getLogger("aitrader.orb.alerts")

RANGES = {"09:30": ("09:15", "09:30"), "09:45": ("09:30", "09:45")}   # by its end: [from, to)
FRESH = 20                                      # minutes: a scan can find a break, or its volume, a quarter of an hour later
PAUSE_S = 60                                    # at most one message a minute for one user; the rest wait and come together
LAST = "15:00"                                  # squared off at 15:14: a later break is no trade

_lock = threading.Lock()
_mem: dict = {"day": None, "stocks": {}}        # sym → {rvol, rv, atr, trend, price, ranges: {end: {hi, lo, side, at}}}
_busy: threading.Thread | None = None


def rule(volume: int) -> tuple[float, float, float]:
    """(volume at least, daily move from, to), as ruleOf in the app."""
    return (volume or 2, 2.5 if volume == 5 else 1.5, 6.0)


def _five(t: str) -> str:
    """The 5-minute candle a time is in."""
    return f"{t[:3]}{int(t[3:5]) // 5 * 5:02d}"


def _range(p: dict, end: str) -> dict | None:
    a, b = RANGES[end]
    bars = p.get("candles") or []
    inside = [c for c in bars if a <= c["t"] < b]
    last = f"{b[:3]}{int(b[3:]) - 5:02d}"
    if not inside or inside[-1]["t"] < last or (a == "09:15" and not p.get("or_done")):
        return None
    hi, lo = max(c["h"] for c in inside), min(c["l"] for c in inside)
    entry, stop = orb_steps.levels(hi, lo, True)
    if abs(entry - stop) <= 0.1 * (p.get("atr_rs") or 0):               # bad data or hardly traded: no real stop
        return None
    out = {"hi": hi, "lo": lo, "side": None, "at": None}
    for c in bars:
        if c["t"] >= b and (c["h"] > hi or c["l"] < lo):
            out.update(side="LONG" if c["h"] > hi else "SHORT", at=c["t"])
            break
    return out


def note(scan: dict) -> None:
    """A new scan: the levels, and the breaks its candles show. A break seen live stays until the candles have it."""
    day = str((scan.get("info") or {}).get("day"))[:10]
    got = {}
    for p in scan.get("picks") or []:
        ranges = {} if p.get("is_index") else {e: r for e in RANGES if (r := _range(p, e))}
        if ranges:
            got[p["symbol"]] = {"rvol": p.get("rvol"), "rv": p.get("rv") or [], "atr": p.get("atr_pct") or 0, "trend": p.get("ema_state"),
                                "price": p.get("price") or 0, "ranges": ranges}
    with _lock:
        if _mem["day"] == day:
            for sym, x in got.items():
                for e, r in x["ranges"].items():
                    was = ((_mem["stocks"].get(sym) or {}).get("ranges") or {}).get(e)
                    if was and was["side"] and not r["side"]:
                        r.update(side=was["side"], at=was["at"])
        _mem.update(day=day, stocks=got)


def seen(px: dict[str, list[float]], now: datetime) -> None:
    """The live prices: which stocks have just left a range. The day's high and low count only for the range that starts
    at the open; for the other one they may be from before it."""
    at = now.strftime("%H:%M")
    for sym, x in _mem["stocks"].items():
        if sym not in px:
            continue
        last, high, low = px[sym][:3]
        x["price"] = last
        for e, r in x["ranges"].items():
            if r["side"]:
                continue
            up, dn = (high, low) if e == "09:30" else (last, last)
            if up >= r["hi"] + orb_steps.TICK - 1e-6 or dn <= r["lo"] - orb_steps.TICK + 1e-6:
                r.update(side="LONG" if up >= r["hi"] + orb_steps.TICK - 1e-6 else "SHORT", at=at)


def passes(x: dict, end: str, f: dict) -> dict | None:
    """The stock's break as a message needs it, when it passes the filter; else None."""
    r = x["ranges"].get(end)
    if not r or not r["side"]:
        return None
    long = r["side"] == "LONG"
    entry, stop = orb_steps.levels(r["hi"], r["lo"], long)
    if f["sides"] != "mixed" and (f["sides"] == "long") != long or x["price"] < 100:
        return None
    if f["trend"] and x["trend"] != ("bull" if long else "bear"):
        return None
    if f["max_stop"] and 100 * abs(entry - stop) / entry > f["max_stop"]:
        return None
    if f["volume"]:
        bar, lo, hi = rule(f["volume"])
        if (x["rvol"] or 0) < bar or not lo <= x["atr"] <= hi:
            return None
        listed = next((t for t, v in x["rv"] if v >= bar), None)
        if listed and listed > _five(r["at"]):                          # its volume came after the break: too late
            return None
    return {"long": long, "entry": entry, "stop": stop, "t1": orb_steps.at(entry, long, 1), "at": r["at"], "price": x["price"]}


def step(st: dict, who: dict, now: datetime) -> list[dict]:
    """The breakouts to tell this user about now; ``st`` keeps what was told today. A filter seen for the first time only
    takes note of what is out already."""
    f, today = who["orb"], now.date().isoformat()
    name = "|".join(str(f[k]) for k in ("range", "volume", "sides", "max_stop", "trend"))
    held = st.get(who["id"])
    fresh = not held or held["filter"] != name
    if fresh:
        held = st[who["id"]] = {"filter": name, "day": today, "syms": [], "last": 0}
    elif held["day"] != today:
        held.update(day=today, syms=[], last=0)
    if _mem["day"] != today:
        return []
    out = []
    for sym, x in _mem["stocks"].items():
        r = x["ranges"].get(f["range"])
        if sym in held["syms"] or not r or not r["side"]:
            continue
        if fresh or push._ago(now, r["at"]) > FRESH:
            held["syms"].append(sym)                                    # over: never looked at again today
            continue
        b = passes(x, f["range"], f)
        if b and orb_steps.reached(b["entry"], b["long"], b["price"]) == 0 and (b["price"] > b["stop"]) == b["long"]:
            out.append({"sym": sym, **b})
    if not out or now.timestamp() - held["last"] < PAUSE_S:
        return []
    held["syms"] += [b["sym"] for b in out]
    held["last"] = now.timestamp()
    return out


def text(new: list[dict], lang: str) -> tuple[str, str]:
    say = push.say
    if len(new) > 1:
        return say("orbs", lang, n=len(new)), ", ".join(f"{'↑' if b['long'] else '↓'} {b['sym']}" for b in new[:8]) + (" …" if len(new) > 8 else "")
    b = new[0]
    return (f"{b['sym']} · {say('orb_buy' if b['long'] else 'orb_sell', lang)}",
            f"{say('entry', lang)} {b['entry']:,.2f} · {say('sl', lang)} {b['stop']:,.2f} · T1 {b['t1']:,.2f} · {b['at']}")


def check(px: dict[str, list[float]], now: datetime) -> int:
    now = now.replace(tzinfo=None)
    if not push.ready() or not push._market(now) or now.strftime("%H:%M") > LAST:
        return 0
    with _lock:
        seen(px, now)
    want = [w for w in push.people() if w["orb"]]
    with push._lock:
        state = push._load()
        told = state.setdefault("orb", {})
        before = push.json.dumps(told, sort_keys=True)
        for gone in set(told) - {w["id"] for w in want}:                # turned off: turned on again, it starts fresh
            del told[gone]
        with _lock:
            todo = [(w, new) for w in want if (new := step(told, w, now))]
        if push.json.dumps(told, sort_keys=True) != before:
            push._save(state)                                           # noted first: rather one missed than one sent twice
    return sum(push._tell(w, lambda lang, new=new: text(new, lang), "breakouts", "/orb", f"orb-{now:%H%M%S}") for w, new in todo)


def after_pulse(px: dict[str, list[float]], now: datetime) -> None:
    """From the live-price loop, on its own thread: the prices never wait for a message. Still sending: the next look has
    the same breaks."""
    global _busy
    if _busy is None or not _busy.is_alive():
        _busy = threading.Thread(target=push.quietly, args=(check, px, now), daemon=True, name="push-orb")
        _busy.start()
