"""The owner's own trades from the RSI 60 board (user, 22 Dec 2026: "a place button and instant place button … 1/5
portion or full, entry limit / market, sl, target and the 1R rule"). REAL ORDERS on the owner's Groww account, from the
order service only (owner sign-in), intraday (MIS), buy side (the board is long only).

    PREVIEW  the order is checked (FLOWY_REAL_ORDERS=on, market hours, entries to 15:00, the stock, qty, prices: SL
             below the entry, target above, a limit within 10 % of the last price, the intraday MARGIN within the
             balance: Groww's calculator, 20 % = 5× for these stocks, else value ÷ LEVERAGE; and the owner's caps)
             and gets a one-time code good for 60 s; nothing is sent.
    PLACE    with that code (the Place box's Confirm, or Instant's second tap): the entry goes to Groww, limit or
             market; the trade is then managed by watch(), every WATCH_S seconds in market hours:
               filled    the SL and the target go to Groww at once as ONE OCO smart order (one cancels the other:
                         both show in the Groww app, Groww watches them; user, 22 Dec 2026). If Groww refuses the OCO
                         or it later fails: the SL as a stop-limit sell at the exchange (limit 0.5 % under the trigger;
                         checked at once, sent again if refused or cancelled) and the target watched here, as before;
                         a partial fill at the cutoff: the rest is cancelled and the filled shares protected
               target    with the OCO, Groww's; without it, watched here: the last price at or past it → the SL is
                         cancelled and the shares sold at market
               sells     a market sell (exit now, 15:14, the watched target) sells only the shares still held
                         (Groww's positions), so it can never open a short
               1R rule   (on by default; the user's choice: breakeven, then trail) at +1R the SL moves to the entry, at
                         +2R to +1R, at +3R to +2R …: up only, R = the fill price − the first SL
               SL hit    the stop order fills at the exchange; seen on the next check
               15:00     an entry still waiting is cancelled
               15:14     anything open: the SL cancelled, sold at market (Groww's own square-off charges a fee)
             The owner can also cancel a waiting entry or exit now.
Every step and Groww reply is kept in runs/orders/manual-YYYY-MM-DD.json (the order server).
"""
from __future__ import annotations

import json
import logging
import math
import re
import secrets
import threading
import time as _time
from datetime import datetime, time
from pathlib import Path

from . import push
from .config import IST

log = logging.getLogger("manual_trades")

DIR = Path("runs/orders")
SYM_RE = re.compile(r"^[A-Z0-9&_-]{1,20}$")
CODE_TTL, WATCH_S, TICK, LIMIT_BAND = 60.0, 5, 0.05, 0.10
OCO = True                 # SL and target at Groww as one OCO smart order (user, 22 Dec 2026); refused → stop-limit + watch
LEVERAGE = 5               # Groww's intraday margin is 20 % (user, 22 Dec 2026: "I use 5x"); its calculator decides
SL_BUFFER = 0.005          # the SL's limit 0.5 % under its trigger (Groww refused stop-market here, 22 Dec 2026)
# NSE's price steps rise with the price (22 Dec 2026: DATAPATTNS at ₹5,246 refused 5,242.15, "multiples of the tick
# size"). A coarser step is always a multiple of the real one, so these are safe even where NSE's is finer.
TICKS = ((1_000, 0.05), (5_000, 0.10), (10_000, 0.50), (20_000, 1.00), (float("inf"), 5.00))
OPEN_AT, LAST_ENTRY, SQUARE_OFF, CLOSE = time(9, 15), time(15, 0), time(15, 14), time(15, 30)
ACTIVE = ("waiting", "open")
DONE = {"EXECUTED", "COMPLETED", "COMPLETE", "FILLED"}
DEAD = {"CANCELLED", "REJECTED", "FAILED", "EXPIRED"}

_pending: dict[str, dict] = {}
_lock = threading.RLock()


def tick_for(px: float) -> float:
    return next(t for top, t in TICKS if px < top)


def _tick(v: float, up: bool = False) -> float:
    """A price on the stock's price step (down unless ``up``)."""
    step = tick_for(v)
    f = math.ceil if up else math.floor
    return round(f(round(v / step, 6)) * step, 2)


def _sl_limit(trigger: float) -> float:
    return _tick(trigger * (1 - SL_BUFFER))


