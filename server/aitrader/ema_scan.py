"""Fast EMA 9/21 + RSI scanner (EMA 5/15 until 15 Dec 2026): every F&O stock, re-scanned every 30 or 60 seconds, with a paper journal. Paper only.

Rules (buy; sell is the mirror, shown only when asked for):
    X  the 9 EMA crosses above the 21 EMA
    A  X + the RSI 14 crosses above its smoothed line (9-SMA, or RMA 14) + RSI above 50   (the scanner's default)
    B  A + the candle closes above both EMAs + volume above its 20-candle average (RSI above 55 until 15 Dec 2026)
The crosses may land up to ``window`` candles apart (1 = the same candle); the signal is the first candle on which all
conditions hold. Filters: ``market`` = NIFTY's EMA 9 above its EMA 21 on the same candle (below, for a sell);
``min_risk`` = the swing stop at least this % from the entry.
15-minute candles are intraday (1:2 target, square-off 15:15; 5-minute dropped 15 Dec 2026). 1-hour candles are the swing mode: held
overnight, exit on the EMA cross back or the stop. Backtest 2020–26 (runs/emarsi_filters_1h.py, emarsi_swing.py):
only the 1-hour buys with both filters made money after costs, in every year.

Speed: a full Groww candle download takes ~1.5 minutes, too slow for a 30-second scan. So the candles held by the
server (refreshed in the background every 10 minutes) are topped up with Groww's last traded prices, fetched for all
stocks in one second: the latest price is the close of the candle now forming, exactly as a live chart draws it.
A signal on the forming candle can still disappear before the candle closes ("forming"); one on a closed candle stays
("confirmed").

Paper journal: a background thread follows fixed setups (JOURNAL) every minute in market hours, records each
confirmed signal, enters at the next candle's open and exits by the backtest's rules, in runs/paper/emascan_journal.json.
"""
from __future__ import annotations

import json
import logging
import threading
import time as _time
from dataclasses import asdict, dataclass
from datetime import time, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

log = logging.getLogger(__name__)
IST_OPEN, IST_CLOSE = time(9, 15), time(15, 30)
JOURNAL_FILE = Path("runs/paper/emascan_journal.json")


@dataclass(frozen=True)
class Setup:
    tf: int = 5                      # 5, 15 (intraday) or 60 (swing, held overnight)
    side: str = "long"               # long, short or both
    ma: str = "sma9"                 # the RSI's smoothed line: sma9 or rma14
    window: int = 3
    max_age: int = 3                 # keep a signal listed this many candles after it
    rule: str = "A"                  # X, A or B
    market: bool = False
    min_risk: float = 0.0

    @property
    def swing(self) -> bool:
        return self.tf >= 60

    @property
    def rr(self) -> float:
        return 0.0 if self.swing else 2.0


JOURNAL = {
    "swing_X": ("1h swing · X EMA cross · NIFTY up · stop ≥ 1.5%", Setup(tf=60, rule="X", market=True, min_risk=1.5)),
    "swing_A": ("1h swing · EMA + RSI cross · NIFTY up · stop ≥ 1.5%", Setup(tf=60, rule="A", market=True, min_risk=1.5)),
    "swing_B": ("1h swing · EMA + RSI > 50 + volume · NIFTY up · stop ≥ 1.5%", Setup(tf=60, rule="B", market=True, min_risk=1.5)),
    "intra15_A": ("15m intraday · EMA + RSI cross · no filter", Setup(tf=15, rule="A")),
}


# --------------------------------------------------------------------------- indicators
FAST, SLOW = 9, 21       # EMA lengths (user, 15 Dec 2026; were 5 / 15). The backtests in runs/emarsi_*.py used 5 / 15


def indicators(c: pd.Series, ma: str = "sma9", fast: int = FAST, slow: int = SLOW, n: int = 14) -> dict:
    """EMA fast / slow, Wilder RSI and its smoothed line on a close series."""
    f = c.ewm(span=fast, adjust=False).mean().to_numpy()
    s = c.ewm(span=slow, adjust=False).mean().to_numpy()
    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False, min_periods=n).mean()
    with np.errstate(divide="ignore", invalid="ignore"):
        r = (100 - 100 / (1 + up / dn)).where(dn > 0, 100.0).to_numpy()
    rs = pd.Series(r)
    m = (rs.rolling(9).mean() if ma == "sma9" else rs.ewm(alpha=1 / 14, adjust=False, min_periods=14).mean()).to_numpy()
    f[:slow], s[:slow] = np.nan, np.nan
    return {"fast": f, "slow": s, "rsi": r, "ma": m}


