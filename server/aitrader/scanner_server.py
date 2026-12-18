"""Local web app for the intraday scanner: http://127.0.0.1:8766 (this machine only). Paper only.

GET  /              the page
GET  /api/defaults  default settings + choices
POST /api/scan      run a scan with the posted settings → picks (with plans and today's candles) + every stock
GET  /verv          VERV checklist strategy: backtest results and today's six conditions for the NIFTY 50
GET  /api/top       today's top 5 buy / sell candidates across all board strategies (analyze page)
GET  /analyze       one stock: GFS + intraday scanner verdict, optional holding advice, Monte Carlo (/api/analyze?sym=…)
GET  /api/montecarlo  re-run the analyzer's Monte Carlo (?sym=&days=&drift=none|past&side=&stop=&target=)
GET  /api/rsidiv/backtest  RSI-Divergence backtest: the last saved result only (runs/rsidiv_backtest.json), never recalculated
GET  /rsidiv        RSI-Divergence board (double bottom + bullish RSI divergence, weekly candles, swing 3–7)
GET  /gfs15         GFS 15m: GFS setup (monthly + weekly RSI > 60, daily 35–45) + 15-minute RSI crossing its smoothed MA
GET  /api/index/intraday, /api/index/chart?name=   NIFTY / BANK NIFTY / FIN NIFTY: ORB plan, GFS 15m state, 15m chart
GET  /api/analyze/rules?sym=   one stock under the ORB candidate rules and GFS 15m, with its own records
POST /api/holdings            {holdings: [{sym, qty, avg, buy_date?}]} → a verdict per holding + portfolio checks (aitrader/holdings.py)
GET  /api/picks[?day=YYYY-MM-DD]   the daily picks (aitrader/picks.py) and their track record; POST /api/picks/run rebuilds
GET  /api/gfs15/live, /api/gfs15/results   that board's live states and its backtest (runs/gfs15_results.py)
GET  /api/rsi60/live  RSI 60 board: NIFTY 500 stocks with monthly, weekly, daily and 5-minute RSI 14 > 60 and open > ₹200, watch only
GET  /api/srsi/live, /api/srsi/charts  Smoothed RSI board (and every stock's chart); /api/movers: top gainers / losers: 5m then 15m RSI 14 crossing its RMA 14 in 30–40 (buy) / 60–70 (sell), watch only
GET  /rsimtf        RSI MTF 15m: 4h + 1h RSI > 60, 15m RSI 35–45 crossing its smoothed MA, SL 5% trailing, exit 15m RSI > 60
GET  /api/rsimtf/live, /api/rsimtf/results  that board's live states and its backtest (runs/rsimtf_results.py)
GET  /emarsi        EMA 5/15 + RSI: 5 EMA crossing 15 EMA confirmed by RSI crossing its 9-SMA (strategies A / B / C), 5m / 15m / 1h
GET  /api/emarsi/live, /api/emarsi/results  that board's live states and its backtest (runs/emarsi_results.py)
GET  /emascan       fast scanner: 5 EMA crosses 15 EMA + RSI crosses its smoothed line + RSI > 50, re-scanned every 30 / 60 s
GET  /api/emascan   one scan (?tf=15|60&side=long|short|both&ma=sma9|rma14&window=1..5&age=0..30&rule=X|A|B&mkt=1&minrisk=1.5)
GET  /api/emascan/chart  one stock's live chart for that page (same settings + sym)
GET  /api/emascan/journal, /api/emascan/backtest  the scanner's paper journal; the 1-hour swing account test
GET  /gfs           GFS board (monthly + weekly RSI > 60, daily RSI 35–45): buys, sells, plans, history
GET  /golden        golden cross board (SMA 50 / 200): today's crosses, plans, each stock's history
GET  /signals       daily signal board: NIFTY 500 stocks passing the simulator's swing / EMA conditions
GET  /sim/<SYM>.html  that stock's simulator (built on first open)
GET  /api/signals/status, POST /api/signals/refresh (re-download daily candles, then rescan)
"""
from __future__ import annotations

import json
import logging
import math
import threading
import time as _time
from dataclasses import asdict, fields
from datetime import datetime, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import re
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import numpy as np
import pandas as pd

from .config import IST
from .scanner import (EMA_FILTERS, EMA_TFS, RANGE_COLORS, SIDES, SOURCES, STATES, ScanConfig, fetch_daily, load_intraday, refresh_intraday,
                      refresh_lists, resolve_source, save_scan, scan, universe)
from .signal_board import STOCKS, Board, board_page, sim_page
from .web import render

log = logging.getLogger("aitrader.scan-ui")
UNIVERSES = ["fno", "nifty100", "nifty200", "nifty500"]


def _clean(v):
    """JSON-safe value: NaN → None, timestamps → ISO text, numpy → Python."""
    if isinstance(v, (pd.Timestamp, datetime)):
        return v.isoformat()
    if isinstance(v, (np.floating, float)):
        return None if math.isnan(float(v)) else round(float(v), 4)
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.bool_,)):
        return bool(v)
    return v


def records(df: pd.DataFrame) -> list[dict]:
    return [{k: _clean(v) for k, v in r.items()} for r in df.to_dict("records")] if not df.empty else []


BOARD_DIV = "w5ot"     # the RSI-Divergence variant the app shows: weekly, swing 5, first low ≤ 40, trailing exit (best tested)
BOARD_DIVS = ("w3ot", "w5ot", "w7ot", "d3ot", "d5ot", "d7ot")   # the page's switches: weekly / daily × swing 3 / 5 / 7


