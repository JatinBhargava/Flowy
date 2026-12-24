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
    ORB2    (user, 21 Dec 2026: "an i icon at target which shows sl and target based on orb2") the stock's levels by the
            ORB · RVOL ≥ 2 book's rules, buy side: the 15-minute range (09:15–09:30), entry 0.05 above its high, stop
            at its low but never more than 0.5 × the daily ATR 14 below the entry, no target: at 2R the stop moves to
            2R, then to each further 0.5R; entries until 15:00, squared off 15:14. Plus the range's colour (ORB2 buys
            only after a green one), the side broken first, and what that buy did today. Shown only.
    BOOK    (user, 21 Dec 2026: "a record book … 5 stocks … with capital 2l") a paper book trading the RSI 55 version
            in 5 slots, a slot refilled only when its trade ends: aitrader/rsi60_book.py, under "book".
    PICKS   (user, 23 Dec 2026: "tomorrow pick at morning, based on market close data") up to PICKS_N stocks for the
            next session from its shortlist, ready after the 16:30 job and shown through that session: monthly, weekly
            and daily RSI all > 60 at the close, close > ₹200, the widest normal day (ATR 14 %) first, and the price
            each must hold for the three to stay > 60. Of what is known at a close only the ATR helped in 2020–26: the
            target reached first 17–18 % against 13 %, still a loss after costs. A watchlist: aitrader/rsi60.py picks().
    PIVOTS  (user, 23 Dec 2026: "r1 r2 and s1 s2 … show on board those values") the classic daily pivots from the last
            finished day's high, low and close: P = (H + L + C) / 3, R1 = 2P − L, R2 = P + H − L, S1 = 2P − H,
            S2 = P − (H − L); fixed for the session. With 15-minute candles of the last two days for the page's chart,
            served on their own (/api/rsi60/charts). Shown only: no rule, order or book reads them.
    WEEKLY  (user, 23 Dec 2026: "i just check on weekly chart the max it went … before it hit today", "same for supports
            also") the highest price of the 52 weeks before this week and last week's low, both fixed Monday to Friday;
            this week's own high and low, which move; the day each was first crossed; the 52-week low (typically 44 %
            under these stocks, so not the row's support). Shown only, like PIVOTS.
    TODAY   (user, 23 Dec 2026: "last target hit at today and total times it") every signal of the day, a signal being
            the candle a stock starts to pass on, as in ODDS: its time, entry, and whether the target or the SL came
            first and when. Each is counted by itself, also one that starts while an earlier one is still open.
    GREEN   (user, 21 Dec 2026: "a live helper called mr.green") the top 5 followed until their trade ends, with a
            hold / tighten / exit call, notes and the latest headlines: aitrader/rsi60_green.py, under "green".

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
LEVEL_5_LOW = 50.0       # and above 50 (user, 22 Dec 2026), the switch's third setting
STOP_BUFFER, TARGET_R, STOP_BARS = 0.05, 2.0, 3
TIME_BUCKETS = (("09:15–09:30", "09:30"), ("09:30–11:00", "11:00"), ("11:00–13:00", "13:00"), ("13:00–15:30", "99:99"))
RISK_BUCKETS = (("< 0.3%", 0.3), ("0.3–0.6%", 0.6), ("0.6–1%", 1.0), ("≥ 1%", float("inf")))
ODDS_MIN_N = 30
ODDS = Path(__file__).with_name("rsi60_odds.json")
_ODDS: dict = {}
ASOF_SHARE, CLOSE, FREEZE = 0.98, time(15, 30), time(9, 30)   # the shortlist's daily files: data_asof, shortlist
FREQS = (("m", "M"), ("w", "W-FRI"), ("d", "D"))
DIR = Path("runs/rsi60")
ORB_TICK, ORB_ATR, ORB_LOCK, ORB_LAST, ORB_OFF = 0.05, 0.5, (2.0, 0.5), "15:00", "15:10"   # intraday5 / autotrade.sides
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


def data_asof(session: date) -> date | None:
    """The last day before ``session`` whose final daily candle is in nearly all (ASOF_SHARE) of the daily files. A day's
    candle counts only if its file was written after that day's close (else it is an unfinished candle). Reads only
    the end of each file."""
    import os
    from .signal_board import STOCKS
    last = []
    for p in STOCKS.glob("*.csv"):
        try:
            with p.open("rb") as fh:
                fh.seek(max(0, os.fstat(fh.fileno()).st_size - 2048))
                tail = fh.read().decode("ascii", "ignore").splitlines()[1:]   # the first line may be cut, or the header
            written = datetime.fromtimestamp(p.stat().st_mtime, IST).replace(tzinfo=None)
            days = [date.fromisoformat(x[:10]) for x in tail if x]
        except (OSError, ValueError):
            continue
        days = [d for d in days if d < session and written >= datetime.combine(d, CLOSE)]
        if days:
            last.append(max(days))
    if not last:
        return None
    last.sort(reverse=True)
    return last[min(len(last) - 1, int(np.ceil(ASOF_SHARE * len(last))) - 1)]


def shortlist(session: date, now: datetime | None = None) -> list[dict]:
    """Every NIFTY 500 stock whose monthly, weekly and daily RSI were all ≥ PRE at the close before ``session``, with
    its states (one daily file at a time, so memory stays small). Saved per session, each row with the last close it
    was built on ("asof"); built again if the daily files have a later close since (22 Dec 2026: a list made at 15:31,
    before the 16:30 download, was a day old), but not after FREEZE on the session's day: the day's list then stays
    the one its board and record book used."""
    DIR.mkdir(parents=True, exist_ok=True)
    f = DIR / f"shortlist-{session:%Y%m%d}.json"
    from .signal_board import load, universe
    now = now or datetime.now(IST).replace(tzinfo=None)
    out = json.loads(f.read_text()) if f.exists() else None
    asof = data_asof(session) if out is None or now < datetime.combine(session, FREEZE) else None
    if out is not None and asof is not None:
        had = min((x.get("asof") or "" for x in out), default="")
        if had < asof.isoformat():
            log.info("rsi60 shortlist for %s: built on the close of %s, now %s: built again", session, had or "?", asof)
            out = None
    if out is not None:
        if any("piv" not in r for r in out):                          # saved before the pivots (23 Dec 2026)
            for r in out:
                try:
                    d = load(r["sym"])
                    r["piv"] = pivots(d, session) if d is not None else None
                except Exception:                                      # noqa: BLE001
                    r["piv"] = None
            f.write_text(json.dumps(out))
        if any("wk" not in r for r in out):                           # saved before the weekly levels (23 Dec 2026)
            for r in out:
                try:
                    d = load(r["sym"])
                    r["wk"] = weekly(d, session) if d is not None else None
                except Exception:                                      # noqa: BLE001
                    r["wk"] = None
            f.write_text(json.dumps(out))
        if any("atr" not in r for r in out):                          # saved before the ORB2 levels (21 Dec 2026)
            for r in out:
                if "atr" not in r:
                    try:
                        d = load(r["sym"])
                        r["atr"] = _atr(d, session) if d is not None else None
                    except Exception:                                  # noqa: BLE001
                        r["atr"] = None
            f.write_text(json.dumps(out))
        return out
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
            out.append({"sym": sym, "name": str(uni.loc[sym, "name"]) if "name" in uni.columns else sym, **st,
                        "atr": _atr(d, session), "piv": pivots(d, session), "wk": weekly(d, session),
                        "asof": asof.isoformat() if asof else None})
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(out))
    tmp.replace(f)                                                     # whole or not at all: the live feed reads it too
    for old in sorted(DIR.glob("shortlist-*.json"))[:-3]:              # only the latest 3, the oldest deleted first
        if old.name < f.name:                                          # (unsorted, 22 Dec 2026's went before 18 Dec's)
            old.unlink(missing_ok=True)
    log.info("rsi60 shortlist for %s: %d of %d stocks, on the close of %s", session, len(out), len(uni), asof)
    return out