def _now() -> datetime:
    return datetime.now(IST).replace(tzinfo=None)


# ---------------------------------------------------------------- the day's file

def _file(day: str) -> Path:
    return DIR / f"manual-{day}.json"


def load(day: str) -> dict:
    try:
        return json.loads(_file(day).read_text())
    except Exception:                                                  # noqa: BLE001
        return {"day": day, "trades": []}


def save(rec: dict) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    f = _file(rec["day"])
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(rec, default=str))
    tmp.replace(f)
    if CLOUD_COPY:                                                     # a copy in table real_orders, never waited for
        threading.Thread(target=_to_cloud, args=(rec,), daemon=True).start()


CLOUD_COPY = False           # set by the order service (order_service.main): tests and tools never write the real table


def _to_cloud(rec: dict) -> None:
    """The day's trades into table real_orders (supabase/split.sql; the service key only), a row a trade. Never raises:
    the file above is the record; this is its copy off the droplet."""
    try:
        from .cloud import Supabase
        Supabase().put_rows("real_orders", [{"id": str(t.get("id")), "day": rec["day"], "sym": t.get("sym"), "status": t.get("status"),
                                             "data": t, "updated_at": datetime.now(IST).isoformat(timespec="seconds")}
                                            for t in rec.get("trades") or [] if t.get("id")], "id")
    except (Exception, SystemExit):                                    # noqa: BLE001 - SystemExit: no Supabase keys
        log.info("manual trades: the copy in real_orders not saved", exc_info=True)


def _event(t: dict, now: datetime, what: str, reply=None) -> None:
    t.setdefault("events", []).append({"at": now.strftime("%H:%M:%S"), "what": what,
                                       **({"reply": str(reply)[:300]} if reply is not None else {})})


# ---------------------------------------------------------------- preview and place

def check(o: dict, broker, now: datetime, settings: dict, placed_today: int) -> tuple[dict | None, str | None]:
    """The order as it would go, or the reason it can't."""
    if not settings.get("enabled"):
        return None, "real orders are off (FLOWY_REAL_ORDERS isn't on)"
    if now.weekday() >= 5 or not OPEN_AT <= now.time() < LAST_ENTRY:
        return None, "entries only on weekdays 09:15–15:00"
    sym = str(o.get("sym") or "").strip().upper()
    if not SYM_RE.match(sym):
        return None, "bad stock symbol"
    try:
        qty = int(o.get("qty") or 0)
        sl, target = float(o.get("sl") or 0), float(o.get("target") or 0)
        limit = float(o["limit"]) if o.get("limit") not in (None, "") else None
    except (TypeError, ValueError):
        return None, "bad numbers in the order"
    kind = "LMT" if str(o.get("kind") or "LMT").upper() == "LMT" else "MKT"
    if qty < 1:
        return None, "quantity must be at least 1"
    ltp = broker.ltp([sym]).get(sym)
    if not ltp:
        return None, f"no live price for {sym} from Groww"
    if kind == "LMT":
        if not limit or limit <= 0:
            return None, "a limit order needs a price"
        if abs(limit / ltp - 1) > LIMIT_BAND:
            return None, f"the limit {limit:,.2f} is more than 10% from the last price {ltp:,.2f}"
        limit = _tick(limit)
    entry = limit if kind == "LMT" else ltp
    sl, target = _tick(sl), _tick(target, up=True)
    if not 0 < sl < entry:
        return None, f"the SL {sl:,.2f} must be below the entry {entry:,.2f}"
    if target <= entry:
        return None, f"the target {target:,.2f} must be above the entry {entry:,.2f}"
    if kind == "MKT" and ltp <= sl:
        return None, "the price is already at or under the SL"
    value = qty * entry
    _, mis = broker.funds()
    # intraday margin: Groww's own calculator (20 % for these stocks, charges included); without it, value ÷ LEVERAGE
    try:
        margin = float(broker.margin(sym, qty, entry)) if hasattr(broker, "margin") else 0.0
    except Exception:                                                  # noqa: BLE001
        margin = 0.0
    margin = margin or value / LEVERAGE
    if mis is not None and margin > mis * 1.0001:
        return None, (f"needs ₹{margin:,.0f} of intraday margin (₹{value:,.0f} of shares); the balance is ₹{mis:,.0f}: "
                      f"at most {max(0, int(qty * mis / margin))} shares")
    cap = settings.get("max_value")
    if cap and value > cap:
        return None, f"₹{value:,.0f} is more than the cap of ₹{cap:,.0f} an order (FLOWY_MAX_ORDER_VALUE)"
    most = settings.get("max_per_day")
    if most and placed_today >= most:
        return None, f"{most} orders today already (FLOWY_MAX_ORDERS_PER_DAY)"
    risk = entry - sl
    return {"sym": sym, "qty": qty, "kind": kind, "limit": limit, "ltp": round(ltp, 2), "entry": round(entry, 2),
            "sl": sl, "target": target, "trail": bool(o.get("trail", True)), "value": round(value, 2),
            "margin": round(margin, 2),
            "loss_at_sl": round(qty * risk, 2), "gain_at_target": round(qty * (target - entry), 2),
            "rr": round((target - entry) / risk, 2), "source": str(o.get("source") or "rsi60")[:20]}, None