def movers(out: dict, n: int = 8) -> dict:
    """Top ``n`` gainers and losers by today's change, and how many F&O stocks rose / fell (the nav's ticker tape)."""
    rows = [r for r in out.get("rows", []) if r.get("chg") is not None]
    by = sorted(rows, key=lambda r: r["chg"])
    pick = lambda r: {"sym": r["sym"], "price": r.get("price"), "chg": r["chg"]}  # noqa: E731
    return {"ok": True, "as_of": out.get("as_of"), "computed": out.get("computed"), "day": rows[0].get("day") if rows else None,
            "up": sum(r["chg"] > 0 for r in rows), "down": sum(r["chg"] < 0 for r in rows), "flat": sum(r["chg"] == 0 for r in rows),
            "gainers": [pick(r) for r in reversed(by[-n:]) if r["chg"] > 0], "losers": [pick(r) for r in by[:n] if r["chg"] < 0]}


def trim_detail(d: dict, n: int = 120) -> dict:
    """The last ``n`` bars of an RSI-Divergence chart, episode indices moved to match (older episodes dropped)."""
    a = max(0, len(d.get("c", [])) - n)
    out = {k: (v[a:] if isinstance(v, list) and k != "episodes" else v) for k, v in d.items()}
    eps = []
    for e in d.get("episodes", []):
        if e["p1"]["i"] - a < 0:
            continue
        e = {**e, "p1": {**e["p1"], "i": e["p1"]["i"] - a}, "p2": {**e["p2"], "i": e["p2"]["i"] - a}}
        if e.get("sig") is not None:
            e["sig"] -= a
        if e.get("trade"):
            e["trade"] = {k: (v - a if k in ("in", "out") and isinstance(v, int) else v) for k, v in e["trade"].items()}
        eps.append(e)
    out["episodes"] = eps
    return out


def rsidiv_charts(data: dict, key: str = BOARD_DIV) -> dict:
    """Charts for the stocks the RSI-Div page lists under one variant (``key`` in BOARD_DIVS, e.g. "d5ot":
    daily, swing 5, first low, trailing exit)."""
    from .analyze import daily_frame
    from .rsi_div import detail
    if key not in BOARD_DIVS:
        key = BOARD_DIV
    name, pivot = ("weekly" if key[0] == "w" else "daily"), int(key[1])
    charts = {}
    for r in data.get("rows", []):
        st = ((r.get("rsidiv") or {}).get(key) or {}).get("state")
        if st in ("signal", "armed", "holding", "closed"):
            df = daily_frame(r["sym"])
            if df is not None:
                charts[r["sym"]] = trim_detail({"ok": True, "sym": r["sym"], **detail(df, name, pivot, right=0, style="trail", both=False)})
    return {"ok": True, "variant": key, "asof": data.get("asof"), "charts": charts}


def lean_board(data: dict) -> dict:
    """The board with only the weekly and daily variants the app shows (BOARD_DIVS), not all 96 (15.9 MB → about 1.3 MB).
    The server's own pages and the picks still use the full board."""
    rows = [{**r, "rsidiv": {k: v for k, v in (r.get("rsidiv") or {}).items() if k in BOARD_DIVS}} for r in data.get("rows", [])]
    return {**data, "rows": rows, "rsidiv_variant": BOARD_DIV, "rsidiv_variants": list(BOARD_DIVS)}


def config_from(payload: dict) -> ScanConfig:
    cfg = ScanConfig()
    for f in fields(ScanConfig):
        if f.name in payload and payload[f.name] not in (None, ""):
            v = payload[f.name]
            setattr(cfg, f.name, str(v) if f.type in ("str", str) else (int(v) if f.type in ("int", int) else float(v)))
    if cfg.universe not in UNIVERSES:
        cfg.universe = "fno"
    cfg.or_minutes = cfg.or_minutes if cfg.or_minutes in (5, 10, 15, 30) else 15     # 10: orb2_10 (15 Dec 2026)
    cfg.top = max(0, min(cfg.top, 200))          # 0 = all that pass
    cfg.target_r = max(0.5, min(cfg.target_r, 10.0))   # the live plan always has a target (0.5R–10R)
    cfg.ema_tf = cfg.ema_tf if cfg.ema_tf in EMA_TFS else "15m"
    cfg.ema_filter = cfg.ema_filter if cfg.ema_filter in EMA_FILTERS else "off"
    cfg.range_color = cfg.range_color if cfg.range_color in RANGE_COLORS else "off"
    cfg.ema_fresh = max(0, min(cfg.ema_fresh, 500))
    cfg.source = cfg.source if cfg.source in SOURCES else "auto"
    cfg.sides = cfg.sides if cfg.sides in SIDES else "mixed"
    cfg.rvol_window = cfg.rvol_window if cfg.rvol_window in ("now", "or") else "now"
    cfg.states = ",".join(s for s in str(cfg.states).split(",") if s in STATES)
    rt = str(cfg.range_to or "").strip()[:5]
    cfg.range_to = rt if re.fullmatch(r"\d\d:\d\d", rt) and "09:20" <= rt <= "15:00" and int(rt[3:]) % 5 == 0 else ""
    return cfg


