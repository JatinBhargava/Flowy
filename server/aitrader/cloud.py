"""Cloud mode (Flowy): run the same server code once, save its answers to Supabase, exit. Paper only.

A scheduled job (GitHub Actions, started by a Cloudflare cron) runs ``aitrader cloud live`` or ``aitrader cloud daily``.
It starts the normal scanner server on a free local port inside this process, asks it for the pages' data exactly as
the website would, and saves every answer to Supabase:

  table ``snapshots``  key = the URL the website asks for ("/api/index/intraday", "POST /api/scan", ...), data = the JSON
  bucket ``flowy``     answers over ``BIG`` bytes (the daily board, ~14 MB); the table row then holds {"$file": name}

The website (production/, with VITE_SUPABASE_URL set) reads those rows instead of calling a server. Only the service key
(GitHub secret SUPABASE_SERVICE_KEY) can write; the website's anon key can only read. Nothing here can place an order.
"""
from __future__ import annotations

import io
import json
import logging
import os
import re
import tarfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, timedelta
from datetime import datetime
from http.server import ThreadingHTTPServer
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote_plus

from .config import IST, PAPER_BOOKS
from .secrets import load_env

log = logging.getLogger("aitrader.cloud")
BIG = 1_500_000                         # bytes; larger answers go to storage, not a table row

# Where an answer is kept, by its lifetime (user, 24 Dec 2026: "table split"; supabase/split.sql). The website and the app
# route the same way (production/src/lib/cloud.ts, android/src/lib/data.ts):
#   stock_pages  one stock's page (?sym=): rebuilt while the stock is followed; gone after 30 days without a rebuild
#   day_history  one day's answer (?day= / ?d=): picks, an ORB day, Claude's picks of a day; kept a year
#   snapshots    the live boards (and the clock's marks): overwritten in place, never grows
STOCK_PAGE = re.compile(r"[?&](sym|symbol)=")
DAY_PAGE = re.compile(r"[?&](day|d)=")
_MISSING: set[str] = set()              # new tables not made yet (split.sql not applied): their rows stay in snapshots


def table_for(key: str) -> str:
    if key.startswith("clock:"):
        return "snapshots"
    if STOCK_PAGE.search(key):
        return "stock_pages"
    if DAY_PAGE.search(key):
        return "day_history"
    return "snapshots"


def _parts(key: str) -> dict:
    """kind (the path), sym, day of a key, for the split tables' own columns."""
    path, _, q = key.partition("?")
    args = dict(urllib.parse.parse_qsl(q))
    out = {"kind": path.replace("POST ", "").strip()}
    if table_for(key) == "stock_pages":
        out["sym"] = args.get("sym") or args.get("symbol")
    if table_for(key) == "day_history":
        out["day"] = (args.get("day") or args.get("d") or "")[:10] or None
    return out
BUCKET = "flowy"
STATE_BUCKET, STATE_FILE = "state", "state.tar.gz"     # private: paper journals and picks history between runs
STATE_DIRS = ("runs/paper", "runs/picks")

# The daily candles and today's 5-minute candles are kept between runs by the workflow's cache (server/data).

# what the ORB page asks for by default (production/src/lib/scanner.ts CANDIDATE + NO_FILTERS, all picks, both sides)
ORB_DEFAULT = {"universe": "fno", "min_rvol": 5, "atr_min": 2.5, "atr_max": 6, "top": 0, "capital": 200_000, "risk_pct": 1,
               "target_r": 2, "ema_filter": "off", "ema_tf": "15m", "min_gap": 0, "min_price": 100, "range_color": "off",
               "range_to": "", "sides": "mixed", "states": ""}
# the same scan at volume ≥ 2: with the default range (the page's "Volume at least" set to 2) and with the ORB · RVOL ≥ 2
# book's range (intraday5.BOOKS["orb2"]); each is saved under a key naming its filters (snapshot_key)
ORB_RVOL2 = {**ORB_DEFAULT, "min_rvol": 2, "atr_min": 1.5, "atr_max": 6}
ORB_RVOL2_DEFAULT_RANGE = {**ORB_DEFAULT, "min_rvol": 2}
# every F&O stock at any volume and any daily range (user, 11 Dec 2026): the ORB page's "All breakouts" view keeps the
# ones that broke out, by breakout time, with the RVOL each had as it broke. Same run's candles: no extra Groww request.
ORB_ANY = {**ORB_DEFAULT, "min_rvol": 0, "atr_min": 0, "atr_max": 100}
ARCHIVE_PREFIX = "/api/orb/day?d="             # + YYYY-MM-DD: the day's final all-stocks scan (the ORB page's date picker)
ARCHIVE_DAYS = 60                               # trading days kept (about 84 calendar days)
# The EMA Cross page, its scans, its paper journal and its backtest: removed 21 Dec 2026 (user: "remove and stop ema
# scan screen and calls"). Nothing here asks for /api/emascan any more.