def preview(o: dict, broker=None, now: datetime | None = None) -> dict:
    from .live_orders import settings
    now = now or _now()
    broker = broker or _broker()
    rec = load(now.date().isoformat())
    order, why = check(o, broker, now, settings(), len(rec["trades"]))
    if why:
        return {"ok": False, "error": why}
    code = secrets.token_urlsafe(12)
    with _lock:
        for k in [k for k, v in _pending.items() if v["expires"] < _time.time()]:
            del _pending[k]
        _pending[code] = {"order": order, "expires": _time.time() + CODE_TTL}
    return {"ok": True, "order": order, "code": code, "expires_in": int(CODE_TTL)}


def place(code: str, broker=None, now: datetime | None = None) -> dict:
    """Send the previewed entry; the trade is managed by watch() from here."""
    now = now or _now()
    with _lock:
        p = _pending.pop(str(code or ""), None)
    if p is None or p["expires"] < _time.time():
        return {"ok": False, "error": "the confirmation expired: preview again"}
    o = p["order"]
    if not OPEN_AT <= now.time() < LAST_ENTRY:
        return {"ok": False, "error": "entries only 09:15–15:00"}
    broker = broker or _broker()
    with _lock:
        rec = load(now.date().isoformat())
        tid = f"M{len(rec['trades']) + 1:02d}"
        ref = f"FM{now:%m%d}{tid}"                                    # Groww: letters and digits, ≤ 20; +E / S / X
        try:
            oid, reply = broker.place(o["sym"], "BUY", o["qty"], o["kind"], price=o["limit"], ref=ref + "E")
        except Exception as exc:                                       # noqa: BLE001
            log.warning("manual entry for %s refused: %s", o["sym"], exc)
            return {"ok": False, "error": f"Groww refused the order: {exc}"}
        t = {**o, "id": tid, "ref": ref, "status": "waiting", "entry_oid": oid, "created": now.strftime("%H:%M:%S"),
             "events": []}
        _event(t, now, f"entry sent: buy {o['qty']} {o['kind']}" + (f" at {o['limit']:,.2f}" if o["limit"] else ""), reply)
        rec["trades"].append(t)
        save(rec)
    log.info("manual %s: buy %s %s (%s)", tid, o["qty"], o["sym"], o["kind"])
    return {"ok": True, "trade": public(t)}


# ---------------------------------------------------------------- the watcher

def _held(t: dict, broker) -> int:
    """Shares still held (Groww's positions); the trade's own count if Groww can't say."""
    try:
        return max(0, min(int(broker.held(t["sym"])), t["filled"]))
    except Exception:                                                  # noqa: BLE001
        return t["filled"]


def _oco_done(t: dict, broker, now: datetime) -> None:
    """The OCO fired (or the shares are gone): closed at the leg that was nearer the price (Groww has the exact fill)."""
    px = broker.ltp([t["sym"]]).get(t["sym"]) or t.get("last") or t["fill"]
    hit_target = px >= (t["target"] + t["sl_now"]) / 2
    _closed(t, now, "target" if hit_target else "SL", t["target"] if hit_target else t["sl_now"])