class Market:
    """Candles held in memory per universe; only today's candles are re-downloaded on refresh."""

    def __init__(self, min_refresh_s: float = 20.0):
        self.lock = threading.Lock()
        self.data: dict[str, dict] = {}
        self.min_refresh_s = min_refresh_s

    def get(self, uni: str, lookback: int, force: bool = False,
            reload_list: bool = False, source: str = "yahoo", cached: bool = False) -> tuple[list[str], dict, dict, float]:
        """``reload_list``: re-read the stock list (after ``refresh_lists``), load candles for new stocks, drop old ones.
        ``source``: groww | yahoo (already resolved); each source keeps its own candles."""
        min_gap = 90.0 if source == "groww" else self.min_refresh_s      # a Groww refresh takes ~1.5 min itself
        with self.lock:
            key = f"{uni}|{source}"
            st = self.data.get(key)
            now = _time.time()
            if st is not None and reload_list and st["lookback"] >= lookback:
                syms = universe(uni)
                new = [s for s in syms if s not in st["intra"]]
                st["daily"] = fetch_daily(syms)
                intra = {s: st["intra"][s] for s in syms if s in st["intra"]}
                if new:
                    log.info("Stock list: loading candles for %d new stocks", len(new))
                    intra.update(load_intraday(new, lookback, source))
                st.update(syms=syms, intra=refresh_intraday(intra, syms, source), t=now)
            elif st is None or st["lookback"] < lookback:
                syms = universe(uni)
                log.info("Loading %s: %d stocks (first load takes a few minutes)…", uni, len(syms))
                st = {"syms": syms, "daily": fetch_daily(syms), "intra": load_intraday(syms, lookback, source),
                      "lookback": lookback, "t": now, "day": datetime.now(IST).date()}
                self.data[key] = st
            elif cached and st.get("day") == datetime.now(IST).date():
                pass                                         # filter change: reuse the candles already held
            elif force or now - st["t"] >= min_gap or st.get("day") != datetime.now(IST).date():
                if st.get("day") != datetime.now(IST).date():        # new day: yesterday's close is now history
                    st["daily"] = fetch_daily(st["syms"])
                    st["day"] = datetime.now(IST).date()
                st["intra"] = refresh_intraday(st["intra"], st["syms"], source)
                st["t"] = now
            return st["syms"], st["intra"], st["daily"], st["t"]


def market_open(now: datetime | None = None) -> bool:
    now = now or datetime.now(IST)
    return now.weekday() < 5 and time(9, 15) <= now.time() <= time(15, 35)


class LiveCache:
    """A live board served from memory: each request gets the last result at once, and a refresh runs in the background
    when it is older than ``max_age`` seconds in market hours (an hour otherwise). The Groww download of today's
    candles takes 1–3 minutes, too long to make the page wait on every load. After hours candles are not re-downloaded."""

    def __init__(self, market: "Market", build, max_age: float = 150.0):
        self.market, self.build, self.max_age = market, build, max_age
        self.lock = threading.Lock()
        self.out: dict | None = None
        self.t = 0.0
        self.busy = False
        self.started = 0.0

    def _run(self) -> None:
        try:
            src = resolve_source("auto")
            syms, intra, _daily, t_data = self.market.get("fno", 20, source=src, cached=not market_open())
            now = datetime.now(IST).replace(tzinfo=None)
            out = {"ok": True, "source": src, "as_of": datetime.fromtimestamp(t_data, IST).strftime("%d %b %H:%M"),
                   "computed": datetime.now(IST).strftime("%H:%M:%S"), **self.build(intra, syms, now)}
        except Exception as exc:
            log.exception("live board failed")
            out = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        with self.lock:
            if out["ok"] or self.out is None or not self.out.get("ok"):
                self.out = out
            self.t, self.busy = _time.time(), False

    def start(self) -> None:
        with self.lock:
            if self.busy:
                return
            self.busy, self.started = True, _time.time()
        threading.Thread(target=self._run, daemon=True).start()

    def get(self, force: bool = False) -> dict:
        age = _time.time() - self.t
        if self.out is None or force or age > (self.max_age if market_open() else 3600):
            self.start()
        with self.lock:
            if self.out is None:
                return {"ok": False, "loading": True, "waited": round(_time.time() - self.started)}
            return {**self.out, "refreshing": self.busy, "age": round(age)}


def ema_lines(intra: pd.DataFrame, now: datetime, tf: str) -> pd.DataFrame | None:
    """EMA 9 / 21 as known at the end of each 5-min candle (15-min values step: only finished 15-min candles)."""
    bar = pd.Timedelta(minutes=5)
    closed = intra[intra.index + bar <= now]["close"].astype(float)
    if tf == "5m":
        c, ends = closed, closed.index + bar
    elif tf == "15m":
        b = closed.resample("15min", label="left", closed="left").last().dropna()
        b = b[b.index + pd.Timedelta(minutes=15) <= now]
        c, ends = b, b.index + pd.Timedelta(minutes=15)
    else:
        return None
    if len(c) < 30:
        return None
    out = pd.DataFrame({"e9": c.ewm(span=9, adjust=False).mean().to_numpy(),
                        "e21": c.ewm(span=21, adjust=False).mean().to_numpy()}, index=ends)
    return out


def today_candles(intra: pd.DataFrame, day, now: datetime, tf: str = "off") -> list[dict]:
    bar = pd.Timedelta(minutes=5)
    d = intra[(np.asarray(intra.index.date) == day) & (intra.index + bar <= now)]
    em = ema_lines(intra, now, tf)
    known = em.reindex(d.index + bar, method="ffill") if em is not None and not d.empty else None
    rows = []
    for k, (ts, r) in enumerate(d.iterrows()):
        row = {"t": ts.strftime("%H:%M"), "o": round(float(r.open), 2), "h": round(float(r.high), 2),
               "l": round(float(r.low), 2), "c": round(float(r.close), 2), "v": int(r.volume)}
        if known is not None and not np.isnan(known.e9.iloc[k]):
            row["e9"], row["e21"] = round(float(known.e9.iloc[k]), 2), round(float(known.e21.iloc[k]), 2)
        rows.append(row)
    return rows


