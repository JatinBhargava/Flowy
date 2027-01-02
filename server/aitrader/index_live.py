"""Real trades from Dr. Kungfu Panda's index agent (user, 30 Dec 2026: "add live where it will use my groww account wallet
money and place live on human confirmation or auto (dynamic switchable)"). REAL ORDERS on the owner's Groww account, from the
order service only. The agent itself (agent/index_agent.py, in the publisher) stays paper: this reads its book and acts on
the signals it TOOK, in one of three modes, changed at any time (settings()):

    off       nothing (the start)
    confirm   a signal is offered on the page and the owner's phone; bought only when the owner taps Place, within OFFER_S
    auto      bought at once

An index can't be bought, so a trade is ONE LOT (MAX_LOTS) of the option the signal names (index_options.py: at the money; a
buy signal its call, a sell its put), bought intraday (MIS: Groww closes it itself should this server be down).

    CHECKS    FLOWY_REAL_ORDERS=on; to 15:00; the signal fresh and its paper trade still open; the index not past its stop nor
              more than CHASE of the risk on its way; MOST a day; no more once the day lost DAY_LOSS x the risk; the premium
              within Groww's option balance; and the estimated loss at the stop within ``risk_pct`` of that balance. One lot
              too big for the balance is not bought: there is no smaller one
    ENTRY     a limit ENTRY_OVER over the last price; what isn't filled in FILL_S is cancelled
    STOP      a stop-limit sell at the exchange at once. The option's stop is ESTIMATED from the index's: DELTA of its
              distance, x BACKUP so that the index's own stop, watched here, comes first. Refused three times: sold
    TRAILING  the index's stop follows the paper trade's trailing SL (index_agent.trail), only ever closer; no target, and out when the
              paper trade is stopped. The stop at the exchange stays where it was: a last resort should this server be down
    EXIT      the index at the signal's stop (or target, a trade from before the trailing), "Exit now", or OUT_AT: the stop is cancelled, then sold at market;
              not filled, again as a limit under the price. Switching the mode off never drops an open trade
    ORDERS    written to the day's file BEFORE they are sent. One whose answer was lost is looked up by our reference, then
              among today's orders, for LOST_S before it counts as never sent; a trade is closed only by fills Groww reports

Tested on past prices the rule itself loses (agent/README.md). runs/orders/index-live-YYYY-MM-DD.json, index-live.json.
"""
from __future__ import annotations

import json
import logging
import threading
import time as _time
from datetime import datetime, time
from pathlib import Path

from .autotrade import GrowwBroker, _retry
from .config import IST

log = logging.getLogger("index_live")

DIR = Path("runs/orders")
AGENT_BOOKS = (Path("runs/agent/index-nifty.json"), Path("runs/agent/index-bank.json"))
MODES = ("off", "confirm", "auto")
RISKS = (2, 5, 10)                             # % of the option balance a trade may lose at its stop
OPEN_AT, LAST_ENTRY, OUT_AT, CLOSE = time(9, 15), time(15, 0), time(15, 12), time(15, 30)
WATCH_S, FRESH_S, OFFER_S, FILL_S, SELL_S, LOST_S = 3, 60, 180, 45, 10, 20
MAX_LOTS, MOST, DAY_LOSS = 1, 3, 2.0
DELTA, BACKUP, CHASE = 0.5, 1.25, 0.5
ENTRY_OVER, STOP_UNDER, SELL_UNDER = 0.01, 0.05, 0.05
FEES = 75.0                                    # about what Groww and the exchange take for one lot in and out
DONE = {"EXECUTED", "COMPLETED", "COMPLETE", "FILLED", "DELIVERY_AWAITED"}
DEAD = {"CANCELLED", "REJECTED", "FAILED", "EXPIRED", "MISSING"}
ACTIVE = ("waiting", "open", "exiting")
_lock = threading.RLock()


def _now() -> datetime:
    return datetime.now(IST)


def tick(v: float, up: bool = False) -> float:
    """On the options' price step, 0.05."""
    n = v / 0.05
    return round((int(n + 0.999999) if up else int(n + 1e-6)) * 0.05, 2)


