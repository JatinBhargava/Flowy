"""One-stock analysis for the /analyze page: the GFS view (daily), the intraday scanner view (today) and, when the
user gives a position, advice for that holding. Rules-based summary for paper trading, not investment advice.

    analyse_stock(sym, market, holding)  → everything the page shows
    advise(row, scan, holding)           → the verdict (pure function, unit-tested)
"""
from __future__ import annotations

import io
import logging
import math
import re
import threading
from dataclasses import asdict
from datetime import datetime, time, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from .config import IST
from .scanner import (ScanConfig, align_splits, analyse, ban_list, fetch_daily, fetch_intraday, fno_lots, plan,
                      resolve_source, why_not)
from .signal_board import STOCKS, load, stock_row, universe

log = logging.getLogger("aitrader.analyze")
EXTRA = Path("data/daily/extra")                    # stocks outside the NIFTY 500 list, fetched on demand
NSE_LIST = EXTRA / "nse_equity.csv"
NSE_URL = "https://archives.nseindia.com/content/equities/EQUITY_L.csv"
_nse_cache: dict = {}
_EVENTS_LOCK = threading.Lock()


# --------------------------------------------------------------------------- symbol search
def nse_list() -> dict[str, str]:
    """Every NSE-listed equity, symbol → company name. Downloaded from NSE, refreshed weekly; a stale copy is used offline."""
    EXTRA.mkdir(parents=True, exist_ok=True)
    if not NSE_LIST.exists() or datetime.now().timestamp() - NSE_LIST.stat().st_mtime > 7 * 86400:
        try:
            import urllib.request
            req = urllib.request.Request(NSE_URL, headers={"User-Agent": "Mozilla/5.0"})
            raw = urllib.request.urlopen(req, timeout=20).read()
            if "SYMBOL" not in pd.read_csv(io.BytesIO(raw)).columns:          # fail on an error page
                raise ValueError("unexpected file")
            NSE_LIST.write_bytes(raw)
        except Exception as exc:
            log.warning("NSE equity list download failed: %s", exc)
            if NSE_LIST.exists():
                NSE_LIST.touch()                                              # don't retry on every request today
    if not NSE_LIST.exists():
        return {}
    mtime = NSE_LIST.stat().st_mtime
    if _nse_cache.get("mtime") != mtime:
        d = pd.read_csv(NSE_LIST)
        d.columns = [c.strip() for c in d.columns]
        _nse_cache.update(mtime=mtime, names=dict(zip(d["SYMBOL"].astype(str).str.strip(),
                                                      d["NAME OF COMPANY"].astype(str).str.strip())))
    return _nse_cache["names"]


def all_names() -> dict[str, str]:
    """Symbol → name for everything the analyzer can look up: all NSE equities, the NIFTY 500 list and F&O stocks."""
    names = dict(nse_list())
    u = universe()
    names.update({s: str(u.at[s, "name"]) for s in u.index})
    for s in fno_lots():
        names.setdefault(s, "")
    return names


def resolve_symbol(text: str, names: dict[str, str] | None = None) -> tuple[str, list[dict]]:
    """Turn what the user typed (a symbol, part of a symbol or a company name) into an NSE symbol.
    Returns (symbol, other close matches). Unknown text with no match is returned unchanged."""
    q = " ".join(text.strip().upper().split())
    names = all_names() if names is None else names
    if not q or q in names:
        return q, []
    key = re.sub(r"[^A-Z0-9]", "", q)
    words = [w for w in re.split(r"[^A-Z0-9&]+", q) if w]

    def score(sym: str, name: str) -> int | None:
        n = name.upper()
        nwords = [w for w in re.split(r"[^A-Z0-9&]+", n) if w]
        if key and sym.startswith(key):
            return 0
        if n.startswith(q):
            return 1
        if words and all(any(nw.startswith(w) for nw in nwords) for w in words):
            return 2
        if len(key) >= 4 and (key in sym or key in re.sub(r"[^A-Z0-9]", "", n)):
            return 3
        return None

    hits = sorted((sc, len(s), s) for s, n in names.items() if (sc := score(s, n)) is not None)
    if not hits:
        return q, []
    best = hits[0][2]
    return best, [{"sym": s, "name": names.get(s, "")} for _, _, s in hits[1:6]]


def _clean(v):
    if isinstance(v, (np.floating, float)):
        return None if math.isnan(float(v)) else round(float(v), 4)
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.bool_):
        return bool(v)
    if isinstance(v, (pd.Timestamp, datetime)):
        return v.isoformat()
    return v


def chart_candles(df: pd.DataFrame, tf: str = "weekly", keep: int = 1500) -> dict:
    """The Analysis chart's data: weekly candles (all) or the last ``keep`` daily ones, RSI 14 and the 10-week average
    (50 days on daily). Was served by the RSI-Divergence detail, removed with it (user, 18 Dec 2026)."""
    import numpy as np
    from .gfs import daily_rsi
    from .rsi_div import to_weekly
    b, partial = to_weekly(df) if tf == "weekly" else (df, False)
    if tf == "daily" and len(b) > keep:
        b = b.iloc[-keep:]
    rsi = daily_rsi(b["close"].to_numpy(float), 14)
    sma10 = b["close"].rolling(10 if tf == "weekly" else 50).mean()
    r = lambda x: None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), 2)  # noqa: E731
    return {"tf": tf, "partial": partial, "dates": [d.isoformat() for d in b.index.date],
            "o": [r(x) for x in b.open], "h": [r(x) for x in b.high], "l": [r(x) for x in b.low], "c": [r(x) for x in b.close],
            "v": [int(x) for x in b.volume], "rsi": [r(x) for x in rsi], "sma10": [r(x) for x in sma10]}


