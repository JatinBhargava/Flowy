"""Intraday "stocks in play" scanner + opening-range breakout (ORB) plan. Paper only: it never places orders.

For each liquid stock (NSE F&O list by default) it measures, at the scan time:

  RVOL   volume so far today ÷ average volume up to the same clock time over the last N sessions
         (time-of-day aware, so the busy open doesn't fool it)
  Gap    today's open vs yesterday's close
  ATR%   14-day average daily range as % of price (does it move enough to beat costs?)
  OR     opening range: high/low of the first ``or_minutes``

Stocks pass when price ≥ min_price, RVOL ≥ min_rvol, ATR% inside [atr_min, atr_max], |gap| ≥ min_gap,
and they are not in the F&O ban list. Survivors are ranked by RVOL and get an ORB plan:
entry just beyond the OR, stop at the other side of the OR (capped at ``stop_atr`` × ATR), target
``target_r`` × risk, quantity sized so a stop-out loses ``risk_pct`` of capital.
"""
from __future__ import annotations

import bisect
import io
import logging
import math
import os
import threading as _threading
import time as _time
import urllib.request
from dataclasses import asdict, dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger("aitrader.scan")
CACHE = Path("data/scanner")
OPEN = time(9, 15)
UA = {"User-Agent": "Mozilla/5.0"}
INDEX_UNDERLYINGS = {"NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"}


@dataclass
class ScanConfig:
    universe: str = "fno"            # fno | nifty100 | nifty200 | nifty500 | path to a CSV with a Symbol column
    min_price: float = 100.0
    min_rvol: float = 2.0
    min_gap: float = 0.0             # % absolute; 0 = don't require a gap
    atr_min: float = 1.5             # % of price
    atr_max: float = 4.0
    or_minutes: int = 15
    range_to: str = ""               # "" = the opening range; "HH:MM" = the day's high / low up to this check time
                                     # (RVOL judged at that time too). Backtest RVOL ≥ 5: works to ~11:30, loses after 13:00
    lookback: int = 20               # sessions for the RVOL baseline
    # "now" = today's volume so far vs the usual by this time (the ORB page); "or" = the opening range's volume vs the
    # same window of the past sessions, as the backtests rank (scan_backtest.build_features). With "or" the ranking is
    # fixed once the range is done (09:30), so a stock that gets loud after its breakout can't join the list later in
    # the day: ranking on volume so far was look-ahead (the paper books, found 9 Dec 2026; frozen from 10 Dec 2026)
    rvol_window: str = "now"
    top: int = 0                     # 0 = every stock that passes (with sides="split": top N on EACH side)
    sides: str = "mixed"             # mixed (one list by RVOL) | split (top longs + top shorts) | long | short
    states: str = ""                 # keep only these plan states, comma-separated (empty = all): see STATES
    capital: float = 200_000.0
    risk_pct: float = 1.0            # % of capital lost if the stop is hit
    stop_atr: float = 0.5            # stop never further than this × ATR from entry
    target_r: float = 2.0
    max_leverage: float = 1.0        # cap position value at capital × this (1 = no leverage)
    # EMA 9/21 + RSI 50 check (bull = EMA9 > EMA21 and RSI > 50; bear = EMA9 < EMA21 and RSI < 50)
    ema_tf: str = "15m"              # 5m | 15m | 1d   (finished candles only; 1d counts today at the current price)
    ema_filter: str = "off"          # off (show only) | match (must agree with the ORB side) | bull | bear
    ema_fresh: int = 0               # EMA cross must be within this many candles (0 = any age)
    # Opening-range colour (close of the range vs its open). "match" = trade only the side the colour points to:
    # shorts after a red range, longs after a green one; if the other side breaks first the stock is skipped for the day.
    # Backtest 2020–26, RVOL ≥ 5 (runs/stock_short_study.py): +0.097R vs +0.067R a trade, 7/7 years, 22 % fewer trades,
    # same total in 2024–26. Red-range shorts +0.11/+0.14R, green-range shorts +0.01/+0.02R. Off by default.
    range_color: str = "off"         # off | match
    source: str = "auto"             # 5-min candles from: groww | yahoo | auto (Groww when its login is set up)


# --------------------------------------------------------------------------- universe
def _get(url: str, cache: Path, max_age_h: float = 20, force: bool = False) -> str:
    """Public NSE file, cached; ``force`` re-downloads it now. Falls back to the cached copy when offline."""
    CACHE.mkdir(parents=True, exist_ok=True)
    fresh = not force and cache.exists() and _time.time() - cache.stat().st_mtime < max_age_h * 3600
    if not fresh:
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
                text = r.read().decode("utf-8", "replace")
            if text.strip():
                cache.write_text(text)
        except Exception as exc:
            log.warning("Could not download %s (%s); using cache", url, exc)
    return cache.read_text() if cache.exists() else ""


FNO_URL = "https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv"
BAN_URL = "https://archives.nseindia.com/content/fo/fo_secban.csv"


def fno_lots(force: bool = False) -> dict[str, int]:
    """F&O stocks → next-month lot size (index underlyings removed)."""
    text = _get(FNO_URL, CACHE / "fo_mktlots.csv", force=force)
    lots = {}
    for line in text.splitlines()[1:]:
        parts = [p.strip() for p in line.split(",")]
        if (len(parts) < 3 or not parts[1] or parts[1].upper() == "SYMBOL" or parts[1] in INDEX_UNDERLYINGS
                or parts[1].startswith("NIFTY")):
            continue
        try:
            lots[parts[1]] = int(float(parts[2]))
        except ValueError:
            lots[parts[1]] = 0
    return lots


def ban_list(force: bool = False) -> set[str]:
    text = _get(BAN_URL, CACHE / "fo_secban.csv", max_age_h=6, force=force)
    return {p.split(",")[1].strip() for p in text.splitlines()[1:] if "," in p}


def universe(kind: str, force: bool = False) -> list[str]:
    if kind == "fno":
        return sorted(fno_lots(force))
    if kind in ("nifty100", "nifty200", "nifty500"):
        text = _get(f"https://archives.nseindia.com/content/indices/ind_{kind}list.csv", CACHE / f"{kind}.csv", 24 * 7, force)
        return sorted(pd.read_csv(io.StringIO(text))["Symbol"].astype(str).str.strip())
    return sorted(pd.read_csv(kind)["Symbol"].astype(str).str.strip())