def _sell_market(t: dict, broker, now: datetime, why: str) -> None:
    """Out at market: the OCO or the SL cancelled first (so the shares are never sold twice), then a market sell of
    the shares still held."""
    if t.get("exits") == "oco":
        try:
            broker.oco_cancel(t["oco_id"])
        except Exception as exc:                                       # noqa: BLE001
            _event(t, now, f"OCO cancel: {exc}")
        left = _held(t, broker)
        if left <= 0:                                                  # the OCO got there first
            _oco_done(t, broker, now)
            return
        oid, reply = broker.place(t["sym"], "SELL", left, "MKT", ref=t["ref"] + "X")
        t["exit_oid"] = oid
        _event(t, now, f"{why}: OCO cancelled, sell {left} at market", reply)
        st = broker.status(oid)
        _closed(t, now, why, st["avg"] or broker.ltp([t["sym"]]).get(t["sym"]) or t["fill"])
        return
    if t.get("sl_oid"):
        st = broker.status(t["sl_oid"])
        if st["state"] in DONE:                                        # the stop got there first
            _closed(t, now, "SL", st["avg"] or t["sl_now"])
            return
        try:
            broker.cancel(t["sl_oid"])
        except Exception as exc:                                       # noqa: BLE001
            _event(t, now, f"SL cancel failed ({exc}): out not sent; next check", None)
            return
    left = _held(t, broker)
    if left <= 0:                                                      # gone already (the stop filled meanwhile)
        _closed(t, now, "SL", t["sl_now"])
        return
    oid, reply = broker.place(t["sym"], "SELL", left, "MKT", ref=t["ref"] + "X")
    t["exit_oid"] = oid
    _event(t, now, f"{why}: sell {left} at market", reply)
    st = broker.status(oid)
    _closed(t, now, why, st["avg"] or broker.ltp([t["sym"]]).get(t["sym"]) or t["fill"])


def _closed(t: dict, now: datetime, why: str, px: float) -> None:
    t.update(status="closed", why=why, exit=round(float(px), 2), out_at=now.strftime("%H:%M:%S"),
             pnl=round((float(px) - t["fill"]) * t["filled"], 2), r=round((float(px) - t["fill"]) / t["risk"], 2))
    _event(t, now, f"closed ({why}) at {float(px):,.2f}: ₹{t['pnl']:,.2f}")


def _send_sl(t: dict, broker, now: datetime, why: str) -> bool:
    """The SL as a stop-limit sell (trigger sl_now, limit SL_BUFFER under it), checked at once: refused → sent again
    once; refused twice → the trade is marked unprotected (shown in red on the page) and tried again each check."""
    for attempt in (1, 2):
        trig = _tick(t["sl_now"])
        n = t.get("sl_sends", 0) + 1
        t["sl_sends"] = n
        try:
            oid, reply = broker.place(t["sym"], "SELL", t["filled"], "SL", trigger=trig, price=_sl_limit(trig),
                                      ref=f"{t['ref']}S{n}")
        except Exception as exc:                                       # noqa: BLE001
            _event(t, now, f"SL not sent ({exc})")
            continue
        st = broker.status(oid)
        if st["state"] in DEAD:
            _event(t, now, f"SL at {trig:,.2f} refused by Groww: {(st.get('raw') or {}).get('remark')}", reply)
            continue
        t.update(sl_oid=oid, sl_now=trig, unprotected=False)
        _event(t, now, f"{why}; SL at {trig:,.2f} (stop-limit, limit {_sl_limit(trig):,.2f})", reply)
        return True
    t.update(unprotected=True)
    return False


def _send_oco(t: dict, broker, now: datetime, why: str) -> bool:
    """SL and target as one OCO at Groww. False if Groww refuses it (the caller falls back)."""
    if not (OCO and hasattr(broker, "oco_create")):
        return False
    try:
        sid, reply = broker.oco_create(t["sym"], t["filled"], t["target"], t["sl_now"])
        st = broker.oco_status(sid) if sid else {"state": "NONE", "raw": reply}
    except Exception as exc:                                           # noqa: BLE001
        _event(t, now, f"OCO refused by Groww ({exc}): SL at the exchange and the target watched instead")
        return False
    if not sid or st["state"] in ("FAILED", "CANCELLED", "EXPIRED", "REJECTED", "NONE"):
        _event(t, now, f"OCO not accepted ({st['state'].lower()}): SL at the exchange and the target watched instead",
               st.get("raw"))
        return False
    t.update(oco_id=sid, exits="oco", unprotected=False)
    _event(t, now, f"{why}; OCO at Groww: target {t['target']:,.2f}, SL {t['sl_now']:,.2f} (one cancels the other)", reply)
    return True