PICKS_N = 10


def hold_price(st: list[float], level: float = LEVEL) -> float:
    """The price at which the RSI 14 of the period after state ``st`` (last close, average gain, average loss) reads
    ``level``: above it the RSI is higher."""
    pc, ag, al = st
    k = level / (100 - level)
    up = (N - 1) * (k * al - ag)                                       # the rise needed; negative: the fall allowed
    return pc + up if up >= 0 else pc - ((N - 1) * ag / k - (N - 1) * al)


def picks(sl: list[dict], session: date) -> dict:
    """The stocks to watch in ``session``, from its shortlist ``sl`` (closing data only)."""
    rows = []
    for r in sl:
        close = float(r["d"][0])
        if close <= MIN_OPEN or not r.get("atr") or not all(r["prev"][k] > LEVEL for k, _ in FREQS):
            continue
        rows.append({"sym": r["sym"], "name": r["name"], "close": round(close, 2),
                     **{f"rsi_{k}": round(r["prev"][k], 1) for k, _ in FREQS},
                     "range_pct": round(100 * r["atr"] / close, 2),
                     "above": round(max(hold_price(r[k]) for k, _ in FREQS), 2)})
    rows.sort(key=lambda x: -x["range_pct"])
    return {"for": session.isoformat(), "asof": next((r.get("asof") for r in sl), None), "of": len(rows),
            "rows": rows[:PICKS_N]}


