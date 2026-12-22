"""Automatic trading of one strategy on the owner's Groww account (user, 9 Dec 2026). Runs on the order server only.

The owner picks one strategy "in use" (ORB · RVOL ≥ 2 or ≥ 5, the Watchlist books in aitrader/intraday5.py) and a mode:

    off      nothing new. Switching off during the day cancels waiting entries; trades already open are still closed
             properly (their stop, the lock, the 15:14 square-off).
    shadow   the day exactly as live, but no order is sent: what would have been sent is logged.
    live     REAL ORDERS. Needs FLOWY_REAL_ORDERS=on. Turning shadow or live ON, or changing the strategy, is allowed only
             outside market hours (before 09:05 or after 15:40, or at weekends); turning OFF is allowed any time.

A trading day (both modes):
    09:31      the strategy's own scan (the 15-minute range is complete), the real Groww cash, and the N loudest picks
               (stocks a day: 7 unless changed on the Real orders page, 1–10; the Watchlist books keep 5). Each
               pick gets BOTH sides, as the book trades the side broken first: buy above the range high + 0.05, or sell
               below the range low − 0.05, stop at the other side capped at 0.5 daily ATR. A side already past its entry
               when the plan is ready is not chased; from 12 Dec 2026 (user) it waits instead, and its entry order goes in
               once the price is back on the near side of the trigger, so a later breakout through it is taken
               (runs/orb2_open_break_study.py "re-arm": +0.027R a trade before charges, −0.021R after).
    sizing     as the book, with the real cash in place of its ₹2L purse: risk 1 % of the cash; value ≤ cash × 5 ÷ N slots
               and ≤ Groww's intraday balance; then the owner's caps (FLOWY_MAX_ORDER_VALUE a position,
               FLOWY_MAX_ORDERS_PER_DAY picks a day; exits never count; 0 = no extra cap: the wallet and the N slots decide)
    entries    live: a stop-limit order for each side (trigger at the entry, limit 0.5 % beyond it, so a gap can't fill at
               any price); when one fills the other is cancelled and the stop-loss goes in (stop-market; stop-limit with a
               1 % buffer if Groww refuses it). Unfilled entries are cancelled at the book's last entry time
               (ORB · RVOL ≥ 2: 15:00 from 12 Dec 2026, 12:00 on 11 Dec), else at 15:05.
    colour     the book's range-colour rule (ORB · RVOL ≥ 2, from 10 Dec 2026): only the side the 15-minute range's
               colour points to gets an entry (buy after a green range, sell after a red one); a flat range is skipped;
               if the price breaks the other side first, the waiting entry is cancelled and the stock is done for the day;
               a sell also needs a strong red range, one that closed in its lowest 30 % (from 11 Dec 2026), else skipped
    the lock   the book's exit (ORB · RVOL ≥ 2): no target; once the trade is 2R in profit the stop moves to 2R, then to
               each further 0.5R reached (the stop order is modified)
    refill     opt-in (off by default; switched on only outside market hours): when a slot frees up (its trade closed or
               its entry ended unfilled) before the last entry time, the top stock of the next-in-line list (the ranks
               after the day's N, up to 25, range still untouched, rechecked at that moment) gets it, sized as the
               first N; at most the set number a day.
               The backtests found refills lose (STRATEGIES.md §15)
    15:14      square-off at market of anything still open
    loss limit set on the Real orders page (₹, % of the cash read at 09:31, or none), else FLOWY_MAX_DAY_LOSS (₹), else 2 % of
               the cash: once the day's loss (closed + open) reaches it, waiting entries are cancelled and no new ones are
               placed; open trades keep their stop, lock and 15:14 square-off. A change on the page applies at the next
               check (within 20 s), mid-day too; once reached the day stays stopped, even if the limit is raised
State and logs on the order server: runs/autotrade/state.json and runs/autotrade/YYYY-MM-DD.json (every order sent, every
Groww reply). Tested against a fake broker (tests/test_autotrade.py).
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time as _time
from datetime import datetime, time, timedelta
from pathlib import Path

import numpy as np

from .config import IST

log = logging.getLogger("autotrade")
DIR = Path("runs/autotrade")
STATE = DIR / "state.json"
AUTOMATABLE = {"orb2": "ORB · RVOL ≥ 2", "orb5": "ORB · RVOL ≥ 5", "orb2c": "ORB · RVOL ≥ 2 · close entry",
               "orb2_10": "ORB · RVOL ≥ 2 · 10-min range", "orb2_1m": "ORB · RVOL ≥ 2 · 1-min range",
               "master": "Master · ORB · RVOL ≥ 2 + breakeven"}
# strategies the order server runs on another book's picks with one change (not Watchlist books themselves)
AUTO_BOOKS = {
    # user, 15 Dec 2026, a forward test: orb2's picks and rules, but no order rests at the trigger: a 5-minute candle
    # (09:30 on) has to CLOSE beyond the range, then the trade enters at the next candle's open (risk and size from
    # there). runs/orb2_close_entry_study.py: ₹2L → ₹1.14L, worst fall −71 % vs ₹6.52L with the stop order. Shadow only.
    "orb2c": ("orb2", {"entry": "close", "shadow_only": True,
                       "rule": "ORB · RVOL ≥ 2's 5 stocks and rules, but the entry waits for a 5-minute candle to close "
                               "beyond the range and is taken at the next candle's open (shadow only: a forward test; "
                               "the backtest lost most of the money)"}),
    # user, 15 Dec 2026, a forward test: orb2 on a 10-minute range (09:15–09:25): RVOL, colour and strong-red from
    # it, the plan at 09:26, entries from then. runs/orb2_or10_study.py: ₹2L → ₹4.94L, worst fall −30 %, 4/7 years
    # vs ₹6.84L, −12 %, 7/7 on the 15-minute range. Shadow only.
    "orb2_10": ("orb2", {"payload_extra": {"or_minutes": 10}, "plan_at": "09:26", "or_end": "09:25", "shadow_only": True,
                         "rule": "ORB · RVOL ≥ 2 on a 10-minute range (09:15–09:25): the 5 loudest by the range's RVOL "
                                 "≥ 2, picked at 09:25 and planned at 09:26, entries from then; the side broken first (the colour "
                                 "rule off from 22 Dec 2026) (shadow only: a forward test; the backtest made ₹4.94L to the "
                                 "15-minute range's ₹6.84L)"}),
    # user, 16 Dec 2026, a forward test with no backtest (the history is 5-minute candles): the range is the 09:15
    # one-minute candle, RVOL that minute's volume vs its 20-session average (aitrader/first_minute.py), the plan at
    # ~09:16, shadow fills on 1-minute candles. Shadow only.
    "orb2_1m": ("orb2", {"scan": "first_minute", "plan_at": "09:16:15", "or_end": "09:16", "bar_min": 1,
                         "shadow_only": True,
                         "rule": "ORB · RVOL ≥ 2 on the 09:15 one-minute candle: the 5 loudest by that minute's RVOL "
                                 "(vs the same minute's 20-session average) ≥ 2, ATR 1.5–6 %, the side broken first "
                                 "(the colour rule off from 22 Dec 2026), planned at ~09:16 (shadow only: a forward test, no backtest)"}),
}


# user, 17 Dec 2026 ("a master bot: the best strategies and rules, high win ratio"). runs/master_study.py tested on the
# live book (2020–26, ₹2L, after charges) every rule that raises a win rate or caps a bad day: half off at 1R or a 1R
# target win 54 % of trades but end at ₹2.4L with a −44…−49 % worst fall (charges eat the small wins); stopping the
# day after 1–3 stop-outs or −1/−2R, and VIX filters, all end lower. Only breakeven at 1R (then the lock) improved
# profit, worst fall and Sharpe together: ₹6.83L, −12.3 %, Sharpe 1.22, 7/7 vs ₹6.52L, −15.2 %, 1.09 (4 of 7 years
# better: a small gain). So the master is orb2 with every rule that survived testing plus that stop. Shadow only.
AUTO_BOOKS["master"] = ("orb2", {"lock": (2.0, 0.5, 1.0), "shadow_only": True,
                                 "colour_until": None,   # keeps the colour rule after orb2 dropped it (21 Dec 2026)
                                 "rule": "ORB · RVOL ≥ 2 with every rule that held up in 7 years of tests (the 5 loudest "
                                         "by the 15-minute range's RVOL ≥ 2, ATR 1.5–6 %, the colour and strong-red "
                                         "rules, 1 % risk a trade, entries until 15:00, the lock exit) plus a stop moved "
                                         "to the entry at 1R (backtest ₹2L → ₹6.83L, worst fall −12.3 % vs ₹6.52L, "
                                         "−15.2 %); shadow only: a forward test"})


def book_of(key: str) -> dict:
    """The Watchlist book a strategy runs (with its AUTO_BOOKS changes)."""
    from .intraday5 import BOOKS
    if key in AUTO_BOOKS:
        base, extra = AUTO_BOOKS[key]
        out = {**BOOKS[base], **extra}
        if extra.get("payload_extra"):
            out["payload"] = {**BOOKS[base]["payload"], **extra["payload_extra"]}
        return out
    return BOOKS.get(key) or {}
MODES = ("off", "shadow", "live")
PLAN_AT, ENTRY_CUTOFF, SQUARE_OFF, STOP_AT = time(9, 31), time(15, 5), time(15, 14), time(15, 20)
MARKET_OPEN, MARKET_CLOSE = time(9, 5), time(15, 40)                  # no switching on between these
TICK = 0.05
ENTRY_BUFFER, STOP_BUFFER = 0.005, 0.01
LIVE_EVERY, SHADOW_EVERY = 20, 120                                     # seconds
POOL = 25                       # the 09:31 scan keeps this many by RVOL: N to trade, the rest for the next-in-line list
SLOTS_DEFAULT, SLOTS_MAX = 7, 10  # stocks a day for real orders (user, 10 Dec 2026: 5 → 7); changed on the page, 1–10


# ------------------------------------------------------------------------------------------------------ state / files
def load_state() -> dict:
    try:
        return json.loads(STATE.read_text())
    except (OSError, ValueError):
        return {"strategy": None, "mode": "off"}


def in_market_hours(now: datetime) -> bool:
    return now.weekday() < 5 and MARKET_OPEN <= now.time() <= MARKET_CLOSE


def set_state(strategy: str | None, mode: str, now: datetime | None = None, real_orders_on: bool | None = None) -> dict:
    now = now or datetime.now(IST)
    if mode not in MODES:
        raise ValueError("mode must be off, shadow or live")
    cur = load_state()
    if mode != "off":
        if strategy not in AUTOMATABLE:
            raise ValueError("this strategy can't be automated yet")
        if mode == "live" and book_of(strategy).get("shadow_only"):
            raise ValueError(f"{AUTOMATABLE[strategy]} runs in shadow only (a forward test)")
        if in_market_hours(now) and (mode != cur.get("mode") or strategy != cur.get("strategy")):
            raise ValueError("shadow and live can only be switched on (or the strategy changed) outside market hours: "
                             "before 09:05 or after 15:40, or at the weekend. Switching off works any time.")
        if mode == "live":
            if real_orders_on is None:
                from .live_orders import settings
                real_orders_on = settings()["enabled"]
            if not real_orders_on:
                raise ValueError("live needs FLOWY_REAL_ORDERS=on in the order server's settings")
    st = {"strategy": strategy if mode != "off" else cur.get("strategy"), "mode": mode,
          "changed": now.isoformat(timespec="seconds")}
    for k in ("loss", "refill", "slots", "also"):
        if cur.get(k):
            st[k] = cur[k]
    DIR.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))
    return st


LOSS_PCT = 2.0                                                        # the default daily loss limit, % of the cash


def set_loss(loss: dict | None) -> dict:
    """The owner's daily loss limit from the page: {"rs": ₹}, {"pct": % of the cash} or {"off": true} (no daily limit;
    each trade keeps its stop-loss); None = the default. Any time."""
    if loss:
        if loss.get("off") is True:
            loss = {"off": True}
        elif "rs" in loss and loss["rs"] not in (None, ""):
            rs = float(loss["rs"])
            if not 100 <= rs <= 10_00_000:
                raise ValueError("the loss limit in ₹ must be between ₹100 and ₹10,00,000")
            loss = {"rs": round(rs, 2)}
        elif "pct" in loss and loss["pct"] not in (None, ""):
            pct = float(loss["pct"])
            if not 0.25 <= pct <= 10:
                raise ValueError("the loss limit in % must be between 0.25% and 10% of the cash")
            loss = {"pct": round(pct, 2)}
        else:
            raise ValueError("send the loss limit as {rs: ₹}, {pct: %} or {off: true}, or null for the default")
    cur = load_state()
    st = {k: v for k, v in cur.items() if k != "loss"}
    if loss:
        st["loss"] = loss
    DIR.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))
    return st


def slots_now(st: dict | None = None) -> int:
    """Stocks a day for real orders: the page's setting, else SLOTS_DEFAULT."""
    st = load_state() if st is None else st
    try:
        n = int(st.get("slots") or SLOTS_DEFAULT)
    except (TypeError, ValueError):
        n = SLOTS_DEFAULT
    return min(max(n, 1), SLOTS_MAX)