# Backtest results (the lab's) are built on your computer (runs/), so the runner can't make them: publish them from
# there with `uv run aitrader cloud results` after a new backtest.
RESULTS = [("GET", "/api/lab/exits", None), ("GET", "/api/lab/options", None)]
FOLLOW_BUDGET = {"live": 240, "daily": 1500}   # seconds a run may spend on follow-up answers (charts, Analysis)
PICK_DAYS = 10                                  # past days of the Watchlist kept on the site
# (method, url, body); RUN = a step done in-process. "live" runs in market hours (every 15 min to 11:30, then every 30 min); "daily" after the close
JOBS: dict[str, list[tuple[str, str, dict | None]]] = {
    # the ORB page (user, 11 Dec 2026): one scan of every stock; the page applies its own RVOL / ATR settings to it
    "live": [("POST", "/api/scan", ORB_ANY), ("GET", "/api/index/intraday", None),
             ("RUN", "orbclaude", None),                       # Claude's picks, from the two answers above
             ("GET", "/api/srsi/live", None), ("GET", "/api/srsi/charts", None),
             ("GET", "/api/movers", None), ("GET", "/api/rsi60/live", None)]
    + [("RUN", "picks", None), ("GET", "/api/picks", None)] + ([("GET", "/api/lab", None)] if PAPER_BOOKS else []),
    "daily": [("GET", "/api/board", None), ("GET", "/api/top", None), ("GET", "/api/signals/status", None),
              ("GET", "/api/symbols", None)]
    # the day's final candles (user, 11 Dec 2026): after hours the live boards never re-download, so the RSI Reversal
    # board kept the last live run's 15:15 prices overnight. One download after the close, then that board (and the
    # movers built from it) from those candles; before "picks", so the RSI Reversal book settles on them too.
    + [("RUN", "close", None), ("RUN", "archive", None), ("GET", "/api/srsi/live", None), ("GET", "/api/srsi/charts", None), ("GET", "/api/movers", None),
       ("GET", "/api/rsi60/live", None), ("GET", "/api/rsi60/charts", None), ("GET", "/api/rsi60/index", None), ("GET", "/api/index/ema", None), ("GET", "/api/index/macd", None)]
    + [("RUN", "picks", None), ("GET", "/api/picks", None)] + ([("GET", "/api/lab", None)] if PAPER_BOOKS else []),
    "results": RESULTS,
}


def _num(v) -> str:
    """A number as the website writes it (JavaScript String(Number(v))): 2, 1.5, 6."""
    return f"{float(v):g}"


def snapshot_key(method: str, url: str, body: dict | None = None) -> str:
    """The row key for a request; the website computes the same (production/src/lib/cloud.ts snapshotKey).
    A scan with other volume / range filters than the page's default gets them in its key, so each saved scan is found
    only by the settings it was run with (the default keeps the plain key)."""
    if method != "POST":
        return url
    if url == "/api/scan" and body:
        f = [(k, body.get(k, ORB_DEFAULT[k])) for k in ("min_rvol", "atr_min", "atr_max")]
        if any(float(v) != float(ORB_DEFAULT[k]) for k, v in f):
            return f"POST {url}?" + "&".join(f"{k}={_num(v)}" for k, v in f)
    return f"POST {url}"


CLOSED_KEY = "clock:closed"              # {"day": "YYYY-MM-DD"}: the clock (cloudflare/) starts nothing more that day


