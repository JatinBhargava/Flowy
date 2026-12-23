"""The Picks page's intraday paper portfolio: the 5 loudest ORB candidates a day on a ₹2 lakh purse. Paper only.

Rules (the scanner's Phase 1 candidate rules, the one intraday rule with a tested edge):
    which    F&O stocks with RVOL ≥ 5 and ATR 2.5–6 % at 09:30, the 5 with the highest RVOL, buys and sells mixed
    entry    the side broken first: buy 0.05 above the 15-minute range high / short 0.05 below its low
             (filled at the candle's open if it gaps past the level)
    exit     stop at the other side of the range (never more than 0.5 ATR away), target 2R, else squared off at 15:14 (the 15:10 candle's close, the last price before 15:15);
             stop first when one candle touches both
    size     1 % of the purse at risk a trade, position value ≤ purse × 5 (MIS margin) ÷ 5 slots
    costs    Groww intraday charges (₹20 or 0.05 % an order, STT 0.025 % on the sell, exchange, SEBI, stamp, GST)
             and 0.05 % slippage a fill — as runs/intraday5_backtest.py
The purse compounds: each day's sizing uses the purse after the day before. Trades are booked once a day after the
close, from the day's 5-minute candles; during the day the page shows the plans live without booking them.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

import numpy as np

from . import orb_steps as steps
from .config import IST
from .scan_backtest import Account, charges_groww

log = logging.getLogger(__name__)
CAPITAL, SLOTS, RISK_PCT, LEVERAGE, SLIP = 200_000.0, 5, 1.0, 5.0, 0.0005
OR_END = "09:30"


def payload(min_rvol: float, atr_min: float, atr_max: float) -> dict:
    # rvol_window "or" (user, 10 Dec 2026): RVOL from the opening range only, as the backtests and the 09:31 real-order
    # plan rank, so the 5 are fixed at 09:30. Ranking on today's volume so far let a stock that got loud after its
    # breakout (JSWENERGY, 10 Dec) into the paper book later in the day: look-ahead the real orders can't have
    return {"universe": "fno", "min_rvol": min_rvol, "atr_min": atr_min, "atr_max": atr_max, "top": SLOTS, "sides": "mixed",
            "capital": CAPITAL, "risk_pct": RISK_PCT, "rvol_window": "or"}


LATE = 5          # late movers shown a book: pass its rules on today's volume so far but not on the opening range's


# the books on the Picks page: same engine, different selection
BOOKS = {
    "orb5": {"label": "ORB · RVOL ≥ 5", "state": Path("runs/paper/intraday5.json"), "payload": payload(5, 2.5, 6),
             "rule": "the 5 F&O stocks with the highest RVOL that pass RVOL ≥ 5 and ATR 2.5–6%",
             "backtest": "5 a day on ₹2L, 2020–26: +₹2.90L net, worst fall −26%, 2022 lost ₹33k (3 a day: +₹3.18L)"},
    # exit (user, 9 Dec 2026): no selling at 2R; at 2R the stop moves to 2R, then up to each further 0.5R reached
    # range colour (user, 9 Dec 2026, from 10 Dec): only the side the 15-minute range's colour points to; a first break
    # the other way, or a flat range, skips the stock for the day (its slot stays empty). runs/orb2_filters.py: +0.087R
    # a trade vs +0.065R, ₹2L → ₹5.83L vs ₹4.10L, worst fall −17.7% vs −30.5%, 7/7 years up vs 4/7
    # strong red (user, 10 Dec 2026, from 11 Dec): a sell needs the red range to have closed in its lowest 30 %; one that
    # closed off its low (buyers already in by 09:30) is skipped. runs/orb2_short_study.py, orb2_short_rules.py: those
    # shorts made about 0R before charges; the book +0.104R a trade vs +0.093R, ₹2L → ₹6.79L vs ₹6.18L, worst fall
    # −12.5 % vs −15.8 %, 7/7 years up vs 6/7 (found by slicing the same data: expect less). Removed (user, 18 Dec
    # 2026, from 19 Dec): every red range's sell is taken again; the setting is kept as None so it can come back
    # colour rule off (user, 21 Dec 2026, from 22 Dec): the side broken first is traded whatever the range's colour, as
    # before 10 Dec; colour_until keeps it on the days booked with it. The backtest that brought it in had it better on
    # every count (+0.087R vs +0.065R a trade, worst fall −17.7 % vs −30.5 %, 7/7 years up vs 4/7)
    "orb2": {"label": "ORB · RVOL ≥ 2", "state": Path("runs/paper/intraday5_rvol2.json"), "payload": payload(2, 1.5, 6),
              # entries until 15:00 from 12 Dec 2026 (user, 11 Dec: a stock in the day's 5 that hasn't broken out by
              # 12:00 is still traded); through 11 Dec none from 12:00. Backtest (runs/orb2_validation.py): no
              # cut-off +0.048R net a trade, ₹2L → ₹6.48L, worst fall −15.2 % vs 12:00's +0.055R, ₹6.84L, −12.4 %
              # percent rule (user, 24 Dec 2026: "only update obr page and paper portfolio"): stop at the range candle's
              # other end, T1 = 1 %, T2 = 2 % ..., the stop two steps behind (orb_steps.py). Read by this paper book only:
              # autotrade.py runs this book's other settings (the lock below) and never looks at steps_from
              "steps_from": "2026-12-24",
              "lock": (2.0, 0.5), "colour": True, "colour_until": "2026-12-21", "red_close": None, "orders": True,   # strong red off (user, 18 Dec 2026); was 0.3
              "last_entry": "15:00", "last_entry_old": ("2026-12-11", "12:00"),
              "rule": "the 5 F&O stocks with the highest RVOL that pass RVOL ≥ 2 and ATR 1.5–6%; only the side the 15-minute "
                      "range's colour points to (buy after a green range, sell after a red one; a break the other way first "
                      "skips the stock, 10–21 Dec 2026; off from 22 Dec 2026: the side broken first); exit: no sale at 2R, the stop moves to 2R there and up to each "
                      "further 0.5R reached (9–23 Dec 2026); from 24 Dec 2026 the stop is the range candle's other end, T1 is 1% "
                      "from the breakout, T2 2% and so on, and from T2 the stop follows two steps behind; entries until 15:00 (from 12 Dec 2026; 11 Dec: none from "
                      "12:00); the strong-red rule (a sell only after a red range that closed in its lowest 30%, "
                      "11–18 Dec 2026) is off from 19 Dec 2026",
              "backtest": "5 a day on ₹2L, 2020–26 (runs/orb2_filters.py, orb2_cutoff_study.py, orb2_short_rules.py): with "
                          "all three rules +0.104R a trade, ₹2L → ₹6.79L, worst fall −12.5%, 7 of 7 years up; with the colour "
                          "rule and no entry from 12:00 +0.093R a trade, ₹2L → ₹6.18L, worst fall −15.8%, 6 of 7 years up (2022 flat); "
                          "colour rule only +0.087R, ₹5.83L, −17.7%, 7 of 7; neither +0.065R, ₹4.10L, −30.5%, 4 of 7"},
}
# experiments on the Lab page (aitrader/lab.py), kept apart from the Watchlist's books: same engine, own state
LAB_BOOKS = {
    # the same trades as orb5 with one change (user, 9 Dec 2026): once a trade is 1R in profit, its stop moves to the entry
    "orb5be": {"label": "ORB · RVOL ≥ 5 · breakeven at 1R", "state": Path("runs/paper/intraday5_be.json"),
               "payload": payload(5, 2.5, 6), "be_r": 1.0,
               "rule": "the same 5 stocks and trades as ORB · RVOL ≥ 5; once a trade is 1R in profit (at a 5-minute close) "
                       "its stop moves to the entry price",
               "backtest": "3,379 trades 2020–26 (runs/orb_partial_study.py): +0.092R a trade, ₹2L → ₹5.15L, worst fall −25%, "
                           "5 of 7 years up; the same trades with the live exit: +0.091R, ₹5.04L, −24%, 6 of 7"},
    # the same with the ORB · RVOL ≥ 2 trades (user, 9 Dec 2026): orb2's 5 stocks, stop to the entry at 1R
    "orb2be": {"label": "ORB · RVOL ≥ 2 · breakeven at 1R", "state": Path("runs/paper/intraday5_rvol2_be.json"),
               "payload": payload(2, 1.5, 6), "be_r": 1.0,
               # orb2's exit (lock at 2R, step 0.5R) plus the breakeven; "without breakeven" = orb2's exit, so the
               # effect column measures the breakeven alone (days before 9 Dec 2026 were booked with the 2R target)
               "lock": (2.0, 0.5), "base_lock": (2.0, 0.5), "last_entry": "15:00", "last_entry_old": ("2026-12-11", "12:00"),
               "rule": "the same 5 stocks and trades as ORB · RVOL ≥ 2; once a trade is 1R in profit (at a 5-minute close) "
                       "its stop moves to the entry price",
               "backtest": "not backtested with the breakeven. The RVOL ≥ 2 trades with the live exit, 5 a day on ₹2L, "
                           "2020–26: +₹1.63L net but ₹7.02L of charges (81% of the gross), worst fall −37%"},
}
# books with their own engine that share the order book (record_orders, orders, cloud.push_orders)
OTHER_BOOKS = {
    "orb2rot": {"label": "ORB · RVOL ≥ 2 · Rotation", "state": Path("runs/paper/rotate5.json"), "orders": True},   # aitrader/rotate5.py
    "gapsell": {"label": "Gap-up sell · weak close", "state": Path("runs/paper/gapsell5.json"), "orders": True},  # aitrader/gapsell5.py
}
PAYLOAD = BOOKS["orb5"]["payload"]
STATE = BOOKS["orb5"]["state"]          # kept for the tests and older callers


def last_entry(cfg: dict, day=None) -> str | None:
    """The book's last entry time (HH:MM) on ``day``: a changed cut-off applies from its date, so past days keep the
    one they were booked with (last_entry_old = (the last day of the old one, its time))."""
    old = cfg.get("last_entry_old")
    if old and day is not None and str(day)[:10] <= old[0]:
        return old[1]
    return cfg.get("last_entry")


def colour_on(cfg: dict, day=None) -> bool:
    """Whether the book's colour rule applies on ``day``: on, and ``day`` not after its colour_until (the last day it
    applied; None: no end). Without a day: today's setting."""
    if not cfg.get("colour"):
        return False
    until = cfg.get("colour_until")
    if until is None:
        return True
    from datetime import date as _date
    d = str(day)[:10] if day is not None else _date.today().isoformat()
    return d <= until