class OptionBroker(GrowwBroker):
    """The same account on F&O, intraday. One lives one pass, so its prices are fresh."""

    def balance(self) -> float:
        r = _retry(self.g.get_available_margin_details, timeout=15) or {}
        v = (r.get("fno_margin_details") or {}).get("option_buy_balance_available")
        return float(r.get("clear_cash") or 0) if v is None else float(v)

    def index(self, name: str) -> float | None:
        return self.ltp([name]).get(name)

    def premium(self, sym: str) -> float | None:
        r = _retry(self.g.get_ltp, (f"NSE_{sym}",), segment=self.g.SEGMENT_FNO, timeout=10) or {}
        return float(r.get(f"NSE_{sym}") or 0) or None

    def place(self, sym: str, side: str, qty: int, kind: str, trigger=None, price=None, ref=None) -> tuple[str, dict]:
        g = self.g
        r = _retry(g.place_order, validity=g.VALIDITY_DAY, exchange=g.EXCHANGE_NSE, segment=g.SEGMENT_FNO, product=g.PRODUCT_MIS,
                   order_type=self._otype(kind), transaction_type=g.TRANSACTION_TYPE_BUY if side == "BUY" else g.TRANSACTION_TYPE_SELL,
                   quantity=qty, trading_symbol=sym, order_reference_id=ref, price=price or 0.0, trigger_price=trigger, timeout=20) or {}
        if not r.get("groww_order_id"):
            raise RuntimeError(f"no order id in Groww's answer: {str(r)[:120]}")
        return str(r["groww_order_id"]), r

    def _orders(self) -> list[dict]:
        """Today's F&O orders. Groww leaves our reference out of them (30 Dec 2026)."""
        out: list[dict] = []
        for page in range(20):
            rows = (_retry(self.g.get_order_list, page=page, page_size=25, segment=self.g.SEGMENT_FNO, timeout=15) or {})["order_list"] or []
            out += rows
            if len(rows) < 25:
                return out
        raise RuntimeError("too many orders to look through")

    def status(self, oid: str) -> dict:
        """From today's list: Groww's own status call answers "only for orders placed today" for some that ARE in the list (30 Dec
        2026). That call is for one not in the list yet, and for why an order was refused, which the list leaves out."""
        r = next((x for x in self._orders() if str(x.get("groww_order_id")) == oid), None)
        why = None
        if r is None or str(r.get("order_status") or "").upper() in ("REJECTED", "FAILED"):
            try:
                d = _retry(self.g.get_order_status, segment=self.g.SEGMENT_FNO, groww_order_id=oid, timeout=15) or {}
                why, r = d.get("remark"), r or d
            except Exception:                                          # noqa: BLE001
                if r is None:
                    raise
        n, avg = int(float(r.get("filled_quantity") or 0)), float(r.get("average_fill_price") or 0) or None
        if n and avg is None:
            raise RuntimeError(f"{oid} filled, its price not there yet")
        return {"oid": oid, "state": str(r.get("order_status") or "").upper(), "filled": n, "avg": avg, "remark": why}

    def find(self, o: dict, sym: str, ours: set) -> dict | None:
        """The order ``o`` we sent without hearing back; None: Groww has none. By our reference; when it knows none (GA004), an
        order of today no one of ours claims, the same in option, side, size and MIS, is taken for it. Raises when unsure."""
        try:
            r = _retry(self.g.get_order_status_by_reference, segment=self.g.SEGMENT_FNO, order_reference_id=o["ref"], timeout=15) or {}
            oid = str(r["groww_order_id"])
        except Exception as exc:                                       # noqa: BLE001
            if getattr(exc, "code", None) != "GA004":
                raise
        else:
            return self.status(oid)
        for x in self._orders():
            oid = str(x.get("groww_order_id"))
            if (x.get("trading_symbol"), x.get("transaction_type"), int(float(x.get("quantity") or 0)), x.get("product")) == (sym, o["side"], o["qty"], "MIS") and oid not in ours:
                return self.status(oid)
        return None

    def cancel(self, oid: str) -> dict:
        return _retry(self.g.cancel_order, groww_order_id=oid, segment=self.g.SEGMENT_FNO, timeout=15)

    def held(self, sym: str) -> int:
        r = _retry(self.g.get_position_for_trading_symbol, trading_symbol=sym, segment=self.g.SEGMENT_FNO, timeout=15) or {}
        return sum(int(float(x.get("quantity") or 0)) for x in r["positions"] or [] if str(x.get("product") or "MIS").upper() == "MIS")