def session_closed(answers: dict, now: datetime) -> bool:
    """True when, by 09:45 IST on a weekday, neither the stock scan nor NIFTY has a candle from today: an NSE holiday
    (or a closed market) that the clock's fixed list missed. Both must agree, so one stale source can't stop a trading day."""
    if now.weekday() >= 5 or (now.hour, now.minute) < (9, 45):
        return False
    today = now.date().isoformat()
    scan_day = ((answers.get("POST /api/scan") or {}).get("info") or {}).get("day")
    orb = (answers.get("/api/index/intraday") or {}).get("orb")
    first = orb[0] if isinstance(orb, list) and orb else orb if isinstance(orb, dict) else {}
    index_day = str(first.get("as_of") or "")[:10]
    return bool(scan_day and index_day) and scan_day < today and index_day < today


def still_building(v) -> bool:
    """An answer that says "ask again shortly" (a board still loading in the background)."""
    if not isinstance(v, dict):
        return False
    return bool(v.get("loading") or v.get("refreshing") or v.get("status") in ("running", "downloading", "scanning", "starting"))


class Supabase:
    def __init__(self):
        load_env()
        self.url = os.environ.get("SUPABASE_URL", "").rstrip("/")
        self.key = os.environ.get("SUPABASE_SERVICE_KEY", "")
        if not self.url or not self.key:
            raise SystemExit("SUPABASE_URL and SUPABASE_SERVICE_KEY must be set (server/.env or the job's secrets).")

    def _headers(self, extra: dict) -> dict:
        h = {"apikey": self.key, **extra}
        if self.key.startswith("eyJ"):                        # legacy JWT keys also go in Authorization
            h["Authorization"] = f"Bearer {self.key}"
        return h

    def _send(self, method: str, path: str, body: bytes, headers: dict) -> None:
        req = urllib.request.Request(self.url + path, data=body, method=method, headers=self._headers(headers))
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                r.read()
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Supabase {method} {path.split('?')[0]}: {e.code} {e.read()[:300]!r}") from None

    def broadcast(self, topic: str, event: str, payload: dict) -> None:
        """One message on a public Supabase Realtime channel (live_px.py): whoever listens gets it in about half a second."""
        body = json.dumps({"messages": [{"topic": topic, "event": event, "payload": payload}]}, separators=(",", ":")).encode()
        req = urllib.request.Request(self.url + "/realtime/v1/api/broadcast", data=body, method="POST",
                                     headers=self._headers({"Content-Type": "application/json"}))
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                r.read()
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Supabase broadcast: {e.code} {e.read()[:200]!r}") from None

    def get_file(self, bucket: str, name: str) -> bytes | None:
        req = urllib.request.Request(f"{self.url}/storage/v1/object/{bucket}/{name}", headers=self._headers({}))
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):
                return None
            raise RuntimeError(f"Supabase get {bucket}/{name}: {e.code} {e.read()[:300]!r}") from None

    def pull_state(self) -> bool:
        """Paper journals and picks history from the last run (private bucket) into runs/."""
        raw = self.get_file(STATE_BUCKET, STATE_FILE)
        if raw is None:
            log.info("no saved state yet: journals start empty")
            return False
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as t:
            t.extractall(".", filter="data")
        log.info("state restored (%s KB)", round(len(raw) / 1024))
        return True

    def push_state(self) -> None:
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as t:
            for d in STATE_DIRS:
                if os.path.isdir(d):
                    t.add(d)
        self._send("POST", f"/storage/v1/object/{STATE_BUCKET}/{STATE_FILE}", buf.getvalue(),
                   {"Content-Type": "application/gzip", "x-upsert": "true"})
        log.info("state saved (%s KB)", round(len(buf.getvalue()) / 1024))

    def keys(self, prefix: str) -> list[str]:
        """Saved answer keys starting with ``prefix`` (keys only: a big answer's row is small anyway); from its own
        table and from snapshots, where rows saved before the split still are."""
        q = urllib.parse.quote(prefix.replace("*", "") + "*", safe="/")
        out: list[str] = []
        for table in dict.fromkeys((table_for(prefix), "snapshots")):
            if table in _MISSING:
                continue
            req = urllib.request.Request(f"{self.url}/rest/v1/{table}?select=key&key=like.{q}", headers=self._headers({}))
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    out += [row["key"] for row in json.loads(r.read() or b"[]")]
            except urllib.error.HTTPError as e:
                if not self._missing(e, table):
                    raise
        return list(dict.fromkeys(out))

    def delete(self, key: str) -> None:
        """An answer and, if it was big, its file in storage (from both its table and snapshots)."""
        for table in dict.fromkeys((table_for(key), "snapshots")):
            if table not in _MISSING:
                try:
                    self._send("DELETE", f"/rest/v1/{table}?key=eq.{urllib.parse.quote(key, safe='')}", b"", {})
                except RuntimeError as e:
                    if "PGRST205" not in str(e) and "42P01" not in str(e):
                        raise
        name = re.sub(r"[^A-Za-z0-9._-]+", "_", key.strip("/")) + ".json"
        try:
            self._send("DELETE", f"/storage/v1/object/{BUCKET}/{name}", b"", {})
        except RuntimeError:
            pass                                                         # it was a table row only

    def put_file(self, name: str, body: bytes) -> None:
        self._send("POST", f"/storage/v1/object/{BUCKET}/{name}", body,
                   {"Content-Type": "application/json", "x-upsert": "true", "Cache-Control": "max-age=60"})

    def put(self, key: str, data) -> int:
        raw = json.dumps(data, default=str, allow_nan=False).encode()
        if len(raw) > BIG:
            name = re.sub(r"[^A-Za-z0-9._-]+", "_", key.strip("/")) + ".json"
            self.put_file(name, raw)
            raw = json.dumps({"$file": name}).encode()
        built = datetime.now(IST).isoformat()
        table = table_for(key)
        if table in _MISSING:
            table = "snapshots"
        extra = b"" if table == "snapshots" else b"".join(b', "%s": %s' % (k.encode(), json.dumps(v).encode())
                                                          for k, v in _parts(key).items())
        row = b'{"key": %s, "data": %s, "built_at": %s%s}' % (json.dumps(key).encode(), raw, json.dumps(built).encode(), extra)
        try:
            self._send("POST", f"/rest/v1/{table}?on_conflict=key", row,
                       {"Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"})
        except RuntimeError as e:
            if table == "snapshots" or ("PGRST205" not in str(e) and "42P01" not in str(e)):
                raise
            _MISSING.add(table)                                      # split.sql not applied yet: as before
            log.info("table %s not made yet: %s saved in snapshots", table, key)
            return self.put(key, data)
        from . import events                                         # a board saved: whoever shows it can reload now
        events.saved(key, built, data)
        return len(raw)

    def put_rows(self, table: str, rows: list[dict], on_conflict: str, ignore: bool = False) -> int:
        """Rows into a table (events, alert_deliveries, real_orders: supabase/split.sql); ``ignore``: an existing row
        stays as it is (an event is written once). Nothing when the table is not made yet."""
        if not rows or table in _MISSING:
            return 0
        try:
            self._send("POST", f"/rest/v1/{table}?on_conflict={on_conflict}", json.dumps(rows, default=str).encode(),
                       {"Content-Type": "application/json",
                        "Prefer": f"resolution={'ignore' if ignore else 'merge'}-duplicates,return=minimal"})
        except RuntimeError as e:
            if "PGRST205" in str(e) or "42P01" in str(e):
                _MISSING.add(table)
                return 0
            raise
        return len(rows)

    def count(self, table: str, query: str) -> int | None:
        """How many rows of ``table`` match a PostgREST filter (the clean-up's preview). None: the table is not made yet."""
        if table in _MISSING:
            return None
        req = urllib.request.Request(f"{self.url}/rest/v1/{table}?select=*&{query}",
                                     headers=self._headers({"Prefer": "count=exact", "Range": "0-0"}))
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                total = (r.headers.get("Content-Range") or "*/0").split("/")[-1]
        except urllib.error.HTTPError as e:
            if e.code == 416:                                          # nothing in range: no rows
                return 0
            if self._missing(e, table):
                return None
            raise RuntimeError(f"Supabase count {table}: {e.code}") from None
        return int(total) if total.isdigit() else 0

    def remove(self, table: str, query: str) -> None:
        """Rows of ``table`` matching a PostgREST filter (``built_at=lt.2026-11-24``): the nightly clean-up."""
        if table in _MISSING:
            return
        try:
            self._send("DELETE", f"/rest/v1/{table}?{query}", b"", {"Prefer": "return=minimal"})
        except RuntimeError as e:
            if "PGRST205" in str(e) or "42P01" in str(e):
                _MISSING.add(table)
                return
            raise

    @staticmethod
    def _missing(e: urllib.error.HTTPError, table: str) -> bool:
        body = e.read()[:300].decode(errors="replace")
        if e.code == 404 and ("PGRST205" in body or "42P01" in body):
            _MISSING.add(table)
            return True
        return False

    def put_orders(self, rows: list[dict]) -> int:
        """The paper books' order book into table paper_book_orders (supabase/orders.sql): one row per (book, day,
        stock, ENTRY / EXIT), replaced with its latest values on every run. Returns the rows sent."""
        cols = ("book", "day", "sym", "kind", "side", "trade", "at", "price", "qty", "stop", "target", "rvol", "reason",
                "r", "gross", "charges", "net", "seen_at")
        body = [{c: r.get(c) for c in cols} for r in rows]
        if body:
            self._send("POST", "/rest/v1/paper_book_orders?on_conflict=book,day,sym,kind", json.dumps(body).encode(),
                       {"Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"})
        return len(body)


