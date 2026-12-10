"""Groww Trade API: login + historical candles (index, futures, options incl. past expiries).

Needs `uv sync --extra groww` and, in .env, GROWW_TOTP_API_KEY + GROWW_TOTP_SECRET (TOTP, no daily approval)
and/or GROWW_API_KEY + GROWW_API_SECRET (approved on Groww Cloud each day); TOTP is tried first.
"""
from __future__ import annotations

import os
import re

import pandas as pd

from ..secrets import load_env, require
from .sources import normalize_ohlcv

INDEX_SYMBOL = "NSE-NIFTY"


def _token_file():
    """GROWW_TOKEN_FILE (set on the droplet only): one login a day shared by the programs on this machine (the order
    service and the publisher), since a new login can invalidate the other's token. Unset: each program logs in."""
    from pathlib import Path
    p = os.environ.get("GROWW_TOKEN_FILE", "").strip()
    return Path(p) if p else None


def _saved_token() -> str | None:
    import json
    from datetime import datetime
    from ..config import IST
    path = _token_file()
    try:
        d = json.loads(path.read_text()) if path and path.exists() else {}
    except (OSError, ValueError):
        return None
    return d.get("token") if d.get("day") == datetime.now(IST).date().isoformat() else None


def _save_token(token: str) -> None:
    import json
    from datetime import datetime
    from ..config import IST
    path = _token_file()
    if not path:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)        # readable by the service's user only
    with os.fdopen(fd, "w") as f:
        json.dump({"day": datetime.now(IST).date().isoformat(), "token": token}, f)
    os.replace(tmp, path)


def _api(token: str):
    from growwapi import GrowwAPI
    g = GrowwAPI(token)
    try:
        g._flowy_token = token                    # which token this client holds (connect(reject=...))
    except AttributeError:
        pass
    return g


def connect(reject: str | None = None):
    """A logged-in Groww client. With GROWW_TOKEN_FILE, today's token saved by another program here is used first;
    reject = a token Groww just refused (never reused: log in again and save the new one)."""
    from growwapi import GrowwAPI

    load_env()
    saved = _saved_token()
    if saved and saved != reject:
        return _api(saved)
    key = require("GROWW_API_KEY")["GROWW_API_KEY"]
    totp_secret = os.environ.get("GROWW_TOTP_SECRET", "").replace(" ", "").upper()
    if totp_secret and not re.fullmatch(r"[A-Z2-7]+=*", totp_secret):
        print("! GROWW_TOTP_SECRET in .env is not a TOTP secret (it should be the short A–Z/2–7 code shown "
              "with the QR on Groww Cloud, not the API key). Ignoring it.")
        totp_secret = ""
    secret = os.environ.get("GROWW_API_SECRET", "")
    token, why = None, ""
    if totp_secret:                         # TOTP: its own API key (GROWW_TOTP_API_KEY), no daily approval
        import pyotp
        try:
            token = GrowwAPI.get_access_token(api_key=os.environ.get("GROWW_TOTP_API_KEY") or key,
                                              totp=pyotp.TOTP(totp_secret).now())
        except Exception as exc:            # noqa: BLE001
            why = f"{type(exc).__name__}: {exc}"
            if not secret:
                raise
            print(f"! Groww TOTP login failed ({why}); using the API key + secret instead (needs today's approval).")
    if token is None and secret:
        token = GrowwAPI.get_access_token(api_key=key, secret=secret)
    if token is None:
        raise SystemExit("Add GROWW_TOTP_SECRET (recommended) or GROWW_API_SECRET to .env")
    _save_token(token)
    return _api(token)


def candles(groww, groww_symbol: str, start: str, end: str, segment: str | None = None,
            interval: str | None = None) -> pd.DataFrame:
    """start/end: 'YYYY-MM-DD HH:MM:SS' (IST). Max 30 days per call for 5-minute candles."""
    seg = segment or (groww.SEGMENT_CASH if groww_symbol == INDEX_SYMBOL else groww.SEGMENT_FNO)
    resp = groww.get_historical_candles(groww.EXCHANGE_NSE, seg, groww_symbol, start, end,
                                        interval or groww.CANDLE_INTERVAL_MIN_5)
    rows = resp.get("candles", []) if isinstance(resp, dict) else resp
    if not rows:
        return pd.DataFrame(columns=["open", "high", "low", "close", "volume"])
    df = pd.DataFrame([r[:6] for r in rows], columns=["ts", "open", "high", "low", "close", "volume"])
    ts = df.pop("ts")
    idx = pd.to_datetime(ts, unit="s", utc=True) if pd.api.types.is_numeric_dtype(ts) else pd.to_datetime(ts)
    df.index = idx
    return normalize_ohlcv(df)


# --------------------------------------------------------------------------- history download + cache
import json
import time as _time
from datetime import date, timedelta
from pathlib import Path

CACHE = Path("data/groww")
_MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def is_auth_error(exc: Exception) -> bool:
    s = str(exc).lower()
    return "authentication failed" in s or "token has either expired" in s or "invalid token" in s or "unauthori" in s