def steps_on(cfg: dict, day) -> bool:
    """Whether the book trades the percent rule (orb_steps) on ``day``."""
    return bool(cfg.get("steps_from")) and str(day or "")[:10] >= cfg["steps_from"]


def _step_levels(pick: dict) -> tuple[float, float] | None:
    hi, lo = pick.get("or_high"), pick.get("or_low")
    if hi is None or lo is None or not hi > lo or pick.get("side") not in ("LONG", "SHORT"):
        return None
    return steps.levels(float(hi), float(lo), pick["side"] == "LONG")


def step_trade(pick: dict, equity: float, last_entry: str | None = None) -> dict | None:
    """trade() on the percent rule: the same fills, size (1 % of the purse at the first stop) and costs."""
    got = _step_levels(pick)
    bars = [b for b in pick.get("candles") or [] if OR_END <= b["t"] <= "15:10"]
    atr = pick.get("atr_rs") or 0
    if not got or not bars or abs(got[0] - got[1]) <= 0.1 * atr:          # too narrow a range: no real stop, as scanner.plan
        return None
    (entry, stop), long = got, pick["side"] == "LONG"
    k = next((i for i, b in enumerate(bars) if ((b["h"] >= entry) if long else (b["l"] <= entry))), None)
    if k is None or (last_entry and bars[k]["t"] >= last_entry):
        return None
    fin0 = max(bars[k]["o"], entry) if long else min(bars[k]["o"], entry)
    w = steps.walk(bars[k:], entry, stop, long)
    sgn, risk = (1 if long else -1), abs(entry - stop)
    qty = int(min(equity * RISK_PCT / 100 / risk, equity * LEVERAGE / SLOTS / (fin0 * (1 + sgn * SLIP))))
    if qty < 1:
        return None
    fin, fout, gross, cost = _money(pick["side"], fin0, w["exit"], qty, equity)
    return {"sym": pick["symbol"], "side": pick["side"], "rvol": round(float(pick.get("rvol") or 0), 1), "qty": qty,
            "in_at": bars[k]["t"], "out_at": bars[k + w["k"]]["t"] if w["why"] else "15:14", "entry": round(fin, 2), "exit": round(fout, 2),
            "stop": round(stop, 2), "target": None, "top": w["top"], "why": steps.out_at(w["top"], w["why"]) if w["why"] else WHY["eod"],
            "r": round(sgn * (fout - fin) / risk, 2), "gross": round(gross, 2), "charges": round(cost, 2), "net": round(gross - cost, 2)}