def push_orders(sb: "Supabase | None") -> None:
    """Every paper book with an order book (intraday5 BOOKS with "orders"): its kept rows to the database."""
    from . import intraday5
    for book, cfg in {**intraday5.BOOKS, **intraday5.OTHER_BOOKS}.items():
        if not cfg.get("orders"):
            continue
        rows = intraday5.orders(book)
        try:
            n = 0 if sb is None else sb.put_orders(rows)
            log.info("order book %s: %s rows saved", book, n)
        except Exception:                                    # noqa: BLE001
            log.exception("order book %s not saved (is supabase/orders.sql applied?)", book)


def qs(params: dict) -> str:
    """A query string written the way the browser's URLSearchParams writes it: the site looks answers up by it."""
    enc = lambda x: quote_plus(str(x), safe="*").replace("~", "%7E")    # noqa: E731
    return "&".join(f"{enc(k)}={enc(v)}" for k, v in params.items())


def follow_ups(job: str, answers: dict) -> list[str]:
    """The answers a page opens on a click (a stock's chart, Analysis, a past Watchlist day), for what this run covered.
    Each URL is exactly what the page asks for, so the website finds it without any change."""
    urls: list[str] = []
    if job == "live":
        # no ORB stock charts (user, 11 Dec 2026): a card's chart is drawn from the candles in the scan itself
        idx = answers.get("/api/index/intraday") or {}
        names = {x.get("symbol") or x.get("name") for x in idx.get("orb") or []}
        for n in sorted(x for x in names if x):                              # index cards: ORB (5 min) and 15 min
            urls += ["/api/index/chart?" + qs({"name": n, "tf": 5}), "/api/index/chart?" + qs({"name": n})]
    elif job == "daily":
        from .picks import days
        today = (answers.get("/api/picks") or {}).get("picks", {}).get("date")
        urls += ["/api/picks?" + qs({"day": d}) for d in days()[-PICK_DAYS:] if d != today]
        try:
            from .signal_board import universe
            syms = sorted(universe().index)
        except Exception:                                                    # noqa: BLE001
            syms = []
        for sym in syms:                                                     # Analysis: the stock, its rules, its charts
            urls += ["/api/analyze?" + qs({"sym": sym}), "/api/analyze/rules?" + qs({"sym": sym}),
                     "/api/candles?" + qs({"sym": sym, "t": "d"}), "/api/candles?" + qs({"sym": sym})]
    return list(dict.fromkeys(urls))


