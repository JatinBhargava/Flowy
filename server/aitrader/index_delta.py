"""Futures volume and estimated delta of NIFTY and BANK NIFTY, live (user, 31 Dec 2026: "how to get volume and delta volume live?" ...
"yes build it and show me first"). The Levels page's box.

    WHAT    an index does not trade: the volume is its current month's future's. Delta = bought at the seller's price less sold at the
            buyer's. Groww gives no list of trades, so it is an ESTIMATE: each feed message carries the day's volume so far; what was
            added since the last one is put on the side its price was nearer (Flow.add)
    FEED    rsi60_live's one connection: two more topics a contract (price in detail, order book), added from here; nothing there waits
            for this
    VOLUME  Groww's own 5-minute futures candles, exact. They also check the estimate: a candle whose messages add up to less than
            LEAST or more than MOST of its volume gets no delta, and with too few good candles the page shows none at all
    ORDERS  (user, 1 Jan 2027: "can't we get ask and bid ratio or color in chart?") all that waits to be bought and sold in the contract,
            from Groww's quote every QUOTE_S: bid/ask ratio, per candle the average of its samples. Orders, not trades; not tested.
            The page shows this in place of the delta: on 1 Jan the feed's prices came too far apart for any candle to get one.
            The delta is still counted and saved
    SAVED   "/api/index/delta" every EVERY_S in market hours; every day in runs/delta/YYYYMMDD.json, to test it later: we have no past
            delta, so what traders say of it is not tested here
    SAFETY  prices only: nothing here places or touches an order; never raises into the publisher
"""
from __future__ import annotations

import csv
import io
import json
import logging
import threading
import time as _time
import urllib.request
from datetime import date, datetime, time, timedelta
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.index_delta")

KEY = "/api/index/delta"
DIR = Path("runs/delta")
NAMES = {"NIFTY": "NIFTY 50", "BANKNIFTY": "BANK NIFTY"}
OPEN, CLOSE, LAST = time(9, 15), time(15, 30), time(15, 36)
EVERY_S, QUOTE_S, CANDLE_LAG_S = 15.0, 60.0, 20
GAP_MS, BOOK_MS = 10_000, 5_000        # a longer silence: its volume has no side; an older book: not used
LEAST, MOST = 0.5, 1.15
READ_BARS, FLAT_PX, FLAT_DELTA = 6, 0.05, 0.05     # the reading: the last 30 minutes; smaller moves (%, share of volume) say nothing


def slot(ts_ms: float) -> str:
    t = datetime.fromtimestamp(ts_ms / 1000, IST)
    return f"{t.hour:02d}:{t.minute - t.minute % 5:02d}"


class Flow:
    """One contract's feed: "HH:MM" -> [bought, sold, without a side], in the feed's own units."""

    def __init__(self, bars: dict | None = None):
        self.lock = threading.Lock()
        self.bars: dict[str, list[float]] = {k: list(v) for k, v in (bars or {}).items()}
        self.vol = self.ts = self.px = 0.0
        self.bid = self.ask = self.book_ts = 0.0
        self.side = 0
        self.messages = 0

    def book(self, ts: float, bid: float, ask: float) -> None:
        with self.lock:
            if ts >= self.book_ts and 0 < bid <= ask:
                self.bid, self.ask, self.book_ts = bid, ask, ts

    def add(self, ts: float, px: float, vol: float) -> None:
        """A price message with the day's volume so far. At the seller's price or above: bought; at the buyer's or below: sold; between
        them, or without a fresh book: bought if the price rose, sold if it fell, as last time if it stood still."""
        if ts <= 0 or px <= 0 or vol <= 0 or not OPEN <= datetime.fromtimestamp(ts / 1000, IST).time() <= CLOSE:
            return
        with self.lock:
            self.messages += 1
            if ts < self.ts or vol < self.vol:                          # late, or the other topic's older copy
                return
            new = vol - self.vol if self.vol else 0.0                    # the first message only sets where we start
            fresh = self.book_ts and abs(ts - self.book_ts) <= BOOK_MS
            if fresh and px >= self.ask:
                side = 1
            elif fresh and px <= self.bid:
                side = -1
            else:
                side = (px > self.px) - (px < self.px) or self.side if self.px else 0
            if new > 0:
                bar = self.bars.setdefault(slot(ts), [0.0, 0.0, 0.0])
                bar[2 if not side or ts - self.ts > GAP_MS else 0 if side > 0 else 1] += new
                self.side = side
            self.vol, self.ts, self.px = vol, ts, px

    def copy(self) -> dict[str, list[float]]:
        with self.lock:
            return {k: list(v) for k, v in self.bars.items()}


