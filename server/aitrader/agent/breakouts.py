"""The stock agent's own breakouts (user, 2 Jan 2027: "in breakout if use 9.45 window", "show their result also like traded strategy 9.45 and rsi").

Read from the every-stock scan the publisher saves every 15 minutes, NOT from a paper book: the agent read the ORB · RVOL ≥ 5 book until
2 Jan 2027, and that book was switched off on 24 Dec 2026, before the agent's first day. Its only "breakouts" were one old BOSCHLTD plan, sold
again on 28 Dec, 30 Dec and 1 Jan at a price the stock was nowhere near.

    WINDOWS  orb5: the 09:15-09:30 range. orb945: the 09:30-09:45 candle alone
    PICKS    the 5 loudest F&O stocks at the window's end: volume 5x the usual or more, ATR 14 between 2.5 and 6 % of the price, price 100 or more.
             Fixed by the first scan that has the whole window (saved about 3 minutes after it)
    ENTRY    the first side broken, 0.05 past the range, until 15:00. SL the range's other side, at most half an ATR away
    SKIPPED  a break in the 5 minutes after the window, before the scan is in: entered late those take nearly all of the rule away
             (runs/orb_late_entry_study.py, 2020-26, the day's first 3, after charges: 09:45 +0.098R a trade without them, +0.029R with them
             entered late; 09:30 +0.033R against +0.005R)
"""
from __future__ import annotations

import threading
from datetime import datetime

WINDOWS = {"orb5": ("09:15", "09:30", "09:35"), "orb945": ("09:30", "09:45", "09:50")}      # from, to, breaks count from
RVOL, ATR, LEAST_PRICE, PICKS, TICK = 5.0, (2.5, 6.0), 100.0, 5, 0.05
SOON = "broke out in the first 5 minutes, before the scan was in"


def side_of(bar: dict, hi: float, lo: float) -> str | None:
    """The side a candle broke; both in one candle: the side of its own direction."""
    up, dn = bar["h"] >= hi + TICK - 1e-6, bar["l"] <= lo - TICK + 1e-6
    return None if not (up or dn) else ("buy" if bar["c"] >= bar["o"] else "sell") if up and dn else "buy" if up else "sell"


def plans(scan: dict, source: str) -> list[dict] | None:
    """The window's picks from a scan, loudest first; None while the window isn't complete. ``broke``: [side, "HH:MM"] of the first candle
    after it that left the range."""
    a, b, _ = WINDOWS[source]
    last = f"{b[:3]}{int(b[3:]) - 5:02d}"
    out, ready = [], False
    for p in scan.get("picks") or []:
        bars = p.get("candles") or []
        inside = [c for c in bars if a <= c["t"] < b]
        if p.get("is_index") or not inside or inside[-1]["t"] != last or inside[0]["t"] != a:
            continue
        ready = True
        px, atr, rv = inside[-1]["c"], p.get("atr_rs") or 0, dict(p.get("rv") or []).get(b) or 0
        hi, lo = max(c["h"] for c in inside), min(c["l"] for c in inside)
        if lo <= 0 or rv < RVOL or px < LEAST_PRICE or not ATR[0] <= 100 * atr / px <= ATR[1] or min(hi - lo + TICK, atr / 2) <= 0.1 * atr:
            continue
        broke = next(([s, c["t"]] for c in bars if c["t"] >= b and (s := side_of(c, hi, lo))), None)
        out.append({"sym": p["symbol"], "rvol": round(rv, 1), "hi": hi, "lo": lo, "atr": atr, "broke": broke})
    return sorted(out, key=lambda x: -x["rvol"])[:PICKS] if ready else None


def signal(source: str, day: str, p: dict, side: str, at: str, price: float | None = None) -> dict:
    """A pick's break as the agent's signal; ``price``: the live price it was seen at (at or past the level)."""
    way = 1 if side == "buy" else -1
    level = p["hi"] + TICK if side == "buy" else p["lo"] - TICK
    stop = round(max(p["lo"], level - p["atr"] / 2) if side == "buy" else min(p["hi"], level + p["atr"] / 2), 2)
    entry = round(price if price is not None and way * (price - level) >= 0 else level, 2)
    risk = abs(entry - stop)
    return {"id": f"agent:{day}:{source}:{p['sym']}", "source": source, "sym": p["sym"], "side": side, "at": at, "entry": entry, "stop": stop,
            "target": round(entry + way * 2 * risk, 2), "rvol": p["rvol"], "stop_pct": round(100 * risk / entry, 3),
            "skip": SOON if at < WINDOWS[source][2] else None}