def set_slots(n) -> dict:
    """Stocks a day from the page, 1–SLOTS_MAX. Any time: the day is planned once at 09:31, so a change applies from
    the next plan (today's if made before 09:31, else tomorrow's)."""
    try:
        n = int(n)
    except (TypeError, ValueError):
        raise ValueError(f"stocks a day must be a whole number from 1 to {SLOTS_MAX}") from None
    if not 1 <= n <= SLOTS_MAX:
        raise ValueError(f"stocks a day must be 1 to {SLOTS_MAX}")
    st = {**load_state(), "slots": n}
    DIR.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))
    return st


REFILL_MAX = 5


def set_also(keys: list[str], now: datetime | None = None) -> dict:
    """Extra strategies run in shadow beside the main one (user, 15 Dec 2026), each with its own day record; they never
    place an order. Adding one only outside market hours (like changing the strategy); dropping one any time."""
    now = now or datetime.now(IST)
    keys = list(dict.fromkeys(str(k) for k in keys or []))
    bad = [k for k in keys if k not in AUTOMATABLE]
    if bad:
        raise ValueError(f"unknown strategy: {', '.join(bad)}")
    cur = load_state()
    new = set(keys) - set(cur.get("also") or [])
    if new and in_market_hours(now):
        raise ValueError("a shadow strategy can only be added outside market hours: before 09:05 or after 15:40, or "
                         "at the weekend. Dropping one works any time.")
    st = {k: v for k, v in cur.items() if k != "also"}
    if keys:
        st["also"] = keys
    DIR.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))
    return st


def also_keys(st: dict) -> list[str]:
    """The extra shadow strategies to run today (the main one is never run twice)."""
    return [k for k in st.get("also") or [] if k in AUTOMATABLE and k != st.get("strategy")]


def plan_time(key: str | None) -> time:
    return time.fromisoformat(book_of(key).get("plan_at", "09:31")) if key in AUTOMATABLE else PLAN_AT
# shadow only (user, 10 Dec 2026): at each 5-minute close until the last entry time, next in line is rebuilt from a
# Yahoo rescan of the F&O list ranked by RVOL to that moment (volume 09:15 → the last closed candle over the 20-day
# average to the same time), keeping stocks with that RVOL ≥ 3.5 whose range is still untouched; refills take from it.
# runs/orb2_rerank_sweep.py: 3.5 gave ₹6.75–6.96L vs ₹6.18L without refills, but 3.0 and 4.0 were near flat: a test
RERANK_RVOL = .1
RERANK_WINDOW = 3        # the re-ranked list's range moves with time (user, 18 Dec 2026): each stock's last 15 minutes
                         # (its last 3 closed 5-minute candles) at each rescan, not 09:15–09:30; colour and strong-red
                         # rules on that window too. On 18 Dec at 11:10 all 187 on the list had left their 09:15 range
RESCAN_TOP = 0           # every stock that passes (0 = all), not only the top 25 (user, 16 Dec 2026): on 15 Dec all 20
                         # of the top 25 had left their range or failed strong-red by the first freed slot (09:44)


def set_refill(on: bool, most: int = 3, now: datetime | None = None) -> dict:
    """The opt-in refill of freed slots: switching on (or raising the cap) only outside market hours, off any time."""
    now = now or datetime.now(IST)
    most = int(most)
    if not 1 <= most <= REFILL_MAX:
        raise ValueError(f"refills a day must be 1 to {REFILL_MAX}")
    cur = load_state()
    old = cur.get("refill") or {}
    up = on and (not old.get("on") or most > int(old.get("max") or 0))
    if up and in_market_hours(now):
        raise ValueError("refill can only be switched on (or its cap raised) outside market hours: before 09:05 or "
                         "after 15:40, or at the weekend. Switching it off works any time.")
    st = {k: v for k, v in cur.items() if k != "refill"}
    if on:
        st["refill"] = {"on": True, "max": most}
    DIR.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))
    return st


STOPPED = ("not entered (switched off, loss limit or too late)", "entry cancelled (late, switched off or loss limit)",
           "not entered: daily loss limit reached", "entry cancelled: daily loss limit reached")   # what a resume reopens


def _ended(placed: bool, wind_down: bool, loss_hit: bool, cutoff: time) -> str:
    """Why a stock's entry ended unfilled, in words (before 15 Dec 2026 one status covered all three)."""
    why = ("switched off" if wind_down else "daily loss limit reached" if loss_hit
           else f"no breakout before {cutoff.strftime('%H:%M')}")
    return f"{'entry cancelled' if placed else 'not entered'}: {why}"


def day_pl(rec: dict) -> float:
    """The day's P&L as the loss limit sees it: closed (after charges) + open."""
    return sum(p.get("net", 0) for p in rec["picks"] if p["state"] == "closed") + \
        sum(p.get("open_pnl", 0) for p in rec["picks"] if p["state"] == "open")


def request_resume(now: datetime | None = None) -> dict:
    """Shadow only: ask the loop to lift today's reached loss limit. Done by the loop at its next check (≤ 20 s), so
    only one thread writes the day's file. Refused unless the limit now set is above today's loss."""
    now = now or datetime.now(IST)
    st, rec = load_state(), load_day(now.date().isoformat())
    if st.get("mode") != "shadow" or not rec or rec.get("mode") != "shadow":
        raise ValueError("resuming the day is for shadow mode only")
    if rec.get("halted") is None:
        raise ValueError("today's loss limit hasn't been reached: nothing to resume")
    from .intraday5 import last_entry
    book = book_of(rec["strategy"])
    le = last_entry(book, now.date())
    cut = time.fromisoformat(le) if le else ENTRY_CUTOFF
    if now.time() >= cut:
        raise ValueError(f"too late: no new entries from {cut.strftime('%H:%M')} anyway")
    rs, why = day_loss(float(rec.get("purse") or 0), st.get("loss"), env_loss())
    pl = day_pl(rec)
    if rs and pl <= -rs:
        raise ValueError(f"today is down ₹{-pl:,.0f}, past the limit now set (₹{rs:,.0f}, {why}): raise it or "
                         "choose No limit first, then resume")
    st["resume"] = {"day": rec["day"], "at": now.isoformat(timespec="seconds")}
    STATE.write_text(json.dumps(st, indent=1))
    return st


def resume_day(rec: dict, broker, now: datetime) -> None:
    """Lift today's reached loss limit (shadow). Stocks whose entries it cancelled go back on watch from now, unless
    either side broke out while the day was stopped: the book trades the first break only, so those are not chased."""
    rec["halted_was"], rec["halted"] = rec.get("halted"), None
    back, missed = [], []
    for p in rec["picks"]:
        if p["state"] != "done" or p.get("status") not in STOPPED:
            continue
        since = p["orders"].get("entry_at") or (rec.get("planned_at") or "09:31")[:5]
        bars = broker.bars(p["sym"], now)
        px = (broker.ltp([p["sym"]]) or {}).get(p["sym"])
        if any(_shadow_cross(px, bars, since, p["sides"][sd]["entry"], sd == "LONG") is not None for sd in ("LONG", "SHORT")):
            p["status"] = "broke out while the day was stopped: not chased"
            missed.append(p["sym"])
            continue
        p["orders"] = {k: v for k, v in p["orders"].items() if not k.startswith("entry")}
        p["state"], p["status"] = "waiting", "back on watch (day resumed)"
        back.append(p["sym"])
    _event(rec, now, "—", f"day resumed by the owner (loss limit was reached at {rec['halted_was']}): "
                          f"{len(back)} back on watch{' (' + ', '.join(back) + ')' if back else ''}"
                          f"{f'; {len(missed)} broke out meanwhile, not chased (' + ', '.join(missed) + ')' if missed else ''}")


def env_loss() -> float:
    try:
        return float(os.environ.get("FLOWY_MAX_DAY_LOSS") or 0)
    except ValueError:
        return 0.0


def day_loss(purse: float, loss: dict | None = None, env: float = 0.0) -> tuple[float, str]:
    """The day's loss limit in ₹ (0 = none) and where it comes from: the page's setting, else the server's, else 2 % of
    the cash."""
    if loss and loss.get("off"):
        return 0.0, "no limit, set on the page"
    if loss and loss.get("rs"):
        return round(float(loss["rs"]), 2), "set on the page"
    if loss and loss.get("pct"):
        return round(purse * float(loss["pct"]) / 100, 2), f"{float(loss['pct']):g}% of the cash, set on the page"
    if env and env > 0:
        return round(env, 2), "the order server's setting"
    return round(purse * LOSS_PCT / 100, 2), f"{LOSS_PCT:g}% of the cash (default)"


def apply_loss(rec: dict, loss: dict | None, env: float, now: datetime) -> bool:
    """Today's limit follows a change made on the page, until it is reached. True if it changed."""
    if rec.get("halted") is not None:
        return False
    caps = rec.setdefault("caps", {})
    if (caps.get("loss_set") or None) == (loss or None):
        return False                                                   # the page's setting is the one planned with
    rs, why = day_loss(float(rec.get("purse") or 0), loss, env)
    old = caps.get("max_day_loss")
    caps.update(max_day_loss=rs, loss_basis=why, loss_set=loss or None)
    _event(rec, now, "—", f"loss limit changed: ₹{old or 0:,.0f} → ₹{rs:,.0f} ({why})")
    return True