def _atr(daily: pd.DataFrame, session: date) -> float | None:
    """The daily ATR 14 in ₹ from the days before ``session`` (scanner.atr_pct, as the ORB plan reads it)."""
    from .scanner import atr_pct
    a = atr_pct(daily, session)
    return round(float(a[0]), 2) if a else None


def pivots(daily: pd.DataFrame, session: date) -> dict | None:
    """The session's classic pivots from the last daily candle before it, at the prices traded that day (the files'
    prices are lowered for later dividends; close_raw is not)."""
    d = daily[pd.to_datetime(daily.index).normalize() < pd.Timestamp(session)]
    if d.empty:
        return None
    x = d.iloc[-1]
    c = float(x["close_raw"]) if "close_raw" in d.columns and pd.notna(x["close_raw"]) else float(x["close"])
    k = c / float(x["close"]) if x["close"] else np.nan
    h, lo = float(x["high"]) * k, float(x["low"]) * k
    if not (np.isfinite([h, lo, c]).all() and 0 < lo <= h):
        return None
    p = (h + lo + c) / 3
    return {"day": pd.Timestamp(d.index[-1]).date().isoformat(),
            **{n: round(v, 2) for n, v in (("p", p), ("r1", 2 * p - lo), ("r2", p + h - lo), ("s1", 2 * p - h), ("s2", p - h + lo))}}


def weekly(daily: pd.DataFrame, session: date) -> dict | None:
    """What a weekly chart shows before ``session``, at traded prices: "hi" / "lo" the 52 weeks before this week,
    "pl" last week's low, "wh" / "wl" this week's high and low so far, "up" / "dn" the day this week first went above
    "hi" / below "pl" (None: not yet)."""
    day = pd.to_datetime(daily.index).normalize()
    d = daily[day < pd.Timestamp(session)]
    k = d["close_raw"].fillna(d["close"]) / d["close"] if "close_raw" in d.columns else 1.0
    b = pd.DataFrame({"h": d["high"] * k, "l": d["low"] * k}).replace([np.inf, -np.inf], np.nan)
    b.index = pd.to_datetime(d.index).normalize()
    b = b.dropna()
    monday = pd.Timestamp(session) - pd.Timedelta(days=session.weekday())
    past, wk = b[(b.index < monday) & (b.index >= monday - pd.Timedelta(weeks=52))], b[b.index >= monday]
    if past.empty:
        return None
    end = past.index[-1]
    last = past[past.index >= end - pd.Timedelta(days=end.weekday())]
    iso = lambda t: t.date().isoformat()                               # noqa: E731
    out = {"hi": round(float(past["h"].max()), 2), "hi_day": iso(past["h"].idxmax()),
           "lo": round(float(past["l"].min()), 2), "lo_day": iso(past["l"].idxmin()),
           "pl": round(float(last["l"].min()), 2), "pl_day": iso(last["l"].idxmin()),
           "wh": None, "wl": None, "up": None, "dn": None}
    for t, h, lo in zip(wk.index, wk["h"], wk["l"]):
        out = week_day(out, iso(t), float(h), float(lo))
    return out


def week_day(w: dict, day: str, high: float, low: float) -> dict:
    """``w`` with one more day of this week added."""
    return {**w, "wh": round(max(high, w["wh"] or high), 2), "wl": round(min(low, w["wl"] or low), 2),
            "up": w["up"] or (day if high > w["hi"] else None), "dn": w["dn"] or (day if low < w["pl"] else None)}


