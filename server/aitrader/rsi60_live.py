"""Live 5-minute candles for the RSI 60 board from Groww's streaming feed (user, 22 Dec 2026: "do only in rsi60
board"; the plan: docs page "Live RSI 60 pipeline"). Runs in the droplet's publisher. LIVE since 24 Dec 2026 (user:
"check and if fits do it", after 97.9 % / 98.6 % of the candles gave Yahoo's pass or fail on 23 / 24 Dec): a finished
candle Yahoo does not have yet is taken from the feed (fill()), so the board can be built seconds after a candle ends
instead of waiting for Yahoo; Yahoo's own candles stay everywhere it has them, and the comparison goes on.

The same connection carries every F&O stock and NIFTY 50 / BANK NIFTY for the live prices of every page (live_px.py).

    STOCKS   the day's RSI 60 shortlist (runs/rsi60/shortlist-YYYYMMDD.json, ~100); each one's Groww exchange token
             from Groww's instrument list, streamed once a day and kept in runs/rsi60/tokens.json (the whole list is
             too big to load on the 1 GB droplet)
    FEED     GrowwFeed.subscribe_ltp: Groww pushes each stock's last traded price (every 1–2 s while it trades; the
             feed carries the price and its time only). A sampler reads the feed's latest prices every SAMPLE_S and
             folds each new one into its 5-minute candle (open, high, low, close by time). The close is exact (the last
             trade before the candle ends); a spike between samples can be missed, so highs and lows can be off.
    COMPARE  on each board (rsi60.build, which has Yahoo's candles), every finished live candle is matched with
             Yahoo's: close, high, low and whether the 5-minute RSI test (> 60 / 55 / 50) comes out the same; the day's
             tally in runs/rsi60/live-compare-YYYYMMDD.json and in the board's "live" (shown on the page)
    SAFETY   market hours only; a feed silent for STALE_S (no new price from any stock) is opened again; nothing here
             touches orders, and in shadow nothing changes the board
"""
from __future__ import annotations

import csv
import io
import json
import logging
import math
import threading
import time as _time
import urllib.request
from datetime import date, datetime, time, timedelta
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.rsi60.live")

MODE = "live"
GRACE_S = 3                                                          # a candle is announced this long after it ends
INDEXES = ("NIFTY", "BANKNIFTY")                                     # the feed's index tokens are their names
SAMPLE_S, STALE_S = 1.0, 90.0
OPEN, CLOSE = time(9, 15), time(15, 30)
DIR = Path("runs/rsi60")
TOKENS = DIR / "tokens.json"
M5 = 300


def _bucket(ts_ms: float) -> datetime:
    """The 5-minute candle (its start, IST, naive) a trade at ``ts_ms`` belongs to."""
    t = datetime.fromtimestamp(ts_ms / 1000, IST).replace(tzinfo=None)
    return t.replace(minute=t.minute - t.minute % 5, second=0, microsecond=0)


# ---------------------------------------------------------------- exchange tokens

def tokens(syms: list[str], url: str | None = None, fetch=None) -> dict[str, str]:
    """{symbol: Groww exchange token} for NSE cash ``syms``: from runs/rsi60/tokens.json when it has them all, else by
    streaming Groww's instrument list once (row by row, so it never sits in memory)."""
    try:
        have = json.loads(TOKENS.read_text())
    except Exception:                                                  # noqa: BLE001
        have = {}
    if all(s in have for s in syms):
        return {s: have[s] for s in syms}
    if fetch is None:
        from growwapi import GrowwAPI
        url = url or GrowwAPI.INSTRUMENT_CSV_URL

        def fetch():
            return io.TextIOWrapper(urllib.request.urlopen(url, timeout=60), encoding="utf-8")
    want = set(syms)
    for row in csv.DictReader(fetch()):
        if row.get("exchange") == "NSE" and row.get("segment") == "CASH" and row.get("trading_symbol") in want:
            have[row["trading_symbol"]] = str(row["exchange_token"])
    DIR.mkdir(parents=True, exist_ok=True)
    TOKENS.write_text(json.dumps(have))
    return {s: have[s] for s in syms if s in have}


# ---------------------------------------------------------------- candles