def _protect(t: dict, broker, now: datetime, filled: int, avg: float) -> None:
    sl = _tick(t["sl"])
    t.update(status="open", filled=filled, fill=round(avg, 2), sl=sl, risk=round(avg - sl, 2), sl_now=sl, locked_r=None,
             in_at=now.strftime("%H:%M:%S"), target=_tick(t["target"], up=True))
    why = f"filled {filled} at {avg:,.2f}"
    if not _send_oco(t, broker, now, why):
        t["exits"] = "watch"
        _send_sl(t, broker, now, why)


def step(t: dict, broker, now: datetime) -> None:
    """One check of one active trade."""
    hm = now.time()
    if t["status"] == "waiting":
        st = broker.status(t["entry_oid"])
        if st["state"] in DONE or (st["filled"] and st["filled"] >= t["qty"]):
            _protect(t, broker, now, st["filled"] or t["qty"], st["avg"] or t["entry"])
        elif st["state"] in DEAD:
            t.update(status="failed", why=st["state"].lower())
            _event(t, now, f"entry {st['state'].lower()} by Groww", st.get("raw"))
        elif hm >= LAST_ENTRY or t.get("cancel"):
            broker.cancel(t["entry_oid"])
            if st["filled"]:                                           # part filled: protect what was bought
                _event(t, now, f"entry cancelled with {st['filled']} of {t['qty']} filled")
                _protect(t, broker, now, st["filled"], st["avg"] or t["entry"])
            else:
                t.update(status="cancelled", why="by you" if t.get("cancel") else "15:00, not filled")
                _event(t, now, f"entry cancelled ({t['why']})")
        return
    if t["status"] != "open":
        return
    if hm >= SQUARE_OFF or t.get("exit"):
        _sell_market(t, broker, now, "exit now" if t.get("exit") and hm < SQUARE_OFF else "15:14")
        return
    if t.get("exits") == "oco":
        _step_oco(t, broker, now)
        return
    st = broker.status(t["sl_oid"]) if t.get("sl_oid") else {"state": "NONE"}
    if st["state"] in DONE:
        _closed(t, now, "SL", st["avg"] or t["sl_now"])
        return
    if st["state"] in DEAD or st["state"] == "NONE" or t.get("unprotected"):
        # the stop isn't at the exchange (refused, cancelled in the app, or never in): send it again
        if not _send_sl(t, broker, now, f"SL was {st['state'].lower()} at Groww: sent again"):
            return
    px = broker.ltp([t["sym"]]).get(t["sym"])
    if not px:
        return
    t["last"] = round(px, 2)
    if px >= t["target"]:
        _sell_market(t, broker, now, "target")
        return
    if t.get("trail"):                                                 # 1R rule: breakeven at +1R, then +1R steps
        steps = math.floor((px - t["fill"]) / t["risk"] + 1e-9)
        want = steps - 1
        if steps >= 1 and (t["locked_r"] is None or want > t["locked_r"]):
            stop = _tick(t["fill"] + want * t["risk"])
            if stop > t["sl_now"] and stop < px:
                try:
                    reply = broker.modify(t["sl_oid"], "SL", t["filled"], trigger=stop, price=_sl_limit(stop))
                except Exception as exc:                               # noqa: BLE001
                    _event(t, now, f"+{steps}R: SL move to {stop:,.2f} refused ({exc}); kept at {t['sl_now']:,.2f}")
                    return
                t.update(sl_now=stop, locked_r=want)
                _event(t, now, f"+{steps}R: SL moved to {stop:,.2f} ({'entry' if want == 0 else f'+{want}R'})", reply)


def _trail_to(t: dict, px: float) -> tuple[int, float] | None:
    """The 1R rule's new stop at price ``px``, or None: (the R it locks, the stop)."""
    steps = math.floor((px - t["fill"]) / t["risk"] + 1e-9)
    want = steps - 1
    if steps < 1 or (t.get("locked_r") is not None and want <= t["locked_r"]):
        return None
    stop = _tick(t["fill"] + want * t["risk"])
    return (want, stop) if t["sl_now"] < stop < px else None