def chart(d: pd.DataFrame, days: int = 2) -> dict:
    """The last ``days`` sessions of finished 5-minute candles as 15-minute ones, for the page's chart."""
    day = d.index.normalize()
    d = d[day >= sorted(set(day))[-days:][0]] if len(d) else d
    b = d.resample("15min").agg({"open": "first", "high": "max", "low": "min", "close": "last"}).dropna()
    return {"t": [t.strftime("%d %b %H:%M") for t in b.index], **{k[0]: [round(float(v), 2) for v in b[k]] for k in ("open", "high", "low", "close")}}


def orb2(day: pd.DataFrame, atr: float | None) -> dict | None:
    """The ORB · RVOL ≥ 2 book's levels for a buy on this day's finished 5-minute candles (``day``, 09:15 first), and
    what that buy did. None until the 15-minute range (09:15, 09:20, 09:25) is finished."""
    from .intraday5 import _sim_timed
    t = day.index.strftime("%H:%M")
    rng = day[t < "09:30"]
    if len(rng) < 3:
        return None
    hi, lo = float(rng["high"].max()), float(rng["low"].min())
    o, c = float(rng["open"].iloc[0]), float(rng["close"].iloc[-1])
    entry = round(hi + ORB_TICK, 2)
    sl = round(max(lo, entry - ORB_ATR * atr), 2) if atr else round(lo, 2)
    risk = entry - sl
    if risk <= 0:
        return None
    out = {"hi": round(hi, 2), "lo": round(lo, 2), "color": "green" if c > o else "red" if c < o else "flat",
           "entry": entry, "sl": sl, "lock": round(entry + ORB_LOCK[0] * risk, 2), "step": round(ORB_LOCK[1] * risk, 2),
           "risk_pct": round(100 * risk / entry, 2), "atr": atr, "capped": bool(atr) and sl > round(lo, 2),
           "first": None, "state": "wait"}
    after = day[(t >= "09:30") & (t <= ORB_OFF)]
    ta = after.index.strftime("%H:%M")
    for k in range(len(after)):                                        # intraday5.first_break, without the scan's side
        up, dn = after["high"].iloc[k] > hi, after["low"].iloc[k] < lo
        if up or dn:
            out["first"] = "both" if up and dn else "up" if up else "down"
            break
    if not len(after):
        return out
    a = [after[x].to_numpy(float) for x in ("open", "high", "low", "close")]
    r = _sim_timed(*a, "LONG", entry, sl, None, lock=ORB_LOCK)
    if r is None or ta[r[3]] > ORB_LAST:
        out["state"] = "late" if r is not None or (len(ta) and ta[-1] >= ORB_LAST) else "wait"
        return out
    fill, px, why, k_in, k_out, _ = r
    lr = _sim_timed.locked_r
    out.update(in_at=ta[k_in], fill=round(float(fill), 2), locked_r=lr,
               stop_now=round(entry + lr * risk, 2) if lr is not None else sl)
    over = why in ("stop", "locked") or (why == "eod" and ta[-1] >= ORB_OFF)
    if over:
        out.update(state={"stop": "stopped", "locked": "locked", "eod": "eod"}[why], out_at=ta[k_out],
                   exit=round(float(px), 2), r=round((float(px) - entry) / risk, 2))
    else:
        out.update(state="in", r=round((float(a[3][-1]) - entry) / risk, 2))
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
            "today": _signals(ok, times, d, n_day), **(lv or {})}


def _signals(ok: np.ndarray, times, d: pd.DataFrame, n_day: int) -> list[list]:
    """The day's signals, oldest first, each [time, entry, "target" / "sl" / None, when, the price it ended at: the
    target, the SL or, with neither, the last close, the target, the highest price on the way (levels() best)]. Boards
    saved before 24 Dec 2026 have the target only for open ones, and no best."""
    start = len(d) - n_day
    last = round(float(d["close"].iloc[-1]), 2)
    out = []
    for j in np.flatnonzero(ok & ~np.r_[False, ok[:-1]]):
        lv = levels(d, start + int(j), start)
        if lv:
            out.append([times[j], lv["entry"], lv["hit"], lv["hit_at"], lv[lv["hit"]] if lv["hit"] else last, lv["target"], lv["best"]])
    return out


