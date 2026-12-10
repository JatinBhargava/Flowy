"""The website's data from the order droplet (user, 10 Dec 2026): the cloud job's work, run on the droplet. Paper only.

The scheduled cloud job (a Cloudflare cron starting GitHub Actions, aitrader/cloud.py) starts from scratch every 15
minutes: restore the state, install, load the candles, answer the pages, save, exit. This service runs the same jobs
(cloud.JOBS, cloud.run_job) in one long-running process on the droplet, next to the order service:

    live    every 5 minutes, 60 s after each 5-minute close (09:16 … 15:21): the candles already held are reused, so
            a run downloads only today's; none starts from 09:24 to 09:35, so the real-order plan's 09:31 scan
            has Groww to itself (the first run after the range is 09:36)
    daily   16:30 (the daily board), as the cloud job
    closed  a weekday with no candles by 09:45 (a holiday): nothing more that day, as the cloud job

After every job the paper state goes to Supabase as the cloud job leaves it, so the cloud job can take over at any time.
A heartbeat (snapshot "clock:publisher", every 5 minutes) tells the Cloudflare clock to start nothing while this runs;
if this stops, the clock starts the cloud job again within 15 minutes (cloudflare/src/index.js).
After the daily job it exits and systemd starts a fresh one: the board build leaves most of a 1 GB droplet held,
and the order service must have room at 09:31. Once a day it also deletes old candle caches (data/scanner keeps a full 20-session copy per day) and scan files.

Needs SUPABASE_URL and SUPABASE_SERVICE_KEY in .env (the write key). Run: python -m aitrader.publisher
"""
from __future__ import annotations

import json
import logging
import time as _time
from datetime import datetime, time, timedelta
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.publisher")

STATE = Path("runs/publisher.json")
HEARTBEAT_KEY = "clock:publisher"
EVERY_MIN, OFFSET_S = 5, 60                      # a live run 60 s after each 5-minute close
FIRST, LAST = time(9, 15), time(15, 20)          # 5-minute marks with a live run (09:16 … 15:21)
QUIET = (time(9, 24), time(9, 36))               # no run starts here: the real-order plan scans at 09:31 (a run
                                                 # takes ~2–4 minutes, so one starting at 09:26 would still be fetching; and none
                                                 # until the plan is made, see plan_pending)
DAILY_AT = time(16, 30)
BEAT_S = 300
KEEP_CACHE_FILES = 3                             # newest data/scanner day caches kept per kind (each holds 20 sessions)
KEEP_SCAN_DAYS = 30
ORDERS = Path("runs/autotrade")                  # the order service's state and day records (same working directory)
PLAN_WAIT_UNTIL = time(9, 45)                    # after the quiet window, wait for the real-order plan until here


def due(now: datetime, st: dict) -> tuple[str, str] | None:
    """(job, slot) to run now, or None. st: today's {"day", "done": [slots], "closed"}. Only the latest live slot is
    run: when a run overran, the missed ones are skipped, not queued."""
    if now.weekday() >= 5 or st.get("closed") or QUIET[0] <= now.time() < QUIET[1]:
        return None
    done = set(st.get("done") or [])
    t = now.time()
    if t >= DAILY_AT:
        return None if "daily" in done else ("daily", "daily")
    mark = now.replace(second=0, microsecond=0)
    mark -= timedelta(minutes=mark.minute % EVERY_MIN)
    start = mark + timedelta(seconds=OFFSET_S)
    if now < start:                                              # this mark's run isn't due yet: the previous mark's
        mark -= timedelta(minutes=EVERY_MIN)
        start -= timedelta(minutes=EVERY_MIN)
    if not FIRST <= mark.time() <= LAST:
        return None
    slot = mark.strftime("%H:%M")
    return None if slot in done else ("live", slot)


def plan_pending(now: datetime, base: Path = ORDERS) -> bool:
    """True while the order service (shadow or live) has not made today's 09:31 plan yet, from the end of the quiet
    window to PLAN_WAIT_UNTIL: a live run then would scan Groww at the same time as the plan (10 Dec 2026: the plan
    slipped to 09:36 under another scan). Off, or past PLAN_WAIT_UNTIL: never waits."""
    if not QUIET[1] <= now.time() < PLAN_WAIT_UNTIL:
        return False
    try:
        st = json.loads((base / "state.json").read_text())
    except (OSError, ValueError):
        return False
    if st.get("mode") not in ("shadow", "live") or st.get("strategy") not in ("orb2", "orb5"):
        return False
    try:
        rec = json.loads((base / f"{now.date().isoformat()}.json").read_text())
    except (OSError, ValueError):
        return True
    return not rec.get("planned_at")