def day_file(day: str, extra: str | None = None) -> Path:
    """The day's record: the main strategy's YYYY-MM-DD.json; an extra shadow strategy's YYYY-MM-DD.<key>.json."""
    return DIR / (f"{day}.{extra}.json" if extra else f"{day}.json")


def load_day(day: str, extra: str | None = None) -> dict | None:
    try:
        return json.loads(day_file(day, extra).read_text())
    except (OSError, ValueError):
        return None


def save_day(rec: dict) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    f = day_file(rec["day"], rec.get("extra"))
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(rec, indent=1, default=str))
    tmp.replace(f)


def caps_now() -> dict:
    from .live_orders import settings
    s, st = settings(), load_state()
    return {"max_value": s["max_value"], "max_per_day": s["max_per_day"], "slots": slots_now(st),
            "max_day_loss": env_loss(), "loss": st.get("loss"), "refill": st.get("refill")}


# ------------------------------------------------------------------------------------------------------ the plan
def sides(p: dict) -> dict:
    """Both sides of an ORB pick, as scanner.plan builds them: entry beyond the range, stop at the other side ≤ 0.5 ATR."""
    hi, lo = float(p["or_high"]), float(p["or_low"])
    atr = float(p.get("atr_rs") or (float(p.get("atr_pct") or 0) * float(p.get("price") or hi) / 100))
    le, se = round(hi + TICK, 2), round(lo - TICK, 2)
    ls = round(max(lo, le - 0.5 * atr), 2) if atr else lo
    ss = round(min(hi, se + 0.5 * atr), 2) if atr else hi
    return {"LONG": {"entry": le, "stop": ls}, "SHORT": {"entry": se, "stop": ss}}


def size(entry: float, stop: float, purse: float, mis_available: float | None, caps: dict) -> tuple[int, str | None]:
    """Shares as the Watchlist book sizes them (the cash split over the day's slots), then the owner's caps.
    (qty, what cut it)."""
    from .intraday5 import LEVERAGE, RISK_PCT, SLOTS
    risk = abs(entry - stop)
    if risk <= 0 or entry <= 0 or purse <= 0:
        return 0, "no risk or no cash"
    slots = int(caps.get("slots") or SLOTS)
    qty = int(min(purse * RISK_PCT / 100 / risk, purse * LEVERAGE / slots / entry))
    why = None
    if mis_available is not None and qty * entry > mis_available:
        qty, why = int(mis_available / entry), "Groww's intraday balance"
    if caps.get("max_value") is not None and qty * entry > caps["max_value"]:
        qty, why = int(caps["max_value"] / entry), f"your ₹{caps['max_value']:,.0f} limit an order"
    return max(qty, 0), why


def funds(broker) -> tuple[float, float | None]:
    return broker.funds()


def _or_color(p: dict) -> str | None:
    """The 15-minute range's colour ("red", "green", "flat"; None if unknown), shown on the page beside the trade's side.
    Shown only: the strategies trade both sides whatever the colour."""
    if p.get("or_color") in ("red", "green", "flat"):
        return p["or_color"]
    o, c = p.get("or_open"), p.get("or_close")
    if o is None or c is None:
        return None
    from .scanner import range_color
    return range_color(float(o), float(c))


def plan_day(strategy: str, scan: dict, broker, caps: dict, now: datetime, mode: str, extra: bool = False) -> dict:
    from .intraday5 import SLOTS, colour_on, red_close_skip
    info = scan.get("info") or {}
    purse, mis = funds(broker)
    rs, why = day_loss(purse, caps.get("loss"), caps.get("max_day_loss") or 0)
    rf = caps.get("refill") or {}
    caps = {**{k: v for k, v in caps.items() if k not in ("loss", "refill")}, "max_day_loss": rs, "loss_basis": why,
            "loss_set": caps.get("loss") or None}
    caps["slots"] = slots = int(caps.get("slots") or SLOTS)
    picks, n = [], 0
    bk = book_of(strategy)
    colour = colour_on(bk, now.date())
    red_close = bk.get("red_close") if colour else None
    for p in (scan.get("picks") or [])[:slots]:
        if p.get("or_high") is None or p.get("or_low") is None:
            continue
        sd = sides(p)
        for side in ("LONG", "SHORT"):
            q, cut = size(sd[side]["entry"], sd[side]["stop"], purse, mis, caps)
            sd[side].update(qty=q, cut=cut)
        only, col = None, _or_color(p)
        if colour:
            only = {"green": "LONG", "red": "SHORT"}.get(col or "")
            if only:
                other = "SHORT" if only == "LONG" else "LONG"
                sd[other].update(qty=0, cut=f"against the {col} range (colour rule)")
        skip, weak = None, red_close_skip(p, red_close)
        if colour and not only:
            skip = "flat range: the colour rule has no side to trade"
        elif weak:
            skip = weak
        elif max(sd["LONG"]["qty"], sd["SHORT"]["qty"]) < 1:
            skip = "0 shares after sizing (the stop is wider than the risk allowed)"
        elif caps.get("max_per_day") is not None and n >= caps["max_per_day"]:
            skip = f"your limit of {caps['max_per_day']} entries a day"
        else:
            n += 1
        picks.append({"sym": p["symbol"], "rvol": round(float(p.get("rvol") or 0), 1), "or_high": p["or_high"],
                      "or_low": p["or_low"], "or_color": col, "only": only, "sides": sd, "skip": skip, "state": "skipped" if skip else "waiting",
                      "orders": {}, "lock_r": None})
    rec = {"day": now.date().isoformat(), "strategy": strategy, "label": AUTOMATABLE[strategy], "mode": mode, "colour": colour,
           "planned_at": now.strftime("%H:%M:%S"), "scan_as_of": info.get("as_of"), "purse": round(purse, 2),
           "mis_available": None if mis is None else round(mis, 2), "caps": caps, "picks": picks, "events": [],
           "net": 0.0, "halted": None,
           "refill": {"on": bool(rf.get("on")) and mode == "shadow", "max": int(rf.get("max") or 0), "used": 0},
           "entry": bk.get("entry", "stop"), "or_end": bk.get("or_end", "09:30")}
    if extra:
        rec["extra"] = strategy                                        # its own file: YYYY-MM-DD.<key>.json
    # every other stock that passed (ranks N+1–25): the next 5 still inside their range are shown on the page as next
    # in line, refreshed at each 5-minute close until the last entry time; never traded (a stopped-out slot stays
    # empty, as in the book and its backtests)
    rec["pool"] = []
    for k, p in enumerate((scan.get("picks") or [])[slots:POOL], slots + 1):
        if p.get("or_high") is None or p.get("or_low") is None:
            continue
        col = _or_color(p)
        only = {"green": "LONG", "red": "SHORT"}.get(col or "") if colour else None
        flat = colour and not only
        out = "flat range: the colour rule has no side" if flat else red_close_skip(p, red_close)
        rec["pool"].append({"sym": p["symbol"], "rank": k, "rvol": round(float(p.get("rvol") or 0), 1), "or_color": col,
                            "or_high": p["or_high"], "or_low": p["or_low"],
                            "only": only, "sides": sides(p), "state": "out" if out else "waiting", "why": out})
    _set_bench(rec)
    if not picks:
        rec["note"] = "no pick passed the strategy's filters today"
    save_day(rec)
    log.info("autotrade %s (%s): %s picks, %s to trade", strategy, mode, len(picks), n)
    return rec


def _set_bench(rec: dict) -> None:
    old = {b["sym"]: b.get("now") for b in rec.get("bench") or []}
    rec["bench"] = [{**{k: b[k] for k in ("sym", "rank", "rvol", "or_color", "sides") if k in b},
                     **({"win": b["win"]} if b.get("win") else {}),
                     **({"now": old[b["sym"]]} if old.get(b["sym"]) is not None else {})}
                    for b in rec.get("pool") or [] if b["state"] == "waiting"][:5]
    rec["bench_out"] = sum(1 for b in rec.get("pool") or [] if b["state"] != "waiting")


def _window(p: dict, n: int = RERANK_WINDOW) -> dict | None:
    """The stock's range over its last n closed candles (the scan's): high, low, open, close, colour, the candles' span
    ("10:55–11:10") and the first time after it. None without n candles (the scan's own 09:15 range is used then)."""
    bars = (p.get("candles") or [])[-n:]
    if len(bars) < n:
        return None
    o, c = float(bars[0]["o"]), float(bars[-1]["c"])
    end = bars[-1]["t"]
    end = f"{(_mins(end) + 5) // 60:02d}:{(_mins(end) + 5) % 60:02d}"
    from .scanner import range_color
    return {"or_high": max(float(b["h"]) for b in bars), "or_low": min(float(b["l"]) for b in bars), "or_open": o,
            "or_close": c, "or_color": range_color(o, c), "win": f"{bars[0]['t']}–{end}", "win_end": end}


def rerank_pool(rec: dict, scan_picks: list[dict], bucket: str, as_of: str | None = None) -> None:
    """Shadow only: next in line from a rescan ranked by RVOL to now (the scan's picks, highest first, all with
    RVOL ≥ RERANK_RVOL and ATR inside the book's band). Today's five and earlier refills are left out. Each stock's
    range is its last 15 minutes (_window), so it moves with time; the colour and strong-red rules apply to that
    window. A pick without those candles keeps its 09:15 range, and is out once that range was left. A stock that falls
    under the RVOL bar drops off the list until it rises again."""
    from .intraday5 import red_close_skip
    colour = bool(rec.get("colour"))
    red_close = book_of(rec["strategy"]).get("red_close") if colour else None
    taken = {p["sym"] for p in rec["picks"]}
    left = {b["sym"]: b["why"] for b in rec.get("pool") or [] if b["state"] == "out" and str(b.get("why")).startswith("broke")}
    pool = []
    for p in scan_picks:
        if p["symbol"] in taken or p.get("or_high") is None or p.get("or_low") is None:
            continue
        rv = float(p.get("rvol") or 0)
        if not rv >= RERANK_RVOL:
            continue
        w = _window(p)
        if w:
            p = {**p, **w}
        col = _or_color(p)
        only = {"green": "LONG", "red": "SHORT"}.get(col or "") if colour else None
        sd = sides(p)
        out = ("flat range: the colour rule has no side" if colour and not only else red_close_skip(p, red_close)
               or (None if w else left.get(p["symbol"])
                   or _broken({"sides": sd}, p.get("candles") or [], None, rec.get("or_end", "09:30"))))
        pool.append({"sym": p["symbol"], "rank": len(pool) + 1, "rvol": round(rv, 1), "or_color": col,
                     "or_high": p["or_high"], "or_low": p["or_low"], "only": only, "sides": sd,
                     "state": "out" if out else "waiting", "why": out,
                     **({"win": w["win"], "win_end": w["win_end"]} if w else {})})
    rec["pool"], rec["pool_at"] = pool, bucket
    rec["rerank"] = {"min": RERANK_RVOL, "at": bucket, "as_of": as_of, "win_min": RERANK_WINDOW * 5}
    rec["bench_at"] = None                                         # the price check runs again on the new list
    _set_bench(rec)