def _broker() -> OptionBroker:
    from .scanner import _groww
    return OptionBroker(_groww())


# ---------------------------------------------------------------- files

def _read(p: Path, other: dict) -> dict:
    """``other`` only when there is no file: one that can't be read must stop us, not look like an empty day."""
    return json.loads(p.read_text()) if p.exists() else other


def _write(p: Path, v: dict) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(v, default=str))
    tmp.replace(p)


def settings() -> dict:
    return {"mode": "off", "risk_pct": RISKS[0], "changed": 0.0, **_read(DIR / "index-live.json", {})}


def set_mode(mode: str | None = None, risk_pct=None, now: datetime | None = None) -> dict:
    with _lock:
        s = settings()
        if mode is not None:
            if mode not in MODES:
                raise ValueError("mode is off, confirm or auto")
            if mode != s["mode"]:
                s.update(mode=mode, changed=(now or _now()).timestamp())      # only signals from here on
        if risk_pct is not None:
            if risk_pct not in RISKS:
                raise ValueError(f"risk_pct is one of {RISKS}")
            s["risk_pct"] = risk_pct
        _write(DIR / "index-live.json", s)
        return s


def load(day: str) -> dict:
    return _read(DIR / f"index-live-{day}.json", {"day": day, "trades": []})


def save(rec: dict) -> None:
    _write(DIR / f"index-live-{rec['day']}.json", rec)


def _note(t: dict, now: datetime, what: str) -> None:
    t.setdefault("events", []).append({"at": now.strftime("%H:%M:%S"), "what": what[:300]})
    log.info("index live %s %s: %s", t["id"], t.get("option"), what)


def _tell(t: dict, title: str, text: str) -> None:
    """The owner's phone and Telegram, on its own thread; never raises."""
    def go():
        from . import push
        from .notify import owner
        try:
            import os
            owners = {e.strip().lower() for e in os.environ.get("OWNER_EMAILS", "").split(",") if e.strip()}
            if push.ready():
                for who in push.people():
                    if who["email"] in owners:
                        push._tell(who, lambda lang: (title, text), "orders", "/agent", f"index-live-{t['id']}")
        except Exception as exc:                                       # noqa: BLE001
            log.info("index live: push not sent (%s)", type(exc).__name__)
        owner(title, text)
    threading.Thread(target=go, daemon=True, name="index-live-tell").start()


# ---------------------------------------------------------------- the checks

def _signals(day: str) -> tuple[list[dict], bool]:
    """The day's signals in both of the agent's books (one an index), and whether a book could not be read."""
    out, bad = [], False
    for p in AGENT_BOOKS:
        try:
            t = _read(p, {}).get("today") or {}
        except ValueError:
            log.warning("index live: %s not read", p.name)
            bad = True
            continue
        out += (t.get("signals") or []) if t.get("day") == day else []
    return out, bad


def _paper(sid: str, day: str) -> dict | None:
    """Its paper trade; None: there is none. ValueError when it may be in a book that can't be read."""
    got, bad = _signals(day)
    p = next((s for s in got if s["id"] == sid), None)
    if p is None and bad:
        raise ValueError("the agent's book can't be read")
    return p


def _follow(t: dict, day: str, now: datetime) -> bool:
    """The paper trade's trailing SL taken over. True when the paper trade was stopped. A book that can't be read changes nothing."""
    if not t.get("trails"):
        return False
    try:
        p = _paper(t["sig"], day)
    except Exception:                                                  # noqa: BLE001
        log.warning("index live %s: the agent's book not read", t["id"])
        return False
    new, way = (p or {}).get("trail"), 1 if t["side"] == "buy" else -1
    if new and way * (new - (t.get("trail") or t["stop"])) > 0:
        t["trail"] = new
        _note(t, now, f"stop moved to {t['sym']} {new:,.2f}")
    return bool(p and p["state"] == "closed" and "stop" in (p.get("ended") or ""))