# ---------------------------------------------------------------- the board

def reading(bars: list[list]) -> str | None:
    """Price against delta over the last READ_BARS finished candles: "up_up", "up_down", "down_up", "down_down" (price, delta), "flat";
    None while any of them has no delta."""
    b = bars[-READ_BARS - 1:]
    if len(b) <= READ_BARS or any(x[3] is None for x in b[1:]):
        return None
    move, d, v = 100 * (b[-1][1] / b[0][1] - 1), sum(x[3] for x in b[1:]), sum(x[2] for x in b[1:])
    if abs(move) < FLAT_PX or not v or abs(d) / v < FLAT_DELTA:
        return "flat"
    return f"{'up' if move > 0 else 'down'}_{'up' if d > 0 else 'down'}"


def row(under: str, c: dict, candles: list[list], flow: dict[str, list[float]], now: str, usual: dict | None = None, oi: dict | None = None,
        orders: dict[str, list[float]] | None = None) -> dict | None:
    """``candles``: [["HH:MM", close, volume, open]] of the contract today; ``orders``: {"HH:MM": [to buy, to sell]}, shares; ``flow``: Flow.copy(); ``now``: "HH:MM", the running candle's start.
    Bars: [time, close, volume, delta or None, 1 / -1 / 0 (the candle rose, fell, neither), bid/ask ratio or None], in lots."""
    if not candles:
        return None
    lot, done = c["lot"], [x for x in candles if x[0] < now]
    # the feed may count lots where the candles count shares: whichever fits the finished candles
    both = [(sum(flow[t]), v) for t, _, v, *_ in done if t in flow and v]
    ratio = sum(f for f, _ in both) / sum(v for _, v in both) if both else 0
    k = lot if ratio and LEAST / lot <= ratio <= MOST / lot else 1
    bars, good = [], 0
    for t, px, v, *o in candles:
        b, s, u = (k * x for x in flow.get(t, (0, 0, 0)))
        if t >= now:
            v = max(v, b + s + u)                                       # the running candle: the feed is ahead of Groww's candle
        ok = bool(v) and LEAST <= (b + s) / v <= MOST and b + s + u <= MOST * v
        good += ok
        bars.append([t, round(px, 2), round(v / lot), round((b - s) / lot) if ok else None, (px > o[0]) - (px < o[0]) if o else 0, round(w[0] / w[1], 2) if (w := (orders or {}).get(t)) else None])
    enough = good >= max(1, LEAST * sum(1 for x in bars if x[0] >= next((y[0] for y in bars if y[3] is not None), "99")))
    if not enough:
        bars = [[*x[:3], None, *x[4:]] for x in bars]
    seen = [x for x in bars if x[3] is not None]
    past = sum((usual or {}).get(t, 0) for t, *_ in done)
    out = {"name": NAMES[under], "sym": c["sym"], "expiry": c["expiry"], "lot": lot, "px": bars[-1][1], "volume": sum(x[2] for x in bars),
           "delta": sum(x[3] for x in seen) if seen else None, "since": seen[0][0] if seen else None,
           "missing": sum(1 for x in bars if seen and x[0] >= seen[0][0] and x[3] is None), "read": reading([x for x in bars if x[0] < now]), "bars": bars}
    if past:
        out["usual"] = round(sum(v for _, _, v, *_ in done) / past, 2)
    if oi and oi.get("open_interest") and oi.get("previous_open_interest"):
        out["oi"] = {"now": round(oi["open_interest"]), "chg": round(100 * (oi["open_interest"] / oi["previous_open_interest"] - 1), 2)}
    return out


# ---------------------------------------------------------------- in the publisher