def save_follow_ups(job: str, answers: dict, port: int, sb: "Supabase | None") -> tuple[int, int]:
    """Fetch and save follow_ups() within FOLLOW_BUDGET seconds; returns (saved, failed)."""
    from .analyze import trim_candles
    urls = follow_ups(job, answers)
    deadline = time.time() + FOLLOW_BUDGET.get(job, 0)

    def one(url: str) -> bool | None:
        if time.time() > deadline:
            return None
        try:
            code, v = _ask(port, "GET", url, None, timeout=120)
        except Exception:                                                    # noqa: BLE001
            return False
        if code != 200 or not v or (isinstance(v, dict) and (v.get("ok") is False or v.get("error") or still_building(v))):
            return False
        if url.startswith("/api/candles") and isinstance(v, dict):
            v = trim_candles(v, 260)                                         # the chart shows at most 250 bars
        if sb is not None:
            sb.put(snapshot_key("GET", url), v)
        return True

    t0 = time.time()
    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(one, urls))
    saved, failed, late = res.count(True), res.count(False), res.count(None)
    log.info("follow-ups: %s saved, %s not available, %s left for lack of time, of %s (%ss)",
             saved, failed, late, len(urls), round(time.time() - t0))
    return saved, failed


def _ask(port: int, method: str, url: str, body: dict | None, timeout: float):
    data = json.dumps(body).encode() if body is not None else (b"" if method == "POST" else None)
    req = urllib.request.Request(f"http://127.0.0.1:{port}{url}", data=data, method=method,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read() or b"null")
        except ValueError:
            return e.code, None


