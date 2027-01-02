"""Dr. Kungfu Panda during market hours (user, 24 Dec 2026: "trading will happen in the market hour right ... run like it
would run in live just not place right now"). Runs in the publisher, on the event bus:

    every 5 s          one of the day's breakout picks (breakouts.py: 09:30 and 09:45) leaves its range on the live price: decided then
    signal.on (rsi60)  an RSI 60 signal: decided at that moment (taken only with a potential over panda.LEAST)
    every 5 s          the manager follows every signal still open on the live price (live_px.PX): its stop, its 2R
                       target, or 15:14; then the journal and the coach
    after 16:20        the day is closed: anything still open out at the last price, the weekly exam on Fridays, the
                       live switch (panda.promote)

Paper from day one; live once paper makes money, and live is SHADOW: the order it would send, sized on the owner's
Groww cash at that minute, is written in the trace and on Telegram, and never sent (nothing here can place an order).
Only this process writes runs/agent/panda.json and state.json; the order service reads them, and writes the owner's
live switch in runs/agent/settings.json.
"""
from __future__ import annotations

import json
import logging
import threading
import time as _time
from datetime import date, datetime, time
from pathlib import Path

from . import breakouts
from . import learning as L
from . import panda as P
from .traits import NAMES, SOURCES, traits

log = logging.getLogger("aitrader.agent.live")

SETTINGS = P.DIR / "settings.json"
LAST_ENTRY = "15:00"                     # no new trade from here (the ORB book's last entry)
OUT_AT = time(15, 14)                    # anything still open goes out at the last price
CHECK_S, SAVE_S = 5, 60                  # a look every 5 s; the book is saved when something happened, else once a minute
_SEEN: dict[str, dict] = {}              # signal id → what the looks between two saves know
_SAVED = {"t": 0.0}
_LOCK = threading.Lock()


def live_mode(path: Path = SETTINGS) -> str:
    """The owner's live switch, written by the order service: "auto" (default) or "off"."""
    try:
        return json.loads(path.read_text()).get("live", "auto")
    except (OSError, ValueError):
        return "auto"


def _today(book: dict, day: str) -> dict:
    t = book.get("today")
    if not t or t.get("day") != day:
        t = book["today"] = {"day": day, "signals": [], "n": 0, "tot": 0.0, "paper": {"r": 0.0, "net": 0.0, "n": 0},
                             "live": {"on": book["live"]["on"], "r": 0.0, "net": 0.0, "n": 0, "cash": None}}
    return t