def _cross(a, b):
    with np.errstate(invalid="ignore"):
        pa, pb = np.r_[np.nan, a[:-1]], np.r_[np.nan, b[:-1]]
        return (a > b) & (pa <= pb), (a < b) & (pa >= pb)


def _recent(x: np.ndarray, w: int) -> np.ndarray:
    return x if w <= 1 else pd.Series(x.astype(np.int8)).rolling(w, min_periods=1).max().to_numpy() > 0


def signal(L: dict, side: str = "long", window: int = 3, level: float = 50.0, rule: str = "A",
           close: np.ndarray | None = None, vol_ok: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray]:
    """(conditions hold, signal = first candle they hold) for one side and rule."""
    f, s, r, m = L["fast"], L["slow"], L["rsi"], L["ma"]
    eu, ed = _cross(f, s)
    ru, rd = _cross(r, m)
    long = side == "long"
    lvl = level                                     # B used 55 until 15 Dec 2026 (user: 50)
    with np.errstate(invalid="ignore"):
        trend = (f > s) if long else (f < s)
        cond = _recent(eu if long else ed, window) & trend
        if rule in ("A", "B"):
            cond &= _recent(ru if long else rd, window) & ((r > m) if long else (r < m)) & ((r > lvl) if long else (r < 100 - lvl))
        if rule == "B":
            if close is not None:
                cond &= (close > np.maximum(f, s)) if long else (close < np.minimum(f, s))
            if vol_ok is not None:
                cond &= vol_ok
    return cond, cond & ~np.r_[False, cond[:-1]]


def daily_uptrend(daily: dict | None, n: int = 50, today=None) -> dict[str, bool]:
    """Each stock's daily trend for the page's "stock in an uptrend" filter (user, 16 Dec 2026): the last close before
    today above its n-day EMA (True), below (False). Backtest (runs/emarsi_filters_1h.py, EMA 5/15): on the 1-hour buys
    this filter was worse in 2025–26 (−0.06 % a trade vs +0.05 % without); NIFTY's trend (the market filter) helped."""
    from .config import IST
    today = today or pd.Timestamp.now(tz=IST).date()
    out: dict[str, bool] = {}
    for s, d in (daily or {}).items():
        try:
            c = d["close"].astype(float)
            c = c[np.asarray(pd.to_datetime(c.index).date) < today].dropna()
            if len(c) < n:
                continue
            out[s] = bool(c.iloc[-1] > c.ewm(span=n, adjust=False).mean().iloc[-1])
        except Exception:                                              # noqa: BLE001
            continue
    return out


def ema_trend(c: pd.Series) -> np.ndarray:
    return np.sign(c.ewm(span=FAST, adjust=False).mean() - c.ewm(span=SLOW, adjust=False).mean()).to_numpy()


def to_tf(b: pd.DataFrame, tf: int) -> pd.DataFrame:
    if tf == 5:
        return b
    kw = {"offset": pd.Timedelta(minutes=15)} if tf == 60 else {}
    r = b.resample(f"{tf}min", **kw)
    out = pd.DataFrame({"open": r.open.first(), "high": r.high.max(), "low": r.low.min(), "close": r.close.last(),
                        "volume": r.volume.sum(min_count=1)})                 # no volume (live-price candles) stays unknown
    return out[out.close.notna()]


def candle_end(ts: pd.Timestamp, tf: int) -> pd.Timestamp:
    return min(ts + timedelta(minutes=tf), ts.normalize() + timedelta(hours=15, minutes=30))


# --------------------------------------------------------------------------- the trade plan
STATUS_RANK = {"buy": 0, "wait": 1, "open": 2, "late": 3, "target": 4, "stopped": 5, "skip": 6}


