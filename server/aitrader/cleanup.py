"""The clean-up batch (user, 24 Dec 2026: "what we can delete at end of the day"; "for clean create a batch system also
which i can manual also only for me on website and app with customization like day and other important thing").

Each kind of data is kept as long as its setting says, then goes. Every night after the close (settings "nightly", "at")
and whenever the owner runs it from the website or the app (order_service.py: GET /orders/cleanup, POST
/orders/cleanup/settings, POST /orders/cleanup/run). A preview ("dry") counts what would go and deletes nothing.

    stock_pages        days without a rebuild (a stock no longer followed)      table
    day_history        days                                                       table
    events             days                                                       table
    alert_deliveries   days                                                       table
    telegram_codes     days (one-time codes)                                      table
    scans              a past day's Breakouts scan files: from this many days back, only the "scan_times" and the
                       day's last stay (about 30 MB a day becomes about 1); housekeep() still drops all after 30 days
    orb_live           the feed recording test's files: days
    event_logs         the event bus's logs: days;  failed_events: its failed-event files: days
Never: the record book, picks, watchlists, paper accounts, Telegram links, real orders, daily candles.
Settings in runs/cleanup.json, each run in runs/cleanup-log.json (the last 30).
"""
from __future__ import annotations

import json
import logging
import re
import threading
import urllib.parse
from datetime import datetime, timedelta
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.cleanup")

SETTINGS = Path("runs/cleanup.json")
LOG = Path("runs/cleanup-log.json")
# kind → (what it is, default days, least, most)
KINDS: dict[str, tuple[str, int, int, int]] = {
    "stock_pages": ("table", 30, 7, 365),
    "day_history": ("table", 365, 30, 3650),
    "events": ("table", 90, 7, 365),
    "alert_deliveries": ("table", 30, 7, 365),
    "telegram_codes": ("table", 1, 1, 30),
    "scans": ("files", 1, 1, 30),
    "orb_live": ("files", 7, 1, 90),
    "event_logs": ("files", 7, 1, 90),
    "failed_events": ("files", 30, 7, 365),
}
DEFAULT = {"nightly": True, "at": "16:45", "scan_times": ["09:30", "09:45"],
           "keep": {k: v[1] for k, v in KINDS.items()}, "on": {k: True for k in KINDS}}
_lock = threading.Lock()


# ---------------------------------------------------------------- settings
def settings(path: Path = SETTINGS) -> dict:
    """The saved settings over the defaults, each value checked (a hand-edited file cannot break the night)."""
    try:
        saved = json.loads(path.read_text())
    except Exception:                                                  # noqa: BLE001 - none yet, or unreadable
        saved = {}
    return check({**DEFAULT, **saved, "keep": {**DEFAULT["keep"], **(saved.get("keep") or {})},
                  "on": {**DEFAULT["on"], **(saved.get("on") or {})}})


def check(s: dict) -> dict:
    """Settings made safe: known kinds only, days within each kind's limits, times as HH:MM."""
    keep, on = {}, {}
    for k, (_, d, lo, hi) in KINDS.items():
        try:
            keep[k] = min(hi, max(lo, int((s.get("keep") or {}).get(k, d))))
        except (TypeError, ValueError):
            keep[k] = d
        on[k] = bool((s.get("on") or {}).get(k, True))
    hhmm = lambda v, d: v if isinstance(v, str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v) else d   # noqa: E731
    times = [t for t in (s.get("scan_times") or []) if isinstance(t, str) and re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", t)]
    at = hhmm(s.get("at"), DEFAULT["at"])
    if at < "15:45":                                                   # never in market hours: after the close only
        at = DEFAULT["at"]
    return {"nightly": bool(s.get("nightly", True)), "at": at, "scan_times": sorted(set(times))[:6],
            "keep": keep, "on": on}


def save_settings(body: dict, path: Path = SETTINGS) -> dict:
    s = check({**settings(path), **{k: v for k, v in (body or {}).items() if k in DEFAULT}})
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(s, indent=1))
    return s


def history(path: Path = LOG, n: int = 30) -> list[dict]:
    try:
        return json.loads(path.read_text())[:n]
    except Exception:                                                  # noqa: BLE001
        return []


