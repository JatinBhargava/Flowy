"""RSI 60 board (the user's rules, 18 Dec 2026): cash-segment stocks whose monthly, weekly, daily and 5-minute RSI 14 are
all above 60, with the day's open above ₹200. Watch only: not backtested (the user's ask), no entry / stop / exit rule
yet, never traded.

    LIST    the NIFTY 500 (the cash-segment list the server keeps daily candles for), not only F&O stocks
    OPEN    today's first 5-minute candle (09:15) opened above ₹200
    RSI     monthly, weekly and daily RSI 14 > 60, read live: the unfinished month / week / day closing at the price
            now, as a chart shows it, on the close adjusted for splits and bonuses only (close_raw) like the RSI
            Reversal board; 5-minute RSI 14 > 60 on the last finished 5-minute candle
    SINCE   the 5-minute candle from which all four have stayed above 60 (and the first one today)
    LEVELS  (user, 18 Dec 2026: "add sl, target"; the RSI Reversal board's rule on this board's candle) entry = the close
            of the SINCE candle; stop 0.05 below the lowest low of the 15 minutes up to it (that candle and the two
            before); target 2 × the risk. The board says whether the stop or the target was reached since (both in one
            candle: the stop, the cautious reading). The 15 minutes stay inside the day (a 09:15 signal: that
            candle's low). Shown only, never traded.
    ODDS    (user, 18 Dec 2026: "add probability that stock will hit target or sl") how often the same rule's signals
            reached the target first, the stop first, or neither by the close, over the sessions Yahoo keeps 5-minute
            candles for (runs/rsi60_odds.py → aitrader/rsi60_odds.json), by signal time × stop size; a group with
            fewer than ODDS_MIN_N signals falls back to its time of day, then to all signals. History, not a forecast.

Light on the 1 GB droplet: once a day a shortlist from the daily files (monthly, weekly and daily RSI all ≥ 55 at
yesterday's close, so a stock crossing 60 today is still caught); only those get 5-minute candles (Yahoo, the last few
sessions for the 5-minute RSI's warm-up), not all 500.
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime, time
from pathlib import Path

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger("aitrader.rsi60")

N, LEVEL, PRE, MIN_OPEN = 14, 60.0, 55.0, 200.0
LEVEL_5_ALT = 55.0       # the page's switch (user, 18 Dec 2026): 5-minute RSI above 55 instead of 60 (the others stay > 60)
STOP_BUFFER, TARGET_R, STOP_BARS = 0.05, 2.0, 3
TIME_BUCKETS = (("09:15–09:30", "09:30"), ("09:30–11:00", "11:00"), ("11:00–13:00", "13:00"), ("13:00–15:30", "99:99"))
RISK_BUCKETS = (("< 0.3%", 0.3), ("0.3–0.6%", 0.6), ("0.6–1%", 1.0), ("≥ 1%", float("inf")))
ODDS_MIN_N = 30
ODDS = Path(__file__).with_name("rsi60_odds.json")
_ODDS: dict = {}
FREQS = (("m", "M"), ("w", "W-FRI"), ("d", "D"))
DIR = Path("runs/rsi60")
M5 = pd.Timedelta(minutes=5)


def _states(closes: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    from .gfs15 import wilder_states
    return wilder_states(closes, N)


def rsi_at(st: list[float], price: np.ndarray) -> np.ndarray:
    """RSI 14 of an unfinished period closing at ``price``, from the state after the last finished one
    (its close, average gain, average loss)."""
    pc, ag, al = st
    d = np.asarray(price, float) - pc
    a = (ag * (N - 1) + np.maximum(d, 0)) / N
    b = (al * (N - 1) + np.maximum(-d, 0)) / N
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(b == 0, 100.0, 100 - 100 / (1 + a / b))


def htf_states(daily: pd.DataFrame, session: date) -> dict | None:
    """For each of month / week / day: the Wilder state after the last period finished before ``session``'s, from
    daily closes before ``session``; plus each one's reading at the last of those closes (yesterday's RSI)."""
    col = "close_raw" if "close_raw" in daily.columns and daily["close_raw"].notna().all() else "close"
    c = daily[col].astype(float)
    c.index = pd.to_datetime(c.index).normalize()
    c = c[~c.index.duplicated()].sort_index()
    c = c[c.index < pd.Timestamp(session)]
    if len(c) < 400:
        return None
    out: dict = {"prev": {}}
    for k, freq in FREQS:
        lab = c.index.to_period(freq).asi8
        closes = c.groupby(lab).last()
        labels, cl = closes.index.to_numpy(), closes.to_numpy(float)
        ag, al = _states(cl)
        q = pd.Period(pd.Timestamp(session), freq).ordinal            # the session's own month / week / day
        i = int(np.searchsorted(labels, q, side="left")) - 1
        if i < N:
            return None
        out[k] = [float(cl[i]), float(ag[i]), float(al[i])]
        # yesterday's reading: the period holding yesterday, closed at yesterday's close
        j = int(np.searchsorted(labels, lab[-1], side="left")) - 1
        out["prev"][k] = float(rsi_at([float(cl[j]), float(ag[j]), float(al[j])], np.array([c.iloc[-1]]))[0]) if j >= N else np.nan
    return out


def shortlist(session: date) -> list[dict]:
    """Every NIFTY 500 stock whose monthly, weekly and daily RSI were all ≥ PRE at the close before ``session``, with
    its states (one daily file at a time, so memory stays small). Saved per session: built once a day."""
    DIR.mkdir(parents=True, exist_ok=True)
    f = DIR / f"shortlist-{session:%Y%m%d}.json"
    if f.exists():
        return json.loads(f.read_text())
    from .signal_board import load, universe
    uni = universe()
    out = []
    for sym in uni.index:
        try:
            d = load(sym)
            st = htf_states(d, session) if d is not None else None
        except Exception:                                              # noqa: BLE001
            log.warning("rsi60: %s skipped", sym, exc_info=True)
            st = None
        if st and all(st["prev"][k] >= PRE for k, _ in FREQS):
            out.append({"sym": sym, "name": str(uni.loc[sym, "name"]) if "name" in uni.columns else sym, **st})
    f.write_text(json.dumps(out))
    for old in DIR.glob("shortlist-*.json"):                           # only the latest few days
        if old.name < f"shortlist-{session:%Y%m%d}.json" and len(list(DIR.glob("shortlist-*.json"))) > 3:
            old.unlink(missing_ok=True)
    log.info("rsi60 shortlist for %s: %d of %d stocks", session, len(out), len(uni))
    return out


def _clean(df: pd.DataFrame) -> pd.DataFrame:
    d = df[["open", "high", "low", "close"]].astype(float)
    if d.index.tz is not None:
        d = d.tz_convert("Asia/Kolkata").tz_localize(None)
    d = d[~d.index.duplicated()].sort_index()
    t = d.index.time
    return d[(t >= time(9, 15)) & (t < time(15, 30))]


def _run(ok: np.ndarray, times, d: pd.DataFrame, n_day: int, rs: dict, r5: np.ndarray, op: float, level5: float,
         odds_key: str) -> dict:
    """One version of the rule (5-minute RSI above ``level5``): passing now, SINCE / first, what's missing, the levels
    and their odds."""
    since, lv = None, None
    if ok[-1]:
        k = len(ok) - 1
        while k > 0 and ok[k - 1]:
            k -= 1
        since = times[k]
        lv = levels(d, len(d) - n_day + k, len(d) - n_day)
        if lv:
            lv.update(odds(since, lv["risk_pct"], odds_key) or {})
    miss = [lab for lab, v, lvl in (("monthly", rs["m"][-1], LEVEL), ("weekly", rs["w"][-1], LEVEL), ("daily", rs["d"][-1], LEVEL),
                                    ("5-min", r5[-1], level5)) if not float(v) > lvl]
    if not op > MIN_OPEN:
        miss.append("open ≤ ₹200")
    return {"all": bool(ok[-1]), "since": since, "first": times[int(np.argmax(ok))] if ok.any() else None, "miss": miss,
            **(lv or {})}


def stock(df5: pd.DataFrame, st: dict, session: date, now: datetime) -> dict | None:
    """One stock on ``session``: the four RSI on every finished 5-minute candle, the open, and the run of candles
    with all four above 60; under "r5_55" the same with the 5-minute RSI above 55 (the page's switch)."""
    d = _clean(df5)
    d = d[d.index + M5 <= pd.Timestamp(now)]
    day = d[d.index.normalize() == pd.Timestamp(session)]
    if day.empty or day.index[0].time() != time(9, 15) or len(d) <= N + 1:
        return None
    c = d["close"].to_numpy(float)
    ag, al = _states(c)
    with np.errstate(divide="ignore", invalid="ignore"):
        r5 = np.where(al == 0, 100.0, 100 - 100 / (1 + ag / al))[-len(day):]
    px = day["close"].to_numpy(float)
    rs = {k: rsi_at(st[k], px) for k, _ in FREQS}
    op = float(day["open"].iloc[0])
    with np.errstate(invalid="ignore"):
        htf = (rs["m"] > LEVEL) & (rs["w"] > LEVEL) & (rs["d"] > LEVEL) & (op > MIN_OPEN)
        ok, ok55 = htf & (r5 > LEVEL), htf & (r5 > LEVEL_5_ALT)
    times = day.index.strftime("%H:%M")
    now_r = {k: float(rs[k][-1]) for k, _ in FREQS}
    main = _run(ok, times, d, len(day), rs, r5, op, LEVEL, "60")
    return {"open": round(op, 2), "now": round(float(px[-1]), 2), "chg": round(100 * (px[-1] / op - 1), 2),
            "rsi_m": round(now_r["m"], 1), "rsi_w": round(now_r["w"], 1), "rsi_d": round(now_r["d"], 1),
            "rsi_5": round(float(r5[-1]), 1), "time": times[-1], **main,
            "r5_55": _run(ok55, times, d, len(day), rs, r5, op, LEVEL_5_ALT, "55"),
            "spark": [round(float(x), 1) for x in r5[-30:]]}


def levels(d: pd.DataFrame, i: int, start: int = 0) -> dict | None:
    """Entry, stop and target for a signal on candle ``i`` of ``d`` (finished 5-minute candles), and what happened
    after it: the stop or the target reached, and when. The stop's 15 minutes stay inside the day (from ``start``,
    the session's 09:15 candle): a signal at 09:15 takes that candle's low, not yesterday's."""
    entry = float(d["close"].iloc[i])
    sl = round(float(d["low"].iloc[max(start, i - STOP_BARS + 1):i + 1].min()) - STOP_BUFFER, 2)
    risk = entry - sl
    if risk <= 0:
        return None
    tgt = round(entry + TARGET_R * risk, 2)
    hit, at = None, None
    for t, lo, hi in zip(d.index[i + 1:], d["low"].iloc[i + 1:], d["high"].iloc[i + 1:]):
        if lo <= sl:
            hit, at = "sl", t.strftime("%H:%M")
            break
        if hi >= tgt:
            hit, at = "target", t.strftime("%H:%M")
            break
    last = float(d["close"].iloc[-1])
    return {"entry": round(entry, 2), "sl": sl, "target": tgt, "risk_pct": round(100 * risk / entry, 2), "hit": hit,
            "hit_at": at, "r_now": round((last - entry) / risk, 2)}


def odds(t: str, risk_pct: float, key: str = "60") -> dict | None:
    """The historical rates for a signal at ``t`` (HH:MM) with a stop ``risk_pct`` % away: its time × stop group, else
    its time of day, else all signals (each needs ODDS_MIN_N). ``key`` "60" or "55": the 5-minute RSI level (the
    file's top level is 60, "r5_55" the other). None without the file."""
    if "tab" not in _ODDS:
        try:
            _ODDS["tab"] = json.loads(ODDS.read_text())
        except Exception:                                              # noqa: BLE001
            _ODDS["tab"] = None
    tab = _ODDS["tab"]
    if tab and key != "60":
        tab = tab.get(f"r5_{key}")
    if not tab:
        return None
    tb = next(lab for lab, end in TIME_BUCKETS if t < end)
    rb = next(lab for lab, top in RISK_BUCKETS if risk_pct < top)
    for basis, cell in ((f"{tb} · stop {rb}", (tab.get("cells") or {}).get(tb, {}).get(rb)),
                        (tb, (tab.get("by_time") or {}).get(tb)), ("all signals", tab.get("all"))):
        if cell and cell.get("n", 0) >= ODDS_MIN_N:
            return {"p_target": cell["target"], "p_sl": cell["sl"], "p_none": cell["none"], "p_n": cell["n"],
                    "p_avg_r": cell["avg_r"], "p_basis": basis, "p_sessions": tab.get("sessions")}
    return None


def _session(now: datetime) -> date | None:
    """The session the board is about: the latest day with 5-minute candles (today in market hours; the last trading
    day on a weekend, a holiday or before 09:15)."""
    from .scanner import fetch_intraday
    got = fetch_intraday(["RELIANCE"], 1, period="5d", source="yahoo").get("RELIANCE")
    if got is None or got.empty:
        return None
    d = _clean(got)
    d = d[d.index + M5 <= pd.Timestamp(now)]
    return d.index[-1].date() if len(d) else None


def _next_weekday(d: date) -> date:
    from datetime import timedelta
    d += timedelta(days=1)
    while d.weekday() >= 5:
        d += timedelta(days=1)
    return d                                                           # a holiday: that day's file is never used


def build(now: datetime) -> dict:
    from .scanner import fetch_intraday
    session = _session(now)
    if session is None:
        return {"ok": False, "error": "no 5-minute candles from Yahoo"}
    sl = shortlist(session)
    syms = [r["sym"] for r in sl]
    intra = fetch_intraday(syms, 3, period="5d", source="yahoo") if syms else {}
    rows, missing = [], []
    for r in sl:
        df = intra.get(r["sym"])
        try:
            s = stock(df, r, session, now) if df is not None and not df.empty else None
        except Exception:                                              # noqa: BLE001
            log.warning("rsi60: %s failed", r["sym"], exc_info=True)
            s = None
        if s is None:
            missing.append(r["sym"])
            continue
        rows.append({"sym": r["sym"], "name": r["name"], **s})
    rows.sort(key=lambda x: (not x["all"], -(x["rsi_5"] or 0)))
    if now.time() >= time(15, 30) and session == now.date():          # after the close (the 16:30 daily job, on
        try:                                                           # today's daily candles): the next session's
            shortlist(_next_weekday(session))                          # shortlist now, not at 09:16 next to the plan
        except Exception:                                              # noqa: BLE001
            log.warning("rsi60: next session's shortlist not built", exc_info=True)
    return {"session": session.isoformat(), "shortlist": len(sl), "rows": rows, "missing": missing,
            "passing": sum(x["all"] for x in rows), "passing_55": sum(x["r5_55"]["all"] for x in rows),
            "rules": {"level": LEVEL, "min_open": MIN_OPEN, "pre": PRE, "list": "NIFTY 500"}}


class Board:
    """Served from memory; rebuilt in the background at most every ``max_age`` seconds in market hours (an hour
    otherwise). The first request waits for nothing: it gets {"loading": true} until the first build is in."""

    def __init__(self, max_age: float = 240.0):
        import threading
        self.max_age, self.lock = max_age, threading.Lock()
        self.out: dict | None = None
        self.t = self.started = 0.0
        self.busy = False

    def _run(self) -> None:
        import time as _time
        try:
            now = datetime.now(IST).replace(tzinfo=None)
            out = {"ok": True, "computed": datetime.now(IST).strftime("%H:%M:%S"), **build(now)}
        except Exception as exc:                                       # noqa: BLE001
            log.exception("rsi60 board failed")
            out = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
        with self.lock:
            if out.get("ok") or self.out is None or not self.out.get("ok"):
                self.out = out
            self.t, self.busy = _time.time(), False

    def refresh(self) -> dict | None:
        """Build now, on the caller's thread (the publisher's 5-minute loop), and keep the result for get(). None if a
        build is already running."""
        import time as _time
        with self.lock:
            if self.busy:
                return None
            self.busy, self.started = True, _time.time()
        self._run()
        return self.out

    def get(self, force: bool = False) -> dict:
        import threading
        import time as _time
        from .scanner_server import market_open
        age = _time.time() - self.t
        with self.lock:
            if (self.out is None or force or age > (self.max_age if market_open() else 3600)) and not self.busy:
                self.busy, self.started = True, _time.time()
                threading.Thread(target=self._run, daemon=True, name="rsi60").start()
            if self.out is None:
                return {"ok": False, "loading": True, "waited": round(_time.time() - self.started)}
            return {**self.out, "refreshing": self.busy, "age": round(age)}
