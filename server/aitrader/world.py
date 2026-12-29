"""Global market status (user, 30 Dec 2026: "add global market status, fii and dii status, india vix, nifty singapor"): what the
world's markets, GIFT Nifty, India VIX and the big institutions did, for the app and the website. Information only.

    INDIA   NSE's own pages: GIFT Nifty (the NIFTY future traded at GIFT City, the old SGX Nifty of Singapore), India VIX, and
            what FIIs and DIIs bought less what they sold in the cash market, provisional, once a day after the close.
            NSE gives only the latest day: each new one is kept (runs/fiidii.json, KEEP days)
    WORLD   Yahoo, up to about 15 minutes late: US, Europe and Asia indexes, US futures, crude, gold, dollar, US yield
    CHANGE  against the last daily close before the price's own day, in that market's time. (Yahoo's own "previous close" was
            wrong for several, 30 Dec 2026.) A future: against its last price before the evening session began (18:00 New
            York), so that at 08:00 here it says what happened overnight. The rupee: against its last hourly price of the
            day before, as Yahoo's daily close of it is a day behind (30 Dec 2026: +0.78 % shown for +0.09 %)
    OPEN    inside that market's hours today and a price in the last STALE minutes (a holiday has none)
    WHEN    NSE every NSE_S, Yahoo every YAHOO_S on weekdays 06:00-16:00, both every SLOW_S otherwise; never 09:28-09:35,
            when the real-order plan has the droplet. A part that fails keeps its last answer, with its own time
    SAVED   "/api/world"
"""
from __future__ import annotations

import json
import logging
import threading
import time as _time
import urllib.request
from datetime import datetime, time, timedelta
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.world")

KEY = "/api/world"
FILE = Path("runs/fiidii.json")
KEEP = 10
NSE_S, YAHOO_S, SLOW_S, STALE = 180, 600, 900, 45
QUIET = (time(9, 28), time(9, 35))
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      "Accept": "application/json", "Accept-Language": "en-US,en;q=0.9", "Referer": "https://www.nseindia.com/"}
# [Yahoo's symbol, name, group]
WORLD = [
    ("ES=F", "S&P 500 futures", "futures"), ("NQ=F", "Nasdaq 100 futures", "futures"), ("YM=F", "Dow futures", "futures"),
    ("^GSPC", "S&P 500", "us"), ("^IXIC", "Nasdaq", "us"), ("^DJI", "Dow Jones", "us"),
    ("^N225", "Nikkei 225", "asia"), ("^HSI", "Hang Seng", "asia"), ("000001.SS", "Shanghai", "asia"), ("^KS11", "Kospi", "asia"), ("^STI", "Straits Times", "asia"),
    ("^FTSE", "FTSE 100", "europe"), ("^GDAXI", "DAX", "europe"), ("^FCHI", "CAC 40", "europe"),
    ("BZ=F", "Brent crude", "other"), ("GC=F", "Gold", "other"), ("INR=X", "USD / INR", "other"), ("DX-Y.NYB", "Dollar index", "other"), ("^TNX", "US 10-year yield", "other"),
]


LAST: dict = {}                                        # the newest answer, for the outlook (outlook.py)


# ---- NSE

def _nse(path: str):
    req = urllib.request.Request("https://www.nseindia.com/api/" + path, headers=UA)
    with urllib.request.urlopen(req, timeout=12) as r:
        return json.loads(r.read())


def _day(s: str) -> str:
    return datetime.strptime(s, "%d-%b-%Y").date().isoformat()


def flows(raw: list[dict], kept: list[dict]) -> list[dict]:
    """The days' net buying in ₹ crore, newest first: NSE's latest day laid over the ones kept."""
    by: dict[str, dict] = {}
    for r in raw:
        who = "fii" if str(r.get("category", "")).upper().startswith("FII") else "dii"
        d = _day(r["date"])
        by.setdefault(d, {"day": d})[who] = {k: round(float(str(r[f"{k}Value"]).replace(",", "")), 2) for k in ("buy", "sell", "net")}
    days = {d["day"]: d for d in kept} | {k: v for k, v in by.items() if "fii" in v and "dii" in v}
    return sorted(days.values(), key=lambda d: d["day"], reverse=True)[:KEEP]


