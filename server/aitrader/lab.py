"""The Lab page: paper experiments kept apart from the Watchlist (user, 9 Dec 2026). Paper only.

    breakeven   ORB · RVOL ≥ 5 with the stop moved to the entry at 1R (aitrader/intraday5.py LAB_BOOKS["orb5be"]):
                the Watchlist's ORB trades, re-run with the breakeven, and what each made without it
    nifty_orb   the 60-minute NIFTY opening-range breakout from the "ORB Part 1" video (aitrader/nifty_orb.py)

Nothing here is read or written by the Watchlist's agent (aitrader/picks.py): the Lab has its own update step, its own
state files (runs/paper/intraday5_be.json, runs/paper/nifty_orb.json) and its own answer (/api/lab). A failure here
leaves the Watchlist untouched.
"""
from __future__ import annotations

import logging
import threading
from datetime import datetime, time

from .config import IST

log = logging.getLogger(__name__)


class Lab:
    def __init__(self, scan, nifty1m):
        self.scan = scan                  # (cached) → the ORB scan with the ORB · RVOL ≥ 5 payload (candles included)
        self.nifty1m = nifty1m            # () → NIFTY 50's 1-minute candles today
        self.lock = threading.Lock()
        self.last: datetime | None = None
        self.errors: dict[str, str] = {}

    def update(self, min_gap_s: float = 240) -> None:
        """Refresh both experiments (at most every few minutes). Each one fails on its own."""
        now = datetime.now(IST)
        if self.last and (now - self.last).total_seconds() < min_gap_s:
            return
        if not self.lock.acquire(blocking=False):
            return
        try:
            self.last = now
            if now.weekday() < 5 and now.time() >= time(9, 35):
                from . import intraday5
                try:
                    s = self.scan(True)
                    if now.time() > time(15, 30):
                        intraday5.settle(s, now, book="orb5be")
                    else:
                        intraday5.live(s, now, book="orb5be")
                    self.errors.pop("breakeven", None)
                except Exception as exc:                                  # noqa: BLE001
                    log.exception("lab: breakeven book failed")
                    self.errors["breakeven"] = f"{type(exc).__name__}: {exc}"
            if now.weekday() < 5 and now.time() >= time(10, 15):
                from . import nifty_orb
                try:
                    nifty_orb.update(self.nifty1m(), now)
                    self.errors.pop("nifty_orb", None)
                except Exception as exc:                                  # noqa: BLE001
                    log.exception("lab: nifty_orb failed")
                    self.errors["nifty_orb"] = f"{type(exc).__name__}: {exc}"
        finally:
            self.lock.release()

    def view(self) -> dict:
        from . import intraday5, nifty_orb
        return {"ok": True, "breakeven": intraday5.view("orb5be"), "nifty_orb": nifty_orb.view(),
                "errors": self.errors, "updated": self.last.strftime("%d %b %Y %H:%M") if self.last else None}