def load_state(day: str) -> dict:
    try:
        st = json.loads(STATE.read_text())
    except (OSError, ValueError):
        st = {}
    return st if st.get("day") == day else {"day": day, "done": [], "closed": False}


def save_state(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st))


def housekeep(cache: Path = Path("data/scanner"), scans: Path = Path("runs/scans"), now: datetime | None = None) -> int:
    """Delete candle caches past the newest KEEP_CACHE_FILES of each kind, and scan files older than KEEP_SCAN_DAYS.
    Returns how many files went."""
    import re
    now = now or datetime.now(IST)
    gone = 0
    kinds: dict[str, list[Path]] = {}
    for p in cache.glob("*.pkl"):
        m = re.fullmatch(r"(daily|intra-hist)-(\d{8})(.*)\.pkl", p.name)
        if m:
            kinds.setdefault(m.group(1) + m.group(3), []).append(p)
    for files in kinds.values():
        for p in sorted(files, key=lambda x: x.name)[:-KEEP_CACHE_FILES]:
            p.unlink(missing_ok=True)
            gone += 1
    cut = (now - timedelta(days=KEEP_SCAN_DAYS)).strftime("%Y%m%d")
    for p in scans.glob("scan-*.csv"):
        m = re.match(r"scan-(\d{8})-", p.name)
        if m and m.group(1) < cut:
            p.unlink(missing_ok=True)
            gone += 1
    return gone


def beat(sb, job: str | None = None, failed: int | None = None) -> None:
    try:
        sb.put(HEARTBEAT_KEY, {"at": datetime.now(IST).isoformat(timespec="seconds"), "job": job, "failed": failed})
    except Exception:                                                    # noqa: BLE001
        log.warning("heartbeat not saved", exc_info=True)


def main() -> None:
    from .cloud import Session, run_job
    from .secrets import load_env
    import os

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    load_env()
    if not os.environ.get("SUPABASE_URL") or not os.environ.get("SUPABASE_SERVICE_KEY"):
        log.error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be in .env: waiting 10 minutes, then trying again")
        _time.sleep(600)
        return                                                           # systemd starts it again
    s, s_day, last_beat, kept = None, None, 0.0, None
    pulled, waited = False, None
    while True:
        now = datetime.now(IST)
        today = now.date().isoformat()
        try:
            if s is None or s_day != today:                             # a fresh session (candles, board) each day
                if s is not None:
                    s.close()
                s, s_day = Session(pull=not pulled), today
                pulled = True
                log.info("session for %s ready", today)
            if kept != today and now.time() >= time(8, 30):
                log.info("housekeeping: %s old files deleted", housekeep(now=now))
                kept = today
            if _time.time() - last_beat >= BEAT_S:
                beat(s.sb)
                last_beat = _time.time()
            st = load_state(today)
            got = due(now, st)
            if got and got[0] == "live" and plan_pending(now):
                if waited != today:
                    log.info("waiting for the real-order plan before the first scan after the range")
                    waited = today
                got = None
            if got:
                job, slot = got
                t0 = _time.time()
                log.info("%s (%s) starts", job, slot)
                try:
                    failed, closed = run_job(s, job)
                except Exception:                                        # noqa: BLE001
                    log.exception("%s (%s) failed", job, slot)
                    failed, closed = -1, False
                st = load_state(today)
                st["done"] = sorted(set(st["done"]) | {slot})
                st["closed"] = st.get("closed") or closed
                save_state(st)
                try:
                    s.sb.push_state()                                    # the cloud job can take over from here
                except Exception:                                        # noqa: BLE001
                    log.exception("state not saved to Supabase")
                beat(s.sb, job, failed)
                last_beat = _time.time()
                log.info("%s (%s) done in %ss, %s not saved", job, slot, round(_time.time() - t0), failed)
                if job == "daily":                                       # the board build leaves ~900 MB held on a
                    s.close()                                            # 1 GB droplet: exit, systemd starts a small
                    log.info("exiting after the daily job: a fresh process for tomorrow")   # one (the state is saved)
                    return
                continue
        except Exception:                                                # noqa: BLE001
            log.exception("publisher loop")
        _time.sleep(15)


if __name__ == "__main__":
    main()
    logging.shutdown()
    import os
    os._exit(0)                                   # a leftover worker thread must not keep the old process alive