def gift(status: dict) -> dict | None:
    """GIFT Nifty's last price and its change on its own day."""
    g = status.get("giftnifty") or {}
    try:
        at = datetime.strptime(g["TIMESTMP"], "%d-%b-%Y %H:%M")
        return {"price": float(g["LASTPRICE"]), "chg": float(g["PERCHANGE"]), "pts": float(g["DAYCHANGE"]),
                "at": at.isoformat(sep=" ", timespec="minutes"), "expiry": _day(g["EXPIRYDATE"])}
    except (KeyError, TypeError, ValueError):
        return None


def vix(indices: dict) -> dict | None:
    """India VIX: the last, its change, and the day's range and the year's."""
    for r in indices.get("data") or []:
        if r.get("index") == "INDIA VIX":
            try:
                out = {"price": float(r["last"]), "chg": float(r["percentChange"]), "prev": float(r["previousClose"]),
                       "year": [float(r["yearLow"]), float(r["yearHigh"])]}
            except (KeyError, TypeError, ValueError):
                return None
            try:                                                       # NSE's own time, not ours: it stops at the close
                out["at"] = datetime.strptime(indices["timestamp"], "%d-%b-%Y %H:%M").strftime("%Y-%m-%d %H:%M")
            except (KeyError, TypeError, ValueError):
                pass
            return out
    return None


def india(last: dict, now: datetime, get=_nse, file: Path = FILE) -> dict:
    """The India part; a page that fails leaves what was known, with its own time."""
    out = dict(last)
    for name, path, read in (("gift", "marketStatus", gift), ("vix", "allIndices", vix)):
        try:
            v = read(get(path))
            if v:
                out[name] = {"at": now.strftime("%Y-%m-%d %H:%M"), **v}
        except Exception as exc:                                       # noqa: BLE001
            log.info("world: %s skipped: %s", name, str(exc)[:100])
    try:
        kept = json.loads(file.read_text())
    except Exception:                                                  # noqa: BLE001 - none kept yet
        kept = []
    try:
        days = flows(get("fiidiiTradeReact"), kept)
        if days != kept:
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(json.dumps(days))
        kept = days
    except Exception as exc:                                           # noqa: BLE001
        log.info("world: FII / DII skipped: %s", str(exc)[:100])
    if kept:
        out["flows"] = kept
    return out


# ---- the world

def previous(future: bool, at: datetime, daily: list[tuple], hourly: list[tuple]) -> float | None:
    """The price a change is counted from. ``at``: the last price's time, in the market's own; ``daily`` [(date, close)],
    ``hourly`` [(start, close)] (futures only), oldest first."""
    if not future:
        return next((c for d, c in reversed(daily) if d < at.date()), None)
    start = at.replace(hour=18, minute=0, second=0, microsecond=0)
    if at < start:
        start -= timedelta(days=1)
    return next((c for t, c in reversed(hourly) if t < start), None)


def is_open(meta: dict, at: datetime, now: datetime) -> bool:
    r = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    s, e = r.get("start"), r.get("end")
    try:
        return s <= now < e and now - at <= timedelta(minutes=STALE)
    except TypeError:
        return False