# ---------------------------------------------------------------- the work
def _at(t: datetime) -> str:
    return urllib.parse.quote(t.isoformat(timespec="seconds"))


def _table_query(kind: str, days: int, now: datetime) -> str:
    cut = now - timedelta(days=days)
    return {"stock_pages": f"built_at=lt.{_at(cut)}", "day_history": f"day=lt.{cut.date()}", "events": f"day=lt.{cut.date()}",
            "alert_deliveries": f"sent_at=lt.{_at(cut)}", "telegram_codes": f"created_at=lt.{_at(cut)}"}[kind]


def thin_scans(now: datetime, folder: Path = Path("runs/scans"), days: int = 1, keep_times=("09:30", "09:45"),
               dry: bool = False) -> int:
    """Scan files of days at least ``days`` back: only ``keep_times`` and the day's last stay (each with its -all file).
    Returns how many went (would go)."""
    cut = (now - timedelta(days=days - 1)).strftime("%Y%m%d")
    keep = {t.replace(":", "") for t in keep_times}
    by_day: dict[str, list[tuple[str, Path]]] = {}
    for p in folder.glob("scan-*.csv"):
        m = re.match(r"scan-(\d{8})-(\d{4})", p.name)
        if m and m.group(1) < cut:
            by_day.setdefault(m.group(1), []).append((m.group(2), p))
    gone = 0
    for files in by_day.values():
        last = max(t for t, _ in files)
        for t, p in files:
            if t not in keep and t != last:
                if not dry:
                    p.unlink(missing_ok=True)
                gone += 1
    return gone


def old_files(now: datetime, folder: Path, pattern: str, days: int, dry: bool = False) -> int:
    """Files in ``folder`` matching ``pattern`` whose name's date (YYYYMMDD) is more than ``days`` back."""
    cut = (now - timedelta(days=days)).strftime("%Y%m%d")
    gone = 0
    for p in folder.glob(pattern):
        m = re.search(r"(\d{8})", p.name)
        if m and m.group(1) < cut:
            if not dry:
                p.unlink(missing_ok=True)
            gone += 1
    return gone


def run(sb, now: datetime | None = None, dry: bool = False, only: list[str] | None = None, by: str = "nightly",
        s: dict | None = None) -> dict:
    """The clean-up with the settings (``s``, else the saved ones); ``only``: these kinds; ``dry``: count, delete nothing.
    Returns {kind: how many went (would go), or an error}. Never raises; each run is logged."""
    from . import events
    now = now or datetime.now(IST)
    s = s or settings()
    want = [k for k in KINDS if s["on"].get(k) and (not only or k in only)]
    out: dict[str, object] = {}
    with _lock:
        for k in want:
            days = s["keep"][k]
            try:
                if KINDS[k][0] == "table":
                    q = _table_query(k, days, now)
                    n = sb.count(k, q)
                    if n and not dry:
                        sb.remove(k, q)
                    out[k] = n if n is not None else "no table yet"
                elif k == "scans":
                    out[k] = thin_scans(now, days=days, keep_times=s["scan_times"], dry=dry)
                elif k == "orb_live":
                    out[k] = old_files(now, Path("runs/orb_live"), "*-????????.json", days, dry)
                elif k == "event_logs":
                    out[k] = old_files(now, events.DIR, "????????-*.jsonl", days, dry)
                elif k == "failed_events":
                    out[k] = old_files(now, events.DIR, "failed-????????.jsonl", days, dry)
            except Exception as exc:                                   # noqa: BLE001 - the others still go
                log.warning("cleanup: %s failed (%s)", k, str(exc)[:120])
                out[k] = f"error: {str(exc)[:120]}"
        entry = {"at": now.isoformat(timespec="seconds"), "by": by, "dry": dry, "result": out}
        if by == "preview":                                            # the page's own look: not a run to keep
            return entry
        try:
            LOG.parent.mkdir(parents=True, exist_ok=True)
            LOG.write_text(json.dumps([entry] + history(n=29), indent=1))
        except OSError:
            log.warning("cleanup: the run not logged")
    log.info("clean-up (%s%s): %s", by, ", preview" if dry else "", out)
    return entry
