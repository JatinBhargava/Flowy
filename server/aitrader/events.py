"""The event bus: things happen, they become events, and whoever cares reacts at once (user, 24 Dec 2026: "do the event
driven archi"; the plan: docs/diagrams/flowy-event-driven-plan.png). In-process: no Kafka, no Redis on a 1 GB droplet.

    POST      bus.post(topic, id, data): the event is written to the day's log FIRST (runs/events/<day>-<bus>.jsonl),
              then a copy goes to every listener of its topic. An id already seen today is a duplicate: ignored.
    LISTEN    bus.listen(topics, name, fn): each listener has its own thread and queue, so a slow or broken one never
              holds the others. fn must be safe to run twice (the same event can come again after a restart).
    RETRY     a listener that raises gets the event again after 5, 15 and 45 s; then it goes to the failed file
              (runs/events/failed-<day>.jsonl) and on_failed is told (the owner's Telegram, set by the process).
    CATCH-UP  bus.catch_up(): after a restart, today's events that a listener had not finished (within REPLAY_S) are
              handed to it again; ids make that harmless.
    STATS     bus.stats(): events by topic, and by listener done / retried / failed / waiting, for the heartbeat.

Events WAKE the existing routines sooner (a candle closes: the board is built now; an order fills: the watcher looks
now); those routines stay idempotent and their timers stay as the safety net. Ticks are never events: too many, and only
the latest price matters (live_px.py keeps those).
"""
from __future__ import annotations

import heapq
import json
import logging
import queue
import threading
import time as _time
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path
from typing import Callable

from .config import IST

log = logging.getLogger("aitrader.events")

DIR = Path("runs/events")
RETRY_S = (5, 15, 45)
REPLAY_S = 15 * 60                     # catch-up hands back only events of the last 15 minutes
QUEUE_MAX = 5000
KEEP_LOG_DAYS, KEEP_FAILED_DAYS = 7, 30