def _quote(sym: str, now: datetime) -> dict | None:
    import yfinance as yf
    from zoneinfo import ZoneInfo
    future = sym.endswith("=F")
    hours = future or sym.endswith("=X")
    t = yf.Ticker(sym)
    h = t.history(period="5d" if hours else "10d", interval="1h" if hours else "1d", auto_adjust=False)
    m = t.get_history_metadata() or {}
    px, at = m.get("regularMarketPrice"), m.get("regularMarketTime")
    if not px or at is None or h.empty:
        return None
    # a future's clock is New York's: its session begins at 18:00 there
    tz = ZoneInfo("America/New_York") if future else ZoneInfo(m.get("exchangeTimezoneName") or "UTC")
    at = (at.to_pydatetime() if hasattr(at, "to_pydatetime") else datetime.fromtimestamp(at, tz)).astimezone(tz)
    rows = [(i.to_pydatetime(), float(c)) for i, c in h["Close"].dropna().items()]
    prev = previous(future, at, [(i.astimezone(tz).date() if hours else i.date(), c) for i, c in rows], [(i.astimezone(tz), c) for i, c in rows] if future else [])
    if not prev:
        return None
    # a yield is itself in %: its change in points, not in % of a %
    return {"price": round(float(px), 2 if px >= 10 else 3), "chg": round(100 * (px / prev - 1), 2), "pts": round(px - prev, 3),
            "at": at.astimezone(IST).strftime("%Y-%m-%d %H:%M"), "open": is_open(m, at, now)}


def world(last: list[dict], now: datetime, quote=_quote, pause: float = 0.3) -> list[dict]:
    """Every market; one that fails keeps its last price, closed."""
    old = {r["sym"]: r for r in last}
    out, failed = [], 0
    for sym, name, group in WORLD:
        q = None
        try:
            q = quote(sym, now)
        except Exception as exc:                                       # noqa: BLE001
            log.info("world: %s skipped: %s", sym, str(exc)[:100])
        failed = 0 if q else failed + 1
        if q:
            out.append({"sym": sym, "name": name, "group": group, **q})
        elif sym in old:
            out.append({**old[sym], "open": False})
        if failed >= 4:                                                # Yahoo refuses: the RSI 60 board needs it more
            have = {r["sym"] for r in out}
            out += [{**old[s], "open": False} for s, _, _ in WORLD if s in old and s not in have]
            raise Refused(sorted(out, key=lambda r: [s for s, _, _ in WORLD].index(r["sym"])))
        if pause:
            _time.sleep(pause)
    return out


class Refused(Exception):
    def __init__(self, rows):
        super().__init__("Yahoo gave nothing four times in a row")
        self.rows = rows


# ---- the loop

def fast(now: datetime) -> bool:
    return now.weekday() < 5 and time(6) <= now.time() < time(16)


def loop(sb, stop: threading.Event) -> None:
    """Never raises."""
    ind: dict = {}
    rows: list[dict] = []
    nse_at = yahoo_at = 0.0
    rest = 0.0
    while not stop.wait(20):
        now = datetime.now(IST)
        t = _time.time()
        if QUIET[0] <= now.time() < QUIET[1] and now.weekday() < 5:
            continue
        quick = fast(now)
        do_nse = t - nse_at >= (NSE_S if quick else SLOW_S)
        do_yahoo = t - yahoo_at >= (YAHOO_S if quick else SLOW_S) and t >= rest
        if not do_nse and not do_yahoo:
            continue
        try:
            if do_nse:
                nse_at = t
                ind = india(ind, now)
            if do_yahoo:
                yahoo_at = t
                try:
                    rows = world(rows, now)
                except Refused as r:
                    rows, rest = r.rows, t + 1800
                    log.info("world: %s: half an hour's rest", r)
            if ind or rows:
                LAST.update({"at": now.strftime("%Y-%m-%d %H:%M"), "india": ind, "world": rows})
                sb.put(KEY, dict(LAST))
        except Exception as exc:                                       # noqa: BLE001
            log.info("world skipped: %s", str(exc)[:120])


def start(sb) -> None:
    threading.Thread(target=loop, args=(sb, threading.Event()), daemon=True, name="world").start()


if __name__ == "__main__":                                             # python -m aitrader.world: read now, print
    logging.basicConfig(level=logging.INFO)
    _now = datetime.now(IST)
    print(json.dumps({"at": _now.strftime("%Y-%m-%d %H:%M"), "india": india({}, _now, file=Path("/dev/null")), "world": world([], _now)}, indent=1))