def trim_candles(d: dict, n: int = 260) -> dict:
    """The last ``n`` bars of chart_candles (the website's saved copy: the chart shows at most 250)."""
    a = max(0, len(d.get("c", [])) - n)
    return {k: (v[a:] if isinstance(v, list) else v) for k, v in d.items()}


def daily_frame(sym: str) -> pd.DataFrame | None:
    """Daily candles: the NIFTY 500 cache, else a per-stock file in data/daily/extra refreshed once a day."""
    df = load(sym)
    if df is not None:
        return df
    EXTRA.mkdir(parents=True, exist_ok=True)
    p = EXTRA / f"{sym}.csv"
    fresh = p.exists() and datetime.fromtimestamp(p.stat().st_mtime).date() == datetime.now().date()
    if not fresh:
        import yfinance as yf
        raw = yf.download(f"{sym}.NS", start="2005-01-01", interval="1d", auto_adjust=True, progress=False)
        if raw is None or raw.empty:
            return None
        if isinstance(raw.columns, pd.MultiIndex):
            raw.columns = raw.columns.get_level_values(0)
        d = raw.rename(columns=str.lower)[["open", "high", "low", "close", "volume"]].dropna()
        d.index = pd.to_datetime(d.index.date)
        d = d[(d.volume > 0) & (d.close > 0)]
        if len(d) < 120:
            return None
        d.to_csv(p)
    d = pd.read_csv(p, index_col=0, parse_dates=True)
    return d if len(d) >= 120 else None


def intraday_view(sym: str, market=None, source: str = "auto", cfg: ScanConfig | None = None, return_intra: bool = False) -> dict:
    """Today's scanner view for one stock: RVOL, gap, ATR, opening range, ORB plan and why it does / doesn't pass.
    ``return_intra`` adds the 5-minute candles used (key ``_intra``) so a caller can reuse them without a second download."""
    cfg = cfg or ScanConfig()
    src = resolve_source(source)
    intra = None
    if market is not None:                          # reuse the scanner's candles when a scan already loaded them
        for key, st in getattr(market, "data", {}).items():
            if key.endswith("|" + src) and sym in st.get("intra", {}) and st.get("day") == datetime.now(IST).date():
                intra, daily = st["intra"][sym], st["daily"].get(sym)
                break
    if intra is None:
        try:
            got = fetch_intraday([sym], cfg.lookback, source=src)
        except Exception as exc:                    # Groww down → Yahoo
            log.warning("intraday %s via %s failed: %s", sym, src, exc)
            src, got = "yahoo", fetch_intraday([sym], cfg.lookback, source="yahoo")
        intra = got.get(sym)
        daily = fetch_daily([sym]).get(sym)
    if intra is None or intra.empty:
        return {"ok": False, "why": "no intraday candles (not an NSE stock, or no data from the source)", "source": src}
    now = datetime.now(IST)
    days = sorted({d for d in intra.index.date if d <= now.date()})
    day = days[-1]
    if day < now.date() or now.time() > time(15, 30):      # after the close: the session as it ended
        now = datetime.combine(day, time(15, 30), IST)
    intra = align_splits({sym: intra}, {sym: daily} if daily is not None else {}, day)[sym]
    r = analyse(sym, intra, daily, day, now, cfg)
    if r is None:
        return {"ok": False, "why": "not enough candle history for RVOL / ATR", "source": src, "day": str(day)}
    lots = fno_lots()
    r["banned"] = sym in ban_list()
    why = why_not(r, cfg)
    p = plan(r, cfg, lots.get(sym))
    bar = timedelta(minutes=5)
    today = intra[(np.asarray(intra.index.date) == day) & (intra.index + bar <= now)]
    candles = [{"t": ts.strftime("%H:%M"), "o": round(float(x.open), 2), "h": round(float(x.high), 2),
                "l": round(float(x.low), 2), "c": round(float(x.close), 2)} for ts, x in today.iterrows()]
    keep = {k: _clean(v) for k, v in r.items() if not k.startswith("_")}
    return {"ok": True, "source": src, "day": str(day), "as_of": now.strftime("%H:%M"), "in_play": why == "", "why": why,
            "row": keep, "plan": {k: _clean(v) for k, v in p.items()}, "candles": candles, "config": asdict(cfg),
            "market_open": now.weekday() < 5 and time(9, 15) <= datetime.now(IST).time() <= time(15, 30) and day == datetime.now(IST).date(),
            **({"_intra": intra} if return_intra else {})}


# --------------------------------------------------------------------------- verdict
def _f(x, d=2):
    return None if x is None else round(float(x), d)


def _m(x) -> str:
    """₹ amount for text: 4,860.05"""
    return "—" if x is None else f"{float(x):,.2f}"


