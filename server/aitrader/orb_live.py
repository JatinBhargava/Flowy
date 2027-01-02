"""Can Groww's streaming feed give the ORB ranges the moment they end? (user, 23 Dec 2026: "can't we subscribe websocket
what we are doing in rsi60?") The 09:30 picks wait about 3 minutes for 218 stocks' candles; a feed would have them in
memory. A RECORDING TEST: nothing here picks, asks Claude, places an order or changes a page.

    FEED     on the RSI 60 feed's own connection (rsi60_live.Live), every F&O stock's "price" topic and its
             "price_detailed" topic (in Groww's library, without a public method: it may be refused or stay silent).
             Every message is read as it comes, not sampled, so a spike between two looks isn't missed.
    RECORD   09:15 to UNTIL: 5-minute candles by trade time, the message's own day volume, day high and day low, how late
             messages arrive, and which fields Groww fills at all. SNAPS seconds after each range ends the state is
             copied: what a pick made at that moment would have known. runs/orb_live/feed-YYYYMMDD.json
    COMPARE  after each saved scan (cloud.claude_picks): the feed's highs, lows, volume and the stocks that pass the
             picks' rule, against the same from Groww's candles. runs/orb_live/compare-YYYYMMDD.json and one log line
"""
from __future__ import annotations

import json
import logging
import statistics
import threading
import time as _time
from datetime import date, datetime, time, timedelta
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.orb.live")

DIR = Path("runs/orb_live")
START, UNTIL = time(9, 15), time(9, 47)
ENDS = {"09:30": time(9, 30), "09:45": time(9, 45)}
SNAPS = (3, 10, 30)
KINDS = {"ltp": "price", "live_data_detailed": "detailed"}           # the library's feed type → the name used here
FIELDS = ("ltp", "volume", "high", "low", "open", "close", "tsInMillis")


class Recorder:
    def __init__(self, day: date):
        self.day, self.lock = day, threading.Lock()
        self.began = datetime.now(IST).strftime("%H:%M:%S")
        self.syms: dict[str, str] = {}                                 # token → symbol
        # kind → sym → "HH:MM" → [open, high, low, close, day volume, day high, day low]
        self.bars: dict[str, dict[str, dict[str, list[float]]]] = {k: {} for k in KINDS.values()}
        self.last: dict[tuple[str, str], float] = {}
        self.stats = {k: {"messages": 0, "unreadable": 0, "late_1s": 0, "late_3s": 0, "max_late_s": 0.0,
                          "filled": dict.fromkeys(FIELDS, 0)} for k in KINDS.values()}
        self.snaps: dict[str, dict] = {}

    def add(self, kind: str, token: str, m, now: float | None = None) -> None:
        """One message (``m``: Groww's StocksLivePriceProto)."""
        sym = self.syms.get(token)
        if sym is None:
            return
        now = _time.time() if now is None else now
        with self.lock:
            s = self.stats[kind]
            s["messages"] += 1
            for f in FIELDS:
                s["filled"][f] += bool(getattr(m, f, 0))
            ts, px = float(m.tsInMillis or 0) / 1000, float(m.ltp or 0)
            if ts <= 0 or px <= 0 or ts < self.last.get((kind, sym), 0):
                return
            t = datetime.fromtimestamp(ts, IST)
            if t.date() != self.day or not START <= t.time() < UNTIL:
                return
            late = now - ts
            s["late_1s"] += late > 1
            s["late_3s"] += late > 3
            s["max_late_s"] = round(max(s["max_late_s"], late), 1)
            self.last[(kind, sym)] = ts
            b = f"{t.hour:02d}:{t.minute - t.minute % 5:02d}"
            bar = self.bars[kind].setdefault(sym, {}).setdefault(b, [px, px, px, px, 0.0, 0.0, 0.0])
            bar[1], bar[2], bar[3] = max(bar[1], px), min(bar[2], px), px
            for i, f in ((4, "volume"), (5, "high"), (6, "low")):
                v = float(getattr(m, f, 0) or 0)
                if v > 0:
                    bar[i] = v

    def tick(self, now: datetime) -> bool:
        """Copy the state SNAPS seconds after each range ends. True once the recording is over (saved)."""
        for rng, end in ENDS.items():
            over = (now - datetime.combine(self.day, end, IST)).total_seconds()
            for s in SNAPS:
                key = f"{rng}+{s}"
                if key not in self.snaps and s <= over < s + 20:       # a late start never fakes an early copy
                    with self.lock:
                        self.snaps[key] = json.loads(json.dumps(self.bars))
        return now.time() >= UNTIL

    def save(self) -> None:
        DIR.mkdir(parents=True, exist_ok=True)
        with self.lock:
            (DIR / f"feed-{self.day:%Y%m%d}.json").write_text(json.dumps(
                {"day": str(self.day), "began": self.began, "stocks": len(self.syms), "stats": self.stats, "snaps": self.snaps}))