class Session:
    """What a run works with: Supabase, the candles (Market), the daily board and the local server that answers the
    pages' requests. The scheduled cloud job makes one per run; the droplet's publisher (aitrader/publisher.py) keeps
    one for the day, so the candles already loaded are reused and each run downloads only today's."""

    def __init__(self, dry: bool = False, pull: bool = False):
        from .scanner_server import Market, make_handler
        from .signal_board import Board
        self.sb = None if dry else Supabase()
        if self.sb is not None and pull:
            self.sb.pull_state()                     # before anything reads runs/
        self.market, self.board = Market(), Board()
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.market, self.board))
        self.port = self.srv.server_address[1]
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.srv.shutdown()


def archive_day(sb, port: int, wait_s: float) -> str:
    """The all-stocks ORB scan on the day's final candles (after "close"), saved as the live answer and under
    ARCHIVE_PREFIX + its date; archives older than ARCHIVE_DAYS trading days are deleted. Returns the day."""
    t0 = time.time()
    while True:
        code, v = _ask(port, "POST", "/api/scan", ORB_ANY, timeout=wait_s)
        if code < 500 and still_building(v) and time.time() - t0 < wait_s:
            time.sleep(10)
            continue
        break
    info = (v or {}).get("info") if isinstance(v, dict) else None
    if code != 200 or not info or v.get("error") or not info.get("with_data"):
        raise RuntimeError(f"no scan to archive ({code})")
    day = str(info["day"])[:10]
    if sb is not None:
        sb.put(snapshot_key("POST", "/api/scan", ORB_ANY), v)
        sb.put(ARCHIVE_PREFIX + day, v)
        claude_picks(sb, v)                                    # the day's paper trades end on the final candles
        cutoff = (date.fromisoformat(day) - timedelta(days=ARCHIVE_DAYS * 7 // 5)).isoformat()
        for k in sb.keys(ARCHIVE_PREFIX):
            if k[len(ARCHIVE_PREFIX):] < cutoff:
                sb.delete(k)
    return day


def claude_picks(sb, scan: dict | None, index: dict | None = None) -> None:
    """The ORB page's "Claude's picks" (orb_claude.py) brought up to date with a scan and saved. Never raises: the
    boards don't wait on it."""
    from . import orb_claude
    if not scan or not (scan.get("info") or {}).get("day"):
        return
    try:
        from . import orb_alerts
        orb_alerts.note(scan)                                # the ranges the phone's breakout messages go by
    except Exception:                                        # noqa: BLE001
        log.exception("breakout messages: scan not read")
    try:
        orb = (index or {}).get("orb") or []
        out = orb_claude.update(scan, orb[0] if orb else None)
        if sb is not None:
            sb.put(orb_claude.KEY, out)
            if out["day"]:                                    # kept for the page's past days
                sb.put(f"{orb_claude.KEY}?d={out['day']}", {k: out[k] for k in ("ok", "day", "ranges")})
    except Exception:                                        # noqa: BLE001
        log.exception("Claude's picks not updated")
    try:
        from . import orb_live
        orb_live.compare(scan)                               # the feed test (a file and a log line), if one was recorded
    except Exception:                                        # noqa: BLE001
        log.exception("ORB feed test not compared")


def run_job(s: Session, job: str, wait_s: float = 900.0) -> tuple[int, bool]:
    """One job's answers to Supabase. Returns (answers that could not be saved, whether today turned out closed)."""
    from .signal_board import STOCKS

    sb, market, board, port = s.sb, s.market, s.board, s.port
    sync = job in ("live", "daily")
    if job == "daily" or (sync and not any(STOCKS.glob("*.csv"))):     # today's daily candles (or the first ever download)
        t0 = time.time()
        board.refresh()
        while board.status != "idle" and time.time() - t0 < 1800:
            time.sleep(5)
        log.info("daily candles + board: %s (%ss)", board.error or "ok", round(time.time() - t0))
    failed, closed = 0, False
    answers: dict = {}
    for method, url, body in JOBS[job]:
        t0 = time.time()
        if method == "RUN" and url == "archive":            # the day's final all-stocks scan, kept by its date
            try:
                log.info("ORB day %s archived (%ss)", archive_day(sb, port, wait_s), round(time.time() - t0))
            except Exception:                                # noqa: BLE001
                failed += 1
                log.exception("ORB day not archived")
            continue
        if method == "RUN" and url == "orbclaude":
            claude_picks(sb, answers.get(snapshot_key("POST", "/api/scan", ORB_ANY)), answers.get("/api/index/intraday"))
            continue
        if method == "RUN" and url == "close":              # today's final candles, then the live boards rebuilt on them
            try:
                from .scanner import resolve_source, save_next_hist
                src = resolve_source("auto")
                _, intra, _, _ = market.get("fno", 20, source=src, force=True)
                try:                                         # tomorrow's 09:05 load reads these instead of downloading
                    log.info("past sessions saved for the next session: %s stocks", save_next_hist(intra, src, 20))
                except Exception:                            # noqa: BLE001
                    log.exception("past sessions not saved: the next session downloads them")
                market.srsi.get(force=True)                  # rebuilt in the background: the next GET waits for it
                market.rsi60.get(force=True)                 # the RSI 60 board (and the next session's shortlist)
                log.info("final candles loaded (%ss)", round(time.time() - t0))
            except Exception:                                # noqa: BLE001
                failed += 1
                log.exception("final candles not loaded: the boards keep the last live run's")
            continue
        if method == "RUN":                                  # rebuild today's picks from what this run loaded
            try:
                with market.picker.lock:
                    market.picker.build_daily(force=True)    # the picks and the ticker's indices
                    if PAPER_BOOKS:
                        market.picker.build_today(cached=True)   # also the ORB and RSI Reversal paper books
                log.info("picks rebuilt (%ss)", round(time.time() - t0))
                if PAPER_BOOKS:
                    push_orders(sb)                          # the order books (ORB · RVOL ≥ 2, Rotation), entries since the morning
            except Exception:                                # noqa: BLE001
                failed += 1
                log.exception("picks rebuild failed")
            continue
        while True:
            try:
                code, v = _ask(port, method, url, body, timeout=wait_s)
            except Exception as exc:                       # noqa: BLE001
                code, v = 0, {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
            if code < 500 and still_building(v) and time.time() - t0 < wait_s:
                time.sleep(10)                               # a background build: ask again
                continue
            break
        secs = round(time.time() - t0)
        if code != 200 or v is None or (isinstance(v, dict) and (v.get("ok") is False or v.get("error"))):
            failed += 1
            err = (v or {}).get("error") if isinstance(v, dict) else None
            log.warning("%s %s → %s %s (%ss): not saved, the site keeps the last good one", method, url, code, err or "", secs)
            continue
        key = snapshot_key(method, url, body)
        answers[key] = v
        size = 0 if sb is None else sb.put(key, v)
        log.info("%s → saved (%s KB, %ss)", key, round(size / 1024), secs)
    if job in FOLLOW_BUDGET:
        try:
            save_follow_ups(job, answers, port, sb)
        except Exception:                                                # noqa: BLE001
            log.exception("follow-ups failed")                           # the main answers are already saved
    now = datetime.now(IST)
    if job == "live" and session_closed(answers, now):
        closed = True
        log.info("no candles from today by %s: market closed today, the clock stops for the day", now.strftime("%H:%M"))
        if sb is not None:
            sb.put(CLOSED_KEY, {"day": now.date().isoformat()})
    return failed, closed


def run(job: str, dry: bool = False, wait_s: float = 900.0) -> int:
    """Run one job once (the scheduled cloud job); returns the number of answers that could not be saved."""
    sync = job in ("live", "daily")              # "results" runs on your computer: never swap its journals with the cloud's
    s = Session(dry, pull=sync)
    try:
        failed, _ = run_job(s, job, wait_s)
    finally:
        s.close()
        if s.sb is not None and sync:
            s.sb.push_state()
    return failed


def seed() -> None:
    """Upload this computer's paper journals and picks history as the cloud's starting state (run once)."""
    Supabase().push_state()
