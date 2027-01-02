"""Live prices from Groww's streaming feed for every page: Breakouts, Momentum and Index (user, 24 Dec 2026: "if breakout
board and momentum and index also use groww live feed? not 20sec pulse"; "check and if fits do it and push").

    FEED    rsi60_live.Live's one connection carries the RSI 60 shortlist, every F&O stock and NIFTY 50 / BANK NIFTY (index
            value); each new price folds in here: the last price, and the day's high and low as far as the feed saw them.
            Checked on 24 Dec 2026: 218 F&O stocks on it, no message more than 0.8 s late.
    PULSE   the 20-second requests (publisher.pulse_once) stay: they bring Groww's own day high and low (a spike between two
            feed prices is not seen) and stand in when the feed is down. Each one folds in too; a stock is sent out only
            once a pulse has given its day's high and low.
    PUSH    every PUSH_S (2 s) in market hours what changed goes out on Supabase Realtime (channel CHANNEL, event "px":
            {day, at, px: {sym: [last, high, low]}}), everything every FULL_S; the app and the website lay it over the
            20-second snapshot, which is saved from here too. Nothing here places or touches an order.
"""
from __future__ import annotations

import logging
import threading
import time as _time
from datetime import date, datetime, time

from .config import IST

log = logging.getLogger("aitrader.live_px")

CHANNEL, EVENT = "live-prices", "px"
PUSH_S, FULL_S = 2.0, 30.0           # every 2 s (user: "if 2 sec is okay i am fine"): half the Realtime messages of 1 s
FRESH_MS = 15_000                       # a feed price newer than this beats the pulse's last price
OPEN, CLOSE = time(9, 15), time(15, 30)


class Prices:
    """sym → [last, day high, day low], from the feed and the pulse."""

    def __init__(self):
        self.lock = threading.Lock()
        self.day: date | None = None
        self.px: dict[str, list[float]] = {}
        self.ts: dict[str, float] = {}             # the feed's time of a stock's last price, ms
        self.seeded: set[str] = set()              # stocks whose day high and low a pulse gave
        self.dirty: set[str] = set()
        self.last_pulse = 0.0                      # when a pulse last brought Groww's day highs and lows (time.time())
        self.last_feed = 0.0                       # when the feed last brought a new price (time.time())

    def _roll(self, day: date) -> None:
        if day != self.day:
            self.day, self.px, self.ts, self.seeded, self.dirty = day, {}, {}, set(), set()

    def feed(self, sym: str, ts_ms: float, price: float) -> bool:
        """One price from the feed. True when it was new."""
        if not price or price <= 0 or not ts_ms or ts_ms <= self.ts.get(sym, 0):
            return False
        day = datetime.fromtimestamp(ts_ms / 1000, IST).date()
        with self.lock:
            self._roll(day)
            p = round(float(price), 2)
            v = self.px.get(sym)
            if v is None:
                self.px[sym] = [p, p, p]
            else:
                v[0], v[1], v[2] = p, max(v[1], p), min(v[2], p)
            self.ts[sym] = ts_ms
            self.dirty.add(sym)
            self.last_feed = _time.time()
        return True

    def pulse(self, got: dict[str, list[float]], day: date, now_ms: float | None = None) -> None:
        """A pulse's {sym: [last, high, low]}: Groww's own day high and low; its last price unless the feed's is fresher."""
        now_ms = _time.time() * 1000 if now_ms is None else now_ms
        with self.lock:
            self._roll(day)
            self.last_pulse = now_ms / 1000
            for s, (last, hi, lo) in got.items():
                v = self.px.get(s)
                fresh = now_ms - self.ts.get(s, 0) < FRESH_MS
                if v is None:
                    self.px[s] = [last, hi, lo]
                else:
                    self.px[s] = [v[0] if fresh else last, max(hi, v[1]), min(lo, v[2])]
                self.seeded.add(s)
                self.dirty.add(s)

    def snapshot(self) -> dict[str, list[float]]:
        with self.lock:
            return {s: list(self.px[s]) for s in self.seeded if s in self.px}

    def take(self, full: bool = False) -> dict[str, list[float]]:
        """What changed since the last take (or everything), of the stocks a pulse has seeded."""
        with self.lock:
            keys = self.seeded if full else self.dirty & self.seeded
            out = {s: list(self.px[s]) for s in keys if s in self.px}
            self.dirty -= set(out)
            return out

    def feed_alive(self, within_s: float = 30.0) -> bool:
        return _time.time() - self.last_feed < within_s


PX = Prices()


def push_due(now: datetime, closed: bool = False) -> bool:
    return now.weekday() < 5 and not closed and OPEN <= now.time() <= CLOSE


def push_loop(sb, stop: threading.Event, closed=lambda day: False) -> None:
    """Every PUSH_S in market hours, what changed on Supabase Realtime; everything every FULL_S. Never raises."""
    last_full = 0.0
    said = ""
    while not stop.wait(PUSH_S):
        now = datetime.now(IST)
        try:
            if not push_due(now, closed(now.date().isoformat())) or PX.day != now.date():
                continue
            full = _time.time() - last_full >= FULL_S
            px = PX.take(full)
            if not px:
                continue
            sb.broadcast(CHANNEL, EVENT, {"day": now.date().isoformat(), "at": now.strftime("%H:%M:%S"), "px": px,
                                          "full": full, "feed": PX.feed_alive()})
            if full:
                last_full = _time.time()
            said = ""
        except Exception as exc:                                       # noqa: BLE001
            if str(exc) != said:                                       # once, not every 2 seconds
                log.warning("live prices not sent: %s", str(exc)[:160])
                said = str(exc)


def start(sb, closed=lambda day: False) -> None:
    threading.Thread(target=push_loop, args=(sb, threading.Event(), closed), daemon=True, name="live-px").start()
