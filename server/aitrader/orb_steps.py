"""The ORB page's percent rule (user, 24 Dec 2026: "stop using r concept for now 1% up from the breakout means 1T then 2T
so on so forth", and the stop at the "low of 9.15 candle" for a buy, its high for a sell).

    entry   0.05 beyond the range candle (09:15-09:30, or 09:30-09:45), the side broken first
    stop    the other end of that candle; no 0.5 ATR limit
    T1 T2   1 %, 2 % ... from the breakout price; nothing is sold there
    raise   once T2 is reached the stop moves to the breakout price, at T3 to T1, at T4 to T2 ... BACK steps behind,
            from the next 5-minute candle on (runs/orb_ladder_study.py)
    out     at the stop, or at 15:14-15:15

Paper and the ORB page only: production/src/lib/orb-second.ts has the same rule. scanner.plan() and the automatic orders
(autotrade.py) keep their own."""
from __future__ import annotations

from math import floor

STEP, BACK, TICK = 1.0, 2, 0.05


def levels(hi: float, lo: float, long: bool) -> tuple[float, float]:
    """(entry, first stop) of one side of the range."""
    return (round(hi + TICK, 2), round(lo, 2)) if long else (round(lo - TICK, 2), round(hi, 2))


def at(entry: float, long: bool, n: int) -> float:
    """The price of Tn; n = 0: the breakout price."""
    return round(entry * (1 + (1 if long else -1) * n * STEP / 100), 2)


def reached(entry: float, long: bool, price: float) -> int:
    """The highest T a price has reached."""
    return max(0, floor((1 if long else -1) * (price / entry - 1) * 100 / STEP + 1e-9))


def raised(entry: float, stop: float, long: bool, top: int) -> float:
    """The stop once ``top`` was reached; it never moves back."""
    if top < BACK:
        return stop
    s = at(entry, long, top - BACK)
    return max(stop, s) if long else min(stop, s)


def walk(bars: list[dict], entry: float, stop: float, long: bool) -> dict:
    """The trade from its entry candle (``bars[0]``) on: {"top", "stop" (now), "exit", "k", "why"}; why: "stop" (the
    first stop), "trail" (a raised one) or None (still in at the last candle's close). Inside one candle the stop comes
    first; a candle that opens beyond it is filled at its open."""
    top, s = 0, stop
    for k, b in enumerate(bars):
        if (b["l"] <= s) if long else (b["h"] >= s):
            px = (min(b["o"], s) if long else max(b["o"], s)) if k else s
            return {"top": top, "stop": s, "exit": px, "k": k, "why": "stop" if s == stop else "trail"}
        top = max(top, reached(entry, long, b["h"] if long else b["l"]))
        s = raised(entry, s, long, top)
    return {"top": top, "stop": s, "exit": bars[-1]["c"], "k": len(bars) - 1, "why": None}


def out_at(top: int, why: str | None) -> str:
    """Where a trade ended, in words: "stopped", "out at T1", "out at the entry price"."""
    if why == "stop":
        return "stopped"
    return f"out at T{top - BACK}" if top > BACK else "out at the entry price"