class Candles:
    """Live 5-minute candles per stock, built from (time, price) samples."""

    def __init__(self):
        self.lock = threading.Lock()
        self.bars: dict[str, dict[datetime, list[float]]] = {}       # sym → {candle start: [open, high, low, close]}
        self.last_ts: dict[str, float] = {}
        self.ticks = 0
        self.last_any = 0.0
        self.first_full: datetime | None = None                       # the first candle the feed saw from its start

    def add(self, sym: str, ts_ms: float, px: float) -> None:
        if not px or px <= 0 or ts_ms <= self.last_ts.get(sym, 0):
            return
        b = _bucket(ts_ms)
        if not OPEN <= b.time() < CLOSE:
            return
        with self.lock:
            self.last_ts[sym] = ts_ms
            self.ticks += 1
            self.last_any = _time.time()
            bar = self.bars.setdefault(sym, {}).get(b)
            if bar is None:
                self.bars[sym][b] = [px, px, px, px]
            else:
                bar[1], bar[2], bar[3] = max(bar[1], px), min(bar[2], px), px

    def finished(self, sym: str, now: datetime) -> dict[datetime, list[float]]:
        """The stock's candles that have ended by ``now``."""
        with self.lock:
            return {b: list(v) for b, v in (self.bars.get(sym) or {}).items() if b + timedelta(seconds=M5) <= now}

    def drop_before(self, day: date) -> None:
        with self.lock:
            for sym in self.bars:
                self.bars[sym] = {b: v for b, v in self.bars[sym].items() if b.date() >= day}


# ---------------------------------------------------------------- the feed

class Live:
    """The feed for the day's shortlist, sampled into Candles; started by the publisher."""

    def __init__(self):
        self.candles = Candles()
        self.day: date | None = None
        self.syms: dict[str, str] = {}                                 # token → symbol
        self.feed = None
        self.since = 0.0
        self.error: str | None = None
        self.short: set[str] = set()                                   # the shortlist: its candles are built
        self.last_any = 0.0                                            # the last new price of any stock
        self.closed_upto: datetime | None = None                       # the end of the last candle announced

    def _open(self, day: date) -> None:
        from growwapi import GrowwFeed
        from . import orb_live
        from .scanner import _groww
        from .scanner import universe
        f = DIR / f"shortlist-{day:%Y%m%d}.json"
        short = [r["sym"] for r in json.loads(f.read_text())] if f.exists() else []
        if not short:
            log.info("live feed: no RSI 60 shortlist for %s yet; the F&O stocks and the indexes only", day)
        tok = tokens(sorted(set(short) | set(universe("fno"))))      # one connection for every page's prices
        self.feed = GrowwFeed(_groww())
        self.feed.subscribe_ltp([{"exchange": "NSE", "segment": "CASH", "exchange_token": t} for t in tok.values()],
                                on_data_received=orb_live.on_message)
        self.feed.subscribe_index_value([{"exchange": "NSE", "segment": "CASH", "exchange_token": i} for i in INDEXES])
        self.syms = {t: s for s, t in tok.items()}
        self.short = set(short)
        self.day, self.since, self.error = day, _time.time(), None
        self.closed_upto = None
        self.candles.drop_before(day)
        self.candles.first_full = _bucket(_time.time() * 1000) + timedelta(seconds=M5)   # a candle begun before: partial
        log.info("live feed: %d stocks (%d of the %s shortlist) and %d indexes subscribed", len(self.syms), len(self.short),
                 day, len(INDEXES))
        orb_live.attach(self.feed, day, set(self.syms))                # the ORB recording test, on this connection

    def sample(self) -> int:
        """Fold the feed's latest prices into the candles. Returns how many were new."""
        from .live_px import PX
        got = ((self.feed.get_ltp() or {}).get("NSE") or {}).get("CASH") or {}
        new = 0
        for token, v in got.items():
            sym = self.syms.get(str(token))
            if sym and v and v.get("ltp") and v.get("tsInMillis"):
                ts, px = float(v["tsInMillis"]), float(v["ltp"])
                if sym in self.short:
                    self.candles.add(sym, ts, px)
                new += PX.feed(sym, ts, px)
        idx = ((self.feed.get_index_value() or {}).get("NSE") or {}).get("CASH") or {}
        for name, v in idx.items():
            if v and v.get("value") and v.get("tsInMillis"):
                new += PX.feed(str(name), float(v["tsInMillis"]), float(v["value"]))
        if new:
            self.last_any = _time.time()
        return new

    def closes(self, now: datetime) -> list[str]:
        """candle.closed (events.py) for each 5-minute candle that ended GRACE_S ago while the feed was healthy, one event
        a slot for all stocks: the boards that listen are built now, not at their timer. A candle the feed saw only part of
        (it opened during it) or a quiet feed: nothing; the timer and Yahoo do that one, as before. Returns the slots."""
        from . import events
        e = now.replace(tzinfo=None) - timedelta(seconds=GRACE_S)       # IST, as the loop gives it
        end = e.replace(minute=e.minute - e.minute % 5, second=0, microsecond=0)
        if self.closed_upto is None:
            self.closed_upto = end                                     # the first look announces nothing old
            return []
        out = []
        while self.closed_upto < end:
            self.closed_upto += timedelta(seconds=M5)
            slot, start = self.closed_upto, self.closed_upto - timedelta(seconds=M5)
            full = self.candles.first_full is not None and start >= self.candles.first_full
            if not (OPEN < slot.time() <= CLOSE) or not full or _time.time() - self.last_any > 30:
                continue
            n = sum(1 for s in self.short if start in (self.candles.bars.get(s) or {}))
            events.post("candle.closed", f"candle:{slot:%Y%m%d:%H%M}", {"slot": f"{slot:%H:%M}", "start": f"{start:%H:%M}", "tf": 5, "stocks": n})
            out.append(f"{slot:%H:%M}")
        return out

    def loop(self, stop: threading.Event) -> None:
        from . import orb_live
        while not stop.wait(SAMPLE_S):
            now = datetime.now(IST).replace(tzinfo=None)
            if now.weekday() >= 5 or not time(9, 14) <= now.time() <= time(15, 31):
                continue
            try:
                stale = self.feed is not None and _time.time() - max(self.last_any, self.since) > STALE_S
                if self.feed is None or self.day != now.date() or stale:
                    if stale:
                        log.warning("live feed: no new price for %ss: opening it again", int(STALE_S))
                    self._open(now.date())
                self.sample()
                self.closes(now)
                from .live_px import PX
                from .ranges import RANGES                             # breakouts on the tick (ranges.py)
                RANGES.check(PX.snapshot(), now.date().isoformat())
                orb_live.tick(datetime.now(IST))
            except Exception as exc:                                   # noqa: BLE001
                if str(exc) != self.error:
                    log.warning("live feed: %s", exc)
                self.error, self.feed = str(exc), None
                stop.wait(30)