def stock(df5: pd.DataFrame, st: dict, session: date, now: datetime) -> dict | None:
    """One stock on ``session``: the four RSI on every finished 5-minute candle, the open, and the run of candles
    with all four above 60; under "r5_55" / "r5_50" the same with the 5-minute RSI above 55 / 50 (the page's switch)."""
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
        ok, ok55, ok50 = htf & (r5 > LEVEL), htf & (r5 > LEVEL_5_ALT), htf & (r5 > LEVEL_5_LOW)
    times = day.index.strftime("%H:%M")
    now_r = {k: float(rs[k][-1]) for k, _ in FREQS}
    main = _run(ok, times, d, len(day), rs, r5, op, LEVEL, "60")
    return {"open": round(op, 2), "now": round(float(px[-1]), 2), "chg": round(100 * (px[-1] / op - 1), 2),
            "rsi_m": round(now_r["m"], 1), "rsi_w": round(now_r["w"], 1), "rsi_d": round(now_r["d"], 1),
            "rsi_5": round(float(r5[-1]), 1), "time": times[-1], **main,
            "r5_55": _run(ok55, times, d, len(day), rs, r5, op, LEVEL_5_ALT, "55"),
            "r5_50": _run(ok50, times, d, len(day), rs, r5, op, LEVEL_5_LOW, "50"),
            "orb2": orb2(day, st.get("atr")),
            "spark": [round(float(x), 1) for x in r5[-30:]],
            "_ok55": [bool(v) for v in ok55]}                       # for the record book (rsi60_book.py), not saved


def levels(d: pd.DataFrame, i: int, start: int = 0) -> dict | None:
    """Entry, stop and target for a signal on candle ``i`` of ``d`` (finished 5-minute candles), and what happened
    after it: the stop or the target reached, and when, and ``best``, the highest price on the way, the closest it came
    to the target (user, 24 Dec 2026: "add closest reached to target ... for every signal"): the target itself once
    reached; the candle that reached the stop does not count, its high may have come before or after. The stop's 15
    minutes stay inside the day (from ``start``, the session's 09:15 candle): a signal at 09:15 takes that candle's low,
    not yesterday's."""
    entry = float(d["close"].iloc[i])
    sl = round(float(d["low"].iloc[max(start, i - STOP_BARS + 1):i + 1].min()) - STOP_BUFFER, 2)
    risk = entry - sl
    if risk <= 0:
        return None
    tgt = round(entry + TARGET_R * risk, 2)
    hit, at, best = None, None, entry
    for t, lo, hi in zip(d.index[i + 1:], d["low"].iloc[i + 1:], d["high"].iloc[i + 1:]):
        if lo <= sl:
            hit, at = "sl", t.strftime("%H:%M")
            break
        if hi >= tgt:
            hit, at, best = "target", t.strftime("%H:%M"), tgt
            break
        best = max(best, float(hi))
    last = float(d["close"].iloc[-1])
    return {"entry": round(entry, 2), "sl": sl, "target": tgt, "risk_pct": round(100 * risk / entry, 2), "hit": hit,
            "hit_at": at, "r_now": round((last - entry) / risk, 2), "best": round(best, 2)}


def odds(t: str, risk_pct: float, key: str = "60") -> dict | None:
    """The historical rates for a signal at ``t`` (HH:MM) with a stop ``risk_pct`` % away: its time × stop group, else
    its time of day, else all signals (each needs ODDS_MIN_N). ``key`` "60", "55" or "50": the 5-minute RSI level (the
    file's top level is 60, "r5_55" / "r5_50" the others). None without the file."""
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


class _Off(Exception):
    """A part of the board that is switched off."""