def run_scan(market: Market, payload: dict) -> dict:
    cfg = config_from(payload)
    at = None
    if payload.get("at"):
        at = datetime.strptime(payload["at"], "%Y-%m-%dT%H:%M").replace(tzinfo=IST)
    lists = refresh_lists(cfg.universe) if payload.get("refresh_list") else None
    source, note = resolve_source(cfg.source), ""
    if cfg.source == "auto" and source == "groww" and cfg.universe == "nifty500":
        # Groww answers ~1 stock every 1–2 s under its rate limit: 500 stocks would take ~15 min a refresh
        source, note = "yahoo", "NIFTY 500 uses Yahoo (all 500 in one download); Groww's rate limit makes it ~15 min. Choose Groww to force it."
    try:
        syms, intra, daily, t_data = market.get(cfg.universe, cfg.lookback, force=bool(payload.get("force")),
                                                reload_list=lists is not None, source=source,
                                                cached=bool(payload.get("cached")))
    except Exception as exc:
        if source != "groww":
            raise
        log.warning("Groww data failed (%s); falling back to Yahoo", exc)
        note, source = f"Groww failed ({type(exc).__name__}: {str(exc)[:120]}), used Yahoo instead", "yahoo"
        syms, intra, daily, t_data = market.get(cfg.universe, cfg.lookback, force=bool(payload.get("force")),
                                                reload_list=lists is not None, source=source)
    passed, all_rows, info = scan(cfg, at, (intra, daily))
    path = save_scan(passed, all_rows, info)
    picks = records(passed)
    for p in picks:
        p["candles"] = today_candles(intra[p["symbol"]], info["day"], info["now"], cfg.ema_tf)
    now = datetime.now(IST)
    market_open = now.weekday() < 5 and time(9, 15) <= now.time() <= time(15, 30)
    cols = ["symbol", "price", "chg_pct", "gap_pct", "rvol", "atr_pct", "or_low", "or_high", "ema_state", "ema_rsi",
            "ema_cross", "ema_cross_age", "orb_side", "banned", "passed", "why"]
    everyone = (records(all_rows.sort_values("rvol", ascending=False).reindex(columns=cols))
                if not all_rows.empty else [])
    return {"config": asdict(cfg), "picks": picks, "all": everyone, "saved": str(path), "lists": lists,
            "info": {"day": str(info["day"]), "as_of": info["now"].strftime("%H:%M"), "universe": info["universe"],
                     "with_data": info["with_data"], "passed": info.get("passed", 0), "banned": info.get("banned", []),
                     "passed_long": info.get("passed_long", 0), "passed_short": info.get("passed_short", 0),
                     "states": info.get("states", {}), "states_kept": info.get("states_kept", []),
                     "replay": at is not None, "market_open": market_open, "source": source, "source_note": note,
                     "data_time": datetime.fromtimestamp(t_data, IST).strftime("%H:%M:%S")}}


LOADING = """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="3"><title>Signal Board</title><style>
:root{--page:#f9f9f9;--ink:#191919;--ink2:#666}@media (prefers-color-scheme:dark){:root{--page:#0b0b0b;--ink:#efefef;--ink2:#9c9c9c}}
body{margin:0;background:var(--page);color:var(--ink);font:15px/1.5 system-ui,sans-serif}main{max-width:560px;margin:18vh auto;padding:0 16px}
p{color:var(--ink2)}</style></head><body><main><h1 style="font-size:18px">Signal board</h1><p>__MSG__</p></main></body></html>"""
SYM_RE = re.compile(r"^[A-Z0-9&_-]{1,20}$")
QUERY_RE = re.compile(r"^[A-Z0-9&_.,()' -]{1,60}$")          # a symbol or a company name (the analyzer resolves it)


def loading_page(board: Board) -> bytes:
    msg = {"downloading": "Downloading the latest daily candles for the NIFTY 500 stocks (about 2 minutes)…",
           "scanning": "Checking every stock against the swing and EMA conditions (about a minute)…"}.get(
        board.status, "Starting…")
    if board.error:
        msg = f"The last run failed: {board.error}. Retrying…"
    return LOADING.replace("__MSG__", msg + " This page refreshes by itself.").encode()