def day_net(rec: dict) -> float:
    return sum(t.get("net") or 0 for t in rec["trades"] if t["status"] == "closed")


def refuse(t: dict, rec: dict, b, now: datetime) -> str | None:
    """Why this trade can't be bought now, or None with its size and prices written into ``t``."""
    from .live_orders import settings as real
    cfg = real()
    if not cfg["enabled"]:
        return "real orders are off on the server (FLOWY_REAL_ORDERS)"
    if now.weekday() >= 5 or not OPEN_AT <= now.time() < LAST_ENTRY:
        return "entries only on weekdays, 09:15 to 15:00"
    p = _paper(t["sig"], rec["day"])
    if not p or p["state"] != "open":
        return "its paper trade has ended already"
    if not t.get("option") or not t.get("lot"):
        return "the signal names no option"
    others = [x for x in rec["trades"] if x is not t]
    if sum(1 for x in others if x.get("orders")) >= MOST:
        return f"{MOST} real trades already today"
    if any(x["status"] in ACTIVE and x["sym"] == t["sym"] for x in others):
        return f"already in a real trade on {t['sym']}"
    way = 1 if t["side"] == "buy" else -1
    risk = abs(t["entry"] - t["stop"])
    ix = b.index(t["px"])
    if not ix:
        return f"no live price for {t['sym']}"
    if way * (ix - t["stop"]) <= 0:
        return f"{t['sym']} is at its stop already"
    if way * (ix - t["entry"]) > CHASE * risk:
        return f"{t['sym']} has moved too far already ({ix:,.2f})"
    px = b.premium(t["option"])
    if not px:
        return "no live price for the option"
    cash, pct = b.balance(), settings()["risk_pct"]
    limit = tick(px * (1 + ENTRY_OVER), up=True)
    qty = MAX_LOTS * t["lot"]
    cost, loss = limit * qty, min(DELTA * BACKUP * risk, limit) * qty + FEES
    t.update(qty=qty, limit=limit, premium=px, cost=round(cost, 2), est_loss=round(loss), cash=round(cash, 2))
    if day_net(rec) <= -DAY_LOSS * pct / 100 * cash:
        return f"the day has lost {DAY_LOSS:.0f} times the risk: no more today"
    if cost + FEES > cash:
        return f"one lot costs ₹{cost:,.0f}; the option balance is ₹{cash:,.0f}"
    if cfg.get("max_value") and cost > cfg["max_value"]:
        return f"₹{cost:,.0f} is more than FLOWY_MAX_ORDER_VALUE"
    if loss > pct / 100 * cash:
        return f"one lot could lose about ₹{loss:,.0f} at its stop, more than {pct}% of ₹{cash:,.0f}"
    return None


# ---------------------------------------------------------------- orders

def _send(t: dict, b, now: datetime, tag: str, side: str, qty: int, kind: str, keep, price=None, trigger=None) -> dict:
    """One order, on file before it goes. No answer: it stays "UNKNOWN" and _refresh() asks Groww what became of it."""
    n = len(t["orders"]) + 1
    o = {"tag": tag, "ref": f"FX{now:%m%d}{t['id']}{tag}{n:02d}", "side": side, "qty": qty, "kind": kind, "price": price, "trigger": trigger,
         "oid": None, "state": "UNKNOWN", "filled": 0, "avg": None, "sent": now.timestamp()}
    t["orders"].append(o)
    keep()
    at = f" at {trigger or price:,.2f}" if trigger or price else " at market"
    try:
        o["oid"], _ = b.place(t["option"], side, qty, kind, trigger=trigger, price=price, ref=o["ref"])
        o["state"] = "NEW"
        _note(t, now, f"{side.lower()} {qty}{at} sent ({kind})")
    except Exception as exc:                                           # noqa: BLE001
        _note(t, now, f"{side.lower()} {qty}{at}: no order from Groww yet ({exc}); looking it up")
    keep()
    return o


def _live(o: dict) -> bool:
    return o["state"] not in DONE and o["state"] not in DEAD