LIVE: Live | None = None


def healthy(within_s: float = 30.0) -> bool:
    """The feed is open on today's shortlist and brought a price within ``within_s``: the board need not wait for Yahoo."""
    return bool(LIVE and LIVE.feed is not None and LIVE.short and _time.time() - LIVE.last_any < within_s)


def fill(frames: dict, session: date, now: datetime, candles: Candles | None = None) -> tuple[dict, int]:
    """Yahoo's 5-minute candles (``frames``: sym → raw frame) with each finished candle of ``session`` that Yahoo does
    not have yet taken from the feed, after Yahoo's last finished one; a candle the feed saw only part of (begun before
    it opened) never. Returns the frames, cleaned (IST, open/high/low/close, finished candles only), and how many
    candles came from the feed."""
    from .rsi60 import _clean, M5 as M5T
    import pandas as pd
    candles = candles or (LIVE.candles if LIVE else None)
    out, n = {}, 0
    for sym, raw in frames.items():
        d = _clean(raw)
        d = d[d.index + M5T <= pd.Timestamp(now)]
        if candles is not None:
            last = d.index.max() if len(d) else None
            live = candles.finished(sym, now)
            # only candles right after Yahoo's last one, without a gap (a missing candle would bend the RSI)
            want = last + timedelta(seconds=M5) if last is not None and last.date() == session else datetime.combine(session, OPEN)
            add = {}
            while want in live and not (candles.first_full and want < candles.first_full) and want + timedelta(seconds=M5) <= now:
                add[want] = live[want]
                want += timedelta(seconds=M5)
            if add:
                extra = pd.DataFrame([v for _, v in sorted(add.items())], index=pd.DatetimeIndex(sorted(add)),
                                     columns=["open", "high", "low", "close"], dtype=float)
                d = pd.concat([d, extra])
                n += len(add)
        out[sym] = d
    return out, n


