"""The RSI 60 record book (user, 21 Dec 2026: "create a record book suppose we are trading on this rsi60, 5 stocks if
one hit then only replace to other, with capital 2l"). Paper only: nothing here places an order.

    MONEY    ₹2,00,000 to start; 5 slots, each one fifth of the book's equity at the start of the day (so gains and
             losses carry from day to day); cash, no leverage; qty = the slot's money ÷ the entry price, rounded down.
    PICKS    the board's 5-minute RSI > 55 version, as Mr. Green follows it (monthly, weekly and daily RSI > 60,
             5-minute RSI > 55, open > ₹200): on each finished 5-minute candle, the free slots take the stocks passing
             on that candle with the widest gap from the entry to the target (Delta %, high to low); a stock at most
             twice a day: once, then one re-entry only on a NEW signal (its RSI dropped out and all four passed again
             after the first trade closed: a new SINCE, new levels; user, 22 Dec 2026); only those whose entry-to-target gap is at least MIN_DELTA % (user, 22 Dec 2026; the target is
             2 × the risk, so the SL at least 0.75 % away). Entry, SL and target: the board's (rsi60.levels: that
             candle's close; 0.05 below the 15-minute low; 2 × the risk).
    REFILL   a slot is refilled only when its trade ends at the SL or the target (the user's rule); none after the
             14:55 candle (entries until 15:00).
    EXIT     the SL or the target, whichever the 5-minute candles reach first (both in one candle: the SL); what is
             still open is squared off at the 15:05 candle's close (15:10, as Mr. Green says).
    1R RULE  (user, 22 Dec 2026, as on the real orders) once a candle's high reaches +1R the SL moves to the entry,
             then one R behind each further R (with the 2R target only the first step happens); the move counts from
             the next candle (the SL is checked first at its old level: one candle can't both reach +1R and stop at
             the entry, which its high and low can't order). A trade stopped at the moved SL: "breakeven".
    COSTS    0.05 % slippage on each fill and Groww's intraday charges (scan_backtest.charges_groww), as the other books.

The day is worked out again from its candles on every board (deterministic: a restart or a missed board changes
nothing) and kept in runs/paper/rsi60_book.json (saved with the paper state); earlier days stay as they closed.
"""
from __future__ import annotations

import json
import math
from datetime import date
from pathlib import Path

import pandas as pd

CAPITAL, SLOTS, SLIP = 200_000.0, 5, 0.0005
MAX_PER_STOCK = 2         # trades a stock a day: the first, and one re-entry on a new signal (user, 22 Dec 2026)
MIN_DELTA = 1.5            # % from the entry to the target, at least (user, 22 Dec 2026): the SL ≥ 0.75 % away
LAST_ENTRY, SQUARE_OFF = "14:55", "15:05"            # candle starts: entries at closes to 15:00, out at 15:10
FILE = Path("runs/paper/rsi60_book.json")
KEEP_TRADES = 80


def _charges(buy: float, sell: float) -> float:
    from .scan_backtest import Account, charges_groww
    return charges_groww(buy, sell, Account())


def _close(t: dict, px: float, at: str, why: str) -> dict:
    """A trade closed at ``px``: slippage on both fills, charges, gross / net ₹ and R."""
    fin, fout = t["entry"] * (1 + SLIP), px * (1 - SLIP)
    gross = (fout - fin) * t["qty"]
    ch = _charges(fin * t["qty"], fout * t["qty"])
    return {**t, "exit": round(px, 2), "out_at": at, "why": why, "r": round((px - t["entry"]) / (t["entry"] - t["sl"]), 2),
            "gross": round(gross, 2), "charges": round(ch, 2), "net": round(gross - ch, 2)}


