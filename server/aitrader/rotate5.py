"""ORB · RVOL ≥ 2 · Rotation: a paper book on the Watchlist (user, 10 Dec 2026). Paper only: it never places an order.

The ORB · RVOL ≥ 2 trades (F&O, RVOL ≥ 2, ATR 1.5–6 %, the side broken first, stop at the other side ≤ 0.5 ATR, the
2R lock exit, square-off at 15:14), without the range colour rule, and with a rotation every 15 minutes:

    09:30          the 5 loudest by RVOL take the 5 slots
    09:45 … 11:30  every 15 minutes each slot and each waiting stock gets a score (0–100) from what is known then:
                     a slot's open trade  40 + 30 × its open R (−1…+1) + 15 if its last 3 candles moved its way
                                          + 15 if the price is on its side of VWAP
                     a waiting stock      50 × RVOL now ÷ 8 (at most 50) + 30 × how near the price is to its nearer
                     (not broken yet)     entry (0 at half an ATR away) + 20 if the price is on that side of VWAP
                     a slot whose trade ended (stop, lock) or that broke both ways in one candle scores 0
                   the best waiting stock replaces the weakest slot when it scores ≥ 40 and at least 15 more;
                   an open trade swapped out is sold at the last price; a trade at ≥ 1R or past its 2R lock is never
                   swapped out; one swap a check, at most 3 a day; a stock is traded once a day
    after 11:30    no more swaps; exits as the book (2R lock, 15:14)

Not backtested: STRATEGIES.md section 15 found that refilling freed slots with later, lower-RVOL stocks lost after
charges in every version tried. This book is a forward test of the user's rotation idea; compare it with ORB · RVOL ≥ 2.
Each check's candidate list is saved in the state when first computed, so a later run never re-ranks it with later data.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, time
from pathlib import Path

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger(__name__)

BOOK = "orb2rot"
STATE = Path("runs/paper/rotate5.json")
CHECKS = ["09:30", "09:45", "10:00", "10:15", "10:30", "10:45", "11:00", "11:15", "11:30"]
LOCK = (2.0, 0.5)
SWAP_GAP, MIN_IN, MAX_SWAPS, BENCH = 15.0, 40.0, 3, 5
LAST_ENTRY = "12:00"                                    # no entry from 12:00, as ORB · RVOL ≥ 2 (from 11 Dec 2026)
KEEP = ("symbol", "rvol", "price", "or_high", "or_low", "atr_rs", "atr_pct", "broke", "or_color")
LABEL = "ORB · RVOL ≥ 2 · Rotation"
RULE = ("Each trading day: the 5 F&O stocks with the highest RVOL at 09:30 that pass RVOL ≥ 2 and ATR 1.5–6% (no range "
        "colour rule); buy above / short below the 15-minute range on the first break, stop at the other side (≤ 0.5 ATR), "
        "no target: the stop moves to 2R at 2R and up each further 0.5R, squared off at 15:14; no entry from 12:00; 1% of the purse at "
        "risk a trade. Every 15 minutes from 09:45 to 11:30 the weakest slot is swapped for the best waiting stock when it scores "
        "15 points more (a trade at 1R or past its lock is kept; at most 3 swaps a day).")
BACKTEST = ("not backtested. The nearest study (STRATEGIES.md §15, refilling freed slots with the next stocks by RVOL) lost "
            "after charges in every version; this book tests the rotation forward")


# --------------------------------------------------------------------------- state
def load() -> dict:
    try:
        if STATE.exists():
            return json.loads(STATE.read_text())
    except Exception:
        log.warning("rotate5 state unreadable; starting again")
    from .intraday5 import CAPITAL
    return {"capital": CAPITAL, "started": None, "equity": CAPITAL, "days": [], "today": None, "orders": []}


def save(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))


# --------------------------------------------------------------------------- one slot's trade
def _vwap(bars: list[dict]) -> float | None:
    v = sum(b.get("v", 0) for b in bars)
    return sum((b["h"] + b["l"] + b["c"]) / 3 * b.get("v", 0) for b in bars) / v if v > 0 else None


def run_slot(cand: dict, bars: list[dict], start: str, end: str) -> dict:
    """The slot's trade on the candles from ``start`` to before ``end`` (HH:MM): the first break picks the side.
    → {"state": waiting | open | closed | both, "side", "entry", "stop", "fill", "exit", "why", "in_at", "out_at",
       "open_r", "lock_r", "last"}"""
    from .autotrade import sides
    from .intraday5 import _sim_timed, _why
    bs = [b for b in bars if start <= b["t"] < end and b["t"] <= "15:10"]
    out = {"state": "waiting", "last": bs[-1]["c"] if bs else cand.get("price")}
    if not bs or cand.get("or_high") is None or cand.get("or_low") is None:
        return out
    sd = sides(cand)
    le, se = sd["LONG"]["entry"], sd["SHORT"]["entry"]
    k0 = next((k for k, b in enumerate(bs) if b["h"] >= le or b["l"] <= se), None)
    if k0 is None or bs[k0]["t"] >= LAST_ENTRY:
        return {**out, "late": k0 is not None or (bs[-1]["t"] >= LAST_ENTRY)}
    if bs[k0]["h"] >= le and bs[k0]["l"] <= se:
        return {**out, "state": "both"}
    side = "LONG" if bs[k0]["h"] >= le else "SHORT"
    entry, stop = sd[side]["entry"], sd[side]["stop"]
    rest = bs[k0:]
    o, h, l, c = (np.array([b[k] for b in rest], float) for k in ("o", "h", "l", "c"))
    res = _sim_timed(o, h, l, c, side, entry, stop, None, lock=LOCK)
    lock_r = _sim_timed.locked_r
    fill, px, why, k_in, k_out, _ = res
    risk = abs(entry - stop)
    sgn = 1 if side == "LONG" else -1
    out.update(side=side, entry=entry, stop=stop, fill=fill, in_at=rest[k_in]["t"], lock_r=lock_r,
               open_r=round(sgn * (c[-1] - fill) / risk, 2) if risk else 0.0)
    if why == "eod":
        out.update(state="open")
    else:
        out.update(state="closed", exit=px, why=_why(why, lock_r), out_at=rest[k_out]["t"])
    return out


# --------------------------------------------------------------------------- scores
def score_waiting(row: dict, bars: list[dict]) -> float:
    """A stock not broken yet: RVOL, nearness to its nearer entry, the side of VWAP."""
    from .autotrade import sides
    if row.get("or_high") is None or row.get("or_low") is None:
        return 0.0
    sd, px = sides(row), float(row["price"])
    atr = float(row.get("atr_rs") or 0) or 0.01 * float(row.get("atr_pct") or 2) * px
    up, dn = sd["LONG"]["entry"] - px, px - sd["SHORT"]["entry"]
    long_ = up <= dn
    dist = max(min(up, dn), 0.0)
    vw = _vwap(bars)
    trend = vw is not None and ((px > vw) if long_ else (px < vw))
    return float(round(50 * min(float(row.get("rvol") or 0) / 8, 1) + 30 * (1 - min(dist / (0.5 * atr), 1)) + (20 if trend else 0), 1))


def score_open(r: dict, bars: list[dict]) -> float:
    """An open trade: its open R, its last 3 candles, the side of VWAP."""
    long_ = r["side"] == "LONG"
    closes = [b["c"] for b in bars]
    mom = len(closes) >= 4 and ((closes[-1] > closes[-4]) if long_ else (closes[-1] < closes[-4]))
    vw = _vwap(bars)
    trend = vw is not None and ((closes[-1] > vw) if long_ else (closes[-1] < vw))
    return float(round(40 + 30 * max(-1.0, min(1.0, r["open_r"])) + (15 if mom else 0) + (15 if trend else 0), 1))


# --------------------------------------------------------------------------- the day
def simulate(checks: dict, bars_of, equity: float, upto: str, final: bool) -> dict:
    """Replay the day from the saved checks. ``bars_of(sym)`` → the day's 5-minute candles (t, o, h, l, c, v);
    ``upto`` = the end of the candles known ("15:15" after the close). → slots, trades, swaps, bench, plans."""
    from .intraday5 import LEVERAGE, RISK_PCT, SLIP, SLOTS, _money
    first = checks.get("09:30") or []
    slots = [{"cand": c, "start": "09:30", "end": None} for c in first[:SLOTS]]
    used = {s["cand"]["symbol"] for s in slots}
    swaps, bench = [], []
    for T in CHECKS[1:]:
        if T not in checks or T > upto:
            break
        rows = {r["symbol"]: r for r in checks[T]}
        live = [s for s in slots if s["end"] is None]
        scored = []
        for s in live:
            sym = s["cand"]["symbol"]
            known = [b for b in bars_of(sym) if b["t"] < T]
            r = run_slot(s["cand"], known, s["start"], T)
            if r["state"] in ("closed", "both"):
                sc, keep = 0.0, False
            elif r["state"] == "waiting":
                row = rows.get(sym)
                sc, keep = (score_waiting({**s["cand"], **row}, known) if row else 0.0), False
            else:
                sc = score_open(r, [b for b in known if b["t"] >= r["in_at"]] or known)
                keep = r["open_r"] >= 1 or r["lock_r"] is not None
            s["score"] = sc
            scored.append((sc, keep, s))
        waiting = []
        for sym, row in rows.items():
            if sym in used or row.get("broke"):
                continue
            waiting.append((score_waiting(row, [b for b in bars_of(sym) if b["t"] < T]), row))
        waiting.sort(key=lambda x: -x[0])
        bench = [{"symbol": r["symbol"], "score": sc, "rvol": round(float(r.get("rvol") or 0), 1), "at": T}
                 for sc, r in waiting[:BENCH + 1]]
        out = min((x for x in scored if not x[1]), key=lambda x: x[0], default=None)
        if not waiting or len(swaps) >= MAX_SWAPS:
            continue
        best_sc, best = waiting[0]
        if len(live) < SLOTS and best_sc >= MIN_IN:              # a slot empty from the morning (fewer than 5 passed)
            slots.append({"cand": best, "start": T, "end": None})
            used.add(best["symbol"])
            swaps.append({"at": T, "out": None, "out_score": None, "in": best["symbol"], "in_score": best_sc})
            continue
        if out and best_sc >= MIN_IN and best_sc >= out[0] + SWAP_GAP:
            out[2]["end"] = T
            slots.append({"cand": best, "start": T, "end": None})
            used.add(best["symbol"])
            swaps.append({"at": T, "out": out[2]["cand"]["symbol"], "out_score": out[0], "in": best["symbol"], "in_score": best_sc})
    bench = [b for b in bench if b["symbol"] not in used][:BENCH]           # the best waiting after the last check's swap

    trades, plans = [], []
    for s in slots:
        sym, bars = s["cand"]["symbol"], bars_of(s["cand"]["symbol"])
        end = min(s["end"] or "15:15", upto)
        r = run_slot(s["cand"], bars, s["start"], end)
        swapped = s["end"] is not None and s["end"] <= upto
        plan = {"symbol": sym, "rvol": round(float(s["cand"].get("rvol") or 0), 1), "price": r.get("last"),
                "side": r.get("side") or "LONG", "entry": r.get("entry"), "stop": r.get("stop"), "target": None,
                "since": s["start"], "score": s.get("score")}
        if r["state"] in ("waiting", "both"):
            why = "broke both ways in one candle: not traded" if r["state"] == "both" else (
                f"no entry from {LAST_ENTRY}: not traded today" if r.get("late") else "waiting for a break of the range")
            if swapped:
                why = f"swapped out at {s['end']} before a break"
            plans.append({**plan, "state": "skip" if (swapped or r["state"] == "both" or r.get("late")) else "wait", "status": why})
            continue
        risk = abs(r["entry"] - r["stop"])
        sgn = 1 if r["side"] == "LONG" else -1
        qty = int(min(equity * RISK_PCT / 100 / risk, equity * LEVERAGE / SLOTS / (r["fill"] * (1 + sgn * SLIP)))) if risk else 0
        if qty < 1:
            plans.append({**plan, "state": "skip", "status": "0 shares after sizing"})
            continue
        if r["state"] == "closed":
            exit_px, why, out_at = r["exit"], r["why"], r["out_at"]
        elif swapped:
            exit_px, why, out_at = r["last"], "swapped out", s["end"]
        elif final:
            exit_px, why, out_at = r["last"], "squared off 15:14", "15:14"
        else:
            exit_px, why, out_at = r["last"], "squared off 15:14", None          # still open: not an exit yet
        fin, fout, gross, cost = _money(r["side"], r["fill"], exit_px, qty, equity)
        t = {"sym": sym, "side": r["side"], "rvol": plan["rvol"], "qty": qty, "in_at": r["in_at"], "out_at": out_at or "15:14",
             "entry": round(fin, 2), "exit": round(fout, 2), "stop": round(r["stop"], 2), "target": None, "why": why,
             "r": round(sgn * (fout - fin) / risk, 2), "gross": round(gross, 2), "charges": round(cost, 2),
             "net": round(gross - cost, 2), "since": s["start"]}
        trades.append(t)
        if out_at is None:
            status = (f"past {r['lock_r']:g}R: stop raised, still running" if r["lock_r"] is not None
                      else f"in since {r['in_at']}, {r['open_r']:+.2f}R now")
            plans.append({**plan, "state": "active", "status": status})
        else:
            plans.append({**plan, "state": "stopped" if why == "stopped" else "closed", "status": f"{why} at {out_at}"})
    return {"trades": trades, "plans": plans, "swaps": swaps, "bench": bench,
            "picked": [s["cand"]["symbol"] for s in slots]}


def _bars(df, day: str) -> list[dict]:
    if df is None or len(df) == 0:
        return []
    d = df
    if getattr(d.index, "tz", None) is not None:
        d = d.tz_convert("Asia/Kolkata").tz_localize(None)
    d = d[d.index.normalize() == pd.Timestamp(day)]
    t = d.index.strftime("%H:%M")
    vol = d["volume"] if "volume" in d else [0] * len(d)
    return [{"t": tt, "o": float(o), "h": float(h), "l": float(l), "c": float(c), "v": float(v)}
            for tt, o, h, l, c, v in zip(t, d.open, d.high, d.low, d.close, vol) if tt >= "09:15"]


def _rows(passed) -> list[dict]:
    out = []
    for r in passed.to_dict("records"):
        out.append({k: (bool(r[k]) if k == "broke" else (round(float(r[k]), 4) if isinstance(r.get(k), (int, float, np.floating)) else r.get(k)))
                    for k in KEEP})
    return out


def update(frames, now: datetime | None = None) -> dict:
    """One run: compute the checks reached and not saved yet, replay the day, book it after the close.
    ``frames()`` → (intra, daily) as the ORB · RVOL ≥ 2 scan loaded them (cached: no Groww request of its own)."""
    from .intraday5 import BOOKS, record_orders
    from .scanner import scan
    from .scanner_server import config_from
    now = now or datetime.now(IST)
    st = load()
    if not st.get("started"):
        st["started"] = now.date().isoformat()
    intra, daily = frames()
    if not intra:
        return st
    last = max((df.index[-1] for df in intra.values() if len(df)), default=None)
    if last is None:
        return st
    last = last.tz_convert(IST) if getattr(last, "tz", None) is not None else last.tz_localize(IST)
    day = last.date().isoformat()
    as_of = (last + pd.Timedelta(minutes=5)).strftime("%H:%M")
    closed = now.date().isoformat() > day or now.time() > time(15, 30)
    upto = "15:15" if closed else as_of
    if day < st["started"] or any(d["day"] == day for d in st["days"]):
        save(st)
        return st
    td = st.get("today") or {}
    if td.get("day") != day:
        td = {"day": day, "checks": {}}
    cfg = config_from({**BOOKS["orb2"]["payload"], "top": 0})
    for T in CHECKS:
        if T in td["checks"] or T > upto:
            continue
        hh, mm = map(int, T.split(":"))
        at = datetime.combine(last.date(), time(hh, mm), IST)
        passed, _, info = scan(cfg, at=at, data=(intra, daily))
        if str(info.get("day")) != day:
            break
        td["checks"][T] = _rows(passed) if len(passed) else []
    if "09:30" not in td["checks"]:
        st["today"] = {**td, "as_of": as_of, "plans": [], "status": "range forming until 09:30"}
        save(st)
        return st
    cache: dict = {}

    def bars_of(sym):
        if sym not in cache:
            cache[sym] = _bars(intra.get(sym), day)
        return cache[sym]

    sim = simulate(td["checks"], bars_of, st["equity"], upto, final=closed)
    record_orders(st, BOOK, day, [t for t in sim["trades"]], now, final=closed)
    if closed:
        net = round(sum(t["net"] for t in sim["trades"]), 2)
        st["equity"] = round(st["equity"] + net, 2)
        st["days"].append({"day": day, "candidates": len(td["checks"]["09:30"]), "picked": sim["picked"],
                           "trades": sim["trades"], "net": net, "equity": st["equity"], "swaps": sim["swaps"]})
        st["today"] = None
    else:
        st["today"] = {**td, "as_of": as_of, "plans": sim["plans"], "swaps": sim["swaps"], "bench": sim["bench"]}
    st["updated"] = now.strftime("%d %b %Y %H:%M")
    save(st)
    return st


def view() -> dict:
    from .intraday5 import CAPITAL, _recent_orders
    st = load()
    days = st["days"]
    trades = [t for d in days for t in d["trades"]]
    eq = [CAPITAL] + [d["equity"] for d in days]
    peak, dd = eq[0], 0.0
    for v in eq:
        peak = max(peak, v)
        dd = min(dd, v / peak - 1)
    td = st.get("today")
    today = None if not td else {k: td.get(k) for k in ("day", "as_of", "plans", "status")}
    return {"capital": st["capital"], "started": st["started"], "equity": st["equity"],
            "ret": round(100 * (st["equity"] / st["capital"] - 1), 2), "days_traded": len(days), "trades": len(trades),
            "win": round(100 * sum(t["net"] > 0 for t in trades) / len(trades), 1) if trades else None,
            "avg_r": round(float(np.mean([t["r"] for t in trades])), 3) if trades else None,
            "charges": round(sum(t["charges"] for t in trades), 2), "max_dd": round(100 * dd, 2),
            "recent": days[-10:][::-1], "today": today, "updated": st.get("updated"), "book": BOOK, "label": LABEL,
            "backtest": BACKTEST, "rule": RULE, "orders": _recent_orders(st),
            "swaps": (td or {}).get("swaps") or (days[-1].get("swaps") if days else []) or [],
            "bench": (td or {}).get("bench") or []}