def contracts(day: date, fetch=None, folder: Path = DIR) -> dict[str, dict]:
    """{NIFTY: {sym, token, gsym, expiry, lot}}: the nearest future that does not expire on ``day``; asked once a day, row by row."""
    f = folder / "contracts.json"
    try:
        got = json.loads(f.read_text())
        if got["day"] == day.isoformat():
            return got["c"]
    except Exception:                                                  # noqa: BLE001 - not made today yet
        pass
    if fetch is None:
        from growwapi import GrowwAPI

        def fetch():
            return io.TextIOWrapper(urllib.request.urlopen(GrowwAPI.INSTRUMENT_CSV_URL, timeout=90), encoding="utf-8")
    out: dict[str, dict] = {}
    for r in csv.DictReader(fetch()):
        u, e = r.get("underlying_symbol"), r.get("expiry_date") or ""
        if r.get("exchange") == "NSE" and r.get("segment") == "FNO" and r.get("instrument_type") == "FUT" and u in NAMES and e > day.isoformat() \
                and (u not in out or e < out[u]["expiry"]):
            out[u] = {"sym": r["trading_symbol"], "token": str(r["exchange_token"]), "gsym": r["groww_symbol"], "expiry": e, "lot": int(float(r["lot_size"]))}
    folder.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps({"day": day.isoformat(), "c": out}))
    return out


class Book:
    """The day's state: contracts, their flows, candles and open interest."""

    def __init__(self, day: date, c: dict[str, dict], folder: Path = DIR):
        self.day, self.c, self.file = day, c, folder / f"{day:%Y%m%d}.json"
        try:
            kept = json.loads(self.file.read_text())                    # after a restart: what was counted before it
        except Exception:                                              # noqa: BLE001
            kept = {}
        old = kept.get("flow") or {}
        self.orders: dict[str, dict[str, list[float]]] = {u: dict((kept.get("orders") or {}).get(v["sym"]) or {}) for u, v in c.items()}     # [to buy, to sell, samples], summed
        self.waiting: dict[str, dict] = {}                             # the last of them
        self.flow = {v["token"]: Flow(old.get(v["sym"])) for v in c.values()}
        self.candles: dict[str, list] = {}
        self.usual: dict[str, dict] = {}
        self.oi: dict[str, dict] = {}
        self.feed = None

    def on_message(self, meta: dict) -> None:
        """The library's callback, on its network thread: quick, never raises."""
        try:
            from growwapi.groww.constants import FeedConstants as C
            from growwapi.groww.proto.stocks_socket_response_pb2 import StocksSocketResponseProtoDto
            key = str(meta["feed_key"])
            fl, feed = self.flow.get(key), self.feed
            if fl is None or feed is None:
                return
            for make in self.topics(C):
                t = make("NSE", key)
                if t.get_meta().get("feed_type") != meta.get("feed_type"):
                    continue
                dto = StocksSocketResponseProtoDto()
                dto.ParseFromString(feed._feed_station.get_feed(t.get_topic()).get_data())
                if dto.HasField("stocksMarketDepth"):
                    m = dto.stocksMarketDepth
                    buy, sell = ([x.price for x in side.values() if x.price > 0 and x.qty > 0] for side in (m.buyBook, m.sellBook))
                    if buy and sell:
                        fl.book(float(m.tsInMillis), max(buy), min(sell))
                else:
                    m = dto.stockLivePrice
                    fl.add(float(m.tsInMillis), float(m.ltp), float(m.volume))
        except Exception as exc:                                       # noqa: BLE001
            log.debug("delta message: %s", exc)

    def quote(self, u: str, q: dict, now: datetime) -> None:
        """Groww's quote of a contract: its open interest and, in market hours, what waits on both sides."""
        self.oi[u] = q
        buy, sell = (float(q.get(k) or 0) for k in ("total_buy_quantity", "total_sell_quantity"))
        if buy > 0 and sell > 0 and OPEN <= now.time() < CLOSE:
            s = self.orders[u].setdefault(slot(now.timestamp() * 1000), [0.0, 0.0, 0])
            s[0], s[1], s[2] = s[0] + buy, s[1] + sell, s[2] + 1
            lot = self.c[u]["lot"]
            self.waiting[u] = {"buy": round(buy / lot), "sell": round(sell / lot), "ratio": round(buy / sell, 2), "at": now.strftime("%H:%M")}

    @staticmethod
    def topics(C) -> tuple:
        return C.get_derivatives_live_price_detailed_topic, C.get_derivatives_market_depth_topic

    def attach(self, feed) -> None:
        """Our topics on rsi60_live's connection, again whenever it was opened anew."""
        if feed is None or feed is self.feed:
            return
        from growwapi.groww.constants import FeedConstants as C
        self.feed = feed
        feed._subscribe_topics([make("NSE", t) for t in self.flow for make in self.topics(C)], self.on_message)
        log.info("delta: %s on the feed", ", ".join(v["sym"] for v in self.c.values()))

    def rows(self, now: datetime) -> list[dict]:
        at = slot(now.timestamp() * 1000) if now.time() < CLOSE else "15:30"
        got = (row(u, v, self.candles.get(u) or [], self.flow[v["token"]].copy(), at, self.usual.get(u), self.oi.get(u), self.orders[u]) for u, v in self.c.items())
        return [{**r, **({"orders": w} if (w := next((self.waiting.get(u) for u, v in self.c.items() if v["sym"] == r["sym"]), None)) else {})} for r in got if r]

    def save(self, rows: list[dict]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps({"day": self.day.isoformat(), "rows": rows, "flow": {v["sym"]: self.flow[v["token"]].copy() for v in self.c.values()}, "orders": {v["sym"]: self.orders[u] for u, v in self.c.items()}}))
        tmp.replace(self.file)