def simulate(day: date, frames: dict[str, pd.DataFrame], ok: dict[str, list[bool]], equity: float,
             final: bool) -> dict:
    """One session's book from the finished 5-minute candles ``frames`` (cleaned, every session the board fetched) and
    the RSI 55 pass flags ``ok`` (one per candle of the day). ``final``: the day is over (what's open was squared off
    at 15:10 if the candles reach it; else it's still open, marked at the last close)."""
    from .rsi60 import levels
    per = {}
    for sym, d in frames.items():
        flags = ok.get(sym)
        mask = d.index.normalize() == pd.Timestamp(day)
        if flags is None or not mask.any():
            continue
        start = int(mask.argmax())
        times = list(d.index[mask].strftime("%H:%M"))
        if len(times) != len(flags):
            continue
        per[sym] = {"d": d, "start": start, "at": {t: start + k for k, t in enumerate(times)},
                    "ok": dict(zip(times, flags)),
                    # the candles where a run of passing starts (a new signal: the one before didn't pass)
                    "new": {t for k, t in enumerate(times) if flags[k] and (k == 0 or not flags[k - 1])}}
    timeline = sorted({t for p in per.values() for t in p["at"]})
    slot_money = equity / SLOTS
    open_: list[dict] = []
    done: list[dict] = []
    traded: dict[str, int] = {}                                      # trades a stock had today
    last_out: dict[str, str] = {}                                     # when its last trade closed
    for t in timeline:
        for pos in list(open_):                                       # exits on this candle (after the entry's)
            p = per[pos["sym"]]
            i = p["at"].get(t)
            if i is None or t <= pos["in_at"]:
                continue
            lo, hi = float(p["d"]["low"].iloc[i]), float(p["d"]["high"].iloc[i])
            if lo <= pos["stop"]:
                done.append(_close(pos, pos["stop"], t, "SL" if pos["stop"] < pos["entry"] else "breakeven"))
            elif hi >= pos["target"]:
                done.append(_close(pos, pos["target"], t, "target"))
            else:
                risk = pos["entry"] - pos["sl"]                         # the 1R rule, from the next candle
                steps = math.floor((hi - pos["entry"]) / risk + 1e-9)
                if steps >= 1:
                    pos["stop"] = max(pos["stop"], round(pos["entry"] + (steps - 1) * risk, 2))
                continue
            open_.remove(pos)
            last_out[pos["sym"]] = t
        if t == SQUARE_OFF:                                           # 15:10: whatever is still open
            for pos in open_:
                p = per[pos["sym"]]
                done.append(_close(pos, float(p["d"]["close"].iloc[p["at"][t]]), "15:10", "15:10"))
            open_ = []
            break
        if t > LAST_ENTRY or len(open_) >= SLOTS:
            continue
        cands = []
        held = {x["sym"] for x in open_}
        for sym, p in per.items():
            n = traded.get(sym, 0)
            if not p["ok"].get(t) or sym in held or n >= MAX_PER_STOCK:
                continue
            if n and not (t in p["new"] and t > last_out.get(sym, "99:99")):
                continue                                              # a re-entry needs a new signal after the exit
            lv = levels(p["d"].iloc[: p["at"][t] + 1], p["at"][t], p["start"])
            delta = 100 * (lv["target"] - lv["entry"]) / lv["entry"] if lv else 0.0
            if lv and delta >= MIN_DELTA:
                cands.append((delta, sym, lv))
        for delta, sym, lv in sorted(cands, key=lambda c: -c[0])[: SLOTS - len(open_)]:
            qty = math.floor(slot_money / (lv["entry"] * (1 + SLIP)))
            if qty < 1:
                continue
            traded[sym] = traded.get(sym, 0) + 1
            open_.append({"day": day.isoformat(), "sym": sym, "in_at": t, "entry": lv["entry"], "sl": lv["sl"],
                          "stop": lv["sl"], "target": lv["target"], "qty": qty, "delta": round(delta, 2)})
    for pos in open_:                                                 # still open: marked at the last close
        d = per[pos["sym"]]["d"]
        last = float(d["close"].iloc[-1])
        pos.update(now=round(last, 2), r_now=round((last - pos["entry"]) / (pos["entry"] - pos["sl"]), 2),
                   pnl_now=round((last * (1 - SLIP) - pos["entry"] * (1 + SLIP)) * pos["qty"], 2))
    return {"equity_start": round(equity, 2), "trades": done, "open": open_, "final": final}


def _load() -> dict:
    try:
        return json.loads(FILE.read_text())
    except Exception:                                                  # noqa: BLE001
        return {"capital": CAPITAL, "started": None, "days": {}}


def update(day: date, frames: dict[str, pd.DataFrame], ok: dict[str, list[bool]], final: bool) -> dict:
    """Work ``day`` out again and keep it; earlier days stay as they closed. Returns the page's view."""
    book = _load()
    days = book.setdefault("days", {})
    key = day.isoformat()
    book["started"] = book.get("started") or key
    before = sum(sum(t["net"] for t in v["trades"]) for k, v in days.items() if k < key)
    days[key] = simulate(day, frames, ok, book.get("capital", CAPITAL) + before, final)
    FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(book))
    tmp.replace(FILE)
    return view(book, key)


def view(book: dict, today: str) -> dict:
    """What the page shows: the money, the five slots now, the closed trades (newest first), the days."""
    cap = book.get("capital", CAPITAL)
    days = book.get("days") or {}
    closed = [t for k in sorted(days) for t in days[k]["trades"]]
    realised = round(sum(t["net"] for t in closed), 2)
    cur = days.get(today) or {}
    open_ = cur.get("open") or []
    unreal = round(sum(t.get("pnl_now", 0) for t in open_), 2)
    wins = [t for t in closed if t["net"] > 0]
    eq, per_day = cap, []
    for k in sorted(days):
        net = round(sum(t["net"] for t in days[k]["trades"]), 2)
        eq += net
        per_day.append({"day": k, "trades": len(days[k]["trades"]), "net": net, "equity": round(eq, 2),
                        "targets": sum(t["why"] == "target" for t in days[k]["trades"]),
                        "sls": sum(t["why"] == "SL" for t in days[k]["trades"]),
                        "breakevens": sum(t["why"] == "breakeven" for t in days[k]["trades"])})
    return {"capital": cap, "started": book.get("started"), "equity": round(cap + realised + unreal, 2),
            "realised": realised, "unrealised": unreal, "trades": len(closed),
            "win_rate": round(len(wins) / len(closed), 3) if closed else None,
            "avg_r": round(sum(t["r"] for t in closed) / len(closed), 2) if closed else None,
            "charges": round(sum(t["charges"] for t in closed), 2),
            "today": {"day": today, "net": round(sum(t["net"] for t in cur.get("trades") or []), 2) if cur else 0.0,
                      "final": cur.get("final", False)},
            "open": open_, "closed": closed[::-1][:KEEP_TRADES], "days": per_day[::-1],
            "rules": {"slots": SLOTS, "slip": SLIP, "last_entry": "15:00", "square_off": "15:10", "min_delta": MIN_DELTA,
                      "one_r": True}}