REC: Recorder | None = None
_FEED = {"feed": None, "topics": [], "keep": set()}


def on_message(meta: dict) -> None:
    """The library's callback, on its network thread: must be quick and never raise."""
    rec, feed = REC, _FEED["feed"]
    if rec is None or feed is None:
        return
    kind = KINDS.get(meta.get("feed_type"))
    if kind is None:
        return
    try:
        from growwapi.groww.constants import FeedConstants as C
        from growwapi.groww.proto.stocks_socket_response_pb2 import StocksSocketResponseProtoDto
        make = C.get_live_price_topic if kind == "price" else C.get_live_price_detailed_topic
        raw = feed._feed_station.get_feed(make("CASH", "NSE", meta["feed_key"]).get_topic()).get_data()
        dto = StocksSocketResponseProtoDto()
        dto.ParseFromString(raw)
        rec.add(kind, str(meta["feed_key"]), dto.stockLivePrice)
    except Exception:                                                  # noqa: BLE001
        rec.stats[kind]["unreadable"] += 1


def attach(feed, day: date, have: set[str], syms: list[str] | None = None, toks: dict[str, str] | None = None) -> None:
    """Add the F&O stocks to an open feed (``have``: tokens whose price topic it already carries, sent to on_message
    too). Never raises: the RSI 60 feed goes on without it."""
    global REC
    try:
        if datetime.now(IST).time() >= UNTIL:
            return
        from growwapi.groww.constants import FeedConstants as C
        if toks is None:
            from .rsi60_live import tokens
            from .scanner import universe
            toks = tokens(syms or universe("fno"))
        if REC is None or REC.day != day:
            REC = Recorder(day)
        REC.syms = {t: s for s, t in toks.items()}
        _FEED["feed"] = feed
        plain = [C.get_live_price_topic("CASH", "NSE", t) for t in REC.syms if t not in have]
        detail = [C.get_live_price_detailed_topic("CASH", "NSE", t) for t in REC.syms]
        _FEED["topics"] = plain + detail
        feed._subscribe_topics(plain + detail, on_message)
        log.info("ORB feed test: recording %d stocks", len(REC.syms))
    except Exception:                                                  # noqa: BLE001
        log.exception("ORB feed test not started")


def tick(now: datetime) -> None:
    """Called about once a second by the RSI 60 feed's loop. Never raises."""
    global REC
    rec = REC
    if rec is None or _FEED["feed"] is None:
        return
    try:
        if rec.tick(now):
            feed, _FEED["feed"] = _FEED["feed"], None
            rec.save()
            log.info("ORB feed test: recorded %s", {k: v["messages"] for k, v in rec.stats.items()})
            REC = None
            feed._unsubscribe_topics(_FEED["topics"])                  # the RSI 60 stocks' price topics stay
    except Exception:                                                  # noqa: BLE001
        log.exception("ORB feed test")


# ---------------------------------------------------------------- the comparison

def _range(bars: dict[str, list[float]], a: str, b: str) -> list[list[float]]:
    return [bars[t] for t in sorted(bars) if a <= t < b]