def _cfg(book: str) -> dict:
    return BOOKS[book] if book in BOOKS else LAB_BOOKS[book] if book in LAB_BOOKS else OTHER_BOOKS[book]


def _state(book: str) -> Path:
    return STATE if book == "orb5" else _cfg(book)["state"]


def load(book: str = "orb5") -> dict:
    path = _state(book)
    try:
        if path.exists():
            return json.loads(path.read_text())
    except Exception:
        log.warning("intraday5 state unreadable; starting again")
    return {"capital": CAPITAL, "started": None, "equity": CAPITAL, "days": [], "today": None}


def _start(st: dict, now: datetime) -> None:
    """The purse starts the day the tracker first runs: only days from then on are booked (a forward test, not a backtest)."""
    if not st.get("started"):
        st["started"] = now.date().isoformat()


def save(st: dict, book: str = "orb5") -> None:
    path = _state(book)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(st, indent=1))


def _sim_timed(o, h, l, c, side, entry, stop, target, be_r=None, lock=None):
    """scan_backtest._sim_arrays with the candle indices of the fill and the exit, and an optional breakeven: once a
    candle reaches be_r × the risk in profit, the stop moves to the fill price from the next candle on (the stop is
    checked before the target inside a candle, as in the backtests). → (fill, out, why, k_in, k_out, k_be) or None.
    lock = (start, step), off by default: no target; once a candle reaches start × the risk in profit the stop moves to
    that level, then to each further step reached, from the next candle on (runs/orb_step2r_study.py). The stop's level
    in R is kept in _sim_timed.locked_r for the caller."""
    long = side == "LONG"
    risk = abs(entry - stop)
    filled, k_in, k_be, cur = None, None, None, stop
    _sim_timed.locked_r = None
    if lock:
        target = None
    for k in range(len(o)):
        if filled is None:
            if (h[k] >= entry) if long else (l[k] <= entry):
                filled, k_in = (max(o[k], entry) if long else min(o[k], entry)), k
            else:
                continue
        if (l[k] <= cur) if long else (h[k] >= cur):
            px = cur if k == k_in else (min(o[k], cur) if long else max(o[k], cur))
            why = "locked" if _sim_timed.locked_r is not None else "breakeven" if k_be is not None else "stop"
            return filled, px, why, k_in, k, k_be
        if target is not None and ((h[k] >= target) if long else (l[k] <= target)):
            return filled, (max(o[k], target) if long else min(o[k], target)), "target", k_in, k, k_be
        if be_r and k_be is None and ((h[k] >= entry + be_r * risk) if long else (l[k] <= entry - be_r * risk)):
            k_be = k
            cur = max(cur, filled) if long else min(cur, filled)          # from the next candle
        if lock and risk > 0:
            start, step = lock
            gained = ((h[k] - entry) if long else (entry - l[k])) / risk
            if gained >= start:
                lvl = start + int((gained - start) / step + 1e-9) * step
                new = entry + lvl * risk if long else entry - lvl * risk
                if (new > cur) if long else (new < cur):
                    cur, _sim_timed.locked_r = new, lvl                  # from the next candle
    return (filled, c[-1], "eod", k_in, len(o) - 1, k_be) if filled is not None else None