def by_time(vol, day: date, n: int = 20) -> dict[str, float]:
    """{"HH:MM": the average volume of that candle over the ``n`` sessions before ``day``}; ``vol``: IndexIntraday._fut_fetch."""
    v = vol[vol.index.date < day]
    days = sorted(set(v.index.date))[-n:]
    if len(days) < 0.8 * n:
        return {}
    v = v[v.index.date >= days[0]]
    return {k: float(x) / len(days) for k, x in v.groupby(v.index.strftime("%H:%M")).sum().items()}


def loop(sb, indices, stop: threading.Event, closed=lambda day: False) -> None:
    """Every EVERY_S in market hours. Never raises."""
    from . import rsi60_live
    from .data.groww import candles
    from .scanner import _groww
    book: Book | None = None
    got, asked, said = "", 0.0, ""
    while not stop.wait(EVERY_S):
        now = datetime.now(IST)
        try:
            if now.weekday() >= 5 or not OPEN <= now.time() <= LAST or closed(now.date().isoformat()):
                continue
            if book is None or book.day != now.date():
                book, got, asked = Book(now.date(), contracts(now.date())), "", 0.0
            live = rsi60_live.LIVE
            book.attach(live.feed if live and live.day == now.date() else None)
            g = _groww()
            mark = f"{now - timedelta(seconds=CANDLE_LAG_S):%H:%M}"
            mark = f"{mark[:3]}{int(mark[3:]) - int(mark[3:]) % 5:02d}"
            fetched = mark != got and now.time() >= time(9, 16)
            if fetched:                                                # once a candle
                for u, c in book.c.items():
                    d = candles(g, c["gsym"], f"{now:%Y-%m-%d} 09:15:00", f"{now:%Y-%m-%d} 15:30:00", segment=g.SEGMENT_FNO)
                    ix = d.index.tz_convert("Asia/Kolkata") if getattr(d.index, "tz", None) is not None else d.index
                    book.candles[u] = [[t.strftime("%H:%M"), float(p), float(v), float(o)] for t, p, v, o in zip(ix, d["close"], d["volume"], d["open"]) if t.time() < CLOSE]
                got = mark
            if _time.time() - asked >= QUOTE_S:
                asked = _time.time()
                for u, c in book.c.items():
                    book.quote(u, g.get_quote(trading_symbol=c["sym"], exchange=g.EXCHANGE_NSE, segment=g.SEGMENT_FNO), now)
                    if u not in book.usual:                            # once a day; without it the page leaves "of the usual" out
                        book.usual[u] = {}
                        book.usual[u] = by_time(indices._fut_fetch(u, now.date()), now.date())
            rows = book.rows(now)
            if rows:
                sb.put(KEY, {"ok": True, "day": now.date().isoformat(), "at": now.strftime("%H:%M:%S"), "rows": rows})
                if fetched:
                    book.save(rows)
            said = ""
        except Exception as exc:                                       # noqa: BLE001
            if str(exc) != said:
                log.info("delta skipped: %s", str(exc)[:160])
                said = str(exc)


def start(sb, indices, closed=lambda day: False) -> None:
    threading.Thread(target=loop, args=(sb, indices, threading.Event(), closed), daemon=True, name="index-delta").start()