def _pct(xs: list[bool]) -> float | None:
    return round(100 * sum(xs) / len(xs), 1) if xs else None


def compare(scan: dict) -> dict | None:
    """The day's recording against ``scan``'s candles (the website's all-stocks scan), saved. None without a recording."""
    from . import orb_claude as O
    day = str(scan["info"]["day"])[:10]
    f = DIR / f"feed-{day.replace('-', '')}.json"
    if not f.exists():
        return None
    rec = json.loads(f.read_text())
    out = {"day": day, "scan_at": scan["info"]["as_of"], "began": rec["began"], "stocks": rec["stocks"], "stats": rec["stats"], "at": {}}
    for key, kinds in rec["snaps"].items():
        rng = key.split("+")[0]
        a, b = O.RANGES[rng]
        for kind, bars in kinds.items():
            hi, lo, dhi, dlo, vol, truth, same, live = [], [], [], [], [], [], [], []
            for p in scan["picks"]:
                cs = [c for c in p.get("candles") or [] if c["t"] < b]
                inside = [c for c in cs if c["t"] >= a]
                rv = [x for x in p.get("rv") or [] if x[0] <= b]
                if len(inside) < 3 or not rv or min(c["l"] for c in inside) <= 0:      # a broken candle (CUPID, 1 Jan 2027: low 0)
                    continue
                q = {**p, "candles": cs, "price": cs[-1]["c"], "rv": rv, "rvol": rv[-1][1]}
                truth.append(q)
                got = _range(bars.get(p["symbol"]) or {}, a, b)
                if not got:
                    continue
                h, l = max(x[1] for x in got), min(x[2] for x in got)
                th, tl = max(c["h"] for c in inside), min(c["l"] for c in inside)
                hi.append(abs(h / th - 1) <= 1e-6)
                lo.append(abs(l / tl - 1) <= 1e-6)
                if rng == "09:30" and got[-1][5] and got[-1][6]:       # the message's own day high and low
                    h, l = got[-1][5], got[-1][6]
                    dhi.append(abs(h / th - 1) <= 1e-6)
                    dlo.append(abs(l / tl - 1) <= 1e-6)
                bar = {"t": inside[-1]["t"], "o": got[0][0], "h": h, "l": l, "c": got[-1][3], "v": 0}
                same.append({**q, "candles": [bar], "price": bar["c"]})   # the feed's range, the candles' volume
                total = sum(c["v"] for c in cs)
                if got[-1][4] and total:
                    r = got[-1][4] / total
                    vol.append(r)
                    live.append({**same[-1], "rvol": q["rvol"] * r, "rv": [[b, q["rvol"] * r]]})
            pick = lambda ps: {c["sym"]: c for c in O.candidates({"info": scan["info"], "picks": ps}, rng)}   # noqa: E731
            want, by_range, by_all = pick(truth), pick(same), pick(live)
            out["at"][f"{key}s {kind}"] = {
                "stocks": len(hi), "high_exact": _pct(hi), "low_exact": _pct(lo), "day_high_exact": _pct(dhi), "day_low_exact": _pct(dlo),
                "with_volume": len(vol), "volume_ratio": round(statistics.median(vol), 3) if vol else None,
                "volume_within_3pct": _pct([abs(r - 1) <= 0.03 for r in vol]), "pass": sorted(want),
                "missed": sorted(set(want) - set(by_all)), "extra": sorted(set(by_all) - set(want)),
                "missed_range_only": sorted(set(want) - set(by_range)), "extra_range_only": sorted(set(by_range) - set(want))}
    (DIR / f"compare-{day.replace('-', '')}.json").write_text(json.dumps(out, indent=1))
    log.info("ORB feed test: %s", {k: (v["stocks"], v["high_exact"], v["low_exact"], v["volume_within_3pct"], len(v["missed"]), len(v["extra"])) for k, v in out["at"].items()})
    return out