def _refresh(t: dict, b, now: datetime) -> bool:
    """What Groww says of every order still going. False: one can't be known now, so nothing may be sent."""
    sure = True
    for o in t["orders"]:
        if not _live(o):
            continue
        try:
            if o["oid"]:
                r = b.status(o["oid"])
            else:
                r = b.find(o, t["option"], {x["oid"] for x in t["orders"]} | set(t.get("ours") or []))
                if r is None:
                    if now.timestamp() - o["sent"] < LOST_S:          # Groww may be a moment behind
                        sure = False
                        continue
                    r = {"oid": None, "state": "MISSING", "filled": 0, "avg": None, "remark": "Groww never took it"}
            was = o["state"]
            o.update(oid=r["oid"] or o["oid"], state=r["state"] or was, filled=r["filled"], avg=r["avg"] or o["avg"])
            if o["filled"] >= o["qty"]:
                o["state"] = "EXECUTED"
            if o["state"] in DEAD and was != o["state"]:
                _note(t, now, f"{o['side'].lower()} order {o['state'].lower()}" + (f": {r['remark']}" if r.get("remark") else ""))
        except Exception as exc:                                       # noqa: BLE001
            log.warning("index live %s: %s not read (%s)", t["id"], o["ref"], exc)
            sure = False
    return sure


def _sum(t: dict, side: str) -> tuple[int, float]:
    """(how many filled, their average price) on one side."""
    rows = [o for o in t["orders"] if o["side"] == side and o["filled"]]
    n = sum(o["filled"] for o in rows)
    return n, sum(o["filled"] * (o["avg"] or o["price"] or o["trigger"] or t.get("last") or 0) for o in rows) / n if n else 0.0


def _cancel(t: dict, b, now: datetime, o: dict) -> None:
    try:
        b.cancel(o["oid"])
    except Exception as exc:                                           # noqa: BLE001
        _note(t, now, f"cancel not taken ({exc}); checking again")


def _close(t: dict, now: datetime, why: str) -> None:
    from .groww_today import charges
    n, buy = _sum(t, "BUY")
    m, sell = _sum(t, "SELL")
    fee = charges({"segment": "FNO", "sym": t["option"], "product": "MIS", "bought": n, "buy_avg": buy, "sold": m, "sell_avg": sell},
                  [o["filled"] * (o["avg"] or 0) for o in t["orders"] if o["filled"]])
    gone = n - m                                                       # sold in the Groww app, at a price we don't know
    pnl = (sell - buy) * m
    t.update(status="closed", why=why, exit=round(sell, 2) if m else None, out_at=now.strftime("%H:%M:%S"), pnl=round(pnl, 2), net=round(pnl - fee, 2), elsewhere=gone or None)
    _note(t, now, f"closed ({why})" + (f": {gone} were not ours to sell any more, their result is only in Groww" if gone else f" at {sell:,.2f}: ₹{t['net']:,.0f} after charges"))
    _tell(t, f"{t['sym']} · closed ({why})", f"{t['option']} · {'+' if t['net'] >= 0 else '−'}₹{abs(t['net']):,.0f} after charges" + (" · check Groww" if gone else ""))


def buy(t: dict, rec: dict, b, now: datetime, by: str) -> str | None:
    """Check again, then send the entry. Returns why not."""
    why = refuse(t, rec, b, now)
    if why:
        t.update(status="skipped", why=why)
        _note(t, now, f"not bought: {why}")
        save(rec)
        return why
    t.update(status="waiting", by=by, orders=[], ours=[o["oid"] for x in rec["trades"] for o in x.get("orders") or [] if o["oid"]])
    _send(t, b, now, "E", "BUY", t["qty"], "LMT", lambda: save(rec), price=t["limit"])
    return None