def refresh_lists(kind: str) -> dict:
    """Download the stock list (and the F&O ban list) from NSE now and report what changed."""
    path = CACHE / ("fo_mktlots.csv" if kind == "fno" else f"{kind}.csv")
    before = universe(kind) if (path.exists() or not kind.startswith(("fno", "nifty"))) else []
    t0 = path.stat().st_mtime if path.exists() else 0.0
    after = universe(kind, force=True)
    downloaded = path.exists() and path.stat().st_mtime > t0
    ban_txt = _get(BAN_URL, CACHE / "fo_secban.csv", max_age_h=6, force=True)
    ban_day = ban_txt.splitlines()[0].split("Date")[-1].strip(" :") if ban_txt else ""
    return {"count": len(after), "added": sorted(set(after) - set(before)), "removed": sorted(set(before) - set(after)),
            "downloaded": bool(downloaded) or not kind.startswith(("fno", "nifty")),
            "list_time": datetime.fromtimestamp(path.stat().st_mtime, IST).strftime("%d %b %H:%M") if path.exists() else "",
            "ban": sorted(ban_list()), "ban_day": ban_day}


# --------------------------------------------------------------------------- data
SOURCES = ("auto", "groww", "yahoo")
_GROWW: dict = {"g": None, "day": None}


def groww_ready() -> bool:
    """True when .env has a Groww API key plus a TOTP secret or API secret (values are never printed)."""
    import os
    from .secrets import load_env
    load_env()
    return bool(os.environ.get("GROWW_API_KEY")) and bool(os.environ.get("GROWW_TOTP_SECRET") or os.environ.get("GROWW_API_SECRET"))


def resolve_source(source: str) -> str:
    return ("groww" if groww_ready() else "yahoo") if source == "auto" else source


def _groww(relogin: bool = False):
    """One Groww login per day, plus a fresh login when Groww rejects the token (another program logging in with
    the same key can invalidate it). Re-logins are limited to one a minute."""
    import threading
    import time as _t
    lock = _GROWW.setdefault("lock", threading.Lock())
    with lock:
        today = datetime.now(IST).date()
        stale = relogin and _t.time() - _GROWW.get("t", 0) > 60
        if _GROWW["g"] is None or _GROWW["day"] != today or stale:
            from .data.groww import connect
            if stale:
                log.info("Groww token rejected: logging in again")
            held = getattr(_GROWW["g"], "_flowy_token", None) if stale else None
            _GROWW.update(g=connect(reject=held), day=today, t=_t.time())   # with GROWW_TOKEN_FILE: another program's newer token first
        return _GROWW["g"]


def fetch_intraday_groww(symbols: list[str], days: int, threads: int = 3) -> dict[str, pd.DataFrame]:
    """5-minute cash-market candles from Groww for the last ``days`` calendar days (≤ 30, one call per stock).
    Groww allows about 2–3 calls a second, so ~220 stocks take 1.5–2 minutes."""
    from concurrent.futures import ThreadPoolExecutor
    from .data.groww import _call, candles, is_auth_error
    _groww()
    now = datetime.now(IST)
    start = f"{now.date() - timedelta(days=max(1, min(days, 30)) - 1):%Y-%m-%d} 09:15:00"
    end = f"{now:%Y-%m-%d %H:%M:%S}"

    def one(s, tries=4, quiet=True):
        for attempt in (1, 2):
            g = _groww()
            try:
                return s, _call(candles, g, f"NSE-{s}", start, end, segment=g.SEGMENT_CASH, tries=tries)
            except Exception as exc:
                if attempt == 1 and is_auth_error(exc):
                    _groww(relogin=True)                       # token expired / replaced: log in once, retry
                    continue
                if not quiet:
                    log.warning("Groww %s: %s", s, exc)
                return s, None
        return s, None
    with ThreadPoolExecutor(threads) as ex:
        res = list(ex.map(one, symbols))
    failed = [s for s, d in res if d is None]
    if failed:                                                  # rate limit: a second, slower pass for the misses
        import time as _t
        log.info("Groww: retrying %d stocks slowly (rate limit)", len(failed))
        _t.sleep(10)
        again = dict(one(s, tries=6, quiet=False) for s in failed)
        res = [(s, again.get(s, d) if d is None else d) for s, d in res]
    out = {}
    for s, d in res:
        if d is None or d.empty:
            continue
        d = d[["open", "high", "low", "close", "volume"]].astype(float)
        d.index = d.index.tz_convert(IST) if d.index.tz is not None else d.index.tz_localize(IST)
        out[s] = d[~d.index.duplicated(keep="last")].sort_index()
    return out


def align_splits(intra: dict[str, pd.DataFrame], daily: dict[str, pd.DataFrame], day: date,
                 tolerance: float = 0.10) -> dict[str, pd.DataFrame]:
    """Intraday candles are not adjusted for splits / bonuses, the daily ones are. When a stock's last close before
    ``day`` differs from the daily close of that session by more than ``tolerance`` (TECHM went ×0.5 on 30 Nov 2026),
    scale its earlier candles onto the daily basis (prices × r, volume ÷ r) so gap, range, RVOL and EMAs stay right."""
    out = dict(intra)
    for s, x in intra.items():
        d = daily.get(s)
        if d is None or d.empty or x.empty:
            continue
        before = np.asarray(x.index.date) < day
        prev = x[before]
        dprev = d[d.index.date < day]
        if prev.empty or dprev.empty or prev.index[-1].date() != dprev.index[-1].date():
            continue
        r = float(dprev["close"].iloc[-1]) / float(prev["close"].iloc[-1])
        if abs(r - 1) > tolerance:
            y = x.copy()
            y.loc[before, ["open", "high", "low", "close"]] *= r
            y.loc[before, "volume"] /= r
            out[s] = y
    return out


