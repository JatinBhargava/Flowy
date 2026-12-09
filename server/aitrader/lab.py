"""The Lab page: paper experiments kept apart from the Watchlist (user, 9 Dec 2026). Paper only.

    breakeven   ORB · RVOL ≥ 5 with the stop moved to the entry at 1R (aitrader/intraday5.py LAB_BOOKS["orb5be"]):
                the Watchlist's ORB trades, re-run with the breakeven, and what each made without it
    breakeven2  the same with the ORB · RVOL ≥ 2 trades (LAB_BOOKS["orb2be"]), on its own scan
    nifty_orb   the 60-minute NIFTY opening-range breakout from the "ORB Part 1" video (aitrader/nifty_orb.py)

Nothing here is read or written by the Watchlist's agent (aitrader/picks.py): the Lab has its own update step, its own
state files (runs/paper/intraday5_be.json, intraday5_rvol2_be.json, nifty_orb.json) and its own answer (/api/lab). A failure here
leaves the Watchlist untouched.
"""
from __future__ import annotations

import logging
import threading
from datetime import datetime, time

from .config import IST

log = logging.getLogger(__name__)


class Lab:
    def __init__(self, scan, nifty1m, scan2=None):
        self.scan = scan                  # (cached) → the ORB scan with the ORB · RVOL ≥ 5 payload (candles included)
        self.scan2 = scan2                # (cached) → the same with the ORB · RVOL ≥ 2 payload, for the second breakeven book
        self.nifty1m = nifty1m            # () → NIFTY 50's 1-minute candles today
        self.lock = threading.Lock()
        self.last: datetime | None = None
        self.errors: dict[str, str] = {}

    def update(self, min_gap_s: float = 240) -> None:
        """Refresh the experiments (at most every few minutes). Each one fails on its own."""
        now = datetime.now(IST)
        if self.last and (now - self.last).total_seconds() < min_gap_s:
            return
        if not self.lock.acquire(blocking=False):
            return
        try:
            self.last = now
            if now.weekday() < 5 and now.time() >= time(9, 35):
                from . import intraday5
                for key, book, scan in (("breakeven", "orb5be", self.scan), ("breakeven2", "orb2be", self.scan2)):
                    if scan is None:
                        continue
                    try:
                        s = scan(True)
                        if now.time() > time(15, 30):
                            intraday5.settle(s, now, book=book)
                        else:
                            intraday5.live(s, now, book=book)
                        self.errors.pop(key, None)
                    except Exception as exc:                              # noqa: BLE001
                        log.exception("lab: %s book failed", book)
                        self.errors[key] = f"{type(exc).__name__}: {exc}"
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
        return {"ok": True, "breakeven": intraday5.view("orb5be"), "breakeven2": intraday5.view("orb2be"),
                "nifty_orb": nifty_orb.view(),
                "errors": self.errors, "updated": self.last.strftime("%d %b %Y %H:%M") if self.last else None}