def start() -> None:
    """Start the feed in this process (the publisher), once."""
    global LIVE
    if LIVE is None:
        LIVE = Live()
        threading.Thread(target=LIVE.loop, args=(threading.Event(),), daemon=True, name="rsi60-live").start()


# ---------------------------------------------------------------- the comparison with Yahoo

def _rsi_last(closes: list[float], n: int = 14) -> float | None:
    if len(closes) <= n:
        return None
    from .gfs15 import wilder_states
    import numpy as np
    ag, al = wilder_states(np.asarray(closes, float), n)
    return 100.0 if al[-1] == 0 else float(100 - 100 / (1 + ag[-1] / al[-1]))


def compare(frames: dict, session: date, now: datetime, candles: Candles | None = None) -> dict | None:
    """Every finished live candle of ``session`` against Yahoo's (``frames``: rsi60.build's raw 5-minute candles):
    close / high / low differences and whether the 5-minute RSI test comes out the same with the live close. The day's
    tally is kept in runs/rsi60/live-compare-YYYYMMDD.json; returns it for the board."""
    from .rsi60 import _clean, M5 as M5T
    import pandas as pd
    candles = candles or (LIVE.candles if LIVE else None)
    if candles is None:
        return None
    f = DIR / f"live-compare-{session:%Y%m%d}.json"
    try:
        tally = json.loads(f.read_text())
    except Exception:                                                  # noqa: BLE001
        tally = {"seen": []}
    seen = set(tally["seen"])
    rows = []
    for sym, raw in frames.items():
        live = candles.finished(sym, now)
        if not live:
            continue
        d = _clean(raw)
        d = d[d.index + M5T <= pd.Timestamp(now)]
        idx = {t.to_pydatetime(): k for k, t in enumerate(d.index)}
        closes = d["close"].to_numpy(float)
        for b, (o, h, l, c) in live.items():
            key = f"{sym}@{b:%H:%M}"
            k = idx.get(b)
            if b.date() != session or k is None or key in seen or (candles.first_full and b < candles.first_full):
                continue
            y = d.iloc[k]
            yc, yh, yl = float(y["close"]), float(y["high"]), float(y["low"])
            r_y = _rsi_last(list(closes[: k + 1]))
            r_l = _rsi_last(list(closes[:k]) + [c])
            same = None if r_y is None or r_l is None else all((r_y > lv) == (r_l > lv) for lv in (60, 55, 50))
            rows.append({"close_pct": float(abs(c / yc - 1) * 100), "high_pct": float(abs(h / yh - 1) * 100),
                         "low_pct": float(abs(l / yl - 1) * 100), "same": same,
                         "rsi_gap": None if same is None else float(abs(r_y - r_l))})
            seen.add(key)
    if rows:
        for k in ("n", "close_exact", "close_near", "high_near", "low_near", "same", "tested"):
            tally.setdefault(k, 0)
        tally.setdefault("max_close_pct", 0.0)
        tally.setdefault("max_rsi_gap", 0.0)
        for r in rows:
            tally["n"] += 1
            tally["close_exact"] += int(r["close_pct"] < 1e-9)
            tally["close_near"] += int(r["close_pct"] <= 0.05)
            tally["high_near"] += int(r["high_pct"] <= 0.05)
            tally["low_near"] += int(r["low_pct"] <= 0.05)
            tally["max_close_pct"] = round(max(tally["max_close_pct"], r["close_pct"]), 4)
            if r["same"] is not None:
                tally["tested"] += 1
                tally["same"] += int(bool(r["same"]))
                tally["max_rsi_gap"] = round(max(tally["max_rsi_gap"], r["rsi_gap"]), 2)
        tally["seen"] = sorted(seen)
        tally["at"] = now.strftime("%H:%M")
        DIR.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(tally))
    if not tally.get("n"):
        return {"mode": MODE, "n": 0, "ticks": candles.ticks}
    n, t = tally["n"], max(tally.get("tested", 0), 1)
    return {"mode": MODE, "n": n, "ticks": candles.ticks, "at": tally.get("at"),
            "close_exact": round(100 * tally["close_exact"] / n, 1), "close_near": round(100 * tally["close_near"] / n, 1),
            "high_near": round(100 * tally["high_near"] / n, 1), "low_near": round(100 * tally["low_near"] / n, 1),
            "rsi_same": round(100 * tally["same"] / t, 1), "max_close_pct": tally["max_close_pct"],
            "max_rsi_gap": tally["max_rsi_gap"]}