class Bus:
    def __init__(self, name: str, folder: Path = DIR, clock: Callable[[], datetime] | None = None):
        self.name, self.dir = name, folder
        self.clock = clock or (lambda: datetime.now(IST))
        self.lock = threading.Lock()
        self.subs: dict[str, list[str]] = defaultdict(list)          # topic → listener names
        self.fns: dict[str, Callable[[dict], None]] = {}
        self.queues: dict[str, queue.Queue] = {}
        self.done: dict[str, set[str]] = defaultdict(set)            # listener → event ids finished today
        self.seen: set[str] = set()                                   # event ids posted today
        self.day: date | None = None
        self.count = Counter()
        self.lstats: dict[str, Counter] = defaultdict(Counter)
        self.retries: list[tuple[float, int, str, dict, int]] = []    # heap of (when, n, listener, event, attempt)
        self.n = 0
        self.on_failed: Callable[[str, dict, str], None] | None = None
        self.sync = False                                             # tests: run listeners inline, no threads
        self._retry_thread: threading.Thread | None = None

    # ---------------------------------------------------------------- files
    def _log(self, day: date) -> Path:
        return self.dir / f"{day:%Y%m%d}-{self.name}.jsonl"

    def _write(self, line: dict, day: date, failed: bool = False) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        f = self.dir / f"failed-{day:%Y%m%d}.jsonl" if failed else self._log(day)
        with f.open("a") as fh:
            fh.write(json.dumps(line, default=str, separators=(",", ":")) + "\n")

    def _roll(self, now: datetime) -> None:
        """A new day: today's ids start empty (yesterday's log stays on disk)."""
        if self.day != now.date():
            self.day = now.date()
            self.seen, self.done = set(), defaultdict(set)
            self._load(self.day)

    def _load(self, day: date) -> list[dict]:
        """Today's log into memory (seen and done); returns its events, oldest first."""
        events = []
        try:
            for raw in self._log(day).read_text().splitlines():
                try:
                    x = json.loads(raw)
                except ValueError:
                    continue                                          # a line cut by a crash
                if "e" in x:
                    events.append(x["e"])
                    self.seen.add(x["e"]["id"])
                elif "d" in x:
                    self.done[x["by"]].add(x["d"])
        except FileNotFoundError:
            pass
        return events

    # ---------------------------------------------------------------- posting
    def post(self, topic: str, id: str, data: dict | None = None, scope: str = "public") -> bool:
        """An event; False when its id was already posted today (a duplicate: nothing happens)."""
        now = self.clock()
        with self.lock:
            self._roll(now)
            if id in self.seen:
                self.count["duplicate"] += 1
                return False
            self.seen.add(id)
            ev = {"id": id, "topic": topic, "at": now.isoformat(timespec="seconds"), "data": data or {}, "scope": scope}
            self._write({"e": ev}, now.date())                         # written down first, then sent
            self.count[topic] += 1
            names = list(self.subs.get(topic, ())) + list(self.subs.get("*", ()))
        for name in names:
            self._hand(name, ev, 0)
        return True

    def listen(self, topics: str | list[str], name: str, fn: Callable[[dict], None]) -> None:
        with self.lock:
            for t in [topics] if isinstance(topics, str) else topics:
                if name not in self.subs[t]:
                    self.subs[t].append(name)
            if name in self.fns:
                self.fns[name] = fn
                return
            self.fns[name] = fn
            self.queues[name] = queue.Queue(maxsize=QUEUE_MAX)
        if not self.sync:
            threading.Thread(target=self._worker, args=(name,), daemon=True, name=f"ev-{name}").start()
            self._start_retries()

    def _hand(self, name: str, ev: dict, attempt: int) -> None:
        if self.sync:
            self._run(name, ev, attempt)
            return
        try:
            self.queues[name].put_nowait((ev, attempt))
        except queue.Full:                                            # never drop: it is in the log; the next catch-up has it
            self.lstats[name]["overflow"] += 1
            log.warning("events: %s is %s behind; %s left for the catch-up", name, QUEUE_MAX, ev["id"])

    def _worker(self, name: str) -> None:
        q = self.queues[name]
        while True:
            ev, attempt = q.get()
            try:
                self._run(name, ev, attempt)
            except Exception:                                         # noqa: BLE001 - the worker never dies
                log.exception("events: %s worker", name)

    def _run(self, name: str, ev: dict, attempt: int) -> None:
        if ev["id"] in self.done[name]:
            self.lstats[name]["duplicate"] += 1
            return
        try:
            self.fns[name](ev)
        except Exception as exc:                                      # noqa: BLE001
            self._failed_once(name, ev, attempt, exc)
            return
        with self.lock:
            self.done[name].add(ev["id"])
            self.lstats[name]["done"] += 1
            self._write({"d": ev["id"], "by": name}, self.day or self.clock().date())

    def _failed_once(self, name: str, ev: dict, attempt: int, exc: Exception) -> None:
        why = f"{type(exc).__name__}: {exc}"[:300]
        if attempt < len(RETRY_S):
            self.lstats[name]["retry"] += 1
            log.info("events: %s failed on %s (%s); again in %ss", name, ev["id"], why, RETRY_S[attempt])
            if self.sync:
                return                                                # tests call retry_due() themselves
            with self.lock:
                self.n += 1
                heapq.heappush(self.retries, (_time.time() + RETRY_S[attempt], self.n, name, ev, attempt + 1))
            return
        self.lstats[name]["failed"] += 1
        log.warning("events: %s gave up on %s: %s", name, ev["id"], why)
        self._write({"failed": ev, "by": name, "why": why, "at": self.clock().isoformat(timespec="seconds")},
                    self.clock().date(), failed=True)
        if self.on_failed:
            try:
                self.on_failed(name, ev, why)
            except Exception:                                         # noqa: BLE001
                log.exception("events: on_failed")

    def retry_due(self, now_s: float | None = None) -> int:
        """Hand back the retries that are due. Returns how many."""
        now_s = _time.time() if now_s is None else now_s
        due = []
        with self.lock:
            while self.retries and self.retries[0][0] <= now_s:
                due.append(heapq.heappop(self.retries))
        for _, _, name, ev, attempt in due:
            self._hand(name, ev, attempt)
        return len(due)

    def _start_retries(self) -> None:
        if self._retry_thread is None:
            def run():
                while True:
                    _time.sleep(1.0)
                    self.retry_due()
            self._retry_thread = threading.Thread(target=run, daemon=True, name="ev-retry")
            self._retry_thread.start()

    # ---------------------------------------------------------------- after a restart
    def catch_up(self, within_s: float = REPLAY_S) -> int:
        """Today's events a listener had not finished, of the last ``within_s``, handed to it again. Returns how many."""
        now = self.clock()
        with self.lock:
            self.day = now.date()
            self.seen, self.done = set(), defaultdict(set)
            events = self._load(self.day)
            subs = {t: list(v) for t, v in self.subs.items()}
        n = 0
        for ev in events:
            try:
                age = (now - datetime.fromisoformat(ev["at"])).total_seconds()
            except (KeyError, ValueError, TypeError):
                continue
            if age > within_s:
                continue
            for name in subs.get(ev["topic"], []) + subs.get("*", []):
                if ev["id"] not in self.done[name]:
                    self._hand(name, ev, 0)
                    n += 1
        if n:
            log.info("events: caught up %s unfinished events after a start", n)
        return n

    def stats(self) -> dict:
        with self.lock:
            return {"bus": self.name, "events": dict(self.count),
                    "listeners": {n: {**dict(self.lstats[n]), "waiting": self.queues[n].qsize() if n in self.queues else 0}
                                  for n in self.fns},
                    "retrying": len(self.retries)}