def _money(side: str, fin: float, fout: float, qty: int, equity: float) -> tuple[float, float, float, float]:
    """(fill, exit) with slippage → (fin, fout, gross, charges) for qty shares."""
    sgn = 1 if side == "LONG" else -1
    fin, fout = fin * (1 + sgn * SLIP), fout * (1 - sgn * SLIP)
    gross = sgn * (fout - fin) * qty
    bv, sv = (fin * qty, fout * qty) if side == "LONG" else (fout * qty, fin * qty)
    return fin, fout, gross, charges_groww(bv, sv, Account(capital=equity, max_positions=SLOTS))


WHY = {"stop": "stopped", "target": "target", "eod": "squared off 15:14", "breakeven": "breakeven", "locked": "locked"}


def _why(why: str, locked_r) -> str:
    """The label of an exit; a lock shows the level it sold at ("locked 2.5R")."""
    return f"locked {locked_r:g}R" if why == "locked" and locked_r is not None else WHY.get(why, why)


ORDER_DAYS = 30                        # days of the order book kept in the state file (the database keeps them all)


def record_orders(st: dict, book: str, day: str, trades: list[dict], now: datetime, final: bool = False) -> int:
    """The order book (user, 9 Dec 2026): each entry and exit the paper book takes, as it happens through the day.
    One row per (day, stock, ENTRY / EXIT); a row's values follow the latest candles, but seen_at stays the time a run
    first saw it. An exit is written once the trade is out (stop, lock, target) or, after the close (final), the 15:14
    square-off. A row is never removed: a stock that leaves the 5 later keeps its orders. Returns rows added."""
    if not _cfg(book).get("orders") or not day:
        return 0
    rows = st.setdefault("orders", [])
    have = {(r["day"], r["sym"], r["kind"]): r for r in rows}
    seen, added = now.isoformat(timespec="seconds"), 0
    for t in trades:
        buy = t["side"] == "LONG"
        want = [("ENTRY", {"side": "BUY" if buy else "SELL", "at": t["in_at"], "price": t["entry"]})]
        if final or not t["why"].startswith("squared off"):
            want.append(("EXIT", {"side": "SELL" if buy else "BUY", "at": t["out_at"], "price": t["exit"], "reason": t["why"],
                                  "r": t["r"], "gross": t["gross"], "charges": t["charges"], "net": t["net"]}))
        for kind, v in want:
            row = {"book": book, "day": day, "sym": t["sym"], "kind": kind, "trade": t["side"], "qty": t["qty"],
                   "stop": t["stop"], "target": t.get("target"), "rvol": t.get("rvol"), **v}
            old = have.get((day, t["sym"], kind))
            if old is None:
                row["seen_at"] = seen
                rows.append(row)
                have[(day, t["sym"], kind)] = row
                added += 1
            else:
                old.update(row)
    days = sorted({r["day"] for r in rows})[-ORDER_DAYS:]
    st["orders"] = sorted((r for r in rows if r["day"] in days), key=lambda r: (r["day"], r["at"], r["kind"] == "EXIT", r["sym"]))
    return added


def orders(book: str = "orb2", day: str | None = None) -> list[dict]:
    """The order book's rows (all kept days, or one day), oldest first."""
    return [r for r in load(book).get("orders") or [] if day is None or r["day"] == day]