def step(t: dict, rec: dict, b, now: datetime) -> None:
    """One look at one real trade."""
    keep = lambda: save(rec)                                           # noqa: E731
    if not _refresh(t, b, now):
        return
    got, avg = _sum(t, "BUY")
    if t["status"] == "waiting":
        e = t["orders"][0]
        if _live(e):
            if now.timestamp() - e["sent"] >= FILL_S or t.get("exit") or now.time() >= LAST_ENTRY:
                _cancel(t, b, now, e)
            return
        if not got:
            t.update(status="failed", why="not filled" if e["state"] == "CANCELLED" else f"{e['state'].lower()} by Groww")
            _tell(t, f"{t['sym']} · not bought", f"{t['option']}: {t['why']}")
            return
        sl = tick(max(avg - DELTA * BACKUP * abs(t["entry"] - t["stop"]), avg * 0.3, 0.1))
        t.update(status="open", filled=got, fill=round(avg, 2), sl=sl, in_at=now.strftime("%H:%M:%S"))
        _note(t, now, f"bought {got} at {avg:,.2f}")
        _tell(t, f"{t['sym']} · bought", f"{got} × {t['option']} at ₹{avg:,.2f} · stop about ₹{sl:,.2f}")
        _send(t, b, now, "S", "SELL", got, "SL", keep, trigger=sl, price=tick(sl * (1 - STOP_UNDER)))
        return
    stops = [o for o in t["orders"] if o["tag"] == "S"]
    sold, _ = _sum(t, "SELL")
    if sold >= t["filled"]:
        _close(t, now, t.get("exit_why") or "stop")
        return
    if t["status"] == "open":
        way = 1 if t["side"] == "buy" else -1
        ix, px = b.index(t["px"]), b.premium(t["option"])
        stopped, sl = _follow(t, rec["day"], now), t.get("trail") or t["stop"]
        t["last"], t["now"] = px or t.get("last"), ix or t.get("now")
        why = ("you" if t.get("exit") else "end of the day" if now.time() >= OUT_AT
               else "target" if ix and t.get("target") and way * (ix - t["target"]) >= 0
               else ("trailing stop" if t.get("trail") else "stop") if stopped or (ix and way * (ix - sl) <= 0)
               else "stop" if px and px <= tick(t["sl"] * (1 - STOP_UNDER)) else None)
        if not why:
            if _live(stops[-1]):
                return
            if len(stops) < 3:
                _send(t, b, now, "S", "SELL", t["filled"] - sold, "SL", keep, trigger=t["sl"], price=tick(t["sl"] * (1 - STOP_UNDER)))
                return
            why = "Groww refused its stop"
        t.update(status="exiting", exit_why=why)
        _note(t, now, f"getting out: {why}")
        keep()
    going = [o for o in t["orders"] if o["side"] == "SELL" and _live(o)]
    for o in going:                                                    # never two sells at once
        if o["tag"] == "S" or now.timestamp() - o["sent"] >= SELL_S:
            _cancel(t, b, now, o)
    if going and (not _refresh(t, b, now) or any(o["side"] == "SELL" and _live(o) for o in t["orders"])):
        return
    left = t["filled"] - _sum(t, "SELL")[0]
    if left > 0:
        have = min(left, b.held(t["option"]))                          # raises when unknown: again at the next look
        if have <= 0:
            _close(t, now, "sold in Groww")
            return
        tries = sum(1 for o in t["orders"] if o["tag"] == "X")
        px = b.premium(t["option"]) if tries else None
        _send(t, b, now, "X", "SELL", have, "LMT" if px else "MKT", keep, price=tick(max(px * (1 - SELL_UNDER), 0.05)) if px else None)
        if tries == 3:
            _tell(t, f"{t['sym']} · NOT SOLD YET", f"{t['option']}: three sells did not fill. Check Groww now.")
        if not _refresh(t, b, now) or _sum(t, "SELL")[0] < t["filled"]:
            return
    _close(t, now, t["exit_why"])


# ---------------------------------------------------------------- the loop

def offers(rec: dict, now: datetime) -> list[dict]:
    """The agent's trades just taken that we have not seen, as offers."""
    s = settings()
    if s["mode"] == "off":
        return []
    seen, out = {t["sig"] for t in rec["trades"]}, []
    for r in sorted(_signals(rec["day"])[0], key=lambda r: r.get("decided") or 0):
        at = r.get("decided") or 0
        if not r["taken"] or r["state"] != "open" or r["id"] in seen or at < s["changed"] or now.timestamp() - at > FRESH_S:
            continue
        o = r.get("option") or {}
        t = {"id": f"{len(rec['trades']) + 1:02d}", "sig": r["id"], "sym": r["sym"], "px": r["px"], "source": r["source"], "side": r["side"], "at": r["at"],
             "entry": r["entry"], "stop": r["stop"], "target": r.get("target"), "trails": r.get("trails"), "option": o.get("symbol"), "strike": o.get("strike"), "kind": o.get("kind"),
             "expiry": o.get("expiry"), "lot": o.get("lot"), "status": "offered", "until": now.timestamp() + OFFER_S, "events": []}
        rec["trades"].append(t)
        out.append(t)
    return out