def plan(b: pd.DataFrame, j: int, i: int, side: str, price: float, forming: bool, tf: int, swing: int = 5, rr: float = 2.0) -> dict:
    """Entry, stop-loss and target for a signal on candle ``j`` (the latest candle is ``i``), as in the backtest:
    enter at the open of the candle after the signal candle; stop at the swing low (short: high) of the last ``swing``
    candles up to the signal candle; target at ``rr`` × the risk (``rr`` 0 = no target: exit on the EMA cross back).
    Status: wait (signal still forming), buy (signal candle closed, next candle just opened), open (in the trade),
    late (already moved 1R or more: don't chase), target, stopped, skip (price already beyond the stop)."""
    s = -1 if side == "short" else 1
    lo, hi, op = b.low.to_numpy(float), b.high.to_numpy(float), b.open.to_numpy(float)
    k0 = max(0, j - swing + 1)
    stop = float(lo[k0:j + 1].min() if s > 0 else hi[k0:j + 1].max())
    nxt = candle_end(b.index[j], tf)
    verb = "Buy" if s > 0 else "Sell short"
    nxt_txt = f"{nxt:%H:%M}" if nxt.time() < IST_CLOSE else "next session's 09:15"
    exit_txt = (f"Exit at the 1:2 target or the stop, or at the next open after the EMA 5 crosses back; out by 15:15" if rr > 0 else
                f"Hold overnight. {'Sell' if s > 0 else 'Cover'} at the next open after a 1-hour close with EMA 5 "
                f"{'below' if s > 0 else 'above'} EMA 15, or at the stop. No fixed target")
    if j == i:                                            # no candle after the signal yet: the entry is the next open
        entry, entry_t = price, None
        when = (f"If the {b.index[j]:%H:%M} candle closes with the signal still on, {verb.lower()} at the {nxt_txt} open"
                if forming else f"{verb} at the next candle's open")
        status = "wait" if forming else "buy"
    else:
        entry, entry_t = float(op[j + 1]), b.index[j + 1]
        when = f"{verb} at the {entry_t:%d %b %H:%M} open (₹{entry:,.2f})" if tf >= 60 else f"{verb} at the {entry_t:%H:%M} open (₹{entry:,.2f})"
        status = "open"
    risk = s * (entry - stop)
    base = {"exit_rule": exit_txt, "entry": round(entry, 2), "stop": round(stop, 2)}
    if risk <= 0:
        return {**base, "status": "skip", "when": f"Price is already past the stop (₹{stop:,.2f}): skip", "entry_time": None,
                "target": None, "risk_pct": None, "target_pct": None, "pnl": None}
    target = entry + s * rr * risk if rr > 0 else None
    if j < i:
        after_lo, after_hi = lo[j + 1:i + 1], hi[j + 1:i + 1]
        hit_s = np.flatnonzero(after_lo <= stop if s > 0 else after_hi >= stop)
        hit_t = np.flatnonzero(after_hi >= target if s > 0 else after_lo <= target) if target is not None else np.array([], int)
        if len(hit_s) and (not len(hit_t) or hit_s[0] <= hit_t[0]):
            status = "stopped"
        elif len(hit_t):
            status = "target"
        elif s * (price - entry) >= risk:
            status = "late"
    return {**base, "status": status, "when": when, "entry_time": entry_t.strftime("%d %b %H:%M") if entry_t is not None else None,
            "target": round(target, 2) if target is not None else None, "risk_pct": round(100 * risk / entry, 2),
            "target_pct": round(100 * rr * risk / entry, 2) if target is not None else None,
            "pnl": round(100 * s * (price / entry - 1), 2) if j < i else None}


