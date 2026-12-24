"""The nightly clean-up after the close (user, 24 Dec 2026: "what we can delete at end of the day", "table split"). Each
kind of data is kept as long as it is needed, then goes (supabase/split.sql has the tables):

    stock_pages        30 days without a rebuild (a stock no longer followed)
    day_history        a year
    events             90 days          alert_deliveries   30 days          telegram_codes   a day (one-time codes)
    runs/scans         a past day keeps its 09:30, 09:45 and last scan only (about 30 MB a day becomes about 1);
                       the publisher's housekeep() still drops all after 30 days
    runs/orb_live      the feed recording test: 7 days
    runs/events        the event logs: 7 days, failed events 30 (events.housekeep)
Never: the record book, picks, watchlists, paper accounts, Telegram links, real orders, daily candles.
"""
from __future__ import annotations

import logging
import re
import urllib.parse
from datetime import datetime, timedelta
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.cleanup")

KEEP_SCAN_TIMES = ("0930", "0945")


def _at(t: datetime) -> str:
    return urllib.parse.quote(t.isoformat(timespec="seconds"))


def cloud(sb, now: datetime) -> list[str]:
    """The tables past their age. Returns what was asked."""
    asks = [("stock_pages", f"built_at=lt.{_at(now - timedelta(days=30))}"),
            ("day_history", f"day=lt.{(now - timedelta(days=365)).date()}"),
            ("events", f"day=lt.{(now - timedelta(days=90)).date()}"),
            ("alert_deliveries", f"sent_at=lt.{_at(now - timedelta(days=30))}"),
            ("telegram_codes", f"created_at=lt.{_at(now - timedelta(days=1))}")]
    done = []
    for table, q in asks:
        try:
            sb.remove(table, q)
            done.append(table)
        except Exception as exc:                                       # noqa: BLE001 - the others still go
            log.warning("cleanup: %s not cleaned (%s)", table, str(exc)[:120])
    return done


def thin_scans(now: datetime, folder: Path = Path("runs/scans")) -> int:
    """A past day's scan files: its 09:30, 09:45 and last scan stay (each with its -all file). Returns how many went."""
    today = now.strftime("%Y%m%d")
    by_day: dict[str, list[tuple[str, Path]]] = {}
    for p in folder.glob("scan-*.csv"):
        m = re.match(r"scan-(\d{8})-(\d{4})", p.name)
        if m and m.group(1) < today:
            by_day.setdefault(m.group(1), []).append((m.group(2), p))
    gone = 0
    for files in by_day.values():
        keep = set(KEEP_SCAN_TIMES) | {max(t for t, _ in files)}
        for t, p in files:
            if t not in keep:
                p.unlink(missing_ok=True)
                gone += 1
    return gone


def old_files(now: datetime, folder: Path = Path("runs/orb_live"), days: int = 7) -> int:
    """The feed recording test's files older than ``days``."""
    gone = 0
    cut = (now - timedelta(days=days)).strftime("%Y%m%d")
    for p in folder.glob("*-????????.json"):
        m = re.search(r"(\d{8})\.json$", p.name)
        if m and m.group(1) < cut:
            p.unlink(missing_ok=True)
            gone += 1
    return gone


def run(sb, now: datetime | None = None) -> dict:
    """All of it. Never raises."""
    from . import events
    now = now or datetime.now(IST)
    out = {}
    for name, f in (("tables", lambda: cloud(sb, now)), ("scans", lambda: thin_scans(now)),
                    ("orb_live", lambda: old_files(now)), ("event_logs", lambda: events.housekeep(now))):
        try:
            out[name] = f()
        except Exception as exc:                                       # noqa: BLE001
            log.warning("cleanup: %s failed (%s)", name, str(exc)[:120])
    log.info("nightly clean-up: %s", out)
    return out