def first_break(pick: dict) -> str | None:
    """The side the range broke first ("LONG" / "SHORT") from the pick's candles after the range, as scanner.plan
    decides it (a high above the range high / a low below its low); None if not broken (or no candles)."""
    hi, lo = pick.get("or_high"), pick.get("or_low")
    if hi is None or lo is None:
        return None
    for b in pick.get("candles") or []:
        if not OR_END <= b["t"] <= "15:10":
            continue
        up, dn = b["h"] > hi, b["l"] < lo
        if up and dn:
            return pick.get("side") if pick.get("side") in ("LONG", "SHORT") else None   # both in one candle: the scan's call
        if up or dn:
            return "LONG" if up else "SHORT"
    return None


def red_close_skip(pick: dict, most: float | None) -> str | None:
    """The strong-red rule: a sell needs the red range to have closed in its lowest `most` part (0.3: the lowest 30 %).
    Why a red pick is skipped, or None (a green pick, the rule off, or the range's close unknown)."""
    if not most or pick.get("or_color") != "red":
        return None
    hi, lo, c = pick.get("or_high"), pick.get("or_low"), pick.get("or_close")
    if hi is None or lo is None or c is None or c != c or hi <= lo:
        return None
    pos = (float(c) - float(lo)) / (float(hi) - float(lo))
    if pos <= most + 1e-9:
        return None
    return (f"red range closed off its low ({pos:.0%} up the range; a sell needs it in the lowest {most:.0%}): "
            f"skipped for the day")


def colour_skip(pick: dict, red_close: float | None = None) -> str | None:
    """The colour rule: why this pick is not traded today, or None. Flat or unknown range: no side; a red range that
    closed off its low (with red_close): no sell; a first break against the range's colour: skipped for the day. A pick
    not broken yet passes (it may still break the right way)."""
    col = pick.get("or_color")
    if col not in ("red", "green"):
        return "flat range: the colour rule has no side to trade"
    if why := red_close_skip(pick, red_close):
        return why
    want = "SHORT" if col == "red" else "LONG"
    first = first_break(pick)
    if first and first != want:
        return f"broke {'up' if first == 'LONG' else 'down'} first, against the {col} range: skipped for the day"
    return None


def trade(pick: dict, equity: float, be_r: float | None = None, lock=None, base_lock=None,
          last_entry: str | None = None) -> dict | None:
    """One pick's trade on its day's candles (pick["candles"]: t "HH:MM", o/h/l/c). None if it never triggered.
    With be_r (the breakeven book) it also books what the same trade made without the breakeven, and the difference."""
    side, entry, stop, target = pick.get("side"), pick.get("entry"), pick.get("stop"), pick.get("target")
    if side not in ("LONG", "SHORT") or not entry or not stop:
        return None
    bars = [b for b in pick.get("candles") or [] if b["t"] >= OR_END and b["t"] <= "15:10"]
    if not bars:
        return None
    o, h, l, c = (np.array([b[k] for b in bars], float) for k in ("o", "h", "l", "c"))
    risk = abs(entry - stop)
    if risk <= 0:
        return None
    res = _sim_timed(o, h, l, c, side, entry, stop, target, be_r, lock)
    locked_r = _sim_timed.locked_r
    if res is None:
        return None
    fin0, fout0, why, k_in, k_out, k_be = res
    in_at = bars[k_in]["t"]                                           # the 5-minute candle it happened in
    if last_entry and in_at >= last_entry:
        return None                                                   # filled at or after the entry cut-off: not traded
    out_at = "15:14" if why == "eod" else bars[k_out]["t"]          # square-off: the last price before 15:15
    sgn = 1 if side == "LONG" else -1
    qty = int(min(equity * RISK_PCT / 100 / risk, equity * LEVERAGE / SLOTS / (fin0 * (1 + sgn * SLIP))))
    if qty < 1:
        return None
    fin, fout, gross, cost = _money(side, fin0, fout0, qty, equity)
    out = {"sym": pick["symbol"], "side": side, "rvol": round(float(pick.get("rvol") or 0), 1), "qty": qty,
           "in_at": in_at, "out_at": out_at, "entry": round(fin, 2), "exit": round(fout, 2), "stop": round(stop, 2),
           "target": round(target, 2) if target else None, "why": _why(why, locked_r),
           "r": round(sgn * (fout - fin) / risk, 2), "gross": round(gross, 2), "charges": round(cost, 2), "net": round(gross - cost, 2)}
    if be_r:
        base = _sim_timed(o, h, l, c, side, entry, stop, target, lock=base_lock)
        _, bout, bgross, bcost = _money(side, base[0], base[1], qty, equity)
        out.update(be_at=None if k_be is None else bars[k_be]["t"], base_exit=round(bout, 2),
                   base_why=_why(base[2], _sim_timed.locked_r),
                   base_out_at="15:14" if base[2] == "eod" else bars[base[4]]["t"],
                   base_net=round(bgross - bcost, 2), effect=round(gross - cost - (bgross - bcost), 2))
    return out