def _batch(symbols: list[str], **kw) -> dict[str, pd.DataFrame]:
    import yfinance as yf
    out: dict[str, pd.DataFrame] = {}
    for k in range(0, len(symbols), 60):
        part = symbols[k:k + 60]
        raw = yf.download([f"{s}.NS" for s in part], group_by="ticker", threads=True, progress=False,
                          auto_adjust=False, **kw)
        for s in part:
            try:
                d = raw[f"{s}.NS"].rename(columns=str.lower)[["open", "high", "low", "close", "volume"]].dropna(subset=["close"])
            except Exception:
                continue
            if not d.empty:
                out[s] = d
    return out


def fetch_intraday(symbols: list[str], sessions: int, period: str | None = None,
                   source: str = "yahoo") -> dict[str, pd.DataFrame]:
    """5-minute candles (IST) for the last ``sessions``+ trading days. Yahoo keeps about 60 days; Groww 30 per call."""
    if resolve_source(source) == "groww":
        days = {"1d": 1, "5d": 7}.get(period or "", int(sessions * 1.6) + 5)
        got = fetch_intraday_groww(symbols, days)
        missing = [s for s in symbols if s not in got]
        if missing:                                               # Groww failed for some (rate limit / login): use Yahoo
            log.warning("Groww returned %d of %d stocks; using Yahoo for %d", len(got), len(symbols), len(missing))
            got.update(fetch_intraday(missing, sessions, period, source="yahoo"))
        return got
    data = _batch(symbols, period=period or f"{min(59, int(sessions * 1.6) + 5)}d", interval="5m")
    for s, d in data.items():
        d.index = d.index.tz_convert(IST) if d.index.tz is not None else d.index.tz_localize(IST)
    return data


# The day caches below are read, extended and rewritten by several threads at once (the order server, the cloud job's
# four follow-up workers): one lock for the whole read-download-write, and atomic writes, so no thread ever reads a
# half-written file ("pickle data was truncated").
_CACHE_LOCK = _threading.RLock()


def _read_cache(path) -> dict:
    """A day cache, or an empty one if it's missing or damaged (it's rebuilt from the download)."""
    if not path.exists():
        return {"_requested": []}
    try:
        return pd.read_pickle(path)
    except Exception as exc:                                                # noqa: BLE001
        log.warning("cache %s unreadable (%s): starting it again", path.name, type(exc).__name__)
        return {"_requested": []}


def _write_cache(obj: dict, path) -> None:
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{_threading.get_ident()}.tmp")
    pd.to_pickle(obj, tmp)
    os.replace(tmp, path)                                                   # atomic: readers see old or new, never half


def fetch_daily(symbols: list[str]) -> dict[str, pd.DataFrame]:
    """Daily candles (for ATR and yesterday's close), cached for the day."""
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"daily-{datetime.now(IST):%Y%m%d}.pkl"
    with _CACHE_LOCK:
        cached = _read_cache(path)
        missing = [s for s in symbols if s not in set(cached.get("_requested", []))]
        if missing:                                      # e.g. stocks just added to the F&O list: fetch only those
            data = _batch(missing, period="6mo", interval="1d")
            for d in data.values():
                d.index = pd.to_datetime(d.index.date)
            cached = {**cached, **data, "_requested": list(cached.get("_requested", [])) + missing}
            _write_cache(cached, path)
    return {s: cached[s] for s in symbols if s in cached}


def _next_path(src: str) -> Path:
    """The past sessions saved after the close for the next session's first load (save_next_hist)."""
    return CACHE / f"intra-next{'-groww' if src == 'groww' else ''}.pkl"


def _prev_weekday(d: date) -> date:
    d -= timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def save_next_hist(intra: dict[str, pd.DataFrame], source: str, sessions: int = 20, now: datetime | None = None) -> int:
    """After the close (user, 16 Dec 2026): every stock's last ``sessions`` sessions, today's included, so the next
    session's first load reads them instead of ~220 Groww downloads at 09:05. Only stocks whose candles run to the
    close are kept. Returns how many were saved."""
    now = now or datetime.now(IST)
    today = now.date()
    out = {}
    for s, d in intra.items():
        if d is None or d.empty:
            continue
        dates = sorted(set(d.index.date))
        if dates[-1] != today or d.index[-1].time() < time(15, 25):
            continue                                                    # not today's full session: left out
        out[s] = d[np.isin(d.index.date, dates[-sessions:])]
    if out:
        CACHE.mkdir(parents=True, exist_ok=True)
        with _CACHE_LOCK:
            _write_cache({**out, "_requested": list(out), "_through": today.isoformat(), "_sessions": sessions},
                         _next_path(resolve_source(source)))
    return len(out)


def _seed_from_next(missing: list[str], sessions: int, src: str, today: date) -> dict[str, pd.DataFrame]:
    """Past sessions for ``missing`` from the after-close file, if it runs through the previous weekday (a missed day
    or a holiday in between: none, the download fills them)."""
    nxt = _read_cache(_next_path(src))
    if nxt.get("_through") != _prev_weekday(today).isoformat() or int(nxt.get("_sessions") or 0) < sessions:
        return {}
    out = {}
    for s in missing:
        d = nxt.get(s)
        if d is None or d.empty:
            continue
        d = d[d.index.date < today]
        dates = sorted(set(d.index.date))
        if len(dates) >= sessions:
            out[s] = d[np.isin(d.index.date, dates[-sessions:])]
    return out


def load_intraday(symbols: list[str], sessions: int, source: str = "yahoo") -> dict[str, pd.DataFrame]:
    """Past sessions come from a cache made once per day (seeded from the last close's file when it is the previous
    session's); each call downloads only today's candles."""
    CACHE.mkdir(parents=True, exist_ok=True)
    today = datetime.now(IST).date()
    src = resolve_source(source)
    path = CACHE / f"intra-hist-{today:%Y%m%d}{'-groww' if src == 'groww' else ''}.pkl"
    full: dict[str, pd.DataFrame] = {}
    with _CACHE_LOCK:
        hist = _read_cache(path)
        have = set(hist.get("_requested", []))
        missing = [s for s in symbols if s not in have]
        changed = False
        if missing:
            seeded = _seed_from_next(missing, sessions, src, today)
            if seeded:
                changed = True
                log.info("past sessions for %d stocks from the last close's file (no download)", len(seeded))
                hist = {**hist, **seeded, "_requested": list(have) + list(seeded)}
                have = set(hist["_requested"])
                missing = [s for s in symbols if s not in have]
        if missing:
            full = fetch_intraday(missing, sessions, source=src)      # only the stocks not cached today
            hist = {**hist, **{s: d[d.index.date < today] for s, d in full.items()},
                    "_requested": list(have) + [s for s in missing if s in full]}  # a failed download is retried next time
            changed = True
        if changed:
            _write_cache(hist, path)
    if not missing:
        return refresh_intraday({s: hist[s] for s in symbols if s in hist}, symbols, src)
    known = [s for s in symbols if s in have]
    out = refresh_intraday({s: hist[s] for s in known if s in hist}, known, src) if known else {}
    return {**out, **full}


