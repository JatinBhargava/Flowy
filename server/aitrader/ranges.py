"""The range watcher (events.py): breakouts on the tick, not at the next 20-second look (user, 24 Dec 2026: "do the event
driven archi"; plan phase 2).

    RANGES   from the Breakouts scan when it is saved (cloud.ORB_ANY: every F&O stock's opening range, 09:15–09:30, as
             the pages show it): range.formed, once a stock and a day.
    BREAKS   every second, from the feed's prices (live_px.PX): a price 0.05 past the range, as the pages' own rule
             (lib/scanner.ts livePlan): breakout.started, once a stock, a side and a day. The breakout alerts listen.
"""
from __future__ import annotations

import threading

from . import events

TICK = 0.05


class Ranges:
    def __init__(self):
        self.lock = threading.Lock()
        self.day: str | None = None
        self.rng: dict[str, tuple[float, float]] = {}
        self.broke: set[str] = set()

    def from_scan(self, scan: dict) -> int:
        """The opening ranges of a saved scan. Returns how many are known."""
        day = str(((scan or {}).get("info") or {}).get("day") or "")[:10]
        if not day:
            return 0
        got = {}
        for p in scan.get("picks") or []:
            lo, hi = p.get("or_low"), p.get("or_high")
            if p.get("or_done") and not p.get("is_index") and isinstance(lo, (int, float)) and isinstance(hi, (int, float)) and hi > lo > 0:
                got[p["symbol"]] = (float(lo), float(hi))
        with self.lock:
            if day != self.day:
                self.day, self.rng, self.broke = day, {}, set()
            new = [s for s in got if s not in self.rng]
            self.rng.update(got)
        for s in new:
            lo, hi = got[s]
            events.post("range.formed", f"range:{day}:OR:{s}", {"sym": s, "range": "OR", "low": lo, "high": hi})
        return len(self.rng)

    def check(self, px: dict[str, list[float]], day: str) -> list[str]:
        """Prices ({sym: [last, high, low]}) against the ranges: breakout.started for each new break. Returns them."""
        with self.lock:
            if day != self.day or not self.rng:
                return []
            todo = [(s, lo, hi) for s, (lo, hi) in self.rng.items() if s in px]
        out = []
        for s, lo, hi in todo:
            last = px[s][0]
            for side, past in (("up", last >= hi + TICK), ("down", last <= lo - TICK)):
                key = f"{s}:{side}"
                if past and key not in self.broke:
                    with self.lock:
                        self.broke.add(key)
                    events.post("breakout.started", f"breakout:{day}:OR:{s}:{side}",
                                {"sym": s, "range": "OR", "side": side, "price": last, "level": hi if side == "up" else lo})
                    out.append(key)
        return out


RANGES = Ranges()


def on_saved(key: str, data) -> None:
    """events.saved's hook: the scan of every stock was saved."""
    from .cloud import ORB_ANY, snapshot_key
    if key == snapshot_key("POST", "/api/scan", ORB_ANY) and isinstance(data, dict):
        RANGES.from_scan(data)