def _booked(pick: dict, equity: float, cfg: dict, day) -> dict | None:
    """The pick's trade on the rule the book had on ``day``."""
    if steps_on(cfg, day):
        return step_trade(pick, equity, last_entry(cfg, day))
    return trade(pick, equity, cfg.get("be_r"), cfg.get("lock"), cfg.get("base_lock"), last_entry(cfg, day))


def step_plan(x: dict, pick: dict) -> dict:
    """A plan row of the page on the percent rule: the stop now, the next T as its target, and where it stands."""
    got = _step_levels(pick)
    if not got:
        return x
    (entry, stop), long = got, pick["side"] == "LONG"
    x = {**x, "entry": entry, "stop": stop, "target": steps.at(entry, long, 1)}
    if "too narrow" in (pick.get("status") or ""):
        return {**x, "state": "skip"}
    bars = [b for b in pick.get("candles") or [] if OR_END <= b["t"] <= "15:10"]
    k = next((i for i, b in enumerate(bars) if ((b["h"] >= entry) if long else (b["l"] <= entry))), None)
    if k is None:
        over = bool(bars) and bars[-1]["t"] >= "15:10"
        return {**x, "state": "skip", "status": "no break of the range: day over"} if over else \
            {**x, "state": "wait", "status": f"waiting for a break: {'buy above' if long else 'sell below'} ₹{entry:,.2f} (stop ₹{stop:,.2f})"}
    w = steps.walk(bars[k:], entry, stop, long)
    if w["why"]:
        return {**x, "state": "stopped" if w["why"] == "stop" else "closed", "status": f"{steps.out_at(w['top'], w['why'])} at {bars[k + w['k']]['t']} (₹{w['exit']:,.2f})"}
    if bars[-1]["t"] >= "15:10":
        return {**x, "state": "closed", "status": "squared off at 15:14"}
    hit = f"T{w['top']} hit, stop now ₹{w['stop']:,.2f}" if w["top"] >= steps.BACK else f"T{w['top']} hit" if w["top"] else "in the trade"
    return {**x, "stop": w["stop"], "target": steps.at(entry, long, w["top"] + 1), "state": "active", "status": hit}


def _day_bars(df, day: str) -> list[dict]:
    """One day's 5-minute candles of a loaded frame, 09:30–15:10, as trade() reads them."""
    import pandas as pd
    if df is None or len(df) == 0:
        return []
    d = df
    if getattr(d.index, "tz", None) is not None:
        d = d.tz_convert("Asia/Kolkata").tz_localize(None)
    d = d[d.index.normalize() == pd.Timestamp(day)]
    t = d.index.strftime("%H:%M")
    keep = (t >= OR_END) & (t <= "15:10")
    return [{"t": tt, "o": float(o), "h": float(h), "l": float(l), "c": float(c)}
            for tt, o, h, l, c in zip(t[keep], d.open[keep], d.high[keep], d.low[keep], d.close[keep])]


def times_of(t: dict, bars: list[dict]) -> tuple[str, str] | None:
    """The fill and exit candles of a booked trade, from its fill price (slippage removed), stop and target."""
    if not bars or not t.get("entry") or t.get("stop") is None:
        return None
    long = t["side"] == "LONG"
    level = t["entry"] / (1 + SLIP) if long else t["entry"] / (1 - SLIP)
    k_in = next((k for k, b in enumerate(bars) if ((b["h"] >= level - 0.01) if long else (b["l"] <= level + 0.01))), None)
    if k_in is None:
        return None
    stop, target = t["stop"], t.get("target")
    for k in range(k_in, len(bars)):
        b = bars[k]
        if (b["l"] <= stop) if long else (b["h"] >= stop):
            return bars[k_in]["t"], b["t"]
        if target is not None and ((b["h"] >= target) if long else (b["l"] <= target)):
            return bars[k_in]["t"], b["t"]
    return bars[k_in]["t"], "15:14"


def fill_times(frames: dict, book: str = "orb5") -> int:
    """Add in_at / out_at to trades booked before they were recorded (7–8 Dec 2026). Returns how many were filled."""
    st, n = load(book), 0
    for d in st["days"]:
        for t in d["trades"]:
            if t.get("in_at"):
                continue
            got = times_of(t, _day_bars(frames.get(t["sym"]), d["day"]))
            if got:
                t["in_at"], t["out_at"] = got
                n += 1
    if n:
        save(st, book)
    return n