def session_today(now: datetime | None = None) -> bool:
    """Whether today can have candles yet: a weekday at or after 09:15 IST. (An exchange holiday still looks like a
    session; its download just comes back empty.)"""
    now = now or datetime.now(IST)
    return now.weekday() < 5 and now.time() >= OPEN


def refresh_intraday(base: dict[str, pd.DataFrame], symbols: list[str], source: str = "yahoo",
                     now: datetime | None = None) -> dict[str, pd.DataFrame]:
    """Watch mode: download only today's candles and merge them into the history already held.
    On a weekend or before 09:15 there are no new candles: the held history is returned without a download
    (one Groww call per stock, ~220 of them under its rate limit, used to stall a restart by 10+ minutes)."""
    if not session_today(now) and base:
        return dict(base)
    fresh = fetch_intraday(symbols, 1, period="1d", source=source)
    out = dict(base)
    for s, d in fresh.items():
        out[s] = d if s not in out else pd.concat([out[s][~out[s].index.isin(d.index)], d]).sort_index()
    return out


# --------------------------------------------------------------------------- the scan
def atr_pct(daily: pd.DataFrame, before: date, n: int = 14) -> tuple[float, float] | None:
    """(ATR in ₹, ATR as % of the last close) from daily bars strictly before ``before``."""
    d = daily[daily.index.date < before].tail(n + 1)
    if len(d) < n + 1:
        return None
    pc = d["close"].shift(1)
    tr = pd.concat([d["high"] - d["low"], (d["high"] - pc).abs(), (d["low"] - pc).abs()], axis=1).max(axis=1).iloc[1:]
    atr = float(tr.mean())
    return atr, 100 * atr / float(d["close"].iloc[-1])


EMA_TFS = ("5m", "15m", "1d")
SIDES = ("mixed", "split", "long", "short")
STATES = ("active", "wait", "forming", "target", "closed", "late", "stopped", "skip")   # in progress, waiting, range forming, target hit (over), too late, stopped (over), skip


def plan_state(status: str) -> str:
    """Short code for a plan's status line (same mapping as the web page)."""
    if "target hit" in status:
        return "target"
    if "square-off" in status:
        return "closed"
    if "stopped out" in status:
        return "stopped"
    if "don't chase" in status:
        return "late"
    if "failed breakout" in status or "choppy" in status or "too narrow" in status or "no break" in status:
        return "skip"
    if "forming" in status:
        return "forming"
    if "waiting" in status:
        return "wait"
    return "active"
EMA_FILTERS = ("off", "match", "bull", "bear")


def _rsi(close: pd.Series, n: int = 14) -> pd.Series:
    d = close.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    return 100 - 100 / (1 + up / dn.replace(0, np.nan))


def ema_state(closed: pd.DataFrame, daily: pd.DataFrame | None, day: date, now: datetime, tf: str) -> dict:
    """EMA 9/21 + RSI 14 on finished candles of ``tf``: state bull / bear / mixed, and the last EMA cross."""
    if tf == "1d":
        if daily is None or daily.empty:
            return {}
        c = daily[daily.index.date < day]["close"].astype(float)
        last = closed[np.asarray(closed.index.date) == day]
        if not last.empty:                                       # today's candle, provisional at the current price
            c = pd.concat([c, pd.Series([float(last["close"].iloc[-1])], index=[pd.Timestamp(day)])])
    elif tf == "15m":
        b = closed["close"].resample("15min", label="left", closed="left").last().dropna()
        c = b[b.index + timedelta(minutes=15) <= now]               # drop a 15-min candle that is still forming
    else:
        c = closed["close"].astype(float)
    if len(c) < 30:
        return {}
    e9 = c.ewm(span=9, adjust=False).mean()
    e21 = c.ewm(span=21, adjust=False).mean()
    r = _rsi(c)
    diff = (e9 - e21).to_numpy()
    sign = np.sign(diff)
    flips = np.flatnonzero(sign[1:] != sign[:-1]) + 1
    age = int(len(c) - 1 - flips[-1]) if flips.size else None
    f, sl, rv = float(e9.iloc[-1]), float(e21.iloc[-1]), float(r.iloc[-1])
    state = "bull" if f > sl and rv > 50 else "bear" if f < sl and rv < 50 else "mixed"
    return {"ema_state": state, "ema9": f, "ema21": sl, "ema_rsi": rv,
            "ema_cross": ("up" if diff[-1] > 0 else "down") if age is not None else None, "ema_cross_age": age}