class Watch:
    """The day's picks and which of them have broken, from the scans and the live prices. Made again from the next scan after a restart."""

    def __init__(self) -> None:
        self.lock, self.day, self.picks = threading.Lock(), None, {}

    def scan(self, scan: dict) -> None:
        day = str((scan.get("info") or {}).get("day") or "")[:10]
        with self.lock:
            if day != self.day:
                self.day, self.picks = day, {}
            for src in WINDOWS:
                got = plans(scan, src)
                if got is None:
                    continue
                if src not in self.picks:
                    self.picks[src] = [{**p, "told": False} for p in got]
                    continue
                broke = {p["sym"]: p["broke"] for p in got}
                for p in self.picks[src]:
                    p["broke"] = p["broke"] or broke.get(p["sym"])

    def check(self, px: dict, now: datetime) -> list[dict]:
        """The breaks not told yet, as signals: one seen on the live price is entered at it, one only the candles show is skipped."""
        at, out = now.strftime("%H:%M"), []
        with self.lock:
            if self.day != now.date().isoformat() or not "09:30" <= at < "15:00":
                return []
            for src, rows in self.picks.items():
                for p in rows:
                    if p["told"]:
                        continue
                    last = (px.get(p["sym"]) or [None])[0]
                    if p["broke"]:
                        side, t = p["broke"]
                        s = signal(src, self.day, p, side, t)
                        s["skip"] = s["skip"] or "it broke out while the agent wasn't watching"
                    elif last is not None and (side := side_of({"o": p["lo"], "c": last, "h": last, "l": last}, p["hi"], p["lo"])):
                        s = signal(src, self.day, p, side, at, last)
                        p["broke"] = [side, at]
                    else:
                        continue
                    p["told"] = True
                    out.append(s)
        return out


def replay(scan: dict, trail_r, cost_r: float) -> list[dict]:
    """A finished day's signals with what each made, from its last scan: in at the level (a candle that opens past it: its open), a candle that
    touches the SL counts as stopped first, the SL moves only after a candle, out at 15:10's close. ``trail_r(source, best)``: panda.trail_r."""
    day, out = str((scan.get("info") or {}).get("day") or "")[:10], []
    bars = {p["symbol"]: p.get("candles") or [] for p in scan.get("picks") or []}
    for src in WINDOWS:
        for p in plans(scan, src) or []:
            if not p["broke"] or p["broke"][1] >= "15:00":
                continue
            side, t = p["broke"]
            after = [c for c in bars[p["sym"]] if t <= c["t"] <= "15:10"]
            s = signal(src, day, p, side, t, after[0]["o"])
            out.append({**s, **walk(after, s, trail_r, cost_r)})
    return out


def walk(after: list[dict], s: dict, trail_r, cost_r: float) -> dict:
    """How a trade from ``after``'s first candle on ended: {"exit", "ended", "r"} (and "trail", the SL's last place)."""
    way, risk, stop, moved = 1 if s["side"] == "buy" else -1, abs(s["entry"] - s["stop"]) or 0.05, s["stop"], None
    px, why = after[-1]["c"], f"squared off at {'15:14' if after[-1]['t'] >= '15:05' else after[-1]['t']}"
    for k, c in enumerate(after):
        bad, good = (c["l"], c["h"]) if way > 0 else (c["h"], c["l"])
        if way * (bad - stop) <= 0:
            px = c["o"] if k and way * (c["o"] - stop) < 0 else stop
            why = f"{'trailing stop' if moved else 'stopped out'} at {c['t']}"
            break
        to = trail_r(s["source"], way * (good - s["entry"]) / risk)
        if to is not None and way * (s["entry"] + way * to * risk - stop) > 0:
            stop = moved = round(s["entry"] + way * to * risk, 2)
    return {"exit": round(px, 2), "ended": why, "r": round(way * (px - s["entry"]) / risk - cost_r, 3), **({"trail": moved} if moved else {})}


WATCH = Watch()


def on_saved(key: str, data) -> None:
    """events.saved's hook: the scan of every stock was saved."""
    from ..cloud import ORB_ANY, snapshot_key
    if key == snapshot_key("POST", "/api/scan", ORB_ANY) and isinstance(data, dict):
        WATCH.scan(data)