def refresh_bench(rec: dict, broker, now: datetime, cutoff: time) -> bool:
    """At each 5-minute close until the last entry time: drop from the next-in-line list every stock whose price has
    left its range (either side, so a later entry would be a chase), and move the next ones up. Shown only."""
    pool = rec.get("pool")
    if not pool or now.time() >= cutoff:
        return False
    cur = _bar_of(now.strftime("%H:%M"))                               # the candle forming now
    if rec.get("bench_at") == cur:
        return False
    rec["bench_at"] = cur
    _check_windows(pool, broker, cur)
    waiting = [b for b in pool if b["state"] == "waiting" and not b.get("win_end")]
    days = _day_ranges(broker, [b["sym"] for b in waiting])          # one batch request, not one per stock
    for b in waiting:
        got = days.get(b["sym"])
        why = (_broken_day(b, *got, cur) if got else
               _broken(b, broker.bars(b["sym"], now), None, rec.get("or_end", "09:30")))   # the range itself is not counted
        if why:
            b["state"], b["why"] = "out", why
    _set_bench(rec)
    return True


def _check_windows(pool: list[dict], broker, cur: str, keep: int = 5, chunk: int = 10) -> None:
    """The moving ranges (_window): the day's high and low would count candles before the window, so the price now
    rules a stock out instead, top of the list first, in batches of `chunk`, until `keep` are left inside their window.
    The next rescan builds every window again."""
    for i in range(0, len(pool), chunk):
        part = [b for b in pool[i:i + chunk] if b["state"] == "waiting" and b.get("win_end")]
        if sum(b["state"] == "waiting" for b in pool[:i]) >= keep:
            return
        if not part:
            continue
        try:
            px = broker.ltp([b["sym"] for b in part]) or {}
        except Exception:                                              # noqa: BLE001
            log.warning("next-in-line price check failed", exc_info=True)
            return
        for b in part:
            if (why := _broken(b, [], px.get(b["sym"]))):
                b["state"], b["why"] = "out", f"{why} ({cur}; its range {b['win']})"


def _day_ranges(broker, syms: list[str]) -> dict[str, tuple[float, float]]:
    """Today's high and low for many stocks in one request (Groww get_ohlc, up to 50 a call), so the next-in-line
    check costs 1 request every 5 minutes instead of one candle request per waiting stock (10 Dec 2026: the order
    service was refused by Groww's rate limit from 09:38). Empty if the broker has no such call or it fails: the
    caller falls back to candles."""
    fn = getattr(broker, "day_ranges", None)
    if not syms or fn is None:
        return {}
    try:
        return fn(syms) or {}
    except Exception:                                                  # noqa: BLE001
        log.warning("day high/low request failed: candles instead", exc_info=True)
        return {}


def _broken_day(b: dict, high: float, low: float, cur: str) -> str | None:
    """_broken from the day's high and low. The range's own candles never reach an entry (0.05 beyond the range), so
    a day high at or above the buy entry means the price left the range after 09:30; same for the low."""
    hi, lo = b["sides"]["LONG"]["entry"], b["sides"]["SHORT"]["entry"]
    up, dn = high >= hi, low <= lo
    if up or dn:
        return f"broke {'both ways' if up and dn else 'above' if up else 'below'} the range by {cur}"
    return None


def _broken(b: dict, bars: list[dict], px, or_end: str = "09:30") -> str | None:
    """Has the price left the range (either entry) since the range ended? The reason if so."""
    hi, lo = b["sides"]["LONG"]["entry"], b["sides"]["SHORT"]["entry"]
    for x in bars:
        if x["t"] < or_end:
            continue
        up, dn = x["h"] >= hi, x["l"] <= lo
        if up or dn:
            return f"broke {'both ways' if up and dn else 'above' if up else 'below'} the range at {x['t']}"
    if px is not None and (px >= hi or px <= lo):
        return f"{'above' if px >= hi else 'below'} the range now"
    return None


def refill_slot(rec: dict, broker, now: datetime, cutoff: time) -> bool:
    """Opt-in: give a freed slot (trade closed, or entry ended unfilled) to the top next-in-line stock whose range is
    still untouched, before the last entry time and at most the day's cap. One a check. True if a stock was added."""
    from .intraday5 import SLOTS
    rf = rec.get("refill") or {}
    if (not rf.get("on") or rec.get("mode") != "shadow" or not rec.get("pool_at")    # shadow, from a re-ranked list
            or rf.get("used", 0) >= rf.get("max", 0) or rec.get("halted") is not None
            or now.time() >= cutoff or not rec.get("pool")):
        return False
    picks = rec["picks"]
    if sum(p["state"] in ("waiting", "pending", "open") for p in picks) >= int(rec["caps"].get("slots") or SLOTS):
        return False
    freed = [p for p in picks if p["state"] in ("closed", "done") and not p.get("freed")]
    if not freed:
        return False
    mpd = rec["caps"].get("max_per_day")
    if mpd is not None and sum(p["state"] != "skipped" for p in picks) >= mpd:
        return False
    _, mis = funds(broker)
    waiting = [b for b in rec["pool"] if b["state"] == "waiting"]
    # the whole F&O list can be waiting: one batch request for every stock's day high / low (50 a call) rules out the
    # broken ranges; per-stock candles only if that request isn't available. A moving range (_window) is checked on
    # its own candles since the window and the price now, one stock at a time from the top
    days = _day_ranges(broker, [b["sym"] for b in waiting if not b.get("win_end")])
    cur = _bar_of(now.strftime("%H:%M"))
    for b in waiting:
        got = days.get(b["sym"])
        why = (_broken(b, broker.bars(b["sym"], now), (broker.ltp([b["sym"]]) or {}).get(b["sym"]), b["win_end"])
               if b.get("win_end") else _broken_day(b, *got, cur) if got else
               _broken(b, broker.bars(b["sym"], now), (broker.ltp([b["sym"]]) or {}).get(b["sym"]), rec.get("or_end", "09:30")))
        if why and b.get("win"):
            why = f"{why} (its range {b['win']})"
        if why:
            b["state"], b["why"] = "out", why
            continue
        sd = {k: dict(v) for k, v in b["sides"].items()}
        for side in ("LONG", "SHORT"):
            q, cut = size(sd[side]["entry"], sd[side]["stop"], float(rec["purse"]), mis, rec["caps"])
            sd[side].update(qty=q, cut=cut)
        if b.get("only"):
            other = "SHORT" if b["only"] == "LONG" else "LONG"
            sd[other].update(qty=0, cut=f"against the {b['or_color']} range (colour rule)")
        if max(sd["LONG"]["qty"], sd["SHORT"]["qty"]) < 1:
            b["state"], b["why"] = "out", "0 shares after sizing"
            continue
        gone = freed[0]
        gone["freed"] = True
        b["state"], b["why"] = "promoted", f"took {gone['sym']}'s slot at {now.strftime('%H:%M')}"
        picks.append({"sym": b["sym"], "rvol": b["rvol"], "or_high": b.get("or_high"), "or_low": b.get("or_low"),
                      "or_color": b.get("or_color"), "only": b.get("only"), "sides": sd, "skip": None, "state": "waiting",
                      "orders": {}, "lock_r": None, "refill": True, "rank": b["rank"],
                      **({"win": b["win"]} if b.get("win") else {}),
                      "status": f"refill: {gone['sym']}'s slot"})
        rf["used"] = rf.get("used", 0) + 1
        _event(rec, now, b["sym"], f"refill {rf['used']}/{rf['max']}: takes {gone['sym']}'s slot "
                                   f"({gone.get('why') or gone.get('status') or gone['state']}); rank {b['rank']}, RVOL to now {b['rvol']}"
                                   + (f", range {b['win']}" if b.get("win") else ""))
        _set_bench(rec)
        return True
    _set_bench(rec)
    return False


def _event(rec: dict, now: datetime, sym: str, what: str, sent: str = "", reply=None) -> None:
    rec["events"].append({"at": now.strftime("%H:%M:%S"), "sym": sym, "event": what, "sent": sent,
                          "reply": reply if reply is None or isinstance(reply, (str, int, float)) else json.loads(json.dumps(reply, default=str))})


def _lock_level(bars: list[dict], side: str, entry: float, risk: float, in_at: str, lock) -> float | None:
    """The lock level in R reached so far (2R, then each 0.5R), from candles after the entry (book: intraday5).
    lock = (start, step, breakeven): with a third value, 0 (the stop to the entry) once that many R is reached."""
    if not lock or risk <= 0:
        return None
    start, step = lock[:2]
    be = lock[2] if len(lock) > 2 else None
    best = None
    for b in bars:
        if b["t"] < in_at:
            continue
        g = ((b["h"] - entry) if side == "LONG" else (entry - b["l"])) / risk
        best = g if best is None else max(best, g)
    if best is not None and be is not None and be <= best < start:
        return 0.0
    if best is None or best < start:
        return None
    return start + int((best - start) / step + 1e-9) * step


# ------------------------------------------------------------------------------------------------------ a broker
def _rate_limited(exc: Exception) -> bool:
    s = f"{type(exc).__name__} {exc}".lower()
    return "rate limit" in s or "ratelimit" in s or "too many requests" in s or " 429" in s


CANDLE_GAP = 0.35            # s between candle requests (user, 16 Dec 2026): 15 Dec saw 129 rate-limit waits, ~7 requests
_PACE = {"t": 0.0}           # a check sent back to back tripping Groww's per-second limit; spaced, a check never bursts
_PACE_LOCK = threading.Lock()


def _pace(gap: float = CANDLE_GAP) -> None:
    """Wait until `gap` seconds have passed since the last candle request (any thread of this process)."""
    with _PACE_LOCK:
        wait = _PACE["t"] + gap - _time.monotonic()
        if wait > 0:
            _time.sleep(wait)
        _PACE["t"] = _time.monotonic()


_SWAP: dict[int, tuple] = {}   # id(a Groww client whose token was rejected) → (that client, the one logged in after it)


def _client_of(fn, args):
    """The Groww client a call goes through: the object of a bound method (g.get_ltp) or the first argument
    (candles(g, ...))."""
    own = getattr(fn, "__self__", None)
    return own if own is not None else (args[0] if args else None)


def _rebind(fn, args):
    """The same call on the newest client, when the one it names was replaced after a rejected token."""
    own = getattr(fn, "__self__", None)
    if own is not None and id(own) in _SWAP:
        while id(own) in _SWAP:
            own = _SWAP[id(own)][1]
        fn = getattr(own, fn.__name__)
    elif args and id(args[0]) in _SWAP:
        g = args[0]
        while id(g) in _SWAP:
            g = _SWAP[id(g)][1]
        args = (g, *args[1:])
    return fn, args