def _call(fn, *args, tries: int = 8, **kw):
    """Groww call with polite pacing and retry/backoff on transient errors (longer waits when rate-limited)."""
    for i in range(tries):
        try:
            _time.sleep(0.12)
            return fn(*args, **kw)
        except Exception as exc:  # rate limit / network
            if i == tries - 1 or "forbidden" in str(exc).lower() or is_auth_error(exc):
                raise                                   # a dead token never recovers by waiting: let the caller log in again
            limited = "ratelimit" in type(exc).__name__.lower() or "rate limit" in str(exc).lower()
            _time.sleep(min(60, 5 * 2 ** i) if limited else 1.5 * (i + 1))


def fetch_index_history(g, start: date, end: date, cache: Path = CACHE / "nifty_5m.csv") -> pd.DataFrame:
    """NIFTY 5-minute candles start→end, cached; only missing ranges are downloaded."""
    have = pd.read_csv(cache, index_col=0, parse_dates=True) if cache.exists() else None
    if have is not None and not have.empty:
        have = normalize_ohlcv(have)
    parts = [have] if have is not None else []
    chunk = timedelta(days=28)
    d = start
    while d <= end:
        e = min(d + chunk, end)
        covered = have is not None and not have.empty and have.index[0].date() <= d and have.index[-1].date() >= e
        if not covered:
            df = candles(g, INDEX_SYMBOL, f"{d} 09:15:00", f"{e} 15:30:00")
            if not df.empty:
                parts.append(df)
            print(f"  NIFTY {d} → {e}: {len(df)} candles")
        d = e + timedelta(days=1)
    out = normalize_ohlcv(pd.concat(parts)) if parts else pd.DataFrame()
    cache.parent.mkdir(parents=True, exist_ok=True)
    out.to_csv(cache)
    return out[(out.index.date >= start) & (out.index.date <= end)]


def load_groww_history(start: date, end: date) -> tuple[pd.DataFrame, list[date]]:
    """NIFTY 5-min candles + real expiry calendar, from cache when possible (logs in only if needed)."""
    idx_cache, exp_cache = CACHE / "nifty_5m.csv", CACHE / "expiries.json"
    df = pd.read_csv(idx_cache, index_col=0, parse_dates=True) if idx_cache.exists() else pd.DataFrame()
    if not df.empty:
        df = normalize_ohlcv(df)
    years = range(start.year, end.year + 2)
    known = json.loads(exp_cache.read_text()) if exp_cache.exists() else {}
    stale = exp_cache.exists() and _time.time() - exp_cache.stat().st_mtime > 12 * 3600
    need_idx = df.empty or df.index[0].date() > start + timedelta(days=7) or df.index[-1].date() < end - timedelta(days=4)
    need_exp = any(str(y) not in known for y in years if y <= date.today().year) or stale
    if need_idx or need_exp:
        g = connect()
        if need_idx:
            df = fetch_index_history(g, start, end, idx_cache)
        expiries = fetch_expiries(g, years, exp_cache)
    else:
        expiries = sorted(date.fromisoformat(str(x)[:10]) for y in known.values() for x in y)
    return df[(df.index.date >= start) & (df.index.date <= end)], expiries


def fetch_expiries(g, years: range, cache: Path = CACHE / "expiries.json") -> list[date]:
    known = json.loads(cache.read_text()) if cache.exists() else {}
    this_year = date.today().year
    for y in years:
        if y > this_year + 1:
            continue
        if str(y) not in known or y >= this_year:          # current year can still gain expiries
            try:
                known[str(y)] = _call(g.get_expiries, g.EXCHANGE_NSE, "NIFTY", year=y).get("expiries", [])
            except Exception:
                known.setdefault(str(y), [])
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(known, indent=1))
    return sorted(date.fromisoformat(str(x)[:10]) for y in known.values() for x in y)


def groww_symbol(underlying: str, expiry: date, strike: int, opt_type: str) -> str:
    return f"NSE-{underlying}-{expiry.day:02d}{_MON[expiry.month - 1]}{expiry:%y}-{strike}-{opt_type}"


class GrowwOptionStore:
    """Real 5-minute candles of one option contract for one day, downloaded on first use and cached."""

    def __init__(self, cache_dir: Path = CACHE / "options"):
        self.dir = cache_dir
        self._g = None
        self._mem: dict[tuple[str, date], pd.DataFrame] = {}
        self.downloads = 0

    def _client(self):
        if self._g is None:
            self._g = connect()
        return self._g

    def day(self, symbol: str, day: date) -> pd.DataFrame:
        key = (symbol, day)
        if key in self._mem:
            return self._mem[key]
        path = self.dir / symbol / f"{day}.csv"
        if path.exists():
            df = pd.read_csv(path, index_col=0, parse_dates=True)
            df = normalize_ohlcv(df) if not df.empty else df
        else:
            g = self._client()
            df = _call(candles, g, symbol, f"{day} 09:15:00", f"{day} 15:30:00")
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(f".{os.getpid()}.tmp")       # atomic: safe with parallel backtests
            df.to_csv(tmp)
            tmp.replace(path)
            self.downloads += 1
        self._mem[key] = df
        return df