def once(b=None, now: datetime | None = None) -> None:
    now = now or _now()
    with _lock:
        rec = load(now.date().isoformat())
        new = offers(rec, now)
        for t in rec["trades"]:
            if t["status"] == "offered" and now.timestamp() > t["until"]:
                t.update(status="skipped", why="not answered in time")
                save(rec)
        active = [t for t in rec["trades"] if t["status"] in ACTIVE]
        if not new and not active:
            return
        save(rec)
        b = b or _broker()
        for t in active:                                               # what is open comes before anything new
            try:
                step(t, rec, b, now)
            except Exception as exc:                                   # noqa: BLE001
                log.exception("index live %s", t["id"])
                if (t.get("events") or [{}])[-1].get("what") != f"check failed: {exc}"[:300]:
                    _note(t, now, f"check failed: {exc}")
            save(rec)
        for t in new:
            try:
                if settings()["mode"] == "auto":
                    why = buy(t, rec, b, now, "auto")
                else:
                    why = refuse(t, rec, b, now)
                    if why:
                        t.update(status="skipped", why=why)
            except Exception as exc:                                   # noqa: BLE001
                log.exception("index live %s", t["id"])
                if t["status"] in ACTIVE:                              # sent: step() finds out what became of it
                    save(rec)
                    continue
                why = f"check failed: {exc}"
                t.update(status="skipped", why=why)
            save(rec)
            if why:
                _tell(t, f"{t['sym']} · real trade skipped", why)
            elif t["status"] == "offered":
                _tell(t, f"{t['sym']} · {'buy call' if t['side'] == 'buy' else 'buy put'}? Tap to place", f"{t['option']} · 1 lot about ₹{t['cost']:,.0f} · could lose about ₹{t['est_loss']:,.0f} · {OFFER_S // 60} minutes to answer")


def act(what: str, tid: str, b=None, now: datetime | None = None) -> str | None:
    """The owner's tap: place or skip an offer, exit an open trade. Returns why it was not done."""
    now = now or _now()
    with _lock:
        rec = load(now.date().isoformat())
        t = next((x for x in rec["trades"] if x["id"] == tid), None)
        if not t:
            return "no such trade today"
        if what == "exit" and t["status"] in ACTIVE:
            t["exit"] = True
            _note(t, now, "exit asked by you")
            save(rec)
            return None
        if t["status"] != "offered" or what not in ("place", "skip"):
            return f"this trade is {t['status']}"
        if what == "skip" or now.timestamp() > t["until"]:
            t.update(status="skipped", why="skipped by you" if what == "skip" else "not answered in time")
            save(rec)
            return None if what == "skip" else "the offer has expired"
        return buy(t, rec, b or _broker(), now, "you")


def view(now: datetime | None = None) -> dict:
    now = now or _now()
    s, rec = settings(), load(now.date().isoformat())
    from .live_orders import settings as real
    hide = ("sig", "px", "orders", "ours")
    return {"mode": s["mode"], "risk_pct": s["risk_pct"], "risks": list(RISKS), "enabled": real()["enabled"], "most": MOST, "net": round(day_net(rec), 2),
            "trades": [{**{k: v for k, v in t.items() if k not in hide}, "left_s": max(0, round(t["until"] - now.timestamp()))} for t in rec["trades"]][::-1]}


def loop(stop: threading.Event) -> None:
    said = ""
    while not stop.wait(WATCH_S):
        now = _now()
        if now.weekday() >= 5 or not OPEN_AT <= now.time() <= CLOSE:
            continue
        try:
            once(now=now)
            said = ""
        except Exception as exc:                                       # noqa: BLE001
            if str(exc) != said:
                log.exception("index live: pass failed")
                said = str(exc)


def start() -> None:
    threading.Thread(target=loop, args=(threading.Event(),), daemon=True, name="index-live").start()