def _retry(fn, *args, tries: int = 5, **kw):
    """A Groww call that waits and tries again when Groww says its rate limit is reached (2, 4, 8, 16 s), instead of
    failing the whole check. Only that error is retried: a refused or timed-out order is never sent twice, and a rate-
    limited request was not accepted by Groww. The 09:30 cloud job uses the same key, so 09:31 is Groww's busiest minute.

    A rejected token (user, 17 Dec 2026: the publisher's morning login made the order server's token invalid at 09:16,
    and every one of the 1-minute range's ~200 requests failed) logs in again once and sends the call again: a request
    refused for its token was not accepted either. Later calls naming the old client go to the new one."""
    from .data.groww import is_auth_error
    relogged = False
    for i in range(tries):
        fn, args = _rebind(fn, args)
        try:
            return fn(*args, **kw)
        except Exception as exc:                                           # noqa: BLE001
            if not relogged and is_auth_error(exc):
                relogged = True
                from .scanner import _groww
                old, new = _client_of(fn, args), _groww(relogin=True)
                if old is not None and new is not None and new is not old:
                    _SWAP[id(old)] = (old, new)                        # kept: its id is never reused while mapped
                    log.info("Groww token rejected: logged in again, call sent again")
                    continue
                raise
            if i == tries - 1 or not _rate_limited(exc):
                raise
            log.info("Groww rate limit: waiting %ss", 2 ** (i + 1))
            _time.sleep(2 ** (i + 1))


def _high_low(v) -> tuple[float, float] | None:
    """(high, low) from one get_ohlc entry: a dict, or the text form "{open: 1, high: 2, low: 0.5, close: 1}"."""
    import re
    if isinstance(v, str):
        v = {k: x for k, x in re.findall(r"(high|low)\W*\s*([0-9.]+)", v)}
    if not isinstance(v, dict):
        return None
    try:
        h, lo = float(v["high"]), float(v["low"])
    except (KeyError, TypeError, ValueError):
        return None
    return (h, lo) if h > 0 and lo > 0 else None


class GrowwBroker:
    """The owner's Groww account through the SDK (NSE cash, intraday). Only the live mode uses its order methods.
    Every call goes through _retry (rate limits)."""

    def __init__(self, g):
        self.g = g
        self._bars: dict[str, list[dict]] = {}   # one candle request per stock per check: a broker lives one check
        self._ltp: dict[str, float] = {}          # the same for prices and funds: the extra shadow strategies share them
        self._funds: tuple | None = None

    def funds(self) -> tuple[float, float | None]:
        if self._funds is None:
            self._funds = self._fetch_funds()
        return self._funds

    def _fetch_funds(self) -> tuple[float, float | None]:
        r = _retry(self.g.get_available_margin_details, timeout=20) or {}
        eq = r.get("equity_margin_details") or {}
        return float(r.get("clear_cash") or 0), (float(eq["mis_balance_available"]) if eq.get("mis_balance_available") is not None else None)

    def _otype(self, kind: str):
        g = self.g
        return {"MKT": g.ORDER_TYPE_MARKET, "LMT": g.ORDER_TYPE_LIMIT, "SL": g.ORDER_TYPE_STOP_LOSS,
                "SLM": g.ORDER_TYPE_STOP_LOSS_MARKET}[kind]

    def place(self, sym: str, side: str, qty: int, kind: str, trigger=None, price=None, ref=None) -> tuple[str, dict]:
        g = self.g
        r = _retry(g.place_order, validity=g.VALIDITY_DAY, exchange=g.EXCHANGE_NSE, segment=g.SEGMENT_CASH, product=g.PRODUCT_MIS,
                          order_type=self._otype(kind),
                          transaction_type=g.TRANSACTION_TYPE_BUY if side == "BUY" else g.TRANSACTION_TYPE_SELL,
                          quantity=qty, trading_symbol=sym, order_reference_id=ref, price=price or 0.0,
                          trigger_price=trigger, timeout=20)
        return str(r.get("groww_order_id")), r

    def status(self, oid: str) -> dict:
        g = self.g
        r = _retry(g.get_order_status, segment=g.SEGMENT_CASH, groww_order_id=oid, timeout=15) or {}
        filled = int(float(r.get("filled_quantity") or 0))
        avg = None
        if filled:
            try:
                d = _retry(g.get_order_detail, segment=g.SEGMENT_CASH, groww_order_id=oid, timeout=15) or {}
                avg = float(d.get("average_fill_price") or 0) or None
            except Exception:                                              # noqa: BLE001
                pass
        return {"state": str(r.get("order_status") or "").upper(), "filled": filled, "avg": avg, "raw": r}

    def modify(self, oid: str, kind: str, qty: int, trigger=None, price=None) -> dict:
        g = self.g
        return _retry(g.modify_order, order_type=self._otype(kind), segment=g.SEGMENT_CASH, groww_order_id=oid, quantity=qty,
                              price=price, trigger_price=trigger, timeout=15)

    def cancel(self, oid: str) -> dict:
        return _retry(self.g.cancel_order, groww_order_id=oid, segment=self.g.SEGMENT_CASH, timeout=15)

    # OCO smart orders (one cancels the other), for the owner's trades from the RSI 60 board (manual_trades.py):
    # a target leg (limit at the target) and a stop leg (stop-market at the SL) on a held MIS position
    def _legs(self, target: float, sl: float) -> dict:
        g = self.g
        return {"target": {"trigger_price": f"{target:.2f}", "order_type": g.ORDER_TYPE_LIMIT, "price": f"{target:.2f}"},
                "stop_loss": {"trigger_price": f"{sl:.2f}", "order_type": g.ORDER_TYPE_STOP_LOSS_MARKET}}

    def oco_create(self, sym: str, qty: int, target: float, sl: float) -> tuple[str, dict]:
        g = self.g
        r = _retry(g.create_smart_order, smart_order_type=g.SMART_ORDER_TYPE_OCO, segment=g.SEGMENT_CASH,
                   trading_symbol=sym, quantity=qty, product_type=g.PRODUCT_MIS, exchange=g.EXCHANGE_NSE,
                   duration=g.VALIDITY_DAY, net_position_quantity=qty, transaction_type=g.TRANSACTION_TYPE_SELL,
                   timeout=20, **self._legs(target, sl)) or {}
        return str(r.get("smart_order_id") or ""), r

    def oco_status(self, sid: str) -> dict:
        g = self.g
        r = _retry(g.get_smart_order, segment=g.SEGMENT_CASH, smart_order_type=g.SMART_ORDER_TYPE_OCO,
                   smart_order_id=sid, timeout=15) or {}
        return {"state": str(r.get("status") or "").upper(), "raw": r}

    def oco_modify(self, sid: str, qty: int, target: float, sl: float) -> dict:
        g = self.g
        return _retry(g.modify_smart_order, smart_order_id=sid, smart_order_type=g.SMART_ORDER_TYPE_OCO,
                      segment=g.SEGMENT_CASH, quantity=qty, timeout=15, **self._legs(target, sl))

    def oco_cancel(self, sid: str) -> dict:
        g = self.g
        return _retry(g.cancel_smart_order, segment=g.SEGMENT_CASH, smart_order_type=g.SMART_ORDER_TYPE_OCO,
                      smart_order_id=sid, timeout=15)

    def margin(self, sym: str, qty: int, price: float) -> float:
        """₹ Groww would block for an intraday (MIS) buy of ``qty`` at ``price``, charges included (its calculator)."""
        g = self.g
        o = {"trading_symbol": sym, "transaction_type": g.TRANSACTION_TYPE_BUY, "quantity": qty, "price": price,
             "order_type": g.ORDER_TYPE_LIMIT, "product": g.PRODUCT_MIS, "exchange": g.EXCHANGE_NSE}
        r = _retry(g.get_order_margin_details, segment=g.SEGMENT_CASH, orders=[o], timeout=15) or {}
        return float(r.get("total_requirement") or r.get("cash_mis_margin_required") or 0)

    def held(self, sym: str) -> int:
        """Shares of ``sym`` held intraday now (all exchanges): checked before any market sell, so a sale never opens a
        short."""
        r = _retry(self.g.get_position_for_trading_symbol, trading_symbol=sym, segment=self.g.SEGMENT_CASH, timeout=15) or {}
        rows = r.get("positions") if isinstance(r.get("positions"), list) else ([r] if r.get("trading_symbol") else [])
        return sum(int(x.get("quantity") or 0) for x in rows if str(x.get("product") or "MIS").upper() == "MIS")

    def ltp(self, syms: list[str]) -> dict[str, float]:
        miss = [s for s in dict.fromkeys(syms) if s not in self._ltp]
        if miss:
            self._ltp.update(self._fetch_ltp(miss))
        return {s: self._ltp[s] for s in syms if s in self._ltp}

    def _fetch_ltp(self, syms: list[str]) -> dict[str, float]:
        if not syms:
            return {}
        r = _retry(self.g.get_ltp, tuple(f"NSE_{s}" for s in syms), segment=self.g.SEGMENT_CASH, timeout=15) or {}
        return {s: float(r[f"NSE_{s}"]) for s in syms if r.get(f"NSE_{s}")}

    def day_ranges(self, syms: list[str]) -> dict[str, tuple[float, float]]:
        """{sym: (today's high, today's low)}, 50 stocks a request."""
        out: dict[str, tuple[float, float]] = {}
        for i in range(0, len(syms), 50):
            part = syms[i:i + 50]
            r = _retry(self.g.get_ohlc, tuple(f"NSE_{s}" for s in part), segment=self.g.SEGMENT_CASH, timeout=15) or {}
            for s in part:
                hl = _high_low(r.get(f"NSE_{s}"))
                if hl:
                    out[s] = hl
        return out

    def bars1(self, sym: str, now: datetime) -> list[dict]:
        """Today's 1-minute candles to now (the 1-minute range strategy's shadow fills), once per check."""
        key = ("1m", sym)
        if key not in self._bars:
            self._bars[key] = self._fetch_bars(sym, now, minutes=1)
        return self._bars[key]

    def bars(self, sym: str, now: datetime) -> list[dict]:
        """Today's 5-minute candles to now. Asked once per check: the entry, stop and lock checks of the same stock
        reuse them (they were up to three requests a stock every 20 s)."""
        if sym not in self._bars:
            self._bars[sym] = self._fetch_bars(sym, now)
        return self._bars[sym]

    def _fetch_bars(self, sym: str, now: datetime, minutes: int = 5) -> list[dict]:
        from .data.groww import candles
        _pace()
        df = _retry(candles, self.g, f"NSE-{sym}", f"{now.date()} 09:15:00", now.strftime("%Y-%m-%d %H:%M:%S"),
                    segment=self.g.SEGMENT_CASH, interval=self.g.CANDLE_INTERVAL_MIN_1 if minutes == 1 else None)
        if df is None or not len(df):
            return []
        if getattr(df.index, "tz", None) is not None:
            df = df.tz_convert("Asia/Kolkata").tz_localize(None)
        return [{"t": t.strftime("%H:%M"), "o": float(r.open), "h": float(r.high), "l": float(r.low), "c": float(r.close)}
                for t, r in df.iterrows()]


def universe_fno() -> list[str]:
    from .scanner import universe
    return universe("fno")


def _mins(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[3:5])