def analyse(sym: str, intra: pd.DataFrame, daily: pd.DataFrame | None, day: date, now: datetime,
            cfg: ScanConfig) -> dict | None:
    bar = timedelta(minutes=5)
    closed = intra[intra.index + bar <= now]                        # only finished candles
    dates = np.asarray(closed.index.date)
    today = closed[dates == day]
    if today.empty:
        return None
    anchor = None
    if cfg.range_to:                                                  # plan from the day's range at a check time
        hh, mm = (int(x) for x in cfg.range_to.split(":"))
        anchor = datetime.combine(day, time(hh, mm), IST)
    upto = today[today.index + bar <= min(now, anchor)] if anchor else today
    if cfg.rvol_window == "or" and not anchor:                        # RVOL on the opening range only
        upto = upto[upto.index < datetime.combine(day, OPEN, IST) + timedelta(minutes=cfg.or_minutes)]
    if upto.empty:
        return None
    t_cut = upto.index[-1].time()
    prev_days = sorted(d for d in set(dates) if d < day)[-cfg.lookback:]
    if len(prev_days) < max(5, cfg.lookback // 2):
        return None
    vol_now = float(upto["volume"].sum())
    past = closed[np.isin(dates, prev_days) & (np.asarray(closed.index.time) <= t_cut)]
    per_day = past["volume"].groupby(np.asarray(past.index.date)).sum()
    base_avg = float(per_day.reindex(prev_days, fill_value=0.0).mean())
    rvol = vol_now / base_avg if base_avg > 0 else float("nan")
    rv_curve = [] if anchor else _rvol_curve(closed, dates, prev_days, upto, day, cfg)

    prev_close = None
    if daily is not None and not daily.empty:
        before = daily[daily.index.date < day]
        if not before.empty:
            prev_close = float(before["close"].iloc[-1])
    if prev_close is None:
        prev_close = float(closed[dates == prev_days[-1]]["close"].iloc[-1])
    a = atr_pct(daily, day) if daily is not None else None
    if a is None:
        return None
    atr_rs, atr_p = a

    open_ = float(today["open"].iloc[0])
    last = float(today["close"].iloc[-1])
    or_end = anchor or datetime.combine(day, OPEN, IST) + timedelta(minutes=cfg.or_minutes)
    orb = today[today.index < or_end]
    # complete only once the range's LAST candle is in (at 09:30:05 the 09:25 candle may not have arrived yet: a run then
    # ranked stocks on 10 of the 15 minutes, and the 9 Dec morning list showed DMART, 7th on the full range)
    or_done = now >= or_end and not orb.empty and orb.index[-1] >= or_end - timedelta(minutes=5)
    or_hi = float(orb["high"].max()) if not orb.empty else float("nan")
    or_lo = float(orb["low"].min()) if not orb.empty else float("nan")
    after = today[today.index >= or_end]
    broke_up = bool((after["high"] > or_hi).any()) if or_done else False
    broke_dn = bool((after["low"] < or_lo).any()) if or_done else False
    hi_l, lo_l = (after["high"].tolist(), after["low"].tolist()) if or_done else ([], [])
    fu = next((k for k, h in enumerate(hi_l) if h > or_hi), None)
    fd = next((k for k, l in enumerate(lo_l) if l < or_lo), None)
    gap = 100 * (open_ / prev_close - 1)
    or_open = float(orb["open"].iloc[0]) if not orb.empty else float("nan")
    or_close = float(orb["close"].iloc[-1]) if not orb.empty else float("nan")
    or_color = range_color(or_open, or_close) if or_done else None
    orb_side = "LONG" if fu is not None and (fd is None or fu <= fd) else "SHORT" if fd is not None else ("LONG" if gap >= 0 else "SHORT")
    return {**ema_state(closed, daily, day, now, cfg.ema_tf), "orb_side": orb_side,
        "symbol": sym, "price": last, "chg_pct": 100 * (last / prev_close - 1), "gap_pct": 100 * (open_ / prev_close - 1),
        "rvol": rvol, "atr_pct": atr_p, "atr_rs": atr_rs, "or_low": or_lo, "or_high": or_hi, "or_done": or_done,
        "or_open": or_open, "or_close": or_close, "or_color": or_color, "broke": fu is not None or fd is not None,
        "broke_up": broke_up, "broke_dn": broke_dn, "day_high": float(today["high"].max()), "day_low": float(today["low"].min()),
        "as_of": today.index[-1] + bar,
        "rng": f"{cfg.range_to} range" if anchor else "OR",
        "_hi": hi_l, "_lo": lo_l, "_t": [t.strftime("%H:%M") for t in after.index] if or_done else [],
        "_c": after["close"].tolist() if or_done else [],
        "_rv": rv_curve,
    }


def _rvol_curve(closed: pd.DataFrame, dates: np.ndarray, prev_days: list, upto: pd.DataFrame, day: date,
                cfg: ScanConfig) -> list[tuple[str, float]]:
    """RVOL at each 5-minute close from the opening range's end: [("09:30", 3.1), ("09:35", 3.4), …], the same measure as
    analyse()'s RVOL at that moment (today's volume to that candle vs the 20-day mean to the same time). plan() reads
    the first close at which it reached the scan's RVOL bar: when the stock joined the list (user, 11 Dec 2026)."""
    past = closed[np.isin(dates, prev_days)]
    if past.empty or upto.empty:
        return []
    by = past["volume"].groupby([np.asarray(past.index.date), np.asarray(past.index.time)]).sum().unstack(fill_value=0.0)
    base = by.reindex(prev_days, fill_value=0.0).cumsum(axis=1).mean(axis=0)     # mean volume to each candle time
    times, vals = list(base.index), base.to_numpy(float)
    or_end = datetime.combine(day, OPEN, IST) + timedelta(minutes=cfg.or_minutes)
    out = []
    for ts, cum in upto["volume"].cumsum().items():
        end = ts + timedelta(minutes=5)
        if end < or_end:
            continue
        k = bisect.bisect_right(times, ts.time()) - 1                  # the last past candle at or before this one
        b = vals[k] if k >= 0 else 0.0
        if b > 0:
            out.append((end.strftime("%H:%M"), round(float(cum) / b, 2)))
    return out


RANGE_COLORS = ("off", "match")


def range_color(o: float, c: float) -> str | None:
    """'red' (the range closed below its open), 'green' (above) or 'flat'; None if unknown."""
    if o != o or c != c:
        return None
    return "red" if c < o else "green" if c > o else "flat"


def color_side(color: str | None) -> str | None:
    return {"red": "SHORT", "green": "LONG"}.get(color or "")


def color_ok(r: dict, cfg: ScanConfig) -> bool:
    """With ``range_color='match'``: a flat range, or a first break against the range's colour, is skipped.
    Before the range is done, or before any break, the stock stays in (its plan shows only the colour's side)."""
    if cfg.range_color != "match" or not r.get("or_done"):
        return True
    side = color_side(r.get("or_color"))
    if side is None:
        return False
    return not r.get("broke") or r.get("orb_side") == side


# analyse() costs ~70 ms a stock (pandas time-zone work): ~15 s for the F&O list. Its result depends only on the candles,
# the moment (to the last finished 5-minute candle) and four settings, not on the filters (RVOL, ATR, gap, price, side,
# EMA filter, range colour, states, top N) — so a filter change re-uses it and returns in about a second.
_ANALYSED: dict[object, tuple] = {}        # sym (or (sym, rvol_window)) → (key, analysis)


def analyse_cached(sym: str, intra: pd.DataFrame, daily: pd.DataFrame | None, day: date, now: datetime,
                   cfg: ScanConfig) -> dict | None:
    mark = pd.Timestamp(now).floor("5min")
    key = (cfg.rvol_window, len(intra), intra.index[-1] if len(intra) else None,
           None if daily is None or daily.empty else daily.index[-1],
           day, mark, cfg.or_minutes, cfg.range_to, cfg.ema_tf, cfg.lookback)
    slot = sym if cfg.rvol_window == "now" else (sym, cfg.rvol_window)   # one entry per window: the books scan both
    hit = _ANALYSED.get(slot)
    if hit is not None and hit[0] == key:
        return None if hit[1] is None else dict(hit[1])      # a copy: scan() adds fields to it
    r = analyse(sym, intra, daily, day, now, cfg)
    _ANALYSED[slot] = (key, r)
    return None if r is None else dict(r)


def why_not(r: dict, cfg: ScanConfig) -> str:
    """Which filters a stock failed, in words ('' = passed)."""
    out = []
    if r.get("banned"):
        out.append("in F&O ban")
    if r["price"] < cfg.min_price:
        out.append(f"price below ₹{cfg.min_price:g}")
    if not r["rvol"] >= cfg.min_rvol:
        out.append(f"RVOL {r['rvol']:.1f} < {cfg.min_rvol:g}")
    if r["atr_pct"] < cfg.atr_min:
        out.append(f"ATR {r['atr_pct']:.1f}% too quiet")
    elif r["atr_pct"] > cfg.atr_max:
        out.append(f"ATR {r['atr_pct']:.1f}% too wild")
    if abs(r["gap_pct"]) < cfg.min_gap:
        out.append(f"gap {r['gap_pct']:+.1f}% too small")
    if not ema_ok(r, cfg):
        st = r.get("ema_state") if isinstance(r.get("ema_state"), str) else "no data"
        if cfg.ema_filter == "match":
            out.append(f"EMA {cfg.ema_tf} {st}, trade side {r.get('orb_side')}")
        elif cfg.ema_filter in ("bull", "bear") and st != cfg.ema_filter:
            out.append(f"EMA {cfg.ema_tf} {st}, need {cfg.ema_filter}")
        else:
            age = r.get("ema_cross_age")
            out.append(f"EMA cross {'none' if age is None or age != age else f'{int(age)} candles ago'} (max {cfg.ema_fresh})")
    if not color_ok(r, cfg):
        col = r.get("or_color")
        out.append("range closed flat, no colour" if color_side(col) is None
                   else f"{col} range but broke {'up' if r.get('orb_side') == 'LONG' else 'down'} first")
    return "; ".join(out)


def ema_ok(r: dict, cfg: ScanConfig) -> bool:
    if cfg.ema_filter == "off":
        return True
    st = r.get("ema_state")
    if cfg.ema_filter == "match":
        ok = st == ("bull" if r.get("orb_side") == "LONG" else "bear")
    else:
        ok = st == cfg.ema_filter
    if ok and cfg.ema_fresh > 0:
        age = r.get("ema_cross_age")
        ok = age is not None and age == age and age <= cfg.ema_fresh
    return ok


def _replay(side: str, entry: float, stop: float, target: float, hi: list, lo: list, with_index: bool = False):
    """Walk today's candles after the opening range: 'waiting' | 'open' | 'stopped' | 'target'
    (with ``with_index``: also the index of the candle that closed the trade, else None).
    Within one candle the stop is assumed to come first (the cautious reading)."""
    triggered = False
    for k, (h, l) in enumerate(zip(hi, lo)):
        if not triggered:
            if (h >= entry) if side == "LONG" else (l <= entry):
                triggered = True
            else:
                continue
        if (l <= stop) if side == "LONG" else (h >= stop):
            return ("stopped", k) if with_index else "stopped"
        if (h >= target) if side == "LONG" else (l <= target):
            return ("target", k) if with_index else "target"
    out = "open" if triggered else "waiting"
    return (out, None) if with_index else out


def plan(r: dict, cfg: ScanConfig, lot: int | None = None) -> dict:
    """ORB plan for the side that matters now (the side broken first, else the gap's direction),
    with today's outcome so far: waiting, in progress, target hit, stopped out or a failed breakout."""
    hi, lo = r.get("_hi", []), r.get("_lo", [])
    first_up = next((k for k, h in enumerate(hi) if h > r["or_high"]), None)
    first_dn = next((k for k, l in enumerate(lo) if l < r["or_low"]), None)
    # when the stock joined the list (its RVOL first at the scan's bar, at a 5-minute close) and when it broke out
    # (the candle that first crossed the range): the card shows both (user, 11 Dec 2026)
    listed_at = next((t for t, v in r.get("_rv") or [] if v >= cfg.min_rvol), None)
    if first_up is not None and (first_dn is None or first_up <= first_dn):
        side = "LONG"
    elif first_dn is not None:
        side = "SHORT"
    else:
        side = "LONG" if r["gap_pct"] >= 0 else "SHORT"
    only = color_side(r.get("or_color")) if cfg.range_color == "match" else None
    if only and first_up is None and first_dn is None:
        side = only                                          # nothing broken yet: the colour's side is the only trade
    tick = 0.05
    if side == "LONG":
        entry = r["or_high"] + tick
        stop = max(r["or_low"], entry - cfg.stop_atr * r["atr_rs"])
        risk = entry - stop
        target = entry + cfg.target_r * risk
    else:
        entry = r["or_low"] - tick
        stop = min(r["or_high"], entry + cfg.stop_atr * r["atr_rs"])
        risk = stop - entry
        target = entry - cfg.target_r * risk
    sign = 1 if side == "LONG" else -1
    narrow = risk <= 0.1 * (r.get("atr_rs") or 0)           # range < 0.1 ATR: bad data or hardly traded, no real stop
    rng = r.get("rng", "OR")
    if not r["or_done"]:
        status = (f"opening range forming (first {cfg.or_minutes} min)" if rng == "OR"
                  else f"range to {cfg.range_to} forming (check time not reached yet)")
    elif narrow:
        status = f"{'opening range' if rng == 'OR' else rng} too narrow (under 0.1 ATR: bad data or hardly traded), no real stop: skip"
    else:
        outcome, kk = _replay(side, entry, stop, target, hi, lo, with_index=True) if risk > 0 else ("waiting", None)
        times = r.get("_t") or []
        closed_at = times[kk] if kk is not None and kk < len(times) else None
        at = f" at {closed_at}" if closed_at else ""
        word = f"above {rng} high" if side == "LONG" else f"below {rng} low"
        moved = sign * (r["price"] - entry) / risk if risk > 0 else 0.0
        back_inside = r["or_low"] <= r["price"] <= r["or_high"]
        ended = pd.Timestamp(r["as_of"]).time() >= time(15, 15) if r.get("as_of") is not None else False
        if outcome == "waiting":
            if ended:
                status = f"no break of the {rng}: day over"
            elif only:
                other = "above" if only == "SHORT" else "below"
                status = (f"inside the {rng}, {r.get('or_color')} range, waiting for a break: only a {'short below' if only == 'SHORT' else 'buy above'} "
                          f"₹{entry:,.2f} (stop ₹{stop:,.2f}, target ₹{target:,.2f}); if it breaks {other} first, skip the day")
            else:                                                     # nothing broken yet: give both sides
                le, se = r["or_high"] + tick, r["or_low"] - tick
                ls, ss = max(r["or_low"], le - cfg.stop_atr * r["atr_rs"]), min(r["or_high"], se + cfg.stop_atr * r["atr_rs"])
                status = (f"inside the {rng}, waiting for a break: buy above ₹{le:,.2f} (stop ₹{ls:,.2f}, target ₹{le + cfg.target_r * (le - ls):,.2f}) "
                          f"or short below ₹{se:,.2f} (stop ₹{ss:,.2f}, target ₹{se - cfg.target_r * (ss - se):,.2f}), whichever breaks first")
        elif outcome == "open" and ended:
            cl = dict(zip(times, r.get("_c") or []))
            px15 = cl.get("15:10", r["price"])                       # the 15:10 candle closes at 15:15
            status = f"broke {word} · squared off at 15:14 ({sign * (px15 - entry) / risk:+.1f}R): trade over"
        elif outcome == "target":
            status = f"broke {word} · target hit{at} (+{cfg.target_r:g}R): trade over, don't re-enter"
        elif outcome == "stopped":
            status = f"broke {word}, then stopped out{at} (−1R): trade over"
        elif back_inside:
            status = f"broke {word} but fell back inside the range: failed breakout, skip"
        elif moved > 1:
            status = f"broke {word} · already {moved:.1f}R past entry: too late, don't chase"
        else:
            status = f"broke {word} · in progress, now {moved:+.1f}R from entry"
    k_break = first_up if side == "LONG" else first_dn
    t_all = r.get("_t") or []
    break_at = t_all[k_break] if k_break is not None and k_break < len(t_all) else None
    # broke out before it was listed (user, 11 Dec 2026): with RVOL "so far" a stock can join the list only after its
    # breakout made the volume (TMPV: broke out 09:40, listed 11:15). Nobody could have taken that trade from this
    # list, so it shows as too late, not as the hit target / stop it would have been from the breakout.
    if (r["or_done"] and not narrow and rng == "OR" and break_at and listed_at and listed_at > break_at
            and "too narrow" not in status):
        word = f"above {rng} high" if side == "LONG" else f"below {rng} low"
        status = (f"broke {word} at {break_at}, before it was listed at {listed_at} (RVOL reached {cfg.min_rvol:g} only "
                  f"then): not a trade from this list, don't chase")
    qty = 0
    if risk > 0 and not math.isnan(risk):
        qty = int(cfg.capital * cfg.risk_pct / 100 / risk)
        qty = min(qty, int(cfg.capital * cfg.max_leverage / entry))
    return {"side": side, "status": status, "state": plan_state(status), "entry": round(entry, 2), "stop": round(stop, 2), "target": round(target, 2),
            "risk_per_share": round(risk, 2), "qty": max(qty, 0), "lot": lot or 0,
            "max_loss": round(qty * risk, 0) if qty else 0.0, "listed_at": listed_at, "break_at": break_at,
            "break_rvol": dict(r.get("_rv") or []).get(break_at) if break_at else None,   # RVOL known as it broke out
            "rv": [list(x) for x in r.get("_rv") or []]}         # RVOL at each 5-minute close: the page's own RVOL bar


def scan(cfg: ScanConfig, at: datetime | None = None, data: tuple | None = None) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """Returns (passed, all_rows, info). ``at`` replays a past moment (needs it within Yahoo's ~60 days)."""
    syms = universe(cfg.universe)
    lots = fno_lots() if cfg.universe == "fno" else {}
    banned = ban_list()
    if data is None:
        intra, daily = fetch_intraday(syms, cfg.lookback, source=cfg.source), fetch_daily(syms)
    else:
        intra, daily = data
    now = at or datetime.now(IST)
    day = now.date()
    if at is None:                                  # live: use the latest session that has candles
        days = sorted({d for df in intra.values() for d in df.index.date if d <= day})
        day = days[-1] if days else day
        if day < now.date():
            now = datetime.combine(day, time(15, 30), IST)
    intra = align_splits(intra, daily, day)
    rows = []
    for s in syms:
        if s in intra:
            r = analyse_cached(s, intra[s], daily.get(s), day, now, cfg)
            if r:
                r["banned"] = s in banned
                rows.append(r)
    all_rows = pd.DataFrame(rows)
    if all_rows.empty:
        return all_rows, all_rows, {"day": day, "now": now, "universe": len(syms), "with_data": 0, "banned": banned}
    ok = ((all_rows.price >= cfg.min_price) & (all_rows.rvol >= cfg.min_rvol) & all_rows.atr_pct.between(cfg.atr_min, cfg.atr_max)
          & (all_rows.gap_pct.abs() >= cfg.min_gap) & ~all_rows.banned
          & np.array([ema_ok(r, cfg) and color_ok(r, cfg) for r in all_rows.to_dict("records")], dtype=bool))
    all_rows["passed"] = ok
    all_rows["why"] = [why_not(r, cfg) for r in all_rows.to_dict("records")]
    passed = all_rows[ok].sort_values("rvol", ascending=False).reset_index(drop=True)
    plans = [plan(r, cfg, lots.get(r["symbol"])) for r in passed.to_dict("records")]
    if plans:                                        # plan every stock that passes, so status filters come before Top N
        passed = pd.concat([passed, pd.DataFrame(plans)], axis=1)
    has_state = "state" in passed.columns
    state_counts = passed["state"].value_counts().to_dict() if has_state else {}
    keep = [s for s in cfg.states.split(",") if s in STATES]
    if keep and has_state:
        passed = passed[passed["state"].isin(keep)]
    side_col = "side" if plans else "orb_side"
    n_long, n_short = int((passed[side_col] == "LONG").sum()), int((passed[side_col] == "SHORT").sum())
    cut = (lambda x: x.head(cfg.top)) if cfg.top > 0 else (lambda x: x)
    if cfg.sides == "split":                         # top N longs, then top N shorts (each by RVOL)
        passed = pd.concat([cut(passed[passed[side_col] == "LONG"]), cut(passed[passed[side_col] == "SHORT"])])
    elif cfg.sides in ("long", "short"):
        passed = cut(passed[passed[side_col] == cfg.sides.upper()])
    else:
        passed = cut(passed)
    passed = passed.reset_index(drop=True)
    passed = passed.drop(columns=[c for c in passed.columns if c.startswith("_")])
    all_rows = all_rows.drop(columns=[c for c in all_rows.columns if c.startswith("_")])
    info = {"day": day, "now": now, "universe": len(syms), "with_data": len(all_rows), "passed": int(ok.sum()),
            "banned": sorted(banned), "passed_long": n_long, "passed_short": n_short,
            "states": {k: int(v) for k, v in state_counts.items()}, "states_kept": keep}
    return passed, all_rows, info


def format_scan(passed: pd.DataFrame, info: dict, cfg: ScanConfig) -> str:
    lines = [f"\nStocks in play — {info['day']} as of {info['now']:%H:%M} IST  |  universe {cfg.universe}: "
             f"{info['with_data']}/{info['universe']} with data, {info.get('passed', 0)} pass the filters"
             f"  (RVOL ≥ {cfg.min_rvol:g}, ATR {cfg.atr_min:g}–{cfg.atr_max:g}%, price ≥ ₹{cfg.min_price:g}"
             + (f", |gap| ≥ {cfg.min_gap:g}%" if cfg.min_gap else "")
             + (f", EMA 9/21+RSI {cfg.ema_tf} = {cfg.ema_filter}" + (f" (cross ≤ {cfg.ema_fresh} candles)" if cfg.ema_fresh else "")
                if cfg.ema_filter != "off" else "") + ", not in F&O ban)"]
    if info.get("banned"):
        lines.append(f"F&O ban today (skipped): {', '.join(info['banned'])}")
    if passed.empty:
        lines.append("\nNothing in play right now. Skipping the day is a valid trade.")
        return "\n".join(lines)
    hdr = f"\n{'#':>2} {'Symbol':<12}{'Price':>10}{'Chg%':>7}{'Gap%':>7}{'RVOL':>6}{'ATR%':>6}   {'Opening range':<19}  Status"
    lines += [hdr, "-" * len(hdr)]
    for k, r in enumerate(passed.to_dict("records"), 1):
        orr = f"{r['or_low']:,.1f} – {r['or_high']:,.1f}" if not math.isnan(r["or_high"]) else "forming"
        lines.append(f"{k:>2} {r['symbol']:<12}{r['price']:>10,.2f}{r['chg_pct']:>+7.2f}{r['gap_pct']:>+7.2f}"
                     f"{r['rvol']:>6.1f}{r['atr_pct']:>6.1f}   {orr:<19}  {r['status']}")
        if isinstance(r.get("ema_state"), str):
            age = r.get("ema_cross_age")
            cross = f", EMA cross {r['ema_cross']} {int(age)} candles ago" if age == age and age is not None else ""
            lines.append(f"{'':>15}EMA 9/21 + RSI ({cfg.ema_tf}): {r['ema_state']} · EMA9 {r['ema9']:,.1f} vs EMA21 "
                         f"{r['ema21']:,.1f}, RSI {r['ema_rsi']:.0f}{cross}")
        lot = f", lot {r['lot']}" if r.get("lot") else ""
        lines.append(f"{'':>15}{r['side']}: entry {r['entry']:,.2f}  stop {r['stop']:,.2f}  target {r['target']:,.2f}"
                     f"  → qty {r['qty']} (risk ₹{r['max_loss']:,.0f}{lot})")
    lines.append(f"\nPlan rules: enter only on a break of the opening range, stop = other side of the range (max "
                 f"{cfg.stop_atr:g}×ATR), target {cfg.target_r:g}R, square off everything at 15:14. Sized to risk "
                 f"{cfg.risk_pct:g}% of ₹{cfg.capital:,.0f}. Paper only — no orders are placed.")
    return "\n".join(lines)


def save_scan(passed: pd.DataFrame, all_rows: pd.DataFrame, info: dict, out_dir: str | Path = "runs/scans") -> Path:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    stamp = f"{info['day']:%Y%m%d}-{info['now']:%H%M}"
    if not all_rows.empty:
        all_rows.sort_values("rvol", ascending=False).to_csv(out / f"scan-{stamp}-all.csv", index=False)
    path = out / f"scan-{stamp}.csv"
    passed.to_csv(path, index=False)
    return path


def config_dict(cfg: ScanConfig) -> dict:
    return asdict(cfg)