# ---------------------------------------------------------------------------------------------- exit / trailing tests
# Two backtests on the same 3,379 ORB · RVOL ≥ 5 trades (5 a day, ₹2L, Groww 5-minute 2020–26, charges + slippage), only
# the exit changing: runs/orb_trail_study.py (trailing stops, 7 Dec 2026) and runs/orb_partial_study.py (the user's plan:
# half at T1, breakeven, ATR trail; 9 Dec 2026). Built on this computer; published with `aitrader cloud results`.
TRAIL_NAMES = {
    "fixed (live)": None,
    "ATR 0.25 trail + 2R": "Trail ¼ daily ATR behind the best price, 2R target",
    "ATR 0.5 trail + 2R": "Trail ½ daily ATR, 2R target",
    "ATR 0.75 trail + 2R": "Trail ¾ daily ATR, 2R target",
    "ATR 0.25 trail, no target": "Trail ¼ daily ATR, no target",
    "ATR 0.5 trail, no target": "Trail ½ daily ATR, no target",
    "ATR 0.75 trail, no target": "Trail ¾ daily ATR, no target",
    "1R trail + 2R": "Trail 1R behind the best price, 2R target",
    "1R trail, no target": "Trail 1R, no target",
    "step: BE at 1R, lock +1R at 2R…, no target": "Step: breakeven at 1R, lock +1R at 2R…, no target",
    "step + 3R target": "Step trail, 3R target",
}
PARTIAL_NAMES = {
    "live: stop / 2R / 15:15": None,
    "YOUR PLAN: ½ at 1R, BE, ATR×2 trail, T2 2R": "Your plan: ½ at 1R, breakeven, trail 2 × 5-min ATR, T2 2R",
    "your plan, T2 3R": "Your plan with T2 3R",
    "your plan, no T2 (trail to 15:15)": "Your plan, no T2 (trail until 15:15)",
    "your plan, trail moved every 15 min": "Your plan, trail moved every 15 minutes",
    "your plan, ATR×1.5": "Your plan, trail 1.5 × ATR",
    "your plan, ATR×3": "Your plan, trail 3 × ATR",
    "your plan, ATR×3, T2 3R": "Your plan, trail 3 × ATR, T2 3R",
    "your plan, T1 1.5R": "Your plan with T1 at 1.5R",
    "½ at 1R, BE, rest at 2R (no trail)": "½ at 1R, breakeven, rest at 2R (no trail)",
    "½ at 1R, rest keeps its stop, 2R (no BE)": "½ at 1R, rest keeps its stop (no breakeven)",
    "all: BE at 1R, 2R (no partial)": "Breakeven at 1R, 2R target (the Lab's ORB · Breakeven)",
}


def exit_results(runs=None) -> dict:
    """Both exit studies as one table for the Lab page, the live exit first."""
    import json
    from pathlib import Path
    runs = Path(runs or "runs")
    out, base = [], None
    for fname, names, group in (("orb_partial_study.json", PARTIAL_NAMES, "Partial booking, breakeven and ATR trail"),
                                ("orb_trail_study.json", TRAIL_NAMES, "Trailing stops")):
        try:
            res = json.loads((runs / fname).read_text())
        except (OSError, ValueError):
            continue
        for key, label in names.items():
            r = res.get(key)
            if not r:
                continue
            row = {"name": label or "Live exit: stop at the other side, 2R target, out at 15:15", "group": group,
                   "live": label is None, "trades": r["trades"], "avg_r": r["avg_r"], "train_r": r.get("train_r"),
                   "test_r": r.get("test_r"), "end": r.get("end", round(200_000 + r["net"])), "max_dd": r["max_dd"],
                   "pos_years": r["pos_years"], "win": r.get("win"), "exits": r.get("exits")}
            if label is None:
                base = base or row
                continue
            out.append(row)
    if base is None:
        return {"ok": False, "error": "The exit studies have not been run on this computer"}
    out.sort(key=lambda x: -x["end"])
    return {"ok": True, "base": base, "rows": out, "trades": base["trades"], "capital": 200_000,
            "period": "2020–2026", "source": "Groww 5-minute candles, Groww charges and 0.05% slippage a fill"}


# ------------------------------------------------------------------------------------------ options ORB with OI rules
def options_results(runs=None) -> dict:
    """runs/nifty_oi_orb.py: the user's options rules (9 Dec 2026), every variant, for the Lab page."""
    import json
    from pathlib import Path
    try:
        res = json.loads((Path(runs or "runs") / "nifty_oi_orb.json").read_text())
    except (OSError, ValueError):
        return {"ok": False, "error": "The options test has not been run on this computer yet"}
    return {"ok": True, "built": res.get("built"), "rows": res.get("rows", []), "lot": 75, "period": "2020–2026",
            "source": "Groww 1-minute NIFTY and option candles with open interest; buyer's charges + 0.3 pts slippage a side",
            "exits": {"A": "spot closes back beyond the other side of the range, else 15:15",
                      "B": "premium −30% stop / +60% target, else 15:15"}}