class MinuteBars:
    """A broker whose candles are 1-minute ones (bars1); everything else is the broker's own."""

    def __init__(self, broker):
        self._b = broker

    def __getattr__(self, name):
        return getattr(self._b, name)

    def bars(self, sym: str, now: datetime) -> list[dict]:
        fn = getattr(self._b, "bars1", None)
        return fn(sym, now) if fn else self._b.bars(sym, now)


def _bar_of(hhmm: str) -> str:
    """The 5-minute candle a time falls in ("10:07" → "10:05")."""
    return f"{hhmm[:3]}{int(hhmm[3:]) // 5 * 5:02d}"


def _shadow_cross(px, bars: list[dict], since: str, level: float, up: bool, limit: float | None = None) -> float | None:
    """Shadow's stand-in for a resting stop order at `level` placed at `since` (HH:MM): the fill price if the market
    has crossed it, else None. Like Groww's order it sees every move, not only the price at each check: any 5-minute
    candle that started after the one it was placed in counts, and a candle that opens beyond the level fills at its
    open (a gap). With `limit` (a stop-limit entry) a gap beyond the limit does not fill, as at Groww."""
    one_min = len(bars) > 1 and _mins(bars[1]["t"]) - _mins(bars[0]["t"]) == 1
    start = since[:5] if one_min else _bar_of(since)                   # 1-minute candles: the minute it was placed in
    for b in bars:
        if b["t"] <= start:
            continue
        if (b["o"] >= level) if up else (b["o"] <= level):
            fill = b["o"]
        elif (b["h"] >= level) if up else (b["l"] <= level):
            fill = level
        else:
            continue
        if limit is not None and ((fill > limit) if up else (fill < limit)):
            continue
        return fill
    if px is not None and ((px >= level) if up else (px <= level)):  # crossed inside the candle it was placed in
        if limit is not None and ((px > limit) if up else (px < limit)):
            return None                                                # past the limit: the order would still wait
        return level                                                   # a resting stop fills as the level is crossed
    return None


def _against(p: dict, px: float) -> bool:
    """The colour rule: the price is past the entry of the side the colour rules out."""
    other = "SHORT" if p["only"] == "LONG" else "LONG"
    lvl = p["sides"][other]["entry"]
    return px >= lvl if other == "LONG" else px <= lvl


def _against_note(p: dict) -> str:
    way = "up" if p["only"] == "SHORT" else "down"
    return f"broke {way} first, against the {p.get('or_color')} range: skipped for the day (colour rule)"


DONE = {"EXECUTED", "COMPLETED", "COMPLETE", "FILLED"}
DEAD = {"CANCELLED", "REJECTED", "FAILED", "EXPIRED"}


def _ref(rec: dict, sym: str, what: str) -> str:
    """A Groww order reference: 'FL' + MMDD + symbol + a counter, letters and digits only, ≤ 20 characters."""
    n = len(rec["events"]) + 1
    base = "".join(ch for ch in sym if ch.isalnum())[:8]
    return f"FL{rec['day'][5:7]}{rec['day'][8:10]}{base}{what[:1].upper()}{n:03d}"[:20]


def _close_entry(rec: dict, p: dict, broker, now: datetime, px, wind_down: bool, loss_hit: bool, cutoff: time) -> None:
    """Close-entry mode (shadow): the first finished 5-minute candle from 09:30 that CLOSES beyond either entry level
    picks the side (the colour rule may then skip it); the trade enters at the next candle's open (the price now if
    that candle isn't in yet), stop at the range's other side as planned, risk and size from the entry. No entry from
    a close at or after the last entry time; none if the stop was touched before the close confirmed."""
    sym, o = p["sym"], p["orders"]
    t = now.time()
    if p["state"] == "waiting":
        if wind_down or loss_hit or t >= cutoff:
            p["state"], p["status"] = "done", _ended(False, wind_down, loss_hit, cutoff)
            _event(rec, now, sym, p["status"])
            return
        o["entry_at"] = now.strftime("%H:%M")
        p["state"], p["status"] = "pending", "waiting for a 5-minute close beyond the range"
        lo, hi = p["sides"]["SHORT"]["entry"], p["sides"]["LONG"]["entry"]
        _event(rec, now, sym, f"would watch for a 5-minute close above ₹{hi:,.2f} or below ₹{lo:,.2f}")
        return
    end = (datetime.combine(now.date(), t) - timedelta(minutes=5)).strftime("%H:%M")      # candles finished by now
    last = _bar_of(end)                                                # the newest finished candle
    if o.get("seen") == last and not (wind_down or loss_hit or t >= cutoff):
        return                                                         # no new candle since the last look: no request
    bars = broker.bars(sym, now)
    done = [b for b in bars if rec.get("or_end", "09:30") <= b["t"] <= end]
    have_last = any(b["t"] == last for b in done)                      # Groww may not have the candle yet
    hit = None
    for j, b in enumerate(done):
        up, dn = b["c"] >= p["sides"]["LONG"]["entry"], b["c"] <= p["sides"]["SHORT"]["entry"]
        if up or dn:
            hit = (j, "LONG" if up else "SHORT", b)
            break
    if hit is None:
        if wind_down or loss_hit or t >= cutoff:
            p["state"], p["status"] = "done", _ended(True, wind_down, loss_hit, cutoff)
            _event(rec, now, sym, p["status"])
        elif have_last:
            o["seen"] = last                                           # nothing in it: wait for the next candle
        return
    j, side, b = hit
    if b["t"] >= cutoff.strftime("%H:%M") or wind_down or loss_hit:
        p["state"], p["status"] = "done", _ended(True, wind_down, loss_hit, cutoff)
        _event(rec, now, sym, p["status"])
        return
    if p.get("only") and side != p["only"]:
        p["state"], p["status"] = "done", (f"closed {'above' if side == 'LONG' else 'below'} the range first at {b['t']}, "
                                           f"against the {p.get('or_color')} range: skipped for the day (colour rule)")
        _event(rec, now, sym, p["status"])
        return
    sg = 1 if side == "LONG" else -1
    stop = p["sides"][side]["stop"]
    if any((x["l"] <= stop) if side == "LONG" else (x["h"] >= stop) for x in done[:j + 1]):
        p["state"], p["status"] = "done", f"the stop ₹{stop:,.2f} was touched before the close at {b['t']} confirmed"
        _event(rec, now, sym, p["status"])
        return
    nxt = next((x for x in bars if x["t"] > b["t"]), None)
    fill = nxt["o"] if nxt is not None else px
    if fill is None:
        return                                                         # no price yet: the next check
    if sg * (fill - stop) <= 0:
        p["state"], p["status"] = "done", f"opened at ₹{fill:,.2f}, through the stop ₹{stop:,.2f}: no trade"
        _event(rec, now, sym, p["status"])
        return
    _, mis = funds(broker)
    qty, cut = size(fill, stop, float(rec["purse"]), mis, rec["caps"])
    if qty < 1:
        p["state"], p["status"] = "done", f"0 shares from ₹{fill:,.2f} ({cut or 'the risk'})"
        _event(rec, now, sym, p["status"])
        return
    in_at = nxt["t"] if nxt is not None else now.strftime("%H:%M")
    p.update(side=side, fill=round(float(fill), 2), in_at=in_at, qty=qty, entry=round(float(fill), 2), stop=stop,
             cur_stop=stop, state="open", close_at=b["t"], past_r=round(sg * (fill - p["sides"][side]["entry"])
                                                                         / abs(fill - stop), 2))
    o["stop"], o["stop_at"] = "shadow", now.strftime("%H:%M")
    _event(rec, now, sym, f"would be in {side.lower()} at ₹{fill:,.2f} (the {b['t']} candle closed at ₹{b['c']:,.2f}; "
                          f"{p['past_r']:g}R past the trigger)", f"would place {'SELL' if side == 'LONG' else 'BUY'} {qty} "
                                                                  f"{sym} stop-loss at ₹{stop:,.2f}")