def housekeep(now: datetime | None = None, folder: Path = DIR) -> int:
    """Logs older than KEEP_LOG_DAYS and failed files older than KEEP_FAILED_DAYS. Returns how many went."""
    now = now or datetime.now(IST)
    gone = 0
    for p in folder.glob("*.jsonl"):
        stamp = p.name.split("-")[1] if p.name.startswith("failed-") else p.name.split("-")[0]
        try:
            day = datetime.strptime(stamp[:8], "%Y%m%d").date()
        except ValueError:
            continue
        keep = KEEP_FAILED_DAYS if p.name.startswith("failed-") else KEEP_LOG_DAYS
        if (now.date() - day).days > keep:
            p.unlink(missing_ok=True)
            gone += 1
    return gone


# the boards the app and the website show and poll: a save of one is a board.updated, pushed to them (listener in
# publisher.py), so they reload now instead of at their next look. Per-stock pages, the 20 s prices and marks are not.
BOARDS = {"/api/rsi60/live", "/api/rsi60/index", "/api/index/ema", "/api/index/macd", "/api/orb/claude", "/api/news", "/api/rsi60/charts",
          "POST /api/scan?min_rvol=0&atr_min=0&atr_max=100"}


SAVED_HOOKS: list[Callable[[str, object], None]] = []       # more of Supabase.put's listeners (ranges.on_saved)


def saved(key: str, at: str, data=None) -> None:
    """Supabase.put's hook: an answer was saved. One of BOARDS: board.updated; and SAVED_HOOKS see every save."""
    if key in BOARDS:
        post("board.updated", f"board:{key}:{at}", {"key": key, "at": at})
    for f in SAVED_HOOKS:
        try:
            f(key, data)
        except Exception:                                             # noqa: BLE001 - a save never fails because of a hook
            log.exception("events: saved hook")


BUS: Bus | None = None


def bus(name: str = "publisher") -> Bus:
    """This process's bus (one a process: the publisher's, the order service's)."""
    global BUS
    if BUS is None:
        BUS = Bus(name)
    return BUS


def post(topic: str, id: str, data: dict | None = None, scope: str = "public") -> bool:
    """Post on this process's bus if it has one; never raises (a producer must not fail because of the bus)."""
    if BUS is None:
        return False
    try:
        return BUS.post(topic, id, data, scope)
    except Exception:                                                 # noqa: BLE001
        log.exception("events: post %s", id)
        return False


def read(day: str | None = None, bus: str | None = None, topic: str | None = None, q: str | None = None,
         limit: int = 300, folder: Path = DIR) -> dict:
    """The event logs for the owner's viewer (order_service.py GET /orders/events): a day's events of every bus (or one),
    newest first, each with the listeners that finished it and the ones that gave up (and why); a topic or a text
    (an id, a stock) narrows them. Also the days and buses there are logs for, and counts by topic and by listener."""
    files = sorted(folder.glob("????????-*.jsonl"))
    days = sorted({p.name[:8] for p in files}, reverse=True)
    want = (day or "").replace("-", "")[:8] or (days[0] if days else datetime.now(IST).strftime("%Y%m%d"))
    buses = sorted({p.name[9:-6] for p in files if p.name.startswith(want)})
    evs: dict[str, dict] = {}
    for p in files:
        name = p.name[9:-6]
        if not p.name.startswith(want) or (bus and name != bus):
            continue
        for raw in p.read_text().splitlines():
            try:
                x = json.loads(raw)
            except ValueError:
                continue
            if "e" in x:
                evs[x["e"]["id"]] = {**x["e"], "bus": name, "done": [], "failed": []}
            elif "d" in x and x["d"] in evs:
                evs[x["d"]]["done"].append(x["by"])
    failed_file = folder / f"failed-{want}.jsonl"
    if failed_file.exists():
        for raw in failed_file.read_text().splitlines():
            try:
                x = json.loads(raw)
            except ValueError:
                continue
            e = x.get("failed") or {}
            if e.get("id") in evs:
                evs[e["id"]]["failed"].append({"by": x.get("by"), "why": x.get("why"), "at": x.get("at")})
            elif not bus:
                evs[e.get("id", "?")] = {**e, "bus": "?", "done": [], "failed": [{"by": x.get("by"), "why": x.get("why"), "at": x.get("at")}]}
    rows = sorted(evs.values(), key=lambda e: e.get("at", ""), reverse=True)
    by_topic = Counter(e.get("topic") for e in rows)
    by_listener: dict[str, Counter] = defaultdict(Counter)
    for e in rows:
        for n in e["done"]:
            by_listener[n]["done"] += 1
        for f in e["failed"]:
            by_listener[f["by"]]["failed"] += 1
    if topic:
        rows = [e for e in rows if e.get("topic") == topic]
    if q:
        ql = q.lower()
        rows = [e for e in rows if ql in json.dumps(e, default=str).lower()]
    return {"day": f"{want[:4]}-{want[4:6]}-{want[6:]}", "days": [f"{d[:4]}-{d[4:6]}-{d[6:]}" for d in days], "buses": buses,
            "topics": dict(by_topic), "listeners": {k: dict(v) for k, v in by_listener.items()},
            "total": len(rows), "events": rows[:max(1, min(limit, 1000))]}