def _step_oco(t: dict, broker, now: datetime) -> None:
    """A trade whose exits are Groww's OCO: fired → closed; failed or cancelled with shares still held → the SL at the
    exchange and the target watched (as without OCO); the 1R rule moves the OCO's stop leg."""
    st = broker.oco_status(t["oco_id"])
    state = st["state"]
    if state in ("TRIGGERED", "COMPLETED"):
        if _held(t, broker) <= 0:
            _oco_done(t, broker, now)
        return                                                         # a leg is filling: next check
    if state in ("FAILED", "CANCELLED", "EXPIRED", "REJECTED"):
        if _held(t, broker) <= 0:
            _oco_done(t, broker, now)
            return
        t["exits"] = "watch"
        _send_sl(t, broker, now, f"OCO {state.lower()} at Groww: SL at the exchange, target watched")
        return
    px = broker.ltp([t["sym"]]).get(t["sym"])
    if not px:
        return
    t["last"] = round(px, 2)
    nxt = _trail_to(t, px) if t.get("trail") else None
    if nxt:
        want, stop = nxt
        try:
            reply = broker.oco_modify(t["oco_id"], t["filled"], t["target"], stop)
        except Exception as exc:                                       # noqa: BLE001
            _event(t, now, f"1R rule: OCO stop move to {stop:,.2f} refused ({exc}); kept at {t['sl_now']:,.2f}")
            return
        t.update(sl_now=stop, locked_r=want)
        _event(t, now, f"+{want + 1}R: OCO stop moved to {stop:,.2f} ({'entry' if want == 0 else f'+{want}R'})", reply)


def watch_once(broker=None, now: datetime | None = None) -> int:
    """One pass over today's active trades. Returns how many are still active."""
    now = now or _now()
    with _lock:
        rec = load(now.date().isoformat())
        live = [t for t in rec["trades"] if t["status"] in ACTIVE]
        if not live:
            return 0
        broker = broker or _broker()
        before = {t["id"]: push.order_state(t) for t in live}
        for t in live:
            try:
                step(t, broker, now)
            except Exception as exc:                                   # noqa: BLE001
                log.warning("manual %s: check failed: %s", t["id"], exc)
                _event(t, now, f"check failed: {exc}")
        save(rec)
        push.orders(before, live)                                      # the owner's phone; on its own thread, never raises
        return sum(t["status"] in ACTIVE for t in rec["trades"])


def request(tid: str, what: str, now: datetime | None = None) -> dict:
    """The owner's "cancel the entry" or "exit now": done on the next check (within WATCH_S)."""
    now = now or _now()
    with _lock:
        rec = load(now.date().isoformat())
        t = next((t for t in rec["trades"] if t["id"] == tid), None)
        if t is None:
            return {"ok": False, "error": "no such trade today"}
        if what == "cancel" and t["status"] == "waiting":
            t["cancel"] = True
        elif what == "exit" and t["status"] == "open":
            t["exit"] = True
        else:
            return {"ok": False, "error": f"the trade is {t['status']}"}
        _event(t, now, f"{what} asked")
        save(rec)
    threading.Thread(target=watch_once, daemon=True, name="manual-now").start()   # don't wait 5 s for it
    return {"ok": True}


def public(t: dict) -> dict:
    return {k: v for k, v in t.items() if k not in ("cancel", "exit")}


def view(now: datetime | None = None) -> dict:
    now = now or _now()
    rec = load(now.date().isoformat())
    return {"ok": True, "day": rec["day"], "trades": [public(t) for t in rec["trades"]][::-1]}


def _broker():
    from .autotrade import GrowwBroker
    from .scanner import _groww
    return GrowwBroker(_groww())


WAKE = threading.Event()     # order_feed.py: an order update from Groww; the watcher looks now, not at its next 5 s


def loop(stop: threading.Event) -> None:
    """Every WATCH_S seconds on weekdays 09:15–15:30, and at once when Groww says an order changed (WAKE): today's
    active trades (a fresh broker each pass, so prices are fresh)."""
    while not stop.is_set():
        WAKE.wait(WATCH_S)
        WAKE.clear()
        now = _now()
        if now.weekday() >= 5 or not OPEN_AT <= now.time() <= CLOSE:
            continue
        try:
            watch_once(now=now)
        except Exception:                                              # noqa: BLE001
            log.exception("manual trades: watch failed")


def start() -> None:
    threading.Thread(target=loop, args=(threading.Event(),), daemon=True, name="manual-trades").start()