def decide(book: dict, st: L.State, s: dict, now: datetime, cash: float | None, guard: L.Guard = P.GUARD) -> dict:
    """One signal at the moment it comes: Scout, Analyst, News, Risk guard, and the trade (paper; live shadow when on).
    The signal is then followed by the manager, taken or not (the journal needs what a skipped one would have made)."""
    t = _today(book, now.date().isoformat())
    if any(x["id"] == s["id"] for x in t["signals"]):
        return {}
    tr = traits(s["at"], s["side"], s.get("rvol"), s["stop_pct"], s.get("nifty") or 0.0)
    ru, sc = st.rules[s["source"]], st.scores[s["source"]]
    score = sc.expect(tr)
    trace = [["Scout", True, f'{SOURCES[s["source"]]}: {s["side"]} {s["sym"]} at {s["at"]}, entry {s["entry"]}, stop {s["stop"]}'
              + (f', volume {s["rvol"]:.1f}x' if s.get("rvol") else "")]]
    small = P.too_small(s)
    why = small or ru.why_not(tr, score)
    if why == "this source is off":
        why = "watched: journaled with what it would make, not traded" if s["source"] in L.WATCHED else "this source is switched off"
    trace.append(["Analyst", not why, f"score {score:+.2f}R; " + (why or f"rules v{ru.v}: pass")])
    if not why:
        trace.append(["News", True, "no results today"])
        mine = [x for x in t["signals"] if x["taken"] and (not guard.apart or x["source"] == s["source"])]
        n, tot = len(mine), sum(x.get("r") or 0.0 for x in mine)
        if tot <= guard.stop_day_r:
            why = "day stopped at -2R"
        elif n >= guard.max_trades:
            why = f"{guard.max_trades} trades already today"
        elif s["at"] >= LAST_ENTRY:
            why = f"no new trade from {LAST_ENTRY}"
        trace.append(["Risk guard", not why, why or f'trade {n + 1} of {guard.max_trades}, day {tot:+.2f}R'])
    rec = {**s, "traits": tr, "score": round(score, 3), "taken": not why, "why": why, "state": "open", "lesson": not small, "lock": s["source"] in P.TRAIL, "trace": trace}
    if not why:
        t["n"] += 1
        risk_rs = P.purse(book, s["source"]) * P.RISK
        qty = int(risk_rs // max(0.05, abs(s["entry"] - s["stop"])))
        note = f"paper: {qty} x {s['sym']} {s['side']} at {s['entry']}, stop {s['stop']}, trailing from +{P.TRAIL[s['source']][0]:g}R, no target ({now:%H:%M:%S})"
        rec["qty"], rec["risk_rs"] = qty, risk_rs
        if book["live"]["on"] and cash:
            lrisk = cash * P.RISK
            lqty = int(lrisk // max(0.05, abs(s["entry"] - s["stop"])))
            rec["live_qty"], rec["live_risk"] = lqty, lrisk
            note += f"; live shadow on ₹{cash:,.0f}: would send {'BUY' if s['side'] == 'buy' else 'SELL'} {lqty} at {s['entry']}, SL {s['stop']} (not sent)"
            t["live"]["cash"] = cash
        trace.append(["Trade", True, note])
    t["signals"].append(rec)
    return rec


def settle(book: dict, st: L.State, rec: dict, price: float, why: str, at: str, sell=None) -> None:
    """A signal ends (stop, target or 15:14): its result in R after costs, the manager's line, the journal, the coach. ``sell(rec)``: the
    index agent's option sold, its ₹ after charges; those are the book's money then, R stays the index's."""
    t = book["today"]
    long = rec["side"] == "buy"
    risk = abs(rec["entry"] - rec["stop"]) or 0.05
    r = round(((price - rec["entry"]) if long else (rec["entry"] - price)) / risk - rec.get("cost_r", P.COST_R), 3)
    rec.update(state="closed", r=r, exit=price, ended=f"{why} at {at}")
    if rec["taken"]:
        t["tot"] += r
        p, o = book["paper"], rec.get("opt")
        net = sell(rec) if o and sell else r * rec["risk_rs"]
        p["trades"] += 1
        p["wins"] += net > 0
        p["r"] += r
        p["net"] += net
        t["paper"]["r"] += r
        t["paper"]["net"] += net
        t["paper"]["n"] += 1
        p["equity"] = round(p["equity"] + net, 2)
        if rec["source"] in book.get("purses", {}):
            book["purses"][rec["source"]] = round(book["purses"][rec["source"]] + net, 2)
        if rec.get("live_risk"):
            lv = book["live"]
            lv["trades"] += 1
            lv["r"] += r
            lv["net"] += r * rec["live_risk"]
            t["live"]["r"] += r
            t["live"]["net"] += r * rec["live_risk"]
            t["live"]["n"] += 1
        rec["trace"].append(["Manager", r > 0, f"{why} at {at}, {rec.get('unit', '₹')}{price}: {r:+.2f}R"
                             + (f"; {o['label']} sold at ₹{o['sell']:,.2f}" + (f" (the last price seen, {o['sell_at']})" if o["last_seen"] else "")
                                + f": {'+' if net >= 0 else '−'}₹{abs(net):,.0f} after ₹{o['charges']:,.0f} charges" if o and "sell" in o else "")])
    rec["trace"].append(["Journal", True, f'saved; {"made" if rec["taken"] else "would have made"} {r:+.2f}R'])
    if not rec.get("lesson", True):                            # the index agent never takes one like this: nothing to learn for those it does
        rec["trace"].append(["Coach", True, "not used to learn: the fixed rules never take one like it"])
        return
    d = st.scores[rec["source"]].nudge(rec["traits"], r)
    rec["trace"].append(["Coach", True, f'{NAMES["src:" + rec["source"]]} scores moved {d:+.3f}'])
    book["journal"].append({"day": t["day"], "at": rec["at"], "source": rec["source"], "traits": rec["traits"], "cands": [], "r": r, "taken": rec["taken"]})


def follow(rec: dict, now: datetime) -> None:
    """A stock's trailing SL (panda.TRAIL), moved as each 5-minute candle ends, never back: as it was tested."""
    bar = (now.hour * 60 + now.minute) // 5
    if rec.get("bar") == bar:
        return
    first, rec["bar"] = "bar" not in rec, bar
    way, risk = 1 if rec["side"] == "buy" else -1, abs(rec["entry"] - rec["stop"]) or 0.05
    to = None if first or "best" not in rec else P.trail_r(rec["source"], way * (rec["best"] - rec["entry"]) / risk)
    if to is None:
        return
    new = round(rec["entry"] + way * to * risk, 2)
    if rec.get("trail") is not None and way * (new - rec["trail"]) <= 0:
        return
    rec["trail"] = new
    step = ["Trailing SL", True, f"SL moved to ₹{new} at {now:%H:%M} ({to:+.2f}R if hit, before costs)"]
    if rec["trace"][-1][0] == "Trailing SL":
        rec["trace"][-1] = step
    else:
        rec["trace"].append(step)


def watch(book: dict, st: L.State, px: dict, now: datetime, sell=None) -> list[dict]:
    """The manager: every open signal against the live price. Returns the signals that ended."""
    t = book.get("today")
    if not t or t["day"] != now.date().isoformat():
        return []
    ended = []
    at = now.strftime("%H:%M")
    for rec in t["signals"]:
        if rec["state"] != "open":
            continue
        last = (px.get(rec.get("px", rec["sym"])) or [None])[0]
        if now.time() >= OUT_AT:
            settle(book, st, rec, last or rec["entry"], "squared off", at, sell)
            ended.append(rec)
            continue
        if last is None:
            continue
        long = rec["side"] == "buy"
        if rec.get("lock"):
            follow(rec, now)
        if rec.get("trail") and ((last <= rec["trail"]) if long else (last >= rec["trail"])):      # the index agent's, or follow()'s
            settle(book, st, rec, last, "trailing stop", at, sell)
        elif (last <= rec["stop"]) if long else (last >= rec["stop"]):
            settle(book, st, rec, rec["stop"], "stopped out", at, sell)
        elif rec.get("target") and not rec.get("lock") and ((last >= rec["target"]) if long else (last <= rec["target"])):
            settle(book, st, rec, rec["target"], "target hit", at, sell)
        else:
            rec["now"] = last
            if rec.get("lock"):
                rec["best"] = (max if long else min)(rec.get("best", rec["entry"]), last)
            continue
        ended.append(rec)
    return ended


def close_day(book: dict, st: L.State, day: str) -> dict:
    """After the close: the day joins the record (its traces), the weekly exam on Fridays, the live switch."""
    t = book.pop("today", None) or {"day": day, "signals": [], "paper": {"r": 0, "net": 0, "n": 0}, "live": {"on": False, "r": 0, "net": 0, "n": 0, "cash": None}}
    rec = {"day": day, "signals": t["signals"], "paper": t["paper"], "live": t["live"], "live_run": True}
    if date.fromisoformat(day).weekday() == 4:
        rec["exam"] = P.weekly(book, st, day)
    book["days"].append(rec)
    if live_mode() == "off" and book["live"]["on"]:
        book["live"].update(on=False, since=None)
    book["live"]["mode"] = live_mode()
    note = P.promote(book, day)
    if note:
        rec["note"] = note
    book["booked"] = (book["booked"] + [day])[-400:]
    book["days"] = book["days"][-P.KEEP_DAYS:]
    book["journal"] = book["journal"][-6000:]
    return rec


# ---- in the publisher ---------------------------------------------------------------------------------------------

_IDX: dict = {"t": 0.0, "v": None}
_CAUGHT: dict = {"t": 0.0}


def _nifty(at: str, day: str) -> float:
    """NIFTY's move since the open at ``at``, from the saved index board (read at most once a minute)."""
    if _time.time() - _IDX["t"] > 60:
        try:
            _IDX.update(t=_time.time(), v=P._board("/api/rsi60/index"))
        except Exception:                                     # noqa: BLE001
            _IDX["t"] = _time.time()
    return P._at(P.nifty_moves(_IDX["v"], day), at)


def _cash() -> float | None:
    try:
        from ..order_service import wallet
        return wallet().get("cash") or None
    except Exception as exc:                                  # noqa: BLE001
        log.warning("panda: no Groww cash (%s)", exc)
        return None


def signal_of(ev: dict, now: datetime) -> dict | None:
    """A bus event as a signal: an RSI 60 signal. None for anything else (the breakouts: breakouts.py)."""
    d, day, at = ev.get("data") or {}, now.date().isoformat(), now.strftime("%H:%M")
    if ev["topic"] == "signal.on" and d.get("board") == "rsi60" and d.get("entry") and d.get("sl") and d.get("target"):
        entry, stop = float(d["entry"]), float(d["sl"])
        return {"id": ev["id"], "source": "rsi60", "sym": d["sym"], "side": "buy", "at": d.get("since") or at, "entry": entry, "stop": stop,
                "target": float(d["target"]), "rvol": None, "stop_pct": round(100 * abs(entry - stop) / entry, 3), "nifty": _nifty(at, day)}
    return None


def _tell(text: str) -> None:
    try:
        from ..notify import owner
        owner(P.NAME, text)
    except Exception:                                         # noqa: BLE001
        pass


def on_event(ev: dict) -> None:
    """The bus listener "panda": decide on a signal now."""
    from ..config import IST
    now = datetime.now(IST)
    s = signal_of(ev, now)
    if s:
        take(s, now)


def take(s: dict, now: datetime) -> None:
    """One signal: decided, saved, and the owner told when it is traded."""
    with _LOCK:
        book, st = P.load_book(), L.load(P.STATE)
        if not book["started"]:
            book["started"] = P.start_day(now)
            P.save_book(book)
        if now.date().isoformat() < book["started"]:
            return                                              # before its first day: nothing is decided
        book["live"]["mode"] = live_mode()
        if book["live"]["mode"] == "off":
            book["live"]["on"] = False
        cash = _cash() if book["live"]["on"] else None
        rec = decide(book, st, s, now, cash)
        if not rec:
            return
        P.save_book(book)
        L.save(st, P.STATE)
    if rec["taken"]:
        _tell(f"Paper {rec['side'].upper()} {rec['sym']} at {rec['entry']}, stop {rec['stop']}, trailing from +{P.TRAIL[rec['source']][0]:g}R ({rec['at']})."
              + (f" Live shadow: would send {rec['live_qty']} (not sent)." if rec.get("live_qty") else ""))


def tick(now: datetime | None = None) -> None:
    """Every CHECK_S: the manager on the live price; after the close, the day closed (or replayed if it was missed)."""
    from ..config import IST
    from .. import live_px
    now = now or datetime.now(IST)
    day = now.date().isoformat()
    try:
        breakouts.WATCH.prepare(now)
    except Exception:                                         # noqa: BLE001 - the scan's picks at 09:33 are there without it
        log.exception("panda: no breakout picks from the feed")
    for s in breakouts.WATCH.check(live_px.PX.snapshot() or {}, now):
        take({**s, "nifty": _nifty(s["at"], day)}, now)
    with _LOCK:
        book = P.load_book()
        t = book.get("today")
        if t and t["day"] == day and any(x["state"] == "open" for x in t["signals"]):
            st = L.load(P.STATE)
            ids = {x["id"]: x for x in t["signals"] if x["state"] == "open"}
            for i, x in ids.items():
                x.update(_SEEN.get(i, {}))
            was = {i: x.get("trail") for i, x in ids.items()}
            ended = watch(book, st, live_px.PX.snapshot() or {}, now)
            _SEEN.clear()                                       # between two looks: the price, the best one and the candle it is in
            _SEEN.update({i: {k: x[k] for k in ("now", "best", "bar") if k in x} for i, x in ids.items() if x["state"] == "open"})
            if ended or any(x.get("trail") != was[i] for i, x in ids.items()) or _time.time() - _SAVED["t"] > SAVE_S:
                _SAVED["t"] = _time.time()
                P.save_book(book)
            if ended:
                L.save(st, P.STATE)
                for rec in ended:
                    if rec["taken"]:
                        _tell(f"{rec['sym']} {rec['ended']}: {rec['r']:+.2f}R.")
        if now.time() >= P.BOOK_AT and day not in book["booked"]:
            st = L.load(P.STATE)
            if t and t["day"] == day:
                watch(book, st, live_px.PX.snapshot() or {}, now.replace(hour=15, minute=14))   # anything left: out now
                close_day(book, st, day)
                P.save_book(book)
                L.save(st, P.STATE)
                return
    if now.time() >= P.BOOK_AT and _time.time() - _CAUGHT["t"] > 300:
        _CAUGHT["t"] = _time.time()
        P.catch_up(now)                                     # a day the live run missed: replayed from the book


def _loop() -> None:
    while True:
        try:
            tick()
        except Exception:                                     # noqa: BLE001
            log.exception("panda: tick failed")
        _time.sleep(CHECK_S)


def start(bus) -> None:
    """In the publisher: the listener on the bus and the manager's loop."""
    from .. import events
    bus.listen("signal.on", "panda", on_event)
    if breakouts.on_saved not in events.SAVED_HOOKS:
        events.SAVED_HOOKS.append(breakouts.on_saved)
    threading.Thread(target=_loop, name="panda", daemon=True).start()