# --------------------------------------------------------------------------- the live scanner
class EmaScanner:
    """Holds the server's 5-minute candles plus last-traded-price snapshots, and scans on request."""

    def __init__(self, market, base_every: float = 600.0, ltp_every: float = 10.0):
        self.market, self.base_every, self.ltp_every = market, base_every, ltp_every
        self.lock = threading.Lock()
        self.base: tuple | None = None            # (syms, intra, t_data, source)
        self.base_t = 0.0
        self.loading = False
        self.started = 0.0
        self.error: str | None = None
        self.nifty: pd.DataFrame | None = None    # NIFTY 5-minute candles (Groww) for the market filter
        self.nifty_t = pd.Timestamp(0)
        self.nifty_err: str | None = None
        self.ticks: dict[str, dict] = {}          # sym → {5-min bucket start: [poll time, open, high, low, last]}
        self.ltp: dict[str, float] = {}
        self.ltp_t = 0.0
        self.ltp_err: str | None = None
        self._g = None
        self.hits: dict[tuple, dict] = {}         # (setup, sym, signal candle) → first seen
        self.hits_day = None
        self.stale: set[str] = set()
        self.journal = Journal(self)

    # ---- data
    def _client(self):
        if self._g is None:
            from .data.groww import connect
            self._g = connect()
        return self._g

    def _load_nifty(self) -> None:
        try:
            from .data.groww import INDEX_SYMBOL, candles
            g = self._client()
            now = pd.Timestamp.now(tz="Asia/Kolkata").tz_localize(None)
            d = candles(g, INDEX_SYMBOL, f"{now - timedelta(days=29):%Y-%m-%d} 09:15:00", f"{now:%Y-%m-%d %H:%M:%S}", segment=g.SEGMENT_CASH)
            if d.index.tz is not None:
                d = d.tz_convert("Asia/Kolkata").tz_localize(None)
            self.nifty, self.nifty_t, self.nifty_err = d, now, None
        except Exception as exc:
            self.nifty_err = f"{type(exc).__name__}: {exc}"
            log.warning("ema scan: NIFTY candles failed: %s", exc)

    def _load_base(self) -> None:
        try:
            from .scanner_server import market_open, resolve_source
            src = resolve_source("auto")
            syms, intra, daily, t_data = self.market.get("fno", 20, source=src, cached=not market_open())
            if src == "groww":
                self._load_nifty()
            d_up = daily_uptrend(daily)
            with self.lock:
                self.d_up = d_up
                self.base, self.base_t, self.error = (syms, intra, t_data, src), _time.time(), None
        except Exception as exc:
            log.exception("ema scan: candle load failed")
            with self.lock:
                self.error = f"{type(exc).__name__}: {exc}"
        finally:
            with self.lock:
                self.loading = False

    def _ensure_base(self) -> None:
        # the paper journal is no longer started (21 Dec 2026: the EMA page and its journal removed); the candles are
        # still loaded for the ORB page's trade chart (/api/emascan/chart)
        from .scanner_server import market_open
        with self.lock:
            stale = self.base is None or (market_open() and _time.time() - self.base_t > self.base_every)
            if not stale or self.loading:
                return
            self.loading, self.started = True, _time.time()
        threading.Thread(target=self._load_base, daemon=True).start()

    def _poll_ltp(self, syms: list[str], source: str) -> None:
        if source != "groww" or _time.time() - self.ltp_t < self.ltp_every:
            return
        self.ltp_t = _time.time()                                    # one poll at a time, even with parallel requests
        now = pd.Timestamp.now(tz="Asia/Kolkata").tz_localize(None)
        from . import live_prices
        shared = live_prices.get()                                   # the publisher's 20-second pulse, if it runs here
        if shared is not None:
            got = {s: shared[s] for s in list(syms) + ["NIFTY"] if s in shared}
            self.ltp_err = None
        else:
            try:
                g = self._client()
                got = {}
                allsyms = list(syms) + ["NIFTY"]
                for i in range(0, len(allsyms), 50):
                    r = g.get_ltp(tuple("NSE_" + s for s in allsyms[i:i + 50]), g.SEGMENT_CASH, timeout=10)
                    got.update({k[4:]: float(v) for k, v in (r or {}).items() if v})
                self.ltp_err = None
            except Exception as exc:
                self.ltp_err = f"{type(exc).__name__}: {exc}"
                self._g = None
                return
        self.ltp = got
        if now.weekday() >= 5 or not (IST_OPEN <= now.time() < IST_CLOSE):
            return
        b = now.floor("5min")
        with self.lock:
            for s, p in got.items():
                d = self.ticks.setdefault(s, {})
                x = d.get(b)
                d[b] = [now, p, p, p, p] if x is None else [now, x[1], max(x[2], p), min(x[3], p), p]
                if len(d) > 100:
                    for k in sorted(d)[:-100]:
                        d.pop(k)

    def bars(self, sym: str, df: pd.DataFrame, t_data: pd.Timestamp, sessions: int = 10) -> pd.DataFrame:
        """5-minute candles: the held ones (last ``sessions``) + newer last-traded prices per 5-minute bucket.
        A bucket built from polled prices has the polled open / high / low / last and no volume (it can miss a spike
        between polls); the candle being downloaded when the data was fetched is merged with the prices polled after."""
        cols = ["open", "high", "low", "close", "volume"]
        ck = (sym, sessions, id(df), len(df))
        hc = getattr(self, "_held", {})
        if ck not in hc:                                  # the downloaded candles, cleaned once per download
            d = df.reindex(columns=cols).astype(float)
            if d.index.tz is not None:
                d = d.tz_convert("Asia/Kolkata").tz_localize(None)
            d = d[~d.index.duplicated(keep="last")].sort_index()
            t = d.index.time
            d = d[(t >= IST_OPEN) & (t < IST_CLOSE)]
            days = d.index.normalize().unique()
            d = d[d.index >= days[-sessions]] if len(days) > sessions else d
            if len(hc) > 2000:
                hc = {}
            hc[ck] = d
            self._held = hc
        d = hc[ck]
        tk = self.ticks.get(sym)
        if tk:
            last = d.index[-1] if len(d) else None
            extra = {}
            for b, (ts, o, hi, lo, c) in list(tk.items()):
                if ts <= t_data or (last is not None and b < last):
                    continue
                v = np.nan
                if b == last:
                    r = d.loc[last]
                    o, hi, lo, v = r.open, max(hi, r.high), min(lo, r.low), r.volume
                extra[b] = (o, hi, lo, c, v)
            if extra:
                add = pd.DataFrame.from_dict(extra, orient="index", columns=cols)
                d = pd.concat([d[~d.index.isin(add.index)], add]).sort_index()
        return d

    def _ctx(self):
        """Shared state of one scan: base data, times, NIFTY trend per timeframe."""
        with self.lock:
            base = self.base
        if base is None:
            return None
        syms, intra, t_data, src = base
        self._poll_ltp(syms, src)
        t_data_ts = pd.Timestamp(t_data, unit="s", tz="UTC").tz_convert("Asia/Kolkata").tz_localize(None)
        now = pd.Timestamp.now(tz="Asia/Kolkata").tz_localize(None)
        stale = set()                     # in market hours: stocks whose download has no candle today (e.g. rate-limited)
        if now.weekday() < 5 and IST_OPEN <= now.time() <= IST_CLOSE and now.time() >= time(9, 25):
            for s in syms:
                df = intra.get(s)
                if df is None or df.empty:
                    continue
                last = df.index[-1]
                last = last.tz_convert("Asia/Kolkata").tz_localize(None) if last.tzinfo is not None else last
                if last.normalize() < now.normalize():
                    stale.add(s)
        self.stale = stale
        mk = {}
        if self.nifty is not None and len(self.nifty):
            n5 = self.bars("NIFTY", self.nifty, self.nifty_t, sessions=20)
            for tf in (5, 15, 60):
                nb = to_tf(n5, tf)
                mk[tf] = pd.Series(ema_trend(nb.close), index=nb.index)
        return syms, intra, t_data_ts, src, now, mk

    def prepare(self, sym: str, df: pd.DataFrame, t_data_ts, now, tf: int, ma: str) -> tuple | None:
        """Candles + indicators for one stock and timeframe, cached until new prices or candles arrive."""
        ver = (self.ltp_t, self.base_t, now.floor("1min"))
        if getattr(self, "_cache_ver", None) != ver:
            self._cache, self._cache_ver = {}, ver
        key = (sym, tf, ma)
        if key not in self._cache:
            self._cache[key] = self._prepare(sym, df, t_data_ts, now, tf, ma)
        return self._cache[key]

    def _prepare(self, sym: str, df: pd.DataFrame, t_data_ts, now, tf: int, ma: str) -> tuple | None:
        b = to_tf(self.bars(sym, df, t_data_ts, sessions=20 if tf >= 60 else 10), tf)
        if len(b) < 60:
            return None
        L = indicators(b.close, ma)
        with np.errstate(invalid="ignore"):
            vavg = b.volume.rolling(20, min_periods=10).mean().to_numpy()
            v = b.volume.to_numpy()
            L["vol_ok"] = np.where(np.isfinite(v) & np.isfinite(vavg) & (vavg > 0), v > vavg, True)
        i = len(b) - 1
        ts = b.index[i]
        forming = now < candle_end(ts, tf) and IST_OPEN <= now.time() < IST_CLOSE and now.normalize() == ts.normalize()
        return b, L, i, forming

    def signals_for(self, b, L, st: Setup, sd: str, mk: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        cond, sig = signal(L, sd, st.window, rule=st.rule, close=b.close.to_numpy(float), vol_ok=L["vol_ok"])
        with np.errstate(invalid="ignore"):
            trend = (L["fast"] > L["slow"]) if sd == "long" else (L["fast"] < L["slow"])
        if st.market:
            m = mk.get(st.tf)
            mv = m.reindex(b.index).to_numpy() if m is not None else np.full(len(b), np.nan)
            with np.errstate(invalid="ignore"):
                sig = sig & ((mv * (1 if sd == "long" else -1)) > 0)
        return cond, sig, trend

    # ---- the scan
    def scan(self, st: Setup = Setup()) -> dict:
        self._ensure_base()
        ctx = self._ctx()
        if ctx is None:
            with self.lock:
                return {"ok": False, "loading": self.loading, "waited": round(_time.time() - self.started), "error": self.error}
        syms, intra, t_data_ts, src, now, mk = ctx
        sides = ("long", "short") if st.side == "both" else (st.side,)
        day = now.normalize()
        if self.hits_day != day:
            self.hits, self.hits_day = {}, day
        rows, last_candle = [], None
        for s in syms:
            df = intra.get(s)
            if df is None or df.empty or s in self.stale:
                continue
            try:
                p = self.prepare(s, df, t_data_ts, now, st.tf, st.ma)
            except Exception as exc:
                log.debug("ema scan %s: %s", s, exc)
                continue
            if p is None:
                continue
            b, L, i, forming = p
            c = b.close
            last_candle = b.index[i] if last_candle is None else max(last_candle, b.index[i])
            for sd in sides:
                cond, sig, trend = self.signals_for(b, L, st, sd, mk)
                k = np.flatnonzero(sig[:i + 1])
                if not len(k):
                    continue
                j = int(k[-1])
                age = i - j
                held = trend[j:i + 1].all() if st.swing else cond[j:i + 1].all()
                if age > st.max_age or not held:
                    continue
                px_now = float(self.ltp.get(s, c.iloc[i]))
                pl = plan(b, j, i, sd, px_now, forming and j == i, st.tf, rr=st.rr)
                if st.min_risk > 0 and (pl["risk_pct"] is None or pl["risk_pct"] < st.min_risk):
                    continue
                state = "forming" if (j == i and forming) else "confirmed"
                key = (st, s, c.index[j])
                h = self.hits.get(key)
                if h is None:
                    h = self.hits[key] = {"first": now.strftime("%H:%M:%S"), "px": round(float(c.iloc[i]), 2), "side": sd}
                h["seen"], h["state"] = now, state
                eu, ed = _cross(L["fast"], L["slow"])
                ex = np.flatnonzero(eu if sd == "long" else ed)
                rows.append({**pl, "sym": s, "side": sd, "state": state, "sig_time": c.index[j].strftime("%H:%M" if st.tf < 60 else "%d %b %H:%M"),
                             "sig_day": c.index[j].date().isoformat(), "age": age, "first_seen": h["first"], "px_seen": h["px"],
                             "price": round(px_now, 2), "rsi": round(float(L["rsi"][i]), 1), "ma": round(float(L["ma"][i]), 1),
                             "fast": round(float(L["fast"][i]), 2), "slow": round(float(L["slow"][i]), 2),
                             "gap": round(100 * (L["fast"][i] / L["slow"][i] - 1), 3), "x_age": int(i - ex[-1]) if len(ex) else None,
                             "d_up": getattr(self, "d_up", {}).get(s)})
        listed = {(r["sym"], r["side"], r["sig_day"], r["sig_time"]) for r in rows}
        log_rows = []
        for (kst, s, sig_ts), h in self.hits.items():
            if kst != st:
                continue
            lab = sig_ts.strftime("%H:%M" if st.tf < 60 else "%d %b %H:%M")
            gone = (s, h["side"], sig_ts.date().isoformat(), lab) not in listed
            log_rows.append({"sym": s, "side": h["side"], "sig_time": lab, "first_seen": h["first"], "px_seen": h["px"],
                             "price": round(float(self.ltp[s]), 2) if s in self.ltp else None,
                             "status": ("repainted (vanished while forming)" if h["state"] == "forming" else "older than the window / conditions lost")
                             if gone else "listed now"})
        names = _names()
        for r in rows:
            r["name"] = names.get(r["sym"], r["sym"])
        rows.sort(key=lambda r: (STATUS_RANK.get(r["status"], 9), r["age"], r["sym"]))
        mkt_now = {str(tf): int(m.iloc[-1]) for tf, m in mk.items() if len(m)}
        return {"ok": True, "source": src, "now": now.strftime("%H:%M:%S"), "candles_to": t_data_ts.strftime("%H:%M"),
                "ltp_at": pd.Timestamp(self.ltp_t, unit="s", tz="UTC").tz_convert("Asia/Kolkata").strftime("%H:%M:%S") if self.ltp_t else None,
                "ltp_n": len(self.ltp), "ltp_err": self.ltp_err, "last_candle": last_candle.strftime("%d %b %H:%M") if last_candle is not None else None,
                "stocks": len(syms), "rows": rows, "log": sorted(log_rows, key=lambda r: r["first_seen"], reverse=True),
                "refreshing": self.loading, "stale": sorted(self.stale), "nifty": {"trend": mkt_now, "price": self.ltp.get("NIFTY"), "error": self.nifty_err if not mk else None},
                "setup": asdict(st)}

    # ---- one stock's chart
    def chart(self, sym: str, st: Setup = Setup(), n: int = 90) -> dict:
        """The last ``n`` candles of one stock (the forming one included) with EMA 5 / 15, RSI and its line, every signal
        in view, and the entry / stop-loss / target of the latest signal."""
        self._ensure_base()
        ctx = self._ctx()
        if ctx is None:
            return {"ok": False, "loading": True}
        syms, intra, t_data_ts, src, now, mk = ctx
        if sym not in intra or intra[sym] is None or intra[sym].empty:
            return {"ok": False, "error": f"No candles for {sym}"}
        if sym in self.stale:
            return {"ok": False, "error": f"Today's candles for {sym} did not download (Groww rate limit); retried at the next refresh"}
        p = self.prepare(sym, intra[sym], t_data_ts, now, st.tf, st.ma)
        if p is None:
            return {"ok": False, "error": "Not enough candles yet"}
        b, L, i, forming = p
        price = float(self.ltp.get(sym, b.close.iloc[i]))
        lo = max(0, len(b) - n)
        sides = ("long", "short") if st.side == "both" else (st.side,)
        marks, latest = [], None
        for sd in sides:
            cond, sig, trend = self.signals_for(b, L, st, sd, mk)
            for j in np.flatnonzero(sig[lo:]) + lo:
                marks.append({"i": int(j - lo), "side": sd})
                if latest is None or j > latest[0]:
                    held = trend[j:i + 1].all() if st.swing else cond[j:i + 1].all()
                    latest = (int(j), sd, bool(held and i - j <= st.max_age))
        pl = None
        if latest is not None:
            j, sd, listed = latest
            pl = {**plan(b, j, i, sd, price, forming and j == i, st.tf, rr=st.rr), "side": sd, "sig_i": j - lo,
                  "sig_time": b.index[j].strftime("%d %b %H:%M"), "listed": listed, "forming": forming and j == i}
        r2 = lambda a: [None if not np.isfinite(x) else round(float(x), 2) for x in np.asarray(a, float)[lo:]]   # noqa: E731
        m = mk.get(st.tf)
        return {"ok": True, "sym": sym, "name": _names().get(sym, sym), "tf": st.tf, "now": now.strftime("%H:%M:%S"), "price": round(price, 2),
                "forming": forming, "t": [x.strftime("%d %b %H:%M") for x in b.index[lo:]], "o": r2(b.open), "h": r2(b.high),
                "l": r2(b.low), "c": r2(b.close), "fast": r2(L["fast"]), "slow": r2(L["slow"]), "rsi": r2(L["rsi"]), "ma": r2(L["ma"]),
                "marks": marks, "plan": pl, "nifty": int(m.iloc[-1]) if m is not None and len(m) else None}


def _names() -> dict:
    try:
        from .signal_board import universe
        return universe()["name"].to_dict()
    except Exception:
        return {}


# --------------------------------------------------------------------------- paper journal (forward test)
class Journal:
    """Every minute in market hours: for each setup in JOURNAL and each stock, the backtest's own trade loop run on
    the held candles from the journal's start (closed candles decide signals; stops and targets also see the forming
    candle's range so far). Closed trades are final; open ones are re-marked each pass. Costs as in the backtest."""

    def __init__(self, scanner: EmaScanner, every: float = 60.0, path: Path = JOURNAL_FILE):
        self.sc, self.every, self.path = scanner, every, path
        self.lock = threading.Lock()
        self.thread: threading.Thread | None = None
        self.data = self._read()
        self.last_pass: str | None = None
        self.error: str | None = None

    def _read(self) -> dict:
        try:
            return json.loads(self.path.read_text())
        except Exception:
            return {"since": pd.Timestamp.now(tz="Asia/Kolkata").tz_localize(None).strftime("%Y-%m-%d %H:%M"), "trades": {}}

    def _write(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, default=str))
        tmp.replace(self.path)

    def start(self) -> None:
        if self.thread is None:
            self.thread = threading.Thread(target=self._loop, daemon=True, name="emascan-journal")
            self.thread.start()

    def _loop(self) -> None:
        from .scanner_server import market_open
        first = True
        while True:
            try:
                now = pd.Timestamp.now(tz="Asia/Kolkata").tz_localize(None)
                late = now.weekday() < 5 and time(15, 30) < now.time() <= time(15, 50)    # pick up the last candles
                if self.sc.base is not None and (first or market_open() or late):
                    self.run()
                    first = False
            except Exception as exc:
                self.error = f"{type(exc).__name__}: {exc}"
                log.exception("ema scan journal failed")
            _time.sleep(self.every)

    def run(self) -> None:
        from . import ema_rsi as E
        ctx = self.sc._ctx()
        if ctx is None:
            return
        syms, intra, t_data_ts, src, now, mk = ctx
        since = pd.Timestamp(self.data["since"])
        trades = self.data["trades"]
        by_tf: dict[int, list] = {}
        for key, (_, st) in JOURNAL.items():
            by_tf.setdefault(st.tf, []).append((key, st))
        for s in syms:
            df = intra.get(s)
            if df is None or df.empty or s in self.sc.stale:
                continue
            for tf, setups in by_tf.items():
                try:
                    p = self.sc.prepare(s, df, t_data_ts, now, tf, "sma9")
                except Exception:
                    continue
                if p is None:
                    continue
                b, L, i, forming = p
                eu, ed = _cross(L["fast"], L["slow"])
                lo = pd.Series(b.low.to_numpy(float)).rolling(5, min_periods=1).min().to_numpy()
                hi = pd.Series(b.high.to_numpy(float)).rolling(5, min_periods=1).max().to_numpy()
                LL = {"e_up": eu, "e_dn": ed, "swing_lo": lo, "swing_hi": hi, "rsi": L["rsi"]}
                start = int(np.searchsorted(b.index.values, np.datetime64(since)))
                for key, st in setups:
                    for sd in (("long", "short") if st.side == "both" else (st.side,)):
                        _, sig, _ = self.sc.signals_for(b, L, st, sd, mk)
                        sig = sig.copy()
                        if forming:
                            sig[i] = False                             # only closed candles make a signal
                        cfg = E.EmaRsiConfig(tf=tf, side=sd, rr=st.rr, min_risk=st.min_risk)
                        sim = E.Sim(b, LL, cfg)
                        for t in E.backtest(b, cfg, LL, sim, start=start, sig=sig):
                            tid = f"{key}|{s}|{b.index[t['sig']]:%Y-%m-%d %H:%M}"
                            old = trades.get(tid)
                            if old is not None and old["status"] == "closed":
                                continue
                            open_ = t["why"] == "open"
                            px = float(self.sc.ltp.get(s, b.close.iloc[-1])) if open_ else t["exit"]
                            ret = 100 * cfg.sgn * (px / t["entry"] - 1)
                            days = int((b.index[t["out"]].normalize() - b.index[t["in"]].normalize()).days)
                            cost = 0.25 if (sd == "long" and days > 0) else 0.10
                            trades[tid] = {"setup": key, "sym": s, "side": sd, "sig": f"{b.index[t['sig']]:%Y-%m-%d %H:%M}",
                                           "entry_time": f"{b.index[t['in']]:%Y-%m-%d %H:%M}", "entry": t["entry"], "stop": t["stop"],
                                           "target": round(t["entry"] + cfg.sgn * st.rr * abs(t["entry"] - t["stop"]), 2) if st.rr else None,
                                           "status": "open" if open_ else "closed", "exit_time": None if open_ else f"{b.index[t['out']]:%Y-%m-%d %H:%M}",
                                           "exit": round(px, 2), "why": E.EXIT_NAMES.get(t["why"], t["why"]), "ret": round(ret, 3),
                                           "net": round(ret - cost, 3), "risk": t["risk"], "updated": now.strftime("%Y-%m-%d %H:%M")}
        with self.lock:
            self.last_pass = now.strftime("%d %b %H:%M:%S")
            self._write()

    def summary(self) -> dict:
        with self.lock:
            T = list(self.data["trades"].values())
        out = []
        for key, (name, st) in JOURNAL.items():
            x = [t for t in T if t["setup"] == key]
            c = [t["net"] for t in x if t["status"] == "closed"]
            o = [t for t in x if t["status"] == "open"]
            out.append({"key": key, "name": name, "setup": asdict(st), "closed": len(c), "open": len(o),
                        "win": round(100 * np.mean([v > 0 for v in c]), 1) if c else None, "avg": round(float(np.mean(c)), 3) if c else None,
                        "total": round(float(np.sum(c)), 2) if c else None,
                        "open_avg": round(float(np.mean([t["net"] for t in o])), 3) if o else None})
        T.sort(key=lambda t: (t["status"] != "open", t["sig"]), reverse=False)
        recent = [t for t in T if t["status"] == "open"] + sorted([t for t in T if t["status"] == "closed"], key=lambda t: t["exit_time"] or "", reverse=True)[:300]
        names = _names()
        for t in recent:
            t["name"] = names.get(t["sym"], t["sym"])
        return {"ok": True, "since": self.data["since"], "last_pass": self.last_pass, "error": self.error, "setups": out, "trades": recent,
                "running": self.thread is not None and self.thread.is_alive()}


def setup_from(qs: dict) -> Setup:
    """Scanner settings from a query string (bad values fall back to the defaults)."""
    tf = int(qs.get("tf") or 15)
    return Setup(tf=tf if tf in (15, 60) else 15,                     # 5-minute dropped 15 Dec 2026 (user)
                 side=qs.get("side") if qs.get("side") in ("long", "short", "both") else "long",
                 ma="rma14" if qs.get("ma") == "rma14" else "sma9",
                 window=max(1, min(int(qs.get("window") or 3), 5)),
                 max_age=max(0, min(int(qs.get("age") or 3), 30)),
                 rule=qs.get("rule") if qs.get("rule") in ("X", "A", "B") else "A",
                 market=qs.get("mkt") == "1",
                 min_risk=max(0.0, min(float(qs.get("minrisk") or 0), 10.0)))