def settle(scan: dict, now: datetime | None = None, book: str = "orb5") -> dict:
    """Book the day's trades once, after the close, from a scan run with PAYLOAD. Idempotent for a day."""
    now = now or datetime.now(IST)
    st = load(book)
    info = scan.get("info") or {}
    day = info.get("day")
    _start(st, now)
    if not day or day < st["started"] or any(d["day"] == day for d in st["days"]):
        save(st, book)
        return st
    if info.get("market_open") or (info.get("as_of") or "00:00") < "15:15":
        return st                                                     # the day isn't over in these candles yet
    equity = st["equity"]
    picks = (scan.get("picks") or [])[:SLOTS]
    cfg = _cfg(book)
    skipped = {p["symbol"]: why for p in picks if colour_on(cfg, day) and (why := colour_skip(p, cfg.get("red_close")))}
    trades = [t for t in (_booked(p, equity, cfg, day)
                          for p in picks if p["symbol"] not in skipped) if t]
    record_orders(st, book, day, trades, now, final=True)
    net = round(sum(t["net"] for t in trades), 2)
    st["equity"] = round(equity + net, 2)
    prev = st.get("today") if (st.get("today") or {}).get("day") == day else {}
    frozen = (prev or {}).get("list") or ranked(scan)
    st["days"].append({"day": day, "candidates": len(scan.get("picks") or []), "picked": [p["symbol"] for p in picks],
                       "trades": trades, "net": net, "equity": st["equity"], "list": frozen,
                       **({"late": prev["late"]} if (prev or {}).get("late") else {}),
                       **({"skipped": skipped} if skipped else {})})
    st["today"] = None
    st["updated"] = now.strftime("%d %b %Y %H:%M")
    save(st, book)
    return st


def ranked(scan: dict) -> list[dict]:
    """The book's 5 as the scan ranks them (by opening-range RVOL): what the 09:31 plan saw, kept for the day's record."""
    return [{"rank": k + 1, "symbol": p["symbol"], "rvol": round(float(p.get("rvol") or 0), 2),
             "atr_pct": round(float(p.get("atr_pct") or 0), 2), "or_color": p.get("or_color")}
            for k, p in enumerate((scan.get("picks") or [])[:SLOTS])]


def late_movers(now_scan: dict | None, frozen: list[dict]) -> list[dict]:
    """Stocks the book's rules pick on today's volume so far but not on the opening range's: loud only after 09:30,
    usually because they already broke out. Shown, never traded (the backtests can't trade them either)."""
    have = {x["symbol"] for x in frozen}
    out = []
    for p in (now_scan or {}).get("picks") or []:
        if p["symbol"] in have:
            continue
        out.append({k: p.get(k) for k in ("symbol", "side", "price", "status")} | {"rvol": round(float(p.get("rvol") or 0), 2)})
        if len(out) == LATE:
            break
    return out