def make_handler(market: Market, board: Board | None = None):
    from .rsi_mtf import live_board as mtf_board
    market.mtf = LiveCache(market, mtf_board)
    from .ema_rsi import live_board as er_board
    market.emarsi = LiveCache(market, er_board)
    from .gfs15 import live_board as g15_board
    market.gfs15 = LiveCache(market, g15_board, max_age=900)    # served from memory; rebuilt at most every 15 min in market hours
    from .srsi import live_board as srsi_board
    market.srsi = LiveCache(market, srsi_board, max_age=900)    # Smoothed RSI board (watch only), every 15 min at most
    from .rsi60 import Board as Rsi60Board
    market.rsi60 = Rsi60Board()                                 # RSI 60 board (watch only): NIFTY 500, its own candles
    from .index_intraday import INDEXES, IndexIntraday
    market.indices = IndexIntraday()                            # NIFTY / BANK / FIN 5-minute candles for the ORB and GFS 15m pages
    from .ema_scan import EmaScanner
    market.emascan = EmaScanner(market)
    board = board or Board()
    from .rsi_div_backtest import Backtest
    rd_bt = Backtest(rebuild=False)                             # serves the saved result only; never recalculated here
    from .picks import ORB_PAYLOAD, Picker

    def _nifty():
        from .analyze import _index_daily
        n = _index_daily("^NSEI")
        return None if n is None else n["close"].astype(float)

    def _g15_rows():
        out = market.gfs15.out or {}
        return out.get("rows") if out.get("ok") else None
    # daily picks (runs/picks/): reads the board and caches the server already holds; never trades
    from .intraday5 import BOOKS as INTRA_BOOKS

    def _book_scan(payload):
        return lambda cached: run_scan(market, {**payload, "cached": cached})

    def _g15_live():
        out = market.gfs15.get()                                   # starts a background rebuild when stale
        return out.get("rows") if out.get("ok") else None
    def _nifty1m():
        from .nifty_orb import fetch_today
        return fetch_today()
    market.picker = Picker(board=lambda: board.get() or board.data, scan=lambda cached: run_scan(market, {**ORB_PAYLOAD, "cached": cached}),
                           gfs15=_g15_rows, nifty=_nifty, books={k: _book_scan(b["payload"]) for k, b in INTRA_BOOKS.items()},
                           books_now={k: _book_scan({**b["payload"], "rvol_window": "now"}) for k, b in INTRA_BOOKS.items()},
                           gfs15_live=_g15_live, srsi=lambda: market.srsi.get(),
                           intra=lambda: market.get("fno", 20)[1],
                           frames=lambda: market.get("fno", 20, source=resolve_source("auto"), cached=True)[1:3])
    from .lab import Lab                                             # experiments, apart from the Watchlist
    market.lab = Lab(scan=_book_scan(INTRA_BOOKS["orb5"]["payload"]), nifty1m=_nifty1m,
                     scan2=_book_scan(INTRA_BOOKS["orb2"]["payload"]))
    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, body: bytes, ctype: str = "application/json") -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):  # noqa: N802
            path = urlparse(self.path).path
            if path in ("/", "/index.html"):
                return self._send(200, render("scan.html").encode(), "text/html; charset=utf-8")
            if path in ("/analyze", "/analyze.html"):
                return self._send(200, render("analyze.html").encode(), "text/html; charset=utf-8")
            if path in ("/verv", "/verv.html"):
                return self._send(200, render("verv.html").encode(), "text/html; charset=utf-8")
            if path == "/api/verv/results":             # the VERV backtest (built by runs/verv_results.py)
                f = Path("runs/verv_results.json")
                if not f.exists():
                    return self._send(200, json.dumps({"status": "missing"}).encode())
                return self._send(200, b'{"status": "ready", ' + f.read_bytes().lstrip()[1:])
            if path == "/api/verv/live":                # the six conditions now, every NIFTY 50 stock
                from .verv import checklist
                from .scanner import CACHE as SCACHE
                try:
                    n50 = set(pd.read_csv(SCACHE / "nifty50.csv")["Symbol"].astype(str).str.strip())
                    src = resolve_source("auto")
                    syms, intra, daily, t_data = market.get("fno", 20, source=src)
                    now = datetime.now(IST).replace(tzinfo=None)
                    from .signal_board import universe as n500
                    names = n500()["name"].to_dict()
                    rows = []
                    for s in sorted(n50):
                        if s not in intra or intra[s] is None or intra[s].empty:
                            continue
                        try:
                            r = checklist(intra[s], now=now, daily=daily.get(s))
                        except Exception as exc:
                            log.debug("verv %s: %s", s, exc)
                            continue
                        if r:
                            rows.append({"sym": s, "name": names.get(s, s), **r})
                    out = {"ok": True, "source": src, "as_of": datetime.fromtimestamp(t_data, IST).strftime("%d %b %H:%M"),
                           "rows": rows, "missing": sorted(n50 - {r["sym"] for r in rows})}
                except Exception as exc:
                    log.exception("verv live failed")
                    out = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
                return self._send(200, json.dumps(out, default=str).encode())
            if path in ("/gfs15", "/gfs15.html"):
                return self._send(200, render("gfs15.html").encode(), "text/html; charset=utf-8")
            if path == "/api/gfs15/results":            # the GFS 15m backtest (built by runs/gfs15_results.py)
                f = Path("runs/gfs15_results.json")
                if not f.exists():
                    return self._send(200, json.dumps({"status": "missing"}).encode())
                return self._send(200, b'{"status": "ready", ' + f.read_bytes().lstrip()[1:])
            if path == "/api/gfs15/live":               # GFS setup + 15-minute RSI / MA cross, every F&O stock (cached, see LiveCache)
                force = parse_qs(urlparse(self.path).query).get("force", ["0"])[0] == "1"
                return self._send(200, json.dumps(market.gfs15.get(force), default=str).encode())
            if path in ("/rsimtf", "/rsimtf.html"):
                return self._send(200, render("rsimtf.html").encode(), "text/html; charset=utf-8")
            if path == "/api/srsi/live":               # Smoothed RSI: 5m then 15m RSI crossing its RMA 14 (aitrader/srsi.py)
                qs = parse_qs(urlparse(self.path).query)
                out = market.srsi.get(force=qs.get("force") == ["1"])
                out.pop("charts", None)                 # served on their own (/api/srsi/charts), only when a chart opens
                return self._send(200, json.dumps(out, default=str).encode())
            if path == "/api/rsi60/live":              # RSI 60: monthly, weekly, daily and 5-min RSI > 60, open > ₹200 (aitrader/rsi60.py)
                qs = parse_qs(urlparse(self.path).query)
                return self._send(200, json.dumps(market.rsi60.get(force=qs.get("force") == ["1"]), default=str).encode())
            if path == "/api/movers":                  # the day's top gainers / losers and breadth, F&O stocks (from the srsi board)
                out = market.srsi.get()
                if not out.get("ok"):
                    return self._send(200, json.dumps({k: out[k] for k in ("ok", "loading", "error") if k in out}).encode())
                return self._send(200, json.dumps(movers(out), default=str).encode())
            if path == "/api/srsi/charts":             # every stock's chart for that board: candles, 5m and 15m RSI + MA
                out = market.srsi.get()
                keep = ("ok", "loading", "error", "as_of", "computed", "charts")
                return self._send(200, json.dumps({k: out[k] for k in keep if k in out}, separators=(",", ":"), default=str).encode())
            if path == "/api/rsimtf/results":           # the RSI MTF backtest (built by runs/rsimtf_results.py)
                f = Path("runs/rsimtf_results.json")
                if not f.exists():
                    return self._send(200, json.dumps({"status": "missing"}).encode())
                return self._send(200, b'{"status": "ready", ' + f.read_bytes().lstrip()[1:])
            if path == "/api/rsimtf/live":              # 4h / 1h / 15m RSI states, every F&O stock now (cached, see LiveCache)
                force = parse_qs(urlparse(self.path).query).get("force", ["0"])[0] == "1"
                return self._send(200, json.dumps(market.mtf.get(force), default=str).encode())
            if path in ("/emarsi", "/emarsi.html"):
                return self._send(200, render("emarsi.html").encode(), "text/html; charset=utf-8")
            if path == "/api/emarsi/results":           # the EMA 5/15 + RSI backtest (built by runs/emarsi_results.py)
                f = Path("runs/emarsi_results.json")
                if not f.exists():
                    return self._send(200, json.dumps({"status": "missing"}).encode())
                return self._send(200, b'{"status": "ready", ' + f.read_bytes().lstrip()[1:])
            if path == "/api/emarsi/live":              # EMA / RSI states on 5m, 15m, 1h, every F&O stock now (cached)
                force = parse_qs(urlparse(self.path).query).get("force", ["0"])[0] == "1"
                return self._send(200, json.dumps(market.emarsi.get(force), default=str).encode())
            if path in ("/emascan", "/emascan.html"):
                return self._send(200, render("emascan.html").encode(), "text/html; charset=utf-8")
            if path in ("/api/emascan", "/api/emascan/chart"):   # fast scan / one stock's live chart
                from .ema_scan import setup_from
                qs = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                try:
                    st = setup_from(qs)
                except ValueError:
                    return self._send(400, json.dumps({"ok": False, "error": "Bad scan settings"}).encode())
                sym = (qs.get("sym") or "").strip().upper()
                if path.endswith("/chart") and not SYM_RE.match(sym):
                    return self._send(400, json.dumps({"ok": False, "error": "Bad symbol"}).encode())
                try:
                    out = market.emascan.chart(sym, st) if path.endswith("/chart") else market.emascan.scan(st)
                except Exception as exc:
                    log.exception("ema scan failed")
                    out = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
                return self._send(200, json.dumps(out, default=str).encode())
            if path == "/api/emascan/journal":          # the scanner's paper journal (forward test)
                market.emascan._ensure_base()
                return self._send(200, json.dumps(market.emascan.journal.summary(), default=str).encode())
            if path == "/api/emascan/backtest":         # 1-hour swing account test (runs/emarsi_swing.py)
                f = Path("runs/emarsi_swing.json")
                if not f.exists():
                    return self._send(200, json.dumps({"status": "missing"}).encode())
                return self._send(200, b'{"status": "ready", ' + f.read_bytes().lstrip()[1:])
            if path == "/api/index/intraday":          # ORB plan + GFS 15m state of NIFTY, BANK NIFTY, FIN NIFTY
                force = parse_qs(urlparse(self.path).query).get("force", ["0"])[0] == "1"
                try:
                    return self._send(200, json.dumps(market.indices.board(force), default=str).encode())
                except Exception as exc:
                    log.exception("index intraday failed")
                    return self._send(200, json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}", "orb": [], "gfs15": []}).encode())
            if path == "/api/index/chart":             # one index's 15- (or 5-, ?tf=5) minute candles with RSI and its RMA 14
                name = parse_qs(urlparse(self.path).query).get("name", [""])[0]
                if name not in INDEXES:
                    return self._send(400, json.dumps({"ok": False, "error": "unknown index"}).encode())
                tf = parse_qs(urlparse(self.path).query).get("tf", ["15"])[0]
                return self._send(200, json.dumps(market.indices.chart(name, tf=5 if tf == "5" else 15), default=str).encode())
            if path == "/api/orders":                  # the owner's real orders today (aitrader/live_orders.py)
                bad = self._local_only()
                if bad:
                    return self._send(403, json.dumps({"ok": False, "error": bad}).encode())
                from . import live_orders
                return self._send(200, json.dumps(live_orders.status(), default=str).encode())
            if path == "/api/lab/options":            # the options rules with OI, every variant (aitrader/lab.py)
                from .lab import options_results
                return self._send(200, json.dumps(options_results(), default=str).encode())
            if path == "/api/lab/exits":              # the stop-loss / trailing tests on the ORB trades (aitrader/lab.py)
                from .lab import exit_results
                return self._send(200, json.dumps(exit_results(), default=str).encode())
            if path == "/api/lab":                    # the Lab page's experiments (aitrader/lab.py), apart from the picks
                try:
                    market.lab.update()
                except Exception:                                 # noqa: BLE001
                    log.exception("lab update failed")
                return self._send(200, json.dumps(market.lab.view(), default=str).encode())
            if path == "/api/picks":                  # the daily picks (aitrader/picks.py): latest day + track record
                qs = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                if qs.get("day"):
                    from .picks import load_day
                    if not re.match(r"^\d{4}-\d{2}-\d{2}$", qs["day"]):
                        return self._send(400, b'{"ok": false, "error": "bad day"}')
                    d = load_day(qs["day"])
                    return self._send(200 if d else 404, json.dumps({"ok": bool(d), "picks": d}, default=str).encode())
                return self._send(200, json.dumps(market.picker.latest(), default=str).encode())
            if path == "/api/top":                    # today's top 5 buy / sell candidates from the board scan
                from .signal_board import top_picks
                data = board.get()
                if data is None:
                    return self._send(200, json.dumps({"status": board.status, "error": board.error}).encode())
                return self._send(200, json.dumps({"status": "ready", **top_picks(data)}, default=str).encode())
            if path == "/api/symbols":
                from .analyze import all_names
                return self._send(200, json.dumps(all_names()).encode())
            if path == "/api/montecarlo":
                qs = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                sym = (qs.get("sym") or "").strip().upper()
                if not SYM_RE.match(sym):
                    return self._send(400, json.dumps({"ok": False, "error": "Enter an NSE symbol"}).encode())
                try:
                    lvl = lambda k: float(qs[k]) if qs.get(k) not in (None, "") else None      # noqa: E731
                    args = dict(days=int(qs.get("days") or 20), drift=qs.get("drift", "none"),
                                side="short" if qs.get("side") == "short" else "long", stop=lvl("stop"), target=lvl("target"))
                except ValueError:
                    return self._send(400, json.dumps({"ok": False, "error": "Days, stop and target must be numbers"}).encode())
                try:
                    from .analyze import daily_frame, monte_carlo
                    df = daily_frame(sym)
                    if df is None:
                        return self._send(404, json.dumps({"ok": False, "error": f"No daily data for {sym}"}).encode())
                    out = monte_carlo(df["close"], **args)
                    return self._send(200, json.dumps(out, default=str).encode())
                except Exception as exc:
                    log.exception("monte carlo failed")
                    return self._send(500, json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}).encode())
            if path == "/api/analyze/rules":          # one stock under the ORB candidate rules and GFS 15m (aitrader/analyze_rules.py)
                sym = (parse_qs(urlparse(self.path).query).get("sym", [""])[0] or "").strip().upper()
                if not SYM_RE.match(sym):
                    return self._send(400, json.dumps({"ok": False, "error": "Enter an NSE symbol"}).encode())
                from .analyze_rules import analyse_rules
                return self._send(200, json.dumps(analyse_rules(sym, market), default=str).encode())
            if path == "/api/analyze":
                qs = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                sym = " ".join((qs.get("sym") or "").strip().upper().split())
                if not QUERY_RE.match(sym):
                    return self._send(400, json.dumps({"ok": False, "error": "Enter an NSE symbol or company name, e.g. RELIANCE or Vadilal"}).encode())
                holding = None
                try:
                    if qs.get("avg") and float(qs["avg"]) > 0:
                        holding = {"side": "short" if qs.get("side") == "short" else "long", "avg": float(qs["avg"]),
                                   "qty": max(0, int(float(qs.get("qty") or 0)))}
                except ValueError:
                    return self._send(400, json.dumps({"ok": False, "error": "Average price and quantity must be numbers"}).encode())
                try:
                    from .analyze import analyse_stock
                    out = analyse_stock(sym, market, holding, qs.get("source", "auto"))
                    return self._send(200 if out.get("ok") else 404, json.dumps(out, default=str).encode())
                except Exception as exc:
                    log.exception("analyze failed")
                    return self._send(500, json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}).encode())
            if path == "/api/rsidiv/backtest":
                try:
                    return self._send(200, json.dumps(rd_bt.get(), default=str).encode())
                except Exception as exc:
                    log.exception("rsidiv backtest api failed")
                    return self._send(500, json.dumps({"status": "error", "error": f"{type(exc).__name__}: {exc}"}).encode())
            if path == "/api/rsidiv/details":        # every board stock's divergence chart (the website can't ask one by one)
                data = board.get()
                if data is None:
                    return self._send(200, json.dumps({"status": board.status, "error": board.error}).encode())
                try:
                    v = (parse_qs(urlparse(self.path).query).get("v") or [BOARD_DIV])[0]
                    return self._send(200, json.dumps(rsidiv_charts(data, v), separators=(",", ":"), default=str).encode())
                except Exception as exc:
                    log.exception("rsidiv details failed")
                    return self._send(500, json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}).encode())
            if path == "/api/rsidiv/detail":
                qs = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
                sym = (qs.get("sym") or "").strip().upper()
                if not SYM_RE.match(sym):
                    return self._send(400, json.dumps({"ok": False, "error": "bad symbol"}).encode())
                try:
                    from .analyze import daily_frame
                    from .rsi_div import detail
                    df = daily_frame(sym)
                    if df is None:
                        return self._send(404, json.dumps({"ok": False, "error": f"no data for {sym}"}).encode())
                    piv = int(qs["p"]) if qs.get("p") in ("3", "4", "5", "6", "7") else 5
                    right = int(qs["r"]) if qs.get("r") in ("1", "2") else 0
                    style = "trail" if qs.get("x") == "trail" else "fixed"
                    tf = "daily" if qs.get("t") == "d" else "weekly"
                    both = qs.get("o") != "first"
                    return self._send(200, json.dumps({"ok": True, "sym": sym, **detail(df, tf, piv, right=right, style=style, both=both)}).encode())
                except Exception as exc:
                    log.exception("rsidiv detail failed")
                    return self._send(500, json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}).encode())
            if path == "/api/defaults":
                return self._send(200, json.dumps({"config": asdict(ScanConfig()), "universes": UNIVERSES}).encode())
            if path in ("/signals", "/signals.html", "/golden", "/golden.html", "/gfs", "/gfs.html", "/rsidiv", "/rsidiv.html"):
                data = board.get()
                if data is None:
                    return self._send(200, loading_page(board), "text/html; charset=utf-8")
                page = ("golden.html" if path.startswith("/golden") else "gfs.html" if path.startswith("/gfs")
                        else "rsidiv.html" if path.startswith("/rsidiv") else "signals.html")
                return self._send(200, board_page(data, page).encode(), "text/html; charset=utf-8")
            if path == "/api/board":                   # the daily board for the React app (lean: one RSI-Div variant)
                data = board.get()
                if data is None:
                    return self._send(200, json.dumps({"status": board.status, "error": board.error}).encode())
                return self._send(200, json.dumps(lean_board(data), separators=(",", ":"), default=str).encode())
            if path == "/api/signals/status":
                d = board.data
                return self._send(200, json.dumps({"status": board.status, "error": board.error,
                                                   "asof": d["asof"] if d else None}).encode())
            if path.startswith("/sim/") and path.endswith(".html"):
                sym = unquote(path[5:-5])
                if not SYM_RE.match(sym) or not (STOCKS / f"{sym}.csv").exists():
                    return self._send(404, b"unknown stock", "text/plain; charset=utf-8")
                try:
                    return self._send(200, sim_page(sym).read_bytes(), "text/html; charset=utf-8")
                except Exception as exc:
                    log.exception("simulator page failed")
                    return self._send(500, f"{type(exc).__name__}: {exc}".encode(), "text/plain; charset=utf-8")
            self._send(404, b'{"error": "not found"}')

        def _local_only(self) -> str | None:
            """Real-order routes: only this computer, only JSON, only from a local page (no other website)."""
            if self.client_address[0] not in ("127.0.0.1", "::1"):
                return "real orders only from this computer"
            origin = self.headers.get("Origin") or ""
            if origin and not re.match(r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$", origin):
                return "real orders only from a page served by this computer"
            if self.command == "POST" and "application/json" not in (self.headers.get("Content-Type") or ""):
                return "send JSON"
            return None

        def do_POST(self):  # noqa: N802
            if urlparse(self.path).path in ("/api/orders/preview", "/api/orders/place"):   # the owner's real orders
                from . import live_orders
                bad = self._local_only()
                if bad:
                    return self._send(403, json.dumps({"ok": False, "error": bad}).encode())
                try:
                    n = int(self.headers.get("Content-Length") or 0)
                    payload = json.loads(self.rfile.read(n) or b"{}")
                    out = (live_orders.preview(payload) if self.path.endswith("/preview")
                           else live_orders.place(payload.get("code")))
                    return self._send(200, json.dumps(out, default=str).encode())
                except Exception as exc:
                    log.exception("real order route failed")
                    return self._send(500, json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}).encode())
            if urlparse(self.path).path == "/api/picks/run":          # rebuild today's picks now, in the background
                def _run():
                    with market.picker.lock:
                        try:
                            market.picker.build_daily(force=True)
                            market.picker.build_today(cached=True)
                        except Exception:
                            log.exception("picks run failed")
                threading.Thread(target=_run, daemon=True).start()
                return self._send(200, b'{"started": true}')
            if urlparse(self.path).path == "/api/signals/refresh":
                return self._send(200, json.dumps({"started": board.refresh()}).encode())
            if urlparse(self.path).path == "/api/holdings":            # judge a portfolio (aitrader/holdings.py)
                try:
                    from .holdings import analyse_portfolio
                    n = int(self.headers.get("Content-Length") or 0)
                    payload = json.loads(self.rfile.read(n) or b"{}")
                    rows = payload.get("holdings") or []
                    if not isinstance(rows, list) or len(rows) > 200:
                        return self._send(400, b'{"error": "send up to 200 holdings"}')
                    return self._send(200, json.dumps(analyse_portfolio(rows), default=str).encode())
                except Exception as exc:
                    log.exception("holdings failed")
                    return self._send(500, json.dumps({"error": f"{type(exc).__name__}: {exc}"}).encode())
            if urlparse(self.path).path != "/api/scan":
                return self._send(404, b'{"error": "not found"}')
            try:
                n = int(self.headers.get("Content-Length") or 0)
                payload = json.loads(self.rfile.read(n) or b"{}")
                out = run_scan(market, payload)
                self._send(200, json.dumps(out).encode())
            except Exception as exc:  # report it to the page instead of dropping the connection
                log.exception("scan failed")
                self._send(500, json.dumps({"error": f"{type(exc).__name__}: {exc}"}).encode())

        def log_message(self, *args):
            pass
    return Handler