def build(now: datetime) -> dict:
    from .scanner import fetch_intraday
    session = _session(now)
    if session is None:
        return {"ok": False, "error": "no 5-minute candles from Yahoo"}
    sl = shortlist(session, now)
    syms = [r["sym"] for r in sl]
    yahoo = fetch_intraday(syms, 3, period="5d", source="yahoo") if syms else {}
    try:                                                               # a candle Yahoo has not got yet: Groww's feed
        from .rsi60_live import fill
        intra, filled = fill(yahoo, session, now)
    except Exception:                                                  # noqa: BLE001
        log.warning("rsi60: no live candles", exc_info=True)
        intra, filled = yahoo, 0
    rows, missing, ok55, charts = [], [], {}, {}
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
        ok55[r["sym"]] = s.pop("_ok55")
        piv = r.get("piv")
        if piv and not 0.75 < s["open"] / piv["p"] < 1.35:              # a split or bonus today: yesterday's prices don't fit
            piv = None
        rows.append({"sym": r["sym"], "name": r["name"], **s, "piv": piv, "wk": None})
        try:
            d = _clean(df)
            d = d[d.index + M5 <= pd.Timestamp(now)]
            charts[r["sym"]] = chart(d)
            today = d[d.index.normalize() == pd.Timestamp(session)]
            if piv and r.get("wk"):
                rows[-1]["wk"] = week_day(r["wk"], session.isoformat(), float(today["high"].max()), float(today["low"].min()))
        except Exception:                                              # noqa: BLE001
            log.warning("rsi60: no chart for %s", r["sym"], exc_info=True)
    rows.sort(key=lambda x: (not x["all"], -(x["rsi_5"] or 0)))
    try:                                                               # Mr. Green: the top 5 followed, hold or exit
        from .rsi60_green import advise
        green = advise(rows, intra, session, now)
    except Exception as exc:                                           # noqa: BLE001
        log.warning("rsi60: Mr. Green failed", exc_info=True)
        green = {"error": f"{type(exc).__name__}: {exc}"}
    try:                                                               # Groww's feed candles against Yahoo's, still kept
        from .rsi60_live import compare
        live = compare(yahoo, session, now)
        if isinstance(live, dict):
            live["filled"] = filled
    except Exception as exc:                                           # noqa: BLE001
        log.warning("rsi60: live comparison failed", exc_info=True)
        live = {"error": f"{type(exc).__name__}: {exc}"}
    from .config import PAPER_BOOKS
    try:                                                               # the record book: 5 slots, ₹2,00,000, paper
        if not PAPER_BOOKS:                                            # switched off (config.PAPER_BOOKS)
            raise _Off
        from .rsi60_book import update
        frames = {}
        for sym in ok55:
            d = _clean(intra[sym])
            frames[sym] = d[d.index + M5 <= pd.Timestamp(now)]
        book = update(session, frames, ok55, final=session < now.date() or now.time() >= time(15, 30))
    except _Off:
        book = {"off": True}
    except Exception as exc:                                           # noqa: BLE001
        log.warning("rsi60: the record book failed", exc_info=True)
        book = {"error": f"{type(exc).__name__}: {exc}"}
    plan = picks(sl, session)
    if session < now.date() or now.time() >= time(15, 30):            # after the close (the 16:30 daily job, on
        try:                                                           # today's daily candles): the next session's
            nxt = _next_weekday(session)                               # shortlist now, not at 09:16 next to the plan;
            if data_asof(nxt) == session:                              # only once today's closes are downloaded
                plan = picks(shortlist(nxt, now), nxt)
        except Exception:                                              # noqa: BLE001
            log.warning("rsi60: next session's shortlist not built", exc_info=True)
    return {"session": session.isoformat(), "shortlist": len(sl), "rows": rows, "missing": missing,
            "passing": sum(x["all"] for x in rows), "passing_55": sum(x["r5_55"]["all"] for x in rows),
            "passing_50": sum(x["r5_50"]["all"] for x in rows), "green": green, "picks": plan,
            "book": book, "live": live, "charts": charts,
            "rules": {"level": LEVEL, "min_open": MIN_OPEN, "pre": PRE, "list": "NIFTY 500"}}


class Board:
    """Served from memory; rebuilt in the background at most every ``max_age`` seconds in market hours (an hour
    otherwise). The first request waits for nothing: it gets {"loading": true} until the first build is in."""

    def __init__(self, max_age: float = 240.0):
        import threading
        self.max_age, self.lock = max_age, threading.Lock()
        self.out: dict | None = None
        self.charts: dict = {"ok": False, "error": "no candles yet"}   # kept apart: only an opened row needs them
        self.t = self.started = 0.0
        self.busy = False

    def _run(self) -> None:
        import time as _time
        try:
            now = datetime.now(IST).replace(tzinfo=None)
            out = {"ok": True, "computed": datetime.now(IST).strftime("%H:%M:%S"), **build(now)}
            self.charts = {"ok": True, "session": out.get("session"), "charts": out.pop("charts", {})}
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