def live(scan: dict, now: datetime | None = None, book: str = "orb5", now_scan: dict | None = None) -> None:
    """Keep today's plans for the page while the market is open (nothing is booked until the close).
    now_scan: the same rules on today's volume so far (rvol_window "now"), for the late movers; optional."""
    now = now or datetime.now(IST)
    st = load(book)
    info = scan.get("info") or {}
    _start(st, now)
    if (info.get("day") or "") < st["started"]:
        save(st, book)
        return
    if any(not p.get("or_done", True) for p in (scan.get("picks") or [])[:SLOTS]):
        # the range's last candle isn't in yet: a ranking now would be on part of the range (see scanner.or_done)
        st["today"] = {"day": info.get("day"), "as_of": info.get("as_of"), "plans": [], "status": "range forming until 09:30"}
        st["updated"] = now.strftime("%d %b %Y %H:%M")
        save(st, book)
        return
    picks = (scan.get("picks") or [])[:SLOTS]
    if _cfg(book).get("orders"):
        # the order book: what has been filled (and closed) so far today, on the same rules settle() books with
        cfg = _cfg(book)
        done = [t for t in (_booked(p, st["equity"], cfg, info.get("day"))
                            for p in picks if not (colour_on(cfg, info.get("day")) and colour_skip(p, cfg.get("red_close")))) if t]
        record_orders(st, book, info.get("day"), done, now)
    plans = []
    for p in picks:
        x = {k: p.get(k) for k in ("symbol", "side", "entry", "stop", "target", "state", "status", "rvol", "price")}
        if colour_on(_cfg(book), info.get("day")):
            why = colour_skip(p, _cfg(book).get("red_close"))
            if why:
                plans.append({**x, "state": "skip", "status": why})
                continue
            want = "SHORT" if p.get("or_color") == "red" else "LONG"
            if first_break(p) is None and p.get("side") != want and p.get("or_high") is not None:
                # not broken yet: show only the colour's side
                from .autotrade import sides
                s = sides(p)[want]
                risk = abs(s["entry"] - s["stop"])
                x.update(side=want, entry=s["entry"], stop=s["stop"],
                         target=round(s["entry"] + (2 if want == "LONG" else -2) * risk, 2),
                         status=f"inside the range, {p.get('or_color')}: only a {'buy above' if want == 'LONG' else 'sell below'} "
                                f"₹{s['entry']:,.2f}; a break the other way first skips the day")
        if steps_on(_cfg(book), info.get("day")):
            x = step_plan(x, p)
            cut = last_entry(_cfg(book), info.get("day"))
            if cut and (info.get("as_of") or "") >= cut and x["state"] == "wait":
                x.update(state="skip", status=f"no entry from {cut}: not traded today")
            plans.append(x)
            continue
        be_r = _cfg(book).get("be_r")
        if be_r and p.get("candles") and p.get("entry") and p.get("stop"):
            bars = [b for b in p["candles"] if OR_END <= b["t"] <= "15:10"]
            if bars:
                o, h, l, c = (np.array([b[k] for b in bars], float) for k in ("o", "h", "l", "c"))
                r = _sim_timed(o, h, l, c, p.get("side"), p["entry"], p["stop"], p.get("target"), be_r)
                if r and r[5] is not None:
                    x["be_at"] = bars[r[5]]["t"]                          # 1R reached: the stop now sits at the entry
                    if r[2] == "breakeven":
                        x["state"], x["status"] = "closed", f"breakeven {bars[r[4]]['t']}"
        cut = last_entry(_cfg(book), info.get("day"))
        if cut and (info.get("as_of") or "") >= cut and x.get("state") not in ("skip", "closed", "stopped", "target") \
                and trade(p, st["equity"], lock=_cfg(book).get("lock"), last_entry=cut) is None:
            plans.append({**x, "state": "skip", "status": f"no entry from {cut}: not traded today"})
            continue
        lock = _cfg(book).get("lock")
        if lock and p.get("candles") and p.get("entry") and p.get("stop"):
            # the scanner says "target hit … trade over" at 2R; a lock book keeps the trade, so say where its stop is
            bars = [b for b in p["candles"] if OR_END <= b["t"] <= "15:10"]
            if bars:
                o, h, l, c = (np.array([b[k] for b in bars], float) for k in ("o", "h", "l", "c"))
                r = _sim_timed(o, h, l, c, p.get("side"), p["entry"], p["stop"], p.get("target"), lock=lock)
                lr = _sim_timed.locked_r
                if r and lr is not None:
                    risk = abs(p["entry"] - p["stop"])
                    level = p["entry"] + lr * risk if p.get("side") == "LONG" else p["entry"] - lr * risk
                    x["lock_r"] = lr
                    if r[2] == "locked":
                        x["state"], x["status"] = "closed", f"locked {lr:g}R at {bars[r[4]]['t']} (sold at ₹{r[1]:.2f})"
                    else:
                        x["state"], x["status"] = "triggered", f"past {lr:g}R: stop raised to ₹{level:.2f} ({lr:g}R), still running"
        plans.append(x)
    prev = st.get("today") if (st.get("today") or {}).get("day") == info.get("day") else {}
    frozen = (prev or {}).get("list") or ranked(scan)                 # set once, at the first run after the range
    st["today"] = {"day": info.get("day"), "as_of": info.get("as_of"), "plans": plans, "list": frozen,
                   "late": late_movers(now_scan, frozen) if now_scan is not None else (prev or {}).get("late", [])}
    st["updated"] = now.strftime("%d %b %Y %H:%M")
    save(st, book)


def _recent_orders(st: dict) -> list[dict]:
    """The order book's latest day (today's while the market is open), for the page."""
    rows = st.get("orders") or []
    last = max((r["day"] for r in rows), default=None)
    return [r for r in rows if r["day"] == last]


def view(book: str = "orb5") -> dict:
    st = load(book)
    days = st["days"]
    trades = [t for d in days for t in d["trades"]]
    eq = [CAPITAL] + [d["equity"] for d in days]
    peak, dd = eq[0], 0.0
    for v in eq:
        peak = max(peak, v)
        dd = min(dd, v / peak - 1)
    return {"capital": st["capital"], "started": st["started"], "equity": st["equity"],
            "ret": round(100 * (st["equity"] / st["capital"] - 1), 2), "days_traded": len(days),
            "trades": len(trades), "win": round(100 * sum(t["net"] > 0 for t in trades) / len(trades), 1) if trades else None,
            "avg_r": round(float(np.mean([t["r"] for t in trades])), 3) if trades else None,
            "charges": round(sum(t["charges"] for t in trades), 2), "max_dd": round(100 * dd, 2),
            "recent": days[-10:][::-1], "today": st.get("today"), "updated": st.get("updated"),
            "orders": _recent_orders(st) if _cfg(book).get("orders") else None,
            "book": book, "label": _cfg(book)["label"], "backtest": _cfg(book)["backtest"], "be_r": _cfg(book).get("be_r"),
            "effect": round(sum(t.get("effect") or 0 for t in trades), 2) if _cfg(book).get("be_r") else None,
            "rule": f"Each trading day: {_cfg(book)['rule']}; buy above / short below the 15-minute range, "
                    + ("" if _cfg(book).get("steps_from") else "stop at the other side (≤ 0.5 ATR), target 2R, ")
                    + "squared off at 15:14; 1% of the purse at risk a trade."}