# ------------------------------------------------------------------------------------------------------ the day
def step(rec: dict, broker, now: datetime, live: bool, wind_down: bool = False, lock=None, cutoff: time = ENTRY_CUTOFF) -> dict:
    """One pass over the day's picks: place / check / move / close orders (live) or the same decisions logged (shadow).
    wind_down: switched off during the day: cancel waiting entries, keep closing open trades."""
    from .intraday5 import _money
    t = now.time()
    syms = [p["sym"] for p in rec["picks"] if p["state"] in ("waiting", "pending", "open")]
    bench = [b["sym"] for b in rec.get("bench") or []] if t < SQUARE_OFF else []
    prices = broker.ltp(list(dict.fromkeys(syms + bench))) if syms or bench else {}
    for b in rec.get("bench") or []:
        if b["sym"] in prices:
            b["now"] = prices[b["sym"]]
    loss_hit = rec.get("halted") is not None
    open_pnl = 0.0

    for p in rec["picks"]:
        if p["state"] in ("skipped", "closed", "done"):
            continue
        sym, px = p["sym"], prices.get(p["sym"])
        o = p["orders"]

        # ---- close entry (orb2c, shadow): no resting order; enter after a 5-minute close beyond the range
        if rec.get("entry") == "close" and p["state"] in ("waiting", "pending"):
            _close_entry(rec, p, broker, now, px, wind_down, loss_hit, cutoff)
            continue

        # ---- waiting: place both stop-entries (live) / start watching (shadow), unless late or already broken
        if p["state"] == "waiting":
            if wind_down or loss_hit or t >= cutoff:
                p["state"], p["status"] = "done", _ended(False, wind_down, loss_hit, cutoff)
                _event(rec, now, sym, p["status"])
                continue
            if p.get("only") and px is not None and _against(p, px):
                p["state"], p["status"] = "done", _against_note(p)
                _event(rec, now, sym, p["status"])
                continue
            placed, rearm = [], []
            for side, bs in (("LONG", "BUY"), ("SHORT", "SELL")):
                s = p["sides"][side]
                if s["qty"] < 1:
                    continue
                back = "below" if side == "LONG" else "above"
                if px is not None and ((px >= s["entry"]) if side == "LONG" else (px <= s["entry"])):
                    if not s.get("rearm"):                                 # re-entry (12 Dec 2026): wait, don't chase
                        s["rearm"] = True
                        _event(rec, now, sym, f"{side.lower()} side already past ₹{s['entry']:,.2f} at the plan: not "
                                              f"chased; the entry goes in once the price is back {back} it")
                    rearm.append(side)
                    continue
                if s.pop("rearm", None):
                    _event(rec, now, sym, f"back {back} ₹{s['entry']:,.2f}: re-entry order (a breakout from here is taken)")
                lim = round(s["entry"] * (1 + ENTRY_BUFFER) if side == "LONG" else s["entry"] * (1 - ENTRY_BUFFER), 1)
                desc = f"{bs} {s['qty']} {sym} stop-limit, trigger ₹{s['entry']:,.2f}, limit ₹{lim:,.2f} (entry)"
                if live:
                    try:
                        oid, reply = broker.place(sym, bs, s["qty"], "SL", trigger=s["entry"], price=lim, ref=_ref(rec, sym, "e"))
                        o[f"entry_{side}"] = oid
                        o["entry_at"] = now.strftime("%H:%M")
                        _event(rec, now, sym, "entry order placed", desc, reply)
                        placed.append(side)
                    except Exception as exc:                                   # noqa: BLE001
                        _event(rec, now, sym, "entry order REFUSED", desc, f"{type(exc).__name__}: {exc}")
                else:
                    o[f"entry_{side}"] = "shadow"
                    o["entry_at"] = now.strftime("%H:%M")
                    _event(rec, now, sym, "would place entry", desc)
                    placed.append(side)
            if placed:
                p["state"], p["status"] = "pending", "waiting for a breakout"
            elif rearm:
                sd = p["sides"][rearm[0]]
                p["status"] = (f"past ₹{sd['entry']:,.2f} at the plan: the {'buy' if rearm[0] == 'LONG' else 'sell'} goes in "
                               f"once the price is back {'below' if rearm[0] == 'LONG' else 'above'} it")   # still waiting
            else:
                p["state"], p["status"] = "done", "no side could be placed"
            continue

        # ---- pending: did a side fill? (live: order status; shadow: the price crossed the entry)
        if p["state"] == "pending":
            filled_side, fill = None, None
            bars = None                                                    # shadow: fetched once, if needed
            for side in ("LONG", "SHORT"):
                oid = o.get(f"entry_{side}")
                if not oid:
                    continue
                if live:
                    st = broker.status(oid)
                    if st["filled"] > 0:
                        filled_side, fill = side, st["avg"] or p["sides"][side]["entry"]
                        p["sides"][side]["qty"] = st["filled"]
                        break
                    if st["state"] in DEAD:
                        o[f"entry_{side}"] = None
                else:
                    lvl = p["sides"][side]["entry"]
                    lim = lvl * (1 + ENTRY_BUFFER) if side == "LONG" else lvl * (1 - ENTRY_BUFFER)
                    if bars is None:
                        bars = broker.bars(sym, now)
                    got = _shadow_cross(px, bars, o.get("entry_at") or rec.get("planned") or rec.get("or_end", "09:30"), lvl, side == "LONG", lim)
                    if got is not None:
                        filled_side, fill = side, got
                        break
            if filled_side is None and p.get("only"):
                other = "SHORT" if p["only"] == "LONG" else "LONG"
                if bars is None:
                    bars = broker.bars(sym, now)
                if _shadow_cross(px, bars, o.get("entry_at") or rec.get("planned_at", "09:31")[:5],
                                 p["sides"][other]["entry"], other == "LONG") is not None:
                    oid = o.get(f"entry_{p['only']}")
                    if oid and live:
                        try:
                            _event(rec, now, sym, "entry cancelled", f"cancel {oid}", broker.cancel(oid))
                        except Exception as exc:                               # noqa: BLE001
                            _event(rec, now, sym, "cancel REFUSED", f"cancel {oid}", str(exc))
                    elif oid:
                        _event(rec, now, sym, f"would cancel the {p['only'].lower()} entry")
                    o[f"entry_{p['only']}"] = None
                    p["state"], p["status"] = "done", _against_note(p)
                    _event(rec, now, sym, p["status"])
                    continue
            if filled_side is None:
                if wind_down or loss_hit or t >= cutoff:
                    for side in ("LONG", "SHORT"):
                        oid = o.get(f"entry_{side}")
                        if oid and live:
                            try:
                                _event(rec, now, sym, "entry cancelled", f"cancel {oid}", broker.cancel(oid))
                            except Exception as exc:                           # noqa: BLE001
                                _event(rec, now, sym, "cancel REFUSED", f"cancel {oid}", str(exc))
                    p["state"], p["status"] = "done", _ended(True, wind_down, loss_hit, cutoff)
                    _event(rec, now, sym, p["status"])
                elif not any(o.get(f"entry_{s}") for s in ("LONG", "SHORT")):
                    p["state"], p["status"] = "done", "both entries ended without a fill"
                continue
            other = "SHORT" if filled_side == "LONG" else "LONG"
            if o.get(f"entry_{other}"):
                if live:
                    try:
                        _event(rec, now, sym, f"{other.lower()} entry cancelled", f"cancel {o[f'entry_{other}']}",
                               broker.cancel(o[f"entry_{other}"]))
                    except Exception as exc:                                   # noqa: BLE001
                        _event(rec, now, sym, "cancel REFUSED", f"cancel {o[f'entry_{other}']}", str(exc))
                else:
                    _event(rec, now, sym, f"would cancel the {other.lower()} entry")
                o[f"entry_{other}"] = None
            s = p["sides"][filled_side]
            p.update(side=filled_side, fill=round(float(fill), 2), in_at=now.strftime("%H:%M"), qty=s["qty"],
                     entry=s["entry"], stop=s["stop"], cur_stop=s["stop"], state="open")
            out = "SELL" if filled_side == "LONG" else "BUY"
            desc = f"{out} {s['qty']} {sym} stop-loss at ₹{s['stop']:,.2f}"
            if live:
                try:
                    oid, reply = broker.place(sym, out, s["qty"], "SLM", trigger=s["stop"], ref=_ref(rec, sym, "s"))
                    p["stop_kind"] = "SLM"
                except Exception as exc:                                       # noqa: BLE001
                    _event(rec, now, sym, "stop-market refused, trying stop-limit", desc, str(exc))
                    lim = round(s["stop"] * (1 - STOP_BUFFER) if out == "SELL" else s["stop"] * (1 + STOP_BUFFER), 1)
                    oid, reply = broker.place(sym, out, s["qty"], "SL", trigger=s["stop"], price=lim, ref=_ref(rec, sym, "s"))
                    p["stop_kind"], p["stop_limit_buffer"] = "SL", STOP_BUFFER
                o["stop"] = oid
                _event(rec, now, sym, f"entered {filled_side.lower()} at ₹{fill:,.2f}; stop-loss placed", desc, reply)
            else:
                o["stop"], o["stop_at"] = "shadow", now.strftime("%H:%M")
                _event(rec, now, sym, f"would be in {filled_side.lower()} at ₹{fill:,.2f}", f"would place {desc}")
            continue

        # ---- open: stopped out? lock moves? square-off?
        if p["state"] == "open":
            side, entry, qty = p["side"], p["entry"], p["qty"]
            sg = 1 if side == "LONG" else -1
            out_side = "SELL" if side == "LONG" else "BUY"
            exit_px, why = None, None
            if live:
                st = broker.status(o["stop"])
                if st["filled"] >= qty or st["state"] in DONE:
                    exit_px, why = st["avg"] or p["cur_stop"], ("locked" if p.get("lock_r") is not None else "stopped")
            else:
                got = _shadow_cross(px, broker.bars(sym, now), o.get("stop_at") or p["in_at"], p["cur_stop"], side != "LONG")
                if got is not None:
                    exit_px, why = got, ("locked" if p.get("lock_r") is not None else "stopped")
            if exit_px is None and t >= SQUARE_OFF:
                if live:
                    try:
                        _event(rec, now, sym, "stop cancelled for the square-off", f"cancel {o['stop']}", broker.cancel(o["stop"]))
                        oid, reply = broker.place(sym, out_side, qty, "MKT", ref=_ref(rec, sym, "x"))
                        o["exit"] = oid
                        st = broker.status(oid)
                        exit_px = st["avg"] or px or entry
                        _event(rec, now, sym, "squared off at market", f"{out_side} {qty} {sym} market", reply)
                    except Exception as exc:                                   # noqa: BLE001
                        _event(rec, now, sym, "square-off FAILED: check Groww now", f"{out_side} {qty} {sym} market", str(exc))
                        continue
                else:
                    exit_px = px or entry
                    _event(rec, now, sym, "would square off at market", f"{out_side} {qty} {sym} market")
                why = "squared off 15:14"
            if exit_px is not None:
                fin, fout, gross, cost = _money(side, float(p["fill"]), float(exit_px), qty, rec["purse"] or 1)
                label = ("breakeven" if not p["lock_r"] else f"locked {p['lock_r']:g}R") if why == "locked" else why
                p.update(state="closed", exit=round(float(exit_px), 2), out_at=now.strftime("%H:%M"), why=label,
                         gross=round(gross, 2), charges=round(cost, 2), net=round(gross - cost, 2))
                _event(rec, now, sym, f"closed: {label}, net ₹{p['net']:,.2f}")
                continue
            # the lock: move the stop to 2R, then each further 0.5R reached
            if lock:
                risk = abs(entry - p["stop"])
                lvl = _lock_level(broker.bars(sym, now), side, entry, risk, p["in_at"], lock)
                if lvl is not None and (p.get("lock_r") is None or lvl > p["lock_r"]):
                    new = round(entry + sg * lvl * risk, 2) if lvl else round(p.get("fill") or entry, 2)   # 0: breakeven
                    if live:
                        try:
                            kind = p.get("stop_kind", "SLM")
                            lim = None if kind == "SLM" else round(new * (1 - STOP_BUFFER) if out_side == "SELL" else new * (1 + STOP_BUFFER), 1)
                            reply = broker.modify(o["stop"], kind, qty, trigger=new, price=lim)
                            _event(rec, now, sym, f"stop moved to {lvl:g}R" if lvl else "stop moved to the entry (breakeven)", f"stop → ₹{new:,.2f}", reply)
                        except Exception as exc:                               # noqa: BLE001
                            _event(rec, now, sym, "stop move REFUSED", f"stop → ₹{new:,.2f}", str(exc))
                            continue
                    else:
                        o["stop_at"] = now.strftime("%H:%M")
                        _event(rec, now, sym, f"would move the stop to {lvl:g}R" if lvl else "would move the stop to the entry (breakeven)", f"stop → ₹{new:,.2f}")
                    p.update(lock_r=lvl, cur_stop=new)
            if px is not None:
                open_pnl += sg * (px - p["fill"]) * qty
                p.update(now=round(px, 2), open_pnl=round(sg * (px - p["fill"]) * qty, 2),
                         status=f"in since {p['in_at']}, stop ₹{p['cur_stop']:,.2f}" + ((f" (locked {p['lock_r']:g}R)" if p["lock_r"] else " (breakeven)") if p.get("lock_r") is not None else ""))

    closed = sum(p.get("net", 0) for p in rec["picks"] if p["state"] == "closed")
    rec["net"] = round(closed, 2)
    day_pl = closed + open_pnl
    if rec.get("halted") is None and (rec["caps"].get("max_day_loss") or 0) > 0 and day_pl <= -rec["caps"]["max_day_loss"]:
        rec["halted"] = now.strftime("%H:%M")
        _event(rec, now, "—", f"daily loss limit reached (₹{day_pl:,.0f}): no new entries today")
    rec["updated"] = now.strftime("%H:%M:%S")
    save_day(rec)
    return rec