def serve(port: int = 8766, open_browser: bool = True, page: str = "/", refresh_daily: bool = False) -> None:
    """``page`` = "/" (intraday scanner) or "/signals" (daily signal board). The board scans in the background."""
    import webbrowser
    board = Board()
    if refresh_daily:
        board.refresh()

    elif page in ("/signals", "/golden", "/gfs", "/rsidiv"):
        board.get()                                   # start the scan now if the cached one is out of date

    def _daily_refresh():                            # new daily candles each trading day after the 15:30 close
        done = None
        while True:
            now = datetime.now(IST)
            if now.weekday() < 5 and now.time() >= time(16, 15) and done != now.date():
                if (board.data or {}).get("asof", "") >= now.date().isoformat():
                    done = now.date()                 # today's candle is already in
                elif board.refresh():                 # busy → try again in 10 minutes
                    log.info("daily refresh started")
                    done = now.date()
            _time.sleep(600)
    threading.Thread(target=_daily_refresh, daemon=True).start()
    def _warm():                                     # the analyze page's market-wide seasonality table (~15 s once a day)
        try:
            from .analyze import _index_daily, market_months
            n = _index_daily("^NSEI")
            if n is not None:
                market_months(n["close"].astype(float))
        except Exception as exc:
            log.warning("seasonality warm-up failed: %s", exc)
    threading.Thread(target=_warm, daemon=True).start()
    market = Market()
    srv = ThreadingHTTPServer(("127.0.0.1", port), make_handler(market, board))

    def _picks_loop():                                 # the daily picks job: every 5 minutes, cheap when nothing changed
        _time.sleep(30)
        while True:
            market.picker.tick()
            _time.sleep(300)
    threading.Thread(target=_picks_loop, daemon=True).start()
    if page == "/rsimtf":
        market.mtf.start()                            # load the candles now, not when the page first asks
    if page == "/emarsi":
        market.emarsi.start()
    if page == "/emascan":
        market.emascan._ensure_base()
    url = f"http://127.0.0.1:{port}{page}"
    print(f"Scanner UI: http://127.0.0.1:{port}/   Signal board: http://127.0.0.1:{port}/signals   "
          f"Golden cross: http://127.0.0.1:{port}/golden   GFS: http://127.0.0.1:{port}/gfs   GFS 15m: http://127.0.0.1:{port}/gfs15   RSI MTF: http://127.0.0.1:{port}/rsimtf   "
          f"EMA 5/15 + RSI: http://127.0.0.1:{port}/emarsi   EMA scanner: http://127.0.0.1:{port}/emascan")
    print("(Ctrl+C to stop; paper only, no orders)")
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