def advise(row: dict, scan: dict | None, holding: dict | None = None) -> dict:
    """Plain-language verdict from the GFS daily view, the scanner's intraday view and (optionally) a position.
    ``holding`` = {"side": "long" | "short", "avg": price, "qty": shares}. Returns action, headline, reasons, levels."""
    g = row.get("gfs") or {}
    close, atr = row["close"], row.get("atr") or 0.0
    reasons: list[str] = []
    m, w, d = g.get("m"), g.get("w"), g.get("d")
    if m is None:
        trend = "unknown"
        reasons.append("Not enough history for the monthly RSI (needs about 15 months), so GFS can't judge the trend.")
    elif m > 60 and w > 60:
        trend = "up"
        reasons.append(f"Trend: strong UP (monthly RSI {m}, weekly {w}, both above 60).")
    elif m < 40 and w < 40:
        trend = "down"
        reasons.append(f"Trend: strong DOWN (monthly RSI {m}, weekly {w}, both below 40).")
    else:
        trend = "mixed"
        reasons.append(f"Trend: mixed (monthly RSI {m}, weekly {w}): neither GFS buy nor short conditions.")
    if d is not None:
        zone = (("in the GFS buy zone 35–45" + ("" if trend == "up" else ", but that only counts with a strong up-trend")) if 35 <= d <= 45
                else ("in the GFS short zone 55–65" + ("" if trend == "down" else ", but that only counts with a strong down-trend")) if 55 <= d <= 65
                else "overbought (above 70)" if d > 70 else "oversold (below 30)" if d < 30 else "")
        reasons.append(f"Daily RSI {d}" + (f": {zone}." if zone else "."))
    gl = (g.get("long") or {}).get("swing", {}).get("state")
    gs = (g.get("short") or {}).get("swing", {}).get("state")
    lv = g.get("levels") or {}
    sc_txt = None
    if scan and scan.get("ok"):
        rr, pl = scan["row"], scan["plan"]
        if scan["in_play"]:
            sc_txt = (f"Intraday ({scan['day']} {scan['as_of']}): IN PLAY, RVOL {rr['rvol']:.1f}×, opening-range "
                      f"{pl['side']} — {pl['status']}.")
        else:
            sc_txt = f"Intraday ({scan['day']} {scan['as_of']}): not in play ({scan['why']})."
        reasons.append(sc_txt)

    out = {"trend": trend, "levels": {}}
    if not holding:
        if gl == "entry":
            out.update(action="BUY", headline="GFS BUY signal: buy at the next open with a stop-loss and target.")
        elif gs == "entry" and row.get("lot"):
            out.update(action="SHORT", headline="GFS SHORT signal (futures): short at the next open with a stop-loss and target.")
        elif gl == "zone":
            out.update(action="BUY (late)", headline="In the GFS buy zone (the fresh signal was a few days ago): a buy is still in line with the rule.")
        elif trend == "up" and d is not None and d < 55:
            out.update(action="WATCH", headline=f"Up-trend is strong and the daily RSI is falling ({d}): wait for 35–45 to buy.")
        elif trend == "up":
            out.update(action="WAIT", headline=f"Up-trend is strong but there is no pullback (daily RSI {d}): don't chase, wait for RSI 35–45.")
        elif trend == "down":
            out.update(action="AVOID", headline="Strong down-trend: no GFS buy. " +
                       ("Watch for a bounce to RSI 55–65 to short futures." if row.get("lot") else "Not an F&O stock, so it can't be shorted overnight."))
        else:
            out.update(action="NO TRADE", headline="No GFS setup: the monthly and weekly trend are not aligned.")
        if scan and scan.get("ok") and scan["in_play"] and scan["plan"].get("state") in ("active", "wait"):
            p = scan["plan"]
            out["intraday"] = (f"Intraday option (paper, exit by 15:15): {p['side']} above/below the opening range — entry {p['entry']}, "
                               f"stop {p['stop']}, target {p['target']}.")
        if gl in ("entry", "zone") and "long" in lv:
            out["levels"] = {"entry": close, "stop": lv["long"]["stop"], "target": lv["long"]["target"]}
        elif gs == "entry" and "short" in lv:
            out["levels"] = {"entry": close, "stop": lv["short"]["stop"], "target": lv["short"]["target"]}
        out["reasons"] = reasons
        return out

    side, avg, qty = holding.get("side", "long"), float(holding["avg"]), int(holding.get("qty") or 0)
    sgn = 1 if side == "long" else -1
    pnl_pct = 100 * sgn * (close / avg - 1)
    pnl = sgn * (close - avg) * qty
    # protective stop: the swing level beyond the 10-day low / high (the GFS stop), never further than 3 × ATR
    if side == "long":
        stop = lv.get("long", {}).get("stop") or (close - 2 * atr)
        if stop >= close:
            stop = close - max(0.5 * atr, 0.01 * close)
        trail = max(stop, avg) if close > avg + 2 * atr else stop          # in good profit: never let it turn into a loss
        risk_now = (close - trail) * qty
        target = max(close + 2 * (close - trail), avg + 2 * abs(avg - stop))
    else:
        stop = lv.get("short", {}).get("stop") or (close + 2 * atr)
        if stop <= close:
            stop = close + max(0.5 * atr, 0.01 * close)
        trail = min(stop, avg) if close < avg - 2 * atr else stop
        risk_now = (trail - close) * qty
        target = min(close - 2 * (trail - close), avg - 2 * abs(stop - avg))
    pos = {"side": side, "avg": avg, "qty": qty, "value": round(close * qty, 2), "pnl": round(pnl, 2), "pnl_pct": round(pnl_pct, 2),
           "stop": _f(trail), "target": _f(target), "risk_to_stop": round(risk_now, 2)}
    with_trend = (trend == "up" and side == "long") or (trend == "down" and side == "short")
    against = (trend == "down" and side == "long") or (trend == "up" and side == "short")
    hot = d is not None and ((side == "long" and d > 70) or (side == "short" and d < 30))
    gfs_exit = (side == "long" and (g.get("long") or {}).get("rule", {}).get("state") == "exit") or \
               (side == "short" and (g.get("short") or {}).get("swing", {}).get("state") == "exit")
    intraday_against = bool(scan and scan.get("ok") and scan["in_play"] and
                            scan["plan"].get("side") == ("SHORT" if side == "long" else "LONG") and
                            scan["plan"].get("state") in ("active", "late"))
    if against:
        action, head = ("EXIT", f"The trend is against your {side}: GFS would be on the other side. Exit, or at least hold only with the stop at ₹{_m(trail)}.")
    elif with_trend and (hot or gfs_exit) and pnl_pct > 0:
        action, head = ("BOOK PARTIAL PROFIT", f"Trend still with you, but the daily RSI ({d}) says the move is stretched: "
                        f"book part of the profit and trail the stop on the rest to ₹{_m(trail)}.")
    elif with_trend and d is not None and ((side == "long" and 35 <= d <= 45) or (side == "short" and 55 <= d <= 65)):
        action, head = ("HOLD / ADD", f"Healthy pullback inside the trend (GFS {'buy' if side == 'long' else 'short'} zone): hold; you can add, "
                        f"with the stop at ₹{_m(trail)}.")
    elif with_trend:
        action, head = ("HOLD", f"Trend is with your {side}: hold with the stop-loss at ₹{_m(trail)} and target ₹{_m(target)}.")
    else:
        action, head = ("HOLD WITH TIGHT STOP", f"No clear trend: keep the position only with the stop at ₹{_m(trail)}; "
                        f"exit if it closes beyond it.")
    if intraday_against:
        reasons.append(f"Warning: today the stock broke its opening range the other way ({scan['plan']['side']}), "
                       f"so there is selling pressure against your {side} right now.")
    if trail != stop:
        reasons.append(f"You are more than 2 ATR in profit, so the stop is raised to your average price (₹{_m(avg)}): don't let a winner turn into a loss.")
    reasons.append(f"Stop-loss ₹{_m(trail)} is just beyond the 10-day {'low' if side == 'long' else 'high'} (GFS swing stop); "
                   f"if hit you would {'lose' if risk_now > 0 else 'still keep'} about ₹{abs(round(risk_now)):,} from today's price.")
    out.update(action=action, headline=head, reasons=reasons, position=pos,
               levels={"stop": _f(trail), "target": _f(target)})
    return out