# ------------------------------------------------------------------------------------------------------ the loop
class Runner:
    """The order server's background loop: plans at 09:31, then steps every 20 s (live and shadow alike) to 15:20."""

    def __init__(self):
        self.market = None
        self.warmed: str | None = None           # the day the 20 past sessions were loaded before the open
        self.error: str | None = None
        self.last: str | None = None
        self.rescan: dict | None = None          # the latest shadow rescan by RVOL to now: day, bucket, picks
        self.rescan_tried: tuple | None = None   # (day, bucket) of the latest rescan started
        self.scans: dict[tuple, dict] = {}        # (day, payload) → the plan's scan, shared by strategies on one payload
        self._broker = None

    def tick(self) -> int:
        """One check: the main strategy (shadow or live), then each extra shadow strategy on the same broker (its
        candles, prices and funds fetched once). An extra's failure never touches the main one."""
        now = datetime.now(IST)
        st = load_state()
        today = now.date().isoformat()
        extras = also_keys(st)
        self._broker = None                                            # a fresh Groww client each check
        first = min([plan_time(st.get("strategy"))] + [plan_time(k) for k in extras])
        if (now.weekday() < 5 and time(9, 5) <= now.time() < first and st.get("mode") in ("shadow", "live")
                and st.get("strategy") in AUTOMATABLE and self.warmed != today):
            # before the open: load the 20 past sessions now, so the 09:31 scan only fetches today's candles
            from .scanner import resolve_source
            from .scanner_server import Market
            self.market = self.market or Market()
            self.market.get("fno", 20, source=resolve_source("auto"))
            if st.get("mode") == "shadow":
                self.market.get("fno", 20, source="yahoo")              # for next in line's 5-minute rescans
            if "orb2_1m" in extras + [st.get("strategy")]:
                try:                                                   # the 1-minute range's past sessions (once:
                    from . import first_minute                         # the morning scans keep them up to date)
                    first_minute.bootstrap(self.broker().g, universe_fno(), now.date())
                except Exception:                                      # noqa: BLE001
                    log.exception("first-minute history not fetched: the strategy skips stocks without it")
            self.warmed = today
            log.info("autotrade: past sessions loaded before the open")
            return LIVE_EVERY
        if now.weekday() >= 5 or not first <= now.time() <= STOP_AT:
            return SHADOW_EVERY
        wait = SHADOW_EVERY
        if now.time() >= plan_time(st.get("strategy")):
            wait = self._main(st, today, now)
        for key in extras:
            try:
                wait = min(wait, self._extra(key, st, today))
            except Exception:                                          # noqa: BLE001
                log.exception("autotrade: extra shadow strategy %s failed", key)
        self.last = now.strftime("%H:%M:%S")
        return wait

    def broker(self):
        """One broker per check, made when first needed (a Groww login)."""
        if self._broker is None:
            from .scanner import _groww
            self._broker = GrowwBroker(_groww())
        return self._broker

    def _scan(self, today: str, payload: dict) -> dict | None:
        """The plan's scan for a payload, once a day (strategies on the same payload share it); None while the range's
        last candle isn't in yet."""
        from .scanner_server import Market, run_scan
        key = (today, json.dumps(payload, sort_keys=True, default=str))
        if key in self.scans:
            return self.scans[key]
        self.market = self.market or Market()
        scan = run_scan(self.market, {**payload, "cached": False})
        if any(not p.get("or_done", True) for p in scan.get("picks") or []):
            return None
        self.scans = {k: v for k, v in self.scans.items() if k[0] == today}
        self.scans[key] = scan
        return scan

    def _first_minute(self, today: str, payload: dict) -> dict | None:
        """The 1-minute range's picks, once a day (aitrader/first_minute.py)."""
        key = (today, "first_minute")
        if key not in self.scans:
            from . import first_minute
            now = datetime.now(IST)
            try:
                scan = first_minute.scan(self.broker().g, payload)
            except Exception as exc:                                   # noqa: BLE001
                log.exception("first-minute scan failed")             # planned with no picks: never 130 requests
                scan = {"picks": [], "info": {"error": f"{type(exc).__name__}: {exc}"[:200]}}   # again every check
            if not scan["info"].get("fetched") and "error" not in scan["info"] and now.time() < time(9, 20):
                return None                                            # Groww hasn't the 09:15 minute yet: retry
            self.scans[key] = scan
        return self.scans[key]

    def _extra(self, key: str, st: dict, today: str) -> int:
        """An extra strategy in shadow: plan at its time, then the same step as the main one (no next in line or
        refill). Switched off (mode off): only what it has open or waiting is wound down."""
        from . import intraday5
        rec = load_day(today, key)
        wind_down = st.get("mode") not in ("shadow", "live")
        if rec is None:
            if wind_down or datetime.now(IST).time() < plan_time(key):
                return SHADOW_EVERY
            bk = book_of(key)
            if bk.get("scan") == "first_minute":
                scan = self._first_minute(today, bk["payload"])
            else:
                scan = self._scan(today, {**bk["payload"], "top": POOL})
            if scan is None:
                return LIVE_EVERY
            caps = {**caps_now(), "refill": None}
            rec = plan_day(key, scan, self.broker(), caps, datetime.now(IST), "shadow", extra=True)
        elif wind_down and not any(p["state"] in ("pending", "open") for p in rec["picks"]):
            return SHADOW_EVERY
        if apply_loss(rec, st.get("loss"), env_loss(), datetime.now(IST)):
            save_day(rec)
        book = book_of(key)
        le = intraday5.last_entry(book, today)
        cut = time.fromisoformat(le) if le else ENTRY_CUTOFF
        broker = MinuteBars(self.broker()) if book.get("bar_min") == 1 else self.broker()
        step(rec, broker, datetime.now(IST), False, wind_down, book.get("lock"), cut)
        return LIVE_EVERY

    def _main(self, st: dict, today: str, now: datetime) -> int:
        """The main strategy (shadow or live): as before 15 Dec 2026."""
        rec = load_day(today)
        mode = st.get("mode")
        wind_down = mode == "off"
        if wind_down and not (rec and any(p["state"] in ("pending", "open") for p in rec["picks"])):
            return SHADOW_EVERY                                            # off, and nothing of today's left to close
        from . import intraday5
        broker = self.broker()
        if rec is None:
            if wind_down or st.get("strategy") not in AUTOMATABLE:
                return SHADOW_EVERY
            # 5 to trade + the rest for next in line; a plan that failed after the scan reuses it (no second scan)
            scan = self._scan(today, {**book_of(st["strategy"])["payload"], "top": POOL})
            if scan is None:
                return LIVE_EVERY                                          # the range's last candle isn't in yet: retry
            rec = plan_day(st["strategy"], scan, broker, caps_now(), datetime.now(IST), mode)
        live = rec["mode"] == "live"
        from .live_orders import settings
        if live and not settings()["enabled"]:
            wind_down = True                                                # real orders switched off mid-day
        ask = st.get("resume") or {}
        if (ask.get("day") == today and ask.get("at") != rec.get("resumed_at") and rec.get("mode") == "shadow"
                and rec.get("halted") is not None):
            rec["resumed_at"] = ask["at"]
            resume_day(rec, broker, datetime.now(IST))               # the owner lifted the reached limit (shadow)
            save_day(rec)
        if apply_loss(rec, st.get("loss"), env_loss(), datetime.now(IST)):
            save_day(rec)                                                  # the owner changed the limit on the page
        book = book_of(rec["strategy"])
        le = intraday5.last_entry(book, today)
        cut = time.fromisoformat(le) if le else ENTRY_CUTOFF
        if rec.get("refill", {}).get("on") and not (st.get("refill") or {}).get("on"):
            rec["refill"]["on"] = False                                # refill switched off on the page mid-day
            _event(rec, datetime.now(IST), "—", "refill switched off")
        if not wind_down and rec.get("mode") == "shadow":
            self._rerank(rec, today, cut)                              # shadow: next in line by RVOL to now
        if not wind_down:
            try:
                refresh_bench(rec, broker, datetime.now(IST), cut)     # saved by the step below
                refill_slot(rec, broker, datetime.now(IST), cut)       # opt-in; the step places its entries
            except Exception:                                          # noqa: BLE001
                log.exception("next-in-line refresh failed")          # never let it stop the trading step
        step(rec, broker, datetime.now(IST), live, wind_down, book.get("lock"), cut)
        return LIVE_EVERY                                                  # shadow at live's pace, so the two match

    def _rerank(self, rec: dict, today: str, cut: time) -> None:
        """Shadow: take in the latest rescan, and start the next one in the background ≥ 30 s after each 5-minute
        close (so the candle is in at Yahoo) from 09:35 until the last entry time. The trading step never waits on it."""
        got = self.rescan
        if got and got["day"] == today and got["bucket"] != rec.get("pool_at"):
            try:
                rerank_pool(rec, got["picks"], got["bucket"], got.get("as_of"))
            except Exception:                                          # noqa: BLE001
                log.exception("next-in-line re-rank failed")
        now = datetime.now(IST)
        bucket = _bar_of(now.strftime("%H:%M"))
        if (now.time() >= cut or bucket < "09:35" or self.rescan_tried == (today, bucket)
                or (now.minute % 5) * 60 + now.second < 30):
            return
        self.rescan_tried = (today, bucket)
        threading.Thread(target=self._rescan_now, args=(rec["strategy"], today, bucket), daemon=True,
                         name="autotrade-rescan").start()

    def _rescan_now(self, strategy: str, today: str, bucket: str) -> None:
        try:
            from . import intraday5
            from .scanner_server import Market, run_scan
            self.market = self.market or Market()
            scan = run_scan(self.market, {**book_of(strategy)["payload"], "rvol_window": "now",
                                          "min_rvol": RERANK_RVOL, "top": RESCAN_TOP, "source": "yahoo", "cached": False})
            self.rescan = {"day": today, "bucket": bucket, "picks": scan.get("picks") or [],
                           "as_of": (scan.get("info") or {}).get("as_of")}
        except Exception:                                              # noqa: BLE001
            log.exception("next-in-line rescan failed")

    def loop(self) -> None:
        while True:
            wait = SHADOW_EVERY
            try:
                wait = self.tick()
                self.error = None
            except Exception as exc:                                       # noqa: BLE001
                log.exception("autotrade tick failed")
                self.error = f"{type(exc).__name__}: {exc}"
                wait = LIVE_EVERY
            _time.sleep(wait)

    def start(self) -> None:
        threading.Thread(target=self.loop, daemon=True, name="autotrade").start()


def view(runner: Runner | None = None) -> dict:
    from .intraday5 import colour_on, last_entry
    now = datetime.now(IST)
    st = load_state()
    return {"ok": True, "state": st, "modes": list(MODES), "market_hours": in_market_hours(now),
            "strategies": [{"key": k, "label": v, "rule": book_of(k)["rule"], "colour": colour_on(book_of(k), now.date()),
                            "red_close": book_of(k).get("red_close"), "shadow_only": bool(book_of(k).get("shadow_only")),
                            "last_entry": last_entry(book_of(k), now.date()) or ENTRY_CUTOFF.strftime("%H:%M")}
                           for k, v in AUTOMATABLE.items()],
            "loss_default": {"pct": LOSS_PCT, "server_rs": env_loss() or None}, "refill_max": REFILL_MAX,
            "rerank_rvol": RERANK_RVOL, "slots": slots_now(st), "slots_default": SLOTS_DEFAULT, "slots_max": SLOTS_MAX,
            "today": load_day(now.date().isoformat()),
            "also": [{"key": k, "label": AUTOMATABLE[k], "today": load_day(now.date().isoformat(), k)} for k in also_keys(st)],
            "last_run": runner.last if runner else None,
            "error": runner.error if runner else None}