# --------------------------------------------------------------------------- key points to check
def _index_daily(symbol: str) -> pd.DataFrame | None:
    """NIFTY / India VIX daily candles, re-downloaded at most once a day."""
    from .swing import CACHE, fetch_daily as idx_daily
    path = CACHE / f"{symbol.strip('^').replace('.', '_').lower()}_1d.csv"
    fresh = path.exists() and datetime.fromtimestamp(path.stat().st_mtime).date() == datetime.now().date()
    try:
        return idx_daily(symbol, refresh=not fresh)
    except Exception as exc:
        log.warning("%s daily failed: %s", symbol, exc)
        return None


def _read_events(path: Path, today: str) -> dict:
    """The day's cached events; an older day's, a missing or a damaged file reads as an empty day."""
    import json
    try:
        cache = json.loads(path.read_text())
    except FileNotFoundError:
        cache = {}
    except ValueError as exc:
        log.warning("%s is damaged (%s): started again", path, exc)
        cache = {}
    return cache if isinstance(cache, dict) and cache.get("_day") == today else {"_day": today}


def _events(sym: str) -> dict:
    """Next results date and last / next ex-dividend date from Yahoo (cached for the day). The daily job asks for four
    stocks at a time: one thread at a time reads, adds and writes the file, and it is replaced whole, so it is never
    left half-written (22 Dec 2026: overlapping writes had damaged it on 15 Dec, and every analysis since lost its
    key points)."""
    import json
    import os
    EXTRA.mkdir(parents=True, exist_ok=True)
    path = EXTRA / "events.json"
    today = datetime.now().date().isoformat()
    with _EVENTS_LOCK:
        cache = _read_events(path, today)
    if sym in cache:
        return cache[sym]
    try:                                                               # the download itself is outside the lock
        import yfinance as yf
        c = yf.Ticker(f"{sym}.NS").calendar or {}
        e = c.get("Earnings Date") or []
        got = {"earnings": str(e[0]) if e else None,
               "exdiv": str(c["Ex-Dividend Date"]) if c.get("Ex-Dividend Date") else None}
    except Exception as exc:
        log.warning("calendar %s: %s", sym, exc)
        got = {"earnings": None, "exdiv": None}
    with _EVENTS_LOCK:
        cache = _read_events(path, today)                              # again: the other threads' stocks since
        cache[sym] = got
        tmp = path.with_name(f"events.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(cache))
        tmp.replace(path)
    return got


def _sma(c: pd.Series, n: int) -> float | None:
    return float(c.iloc[-n:].mean()) if len(c) >= n else None


def _ret(c: pd.Series, days: int) -> float | None:
    return 100 * (float(c.iloc[-1]) / float(c.iloc[-days - 1]) - 1) if len(c) > days else None


def _item(label: str, value: str, note: str, flag: str = "info") -> dict:
    """flag: good (✓) | warn (⚠) | bad (✕) | info (•)"""
    return {"label": label, "value": value, "note": note, "flag": flag}


def key_points(df: pd.DataFrame, sym: str, row: dict, holding: dict | None = None) -> list[dict]:
    """Grouped checklist of what a trader should know before acting: trend, momentum, levels, risk, liquidity,
    market mood and events. Each item has a flag so the page can show ✓ / ⚠ / ✕."""
    c, h, l, v = (df[k].astype(float) for k in ("close", "high", "low", "volume"))
    px = float(c.iloc[-1])
    sec = []
    side = (holding or {}).get("side", "long")

    # 1. trend: moving averages
    items = []
    for n in (20, 50, 200):
        s = _sma(c, n)
        if s is None:
            continue
        d = 100 * (px / s - 1)
        items.append(_item(f"vs {n}-day average", f"{d:+.1f}%", f"{n}-day SMA ₹{s:,.1f}: price is {'above' if d > 0 else 'below'} it "
                           f"({'short' if n == 20 else 'medium' if n == 50 else 'long'}-term trend {'up' if d > 0 else 'down'}).",
                           "good" if d > 0 else "warn"))
    s50, s200 = _sma(c, 50), _sma(c, 200)
    if s50 and s200:
        items.append(_item("50 vs 200-day", "golden (50 > 200)" if s50 > s200 else "death (50 < 200)",
                           "The long-term trend filter most funds watch.", "good" if s50 > s200 else "warn"))
        if len(c) >= 221:
            slope = 100 * (s200 / float(c.iloc[-220:-20].mean()) - 1)
            items.append(_item("200-day slope (1 month)", f"{slope:+.1f}%", "Rising 200-day average = healthy long-term trend.",
                               "good" if slope > 0 else "warn"))
    sec.append({"title": "Trend", "items": items})

    # 2. momentum / relative strength vs NIFTY
    nifty = _index_daily("^NSEI")
    items = []
    for name, days in (("1 week", 5), ("1 month", 21), ("3 months", 63), ("6 months", 126), ("1 year", 252)):
        r = _ret(c, days)
        if r is None:
            continue
        rn = _ret(nifty["close"].astype(float), days) if nifty is not None else None
        rel = None if rn is None else r - rn
        items.append(_item(f"Return {name}", f"{r:+.1f}%", (f"NIFTY {rn:+.1f}%: {'stronger' if rel > 0 else 'weaker'} than the market by {abs(rel):.1f} pts."
                                                          if rel is not None else ""), "good" if (rel or 0) > 0 else "warn"))
    sec.append({"title": "Returns and relative strength (vs NIFTY)", "items": items})

    # 3. levels
    items = []
    hi52, lo52 = float(h.iloc[-252:].max()), float(l.iloc[-252:].min())
    from_hi, from_lo = 100 * (px / hi52 - 1), 100 * (px / lo52 - 1)
    items.append(_item("52-week high", f"₹{hi52:,.1f} ({from_hi:+.1f}%)", "Within 5% of the 52-week high: strong stock, but a common resistance area."
                       if from_hi > -5 else "Far below the high: overhead supply from earlier buyers.", "good" if from_hi > -5 else "info"))
    items.append(_item("52-week low", f"₹{lo52:,.1f} ({from_lo:+.1f}%)", "Close to the 52-week low: falling-knife risk."
                       if from_lo < 10 else "Well above the low.", "bad" if from_lo < 10 else "info"))
    for n in (20, 60):
        items.append(_item(f"{n}-day range", f"₹{float(l.iloc[-n:].min()):,.1f} – ₹{float(h.iloc[-n:].max()):,.1f}",
                           f"Recent support (low) and resistance (high) over {n} sessions."))
    ph, pl, pc = float(h.iloc[-1]), float(l.iloc[-1]), px
    pivot = (ph + pl + pc) / 3
    items.append(_item("Next-day pivot", f"P ₹{pivot:,.1f} · R1 ₹{2 * pivot - pl:,.1f} · S1 ₹{2 * pivot - ph:,.1f}",
                       "Classic floor pivots from today's high, low and close: intraday support (S1) and resistance (R1)."))
    rng = ph - pl
    if rng > 0:
        pos = (pc - pl) / rng
        items.append(_item("Close in today's range", f"{100 * pos:.0f}%", "Closed near the high: buyers in control." if pos > 0.75
                           else "Closed near the low: sellers in control." if pos < 0.25 else "Closed mid-range.",
                           "good" if pos > 0.75 else "warn" if pos < 0.25 else "info"))
    sec.append({"title": "Key levels", "items": items})

    # 4. risk and volatility
    items = []
    atr = row.get("atr") or 0.0
    if atr:
        items.append(_item("Typical daily move (ATR 14)", f"₹{atr:,.1f} ({100 * atr / px:.1f}%)",
                           "Expect moves of this size on a normal day; a stop tighter than ~1 ATR gets hit by noise.",
                           "warn" if 100 * atr / px > 4 else "info"))
    r1 = c.pct_change().dropna()
    if nifty is not None:
        nr = nifty["close"].astype(float).pct_change().dropna()
        j = pd.concat([r1, nr], axis=1, join="inner").iloc[-252:]
        if len(j) > 60 and j.iloc[:, 1].var() > 0:
            beta = float(j.cov().iloc[0, 1] / j.iloc[:, 1].var())
            items.append(_item("Beta vs NIFTY (1 year)", f"{beta:.2f}", "Moves about this many times NIFTY's move: above 1.3 = aggressive, "
                               "below 0.8 = defensive.", "warn" if beta > 1.3 else "info"))
    yr = c.iloc[-252:]
    dd = float((yr / yr.cummax() - 1).min() * 100)
    items.append(_item("Worst fall in the last year", f"{dd:.1f}%", "The deepest peak-to-trough drop in 12 months: how bad holding can feel.",
                       "bad" if dd < -35 else "warn" if dd < -20 else "info"))
    gaps = (df["open"].astype(float) / c.shift(1) - 1).iloc[-60:] * 100
    big = int((gaps.abs() > 3).sum())
    items.append(_item("Big gaps (> 3%) in 60 days", str(big), "Overnight gaps jump past stop-losses; more gaps = more gap risk."
                       if big else "No big overnight gaps recently.", "warn" if big >= 3 else "info"))
    sec.append({"title": "Risk and volatility", "items": items})

    # 5. liquidity
    items = []
    val = float((c * v).iloc[-20:].mean()) / 1e7
    items.append(_item("Avg daily turnover (20 days)", f"₹{val:,.0f} Cr", "Easy to enter and exit." if val > 50
                       else "Thinly traded: wider spreads and slippage, keep the size small.", "good" if val > 50 else "warn"))
    vr = float(v.iloc[-1] / v.iloc[-21:-1].mean()) if len(v) > 21 and v.iloc[-21:-1].mean() > 0 else None
    if vr is not None:
        items.append(_item("Today's volume vs 20-day avg", f"{vr:.1f}×", "Heavy volume: a move with conviction (check the news)."
                           if vr > 2 else "Light volume: the move has little participation." if vr < 0.6 else "Normal volume.",
                           "good" if vr > 2 else "warn" if vr < 0.6 else "info"))
    lot = row.get("lot")
    if lot:
        banned = sym in ban_list()
        items.append(_item("F&O", f"lot {lot} · {'IN BAN' if banned else 'not in ban'}", "In the F&O ban no new futures / options positions "
                           "are allowed." if banned else f"1 futures lot ≈ ₹{lot * px / 1e5:,.1f} lakh of stock.", "bad" if banned else "info"))
    else:
        items.append(_item("F&O", "not an F&O stock", "Can't be shorted overnight; delivery (cash) trades only."))
    sec.append({"title": "Liquidity", "items": items})

    # 6. market mood
    items = []
    if nifty is not None:
        nc = nifty["close"].astype(float)
        n200 = _sma(nc, 200)
        from .gfs import daily_rsi
        nrsi = float(daily_rsi(nc.to_numpy())[-1])
        up = n200 is not None and float(nc.iloc[-1]) > n200
        items.append(_item("NIFTY vs 200-day average", f"{100 * (float(nc.iloc[-1]) / n200 - 1):+.1f}%" if n200 else "—",
                           "Market in a long-term up-trend: longs have the wind behind them." if up else "Market below its 200-day: be careful with longs.",
                           "good" if up else "warn"))
        items.append(_item("NIFTY daily RSI", f"{nrsi:.0f}", "Market overbought: pullback risk." if nrsi > 70
                           else "Market oversold." if nrsi < 30 else "Neutral.", "warn" if nrsi > 70 or nrsi < 30 else "info"))
        items.append(_item("NIFTY data", str(nifty.index[-1].date()), "Last NIFTY close used."))
    vix = _index_daily("^INDIAVIX")
    if vix is not None and not vix.empty:
        vx = float(vix["close"].iloc[-1])
        items.append(_item("India VIX (fear gauge)", f"{vx:.1f}", "High fear: bigger daily swings, widen stops or cut size." if vx > 20
                           else "Very calm market." if vx < 12 else "Normal.", "warn" if vx > 20 else "info"))
    sec.append({"title": "Market mood", "items": items})

    # 7. events
    ev = _events(sym)
    items = []
    today = datetime.now().date()
    for key, label, why in (("earnings", "Next results", "Results can gap the stock 5–10% overnight; many traders avoid holding new "
                             "short-term trades through them."), ("exdiv", "Ex-dividend date", "On the ex-date the price drops by the dividend.")):
        dstr = ev.get(key)
        if not dstr:
            items.append(_item(label, "not known", "No date from Yahoo: check the NSE corporate-announcements page."))
            continue
        days = (datetime.fromisoformat(dstr).date() - today).days
        flag = "bad" if 0 <= days <= 7 else "warn" if 0 <= days <= 21 else "info"
        when = f"in {days} days" if days > 0 else "today" if days == 0 else f"{-days} days ago"
        items.append(_item(label, f"{dstr} ({when})", why if days >= 0 else "Already passed.", flag))
    sec.append({"title": "Upcoming events", "items": items})

    # 8. position checks
    if holding and holding.get("qty"):
        items = []
        value = px * int(holding["qty"])
        items.append(_item("Position value", f"₹{value:,.0f}", "Keep any one stock to a modest share of your capital (often 10–20%)."))
        items.append(_item("Turnover check", f"{100 * value / (val * 1e7):.3f}% of a day's turnover" if val else "—",
                           "Tiny vs daily turnover: you can exit easily."))
        sec.append({"title": "Your position", "items": items})
    return sec


# --------------------------------------------------------------------------- Monte Carlo
def monte_carlo(close: pd.Series, days: int = 20, n: int = 10_000, drift: str = "none", side: str = "long",
                stop: float | None = None, target: float | None = None, lookback: int = 750, block: int = 5,
                seed: int = 7) -> dict:
    """Simulate ``n`` price paths ``days`` trading days ahead by resampling the stock's own daily returns of the last
    ``lookback`` days in blocks of ``block`` days (keeps calm and wild stretches together, and the fat tails).

    drift "none" removes the past average return, so the paths have no built-in trend (the honest default: a past
    trend says little about the future); "past" keeps it. With a stop and / or target, each path is exited on the
    first close beyond either; otherwise it is held to the end. Daily closes only: a gap through the stop exits at
    that day's close, which is what a closing-basis stop would get."""
    c = close.dropna().astype(float)
    c = c[c > 0]
    r = np.diff(np.log(c.to_numpy()[-(lookback + 1):]))
    if len(r) < 120:
        return {"ok": False, "why": "needs at least 120 days of price history"}
    days = int(min(max(days, 1), 250))
    n = int(min(max(n, 500), 50_000))
    c0 = float(c.iloc[-1])
    mu = float(r.mean())
    if drift != "past":
        r = r - mu
    sgn = 1 if side == "long" else -1
    notes = []
    if stop is not None and sgn * (stop - c0) >= 0:
        notes.append(f"Stop {stop:g} is not {'below' if sgn > 0 else 'above'} today's price {c0:g}, so it is ignored.")
        stop = None
    if target is not None and sgn * (target - c0) <= 0:
        notes.append(f"Target {target:g} is not {'above' if sgn > 0 else 'below'} today's price {c0:g}, so it is ignored.")
        target = None

    rng = np.random.default_rng(seed)
    block = max(1, min(block, len(r)))
    starts = rng.integers(0, len(r) - block + 1, size=(n, -(-days // block)))
    idx = (starts[:, :, None] + np.arange(block)).reshape(n, -1)[:, :days]
    paths = c0 * np.exp(np.cumsum(r[idx], axis=1))                       # n × days

    def first(mask):                                                      # first day the mask is true, else `days`
        return np.where(mask.any(axis=1), mask.argmax(axis=1), days)

    never = np.full(n, days)
    ft = first(sgn * (paths - target) >= 0) if target is not None else never
    fs = first(sgn * (paths - stop) <= 0) if stop is not None else never
    exit_day = np.minimum(ft, fs)
    held = exit_day >= days
    exit_px = np.where(held, paths[:, -1], paths[np.arange(n), np.minimum(exit_day, days - 1)])
    pnl = sgn * (exit_px - c0)

    q = [5, 25, 50, 75, 95]
    fan = np.percentile(paths, q, axis=0)
    fin = paths[:, -1]
    rnd = lambda x, d=2: round(float(x), d)                               # noqa: E731
    pct = lambda m: round(100 * float(np.mean(m)), 1)                     # noqa: E731
    hit_t, hit_s = ft < fs, fs < ft
    out = {"ok": True, "days": days, "n": n, "drift": "past" if drift == "past" else "none", "side": side, "c0": rnd(c0),
           "stop": stop, "target": target, "notes": notes, "lookback": len(r), "block": block,
           "from": str(c.index[-len(r) - 1].date()) if hasattr(c.index[-1], "date") else None,
           "fan": {f"p{k}": [rnd(c0)] + [rnd(v) for v in fan[i]] for i, k in enumerate(q)},
           "final": {**{f"p{k}": rnd(np.percentile(fin, k)) for k in q}, "mean": rnd(fin.mean())},
           "p_up": pct(fin > c0), "p_up10": pct(fin >= 1.1 * c0), "p_down10": pct(fin <= 0.9 * c0),
           "p_dip10": pct(paths.min(axis=1) <= 0.9 * c0), "p_rise10": pct(paths.max(axis=1) >= 1.1 * c0),
           "vol_annual": round(100 * float(r.std()) * math.sqrt(252), 1),
           "drift_annual": round(100 * (math.exp(mu * 252) - 1), 1),
           "result": {"target": pct(hit_t), "stop": pct(hit_s), "neither": pct(held),
                      "days_target": rnd(np.median(ft[hit_t]) + 1, 0) if hit_t.any() else None,
                      "days_stop": rnd(np.median(fs[hit_s]) + 1, 0) if hit_s.any() else None,
                      "ev": rnd(pnl.mean()), "ev_pct": rnd(100 * pnl.mean() / c0),
                      "win": pct(pnl > 0), "p5": rnd(np.percentile(pnl, 5)), "p95": rnd(np.percentile(pnl, 95))}}
    return out


def mc_setup(row: dict, verdict: dict, holding: dict | None) -> dict:
    """Default side / stop / target for the Monte Carlo card: the verdict's levels, else an example 2 ATR stop and
    4 ATR target (1 : 2 reward to risk)."""
    side = holding.get("side", "long") if holding else ("short" if verdict.get("action") == "SHORT" else "long")
    lv = verdict.get("levels") or {}
    if lv.get("stop") is not None and lv.get("target") is not None:
        return {"side": side, "stop": lv["stop"], "target": lv["target"], "example": False}
    close, atr = row["close"], row.get("atr") or 0.02 * row["close"]
    sgn = 1 if side == "long" else -1
    return {"side": side, "stop": round(close - sgn * 2 * atr, 2), "target": round(close + sgn * 4 * atr, 2), "example": True}


# --------------------------------------------------------------------------- seasonality
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


def _monthly(close: pd.Series, start: str = "2008-01-01") -> pd.Series:
    """Complete calendar-month returns in % (the current, unfinished month is left out)."""
    m = close.resample("ME").last().pct_change().dropna() * 100
    cur = pd.Timestamp(datetime.now().date()).to_period("M").to_timestamp("M")
    return m[(m.index >= start) & (m.index < cur)]


def market_months(nifty_close: pd.Series) -> pd.Series:
    """Average excess return vs NIFTY of ALL NIFTY 500 stocks per month: the market-wide calendar effect
    (e.g. mid / small caps beating NIFTY in April). Cached for the day in data/daily/extra/season_market.csv."""
    EXTRA.mkdir(parents=True, exist_ok=True)
    path = EXTRA / "season_market.csv"
    if path.exists() and datetime.fromtimestamp(path.stat().st_mtime).date() == datetime.now().date():
        return pd.read_csv(path, index_col=0, parse_dates=True).iloc[:, 0]
    nm = _monthly(nifty_close)
    parts = []
    for f in sorted(STOCKS.glob("*.csv")):
        c = pd.read_csv(f, index_col=0, parse_dates=True)["close"].dropna()
        parts.append((_monthly(c) - nm).dropna())
    s = pd.concat(parts).groupby(level=0).mean()
    s.to_frame("excess").to_csv(path)
    return s


def seasonality(df: pd.DataFrame, nifty: pd.DataFrame | None) -> dict | None:
    """This stock's record for each calendar month since 2008: average return, excess vs NIFTY, % of years it beat
    NIFTY, the stock-specific part (minus all NIFTY 500 stocks that month) and whether it held in both halves.

    Verdict per month (about 4,000 stock-months exist across the NIFTY 500, so a lone t of 2 is often luck):
      persistent  |t| ≥ 3.5 on the stock-specific part and the same sign, ≥ 1% each, in both halves of the years
      possible    |t| ≥ 2 and the same sign in both halves
      none        otherwise
    """
    m = _monthly(df["close"].astype(float))
    if len(m) < 36 or nifty is None:
        return None
    nm = _monthly(nifty["close"].astype(float))
    ex = (m - nm).dropna()
    try:
        mk = market_months(nifty["close"].astype(float))
    except Exception as exc:
        log.warning("market seasonality failed: %s", exc)
        mk = pd.Series(dtype=float)
    spec = (ex - mk.reindex(ex.index).fillna(0)).dropna()
    years = sorted(set(m.index.year))
    mid = years[len(years) // 2]
    out = []
    for k in range(1, 13):
        r, e, s = m[m.index.month == k], ex[ex.index.month == k], spec[spec.index.month == k]
        n = len(e)
        if n < 4:
            out.append({"mon": MONTHS[k - 1], "n": n})
            continue
        sd = s.std(ddof=1)
        t = float(s.mean() / (sd / np.sqrt(n))) if sd > 0 else 0.0
        h1, h2 = s[s.index.year < mid], s[s.index.year >= mid]
        same = len(h1) >= 2 and len(h2) >= 2 and np.sign(h1.mean()) == np.sign(h2.mean())
        if abs(t) >= 3.5 and same and min(abs(h1.mean()), abs(h2.mean())) >= 1:
            verdict = "persistent"
        elif abs(t) >= 2 and same:
            verdict = "possible"
        else:
            verdict = "none"
        out.append({"mon": MONTHS[k - 1], "n": n, "ret": round(float(r.mean()), 2), "up": round(100 * float((r > 0).mean())),
                    "ex": round(float(e.mean()), 2), "beat": round(100 * float((e > 0).mean())),
                    "market": round(float(e.mean() - s.mean()), 2), "spec": round(float(s.mean()), 2), "t": round(t, 2),
                    "h1": round(float(h1.mean()), 2) if len(h1) else None, "h2": round(float(h2.mean()), 2) if len(h2) else None,
                    "verdict": verdict})
    now = datetime.now()
    strong = [x for x in out if x.get("verdict") == "persistent"]
    summary = ("No reliable month pattern: the differences between months are within what luck produces." if not strong else
               "Persistent pattern: " + ", ".join(f"{'strong' if x['spec'] > 0 else 'weak'} in {x['mon']} "
                                                  f"({x['spec']:+.1f}% vs other stocks)" for x in strong) + ".")
    return {"months": out, "years": f"{years[0]}–{years[-1]}", "split": mid, "current": MONTHS[now.month - 1],
            "next": MONTHS[now.month % 12], "summary": summary}


def season_points(season: dict) -> dict:
    """Key-points section: this month and next month for the stock."""
    items = []
    for label, mon in (("This month", season["current"]), ("Next month", season["next"])):
        x = next((m for m in season["months"] if m["mon"] == mon), None)
        if not x or "verdict" not in x:
            continue
        flag = ("bad" if x["spec"] < 0 else "good") if x["verdict"] == "persistent" else "info"
        items.append(_item(f"{label} ({mon})", f"{x['ex']:+.1f}% vs NIFTY on average",
                           f"Beat NIFTY in {x['beat']}% of {x['n']} years; stock-specific part {x['spec']:+.1f}%: "
                           + {"persistent": "a pattern that held in both halves of the history.",
                              "possible": "possibly a pattern, but it could be luck.",
                              "none": "no reliable pattern."}[x["verdict"]], flag))
    return {"title": "Seasonality", "items": items}


def analyse_stock(sym: str, market=None, holding: dict | None = None, source: str = "auto") -> dict:
    query = " ".join(sym.strip().upper().split())
    try:
        sym, alts = resolve_symbol(query)
    except Exception as exc:                                              # search is a convenience: never block a lookup
        log.warning("symbol search failed: %s", exc)
        sym, alts = query, []
    df = daily_frame(sym) if re.fullmatch(r"[A-Z0-9&_-]{1,20}", sym) else None
    if df is None:
        hint = (" Did you mean " + ", ".join(f"{a['sym']} ({a['name']})" for a in alts[:3]) + "?") if alts else ""
        return {"ok": False, "sym": sym, "error": f"No daily data for {query} on NSE.{hint} Type the NSE symbol or "
                                                  f"the company name, e.g. RELIANCE, HAL, Vadilal."}
    row = stock_row(sym, df)
    u = universe()
    row["name"] = str(u.at[sym, "name"]) if sym in u.index else sym
    row["industry"] = str(u.at[sym, "industry"]) if sym in u.index else ""
    lot = fno_lots().get(sym)
    if lot:
        row["lot"] = lot
    try:
        scan = intraday_view(sym, market, source)
    except Exception as exc:
        log.exception("intraday view failed")
        scan = {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
    verdict = advise(row, scan, holding)
    try:
        points = key_points(df, sym, row, holding)
    except Exception as exc:
        log.exception("key points failed")
        points = [{"title": "Key points", "items": [_item("Error", type(exc).__name__, str(exc), "warn")]}]
    try:
        season = seasonality(df, _index_daily("^NSEI"))
        if season:
            points.append(season_points(season))
    except Exception as exc:
        log.exception("seasonality failed")
        season = None
    verdict["watch_out"] = [f"{i['label']}: {i['value']}. {i['note']}" for s in points for i in s["items"] if i["flag"] == "bad"] + \
                           [f"{i['label']}: {i['value']}" for s in points for i in s["items"]
                            if i["flag"] == "warn" and s["title"] in ("Upcoming events", "Market mood", "Liquidity")]
    setup = mc_setup(row, verdict, holding)
    try:
        mc = monte_carlo(df["close"], side=setup["side"], stop=setup["stop"], target=setup["target"])
    except Exception as exc:
        log.exception("monte carlo failed")
        mc = {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
    mc["example"] = setup["example"]
    return {"ok": True, "sym": sym, "query": query if query != sym else None, "alternatives": alts,
            "row": row, "scan": scan, "verdict": verdict, "points": points, "in_n500": sym in u.index, "mc": mc, "season": season,
            "built": datetime.now(IST).strftime("%d %b %Y %H:%M")}
