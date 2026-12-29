"""NIFTY 50 and BANK NIFTY: RSI 14 crossing its smoothed line (the RSI 60 page's "Indexes" tab). Watch only.

The user's rule (23 Dec 2026, translated from Hindi):
    BUY    RSI 14 crosses ABOVE its smoothed line with the crossing point below 30
    SELL   RSI 14 crosses BELOW its smoothed line with the crossing point above 60
           (70 until the user asked for 60 on 23 Dec 2026: 3 to 4 times as many sells, still no reliable profit)
The smoothed line is the simple average (SMA 14) of the RSI, the usual chart setting: it was the RMA 14 of the RSI
Reversal board (srsi.py) until the user's chart crossed two 15-minute candles earlier on 22 Dec 2026. The crossing point is
where the two lines meet on the chart, not RSI at the end of that candle: BANK NIFTY on 22 Dec 2026 crossed at 24 but
ended the candle at 32 (user: "it was around 25 so it is below 30 ... it should be a signal"). Finished candles only. No timeframe was named, so 5 and 15 minutes are both kept;
30 minutes came later that day (user: "add 30 min timeframe also in index"), 4 hours and 1 day on 28 Dec 2026 ("add 4hr and
1 day time frame also in index for all"): SWING, on the candles of index_long.py. These are held over days, so their SL and target
have no 15:15 exit: a signal stays open until one of the two is reached.

Waiting / confirmed / cancelled (user, 29 Dec 2026, of the EMA rule's: "add in other also"): a cross is confirmed once the RSI is GAP
points from its line; until then it waits, up to PATIENCE candles of the same day, and the RSI crossing back cancels it (hold()).
Entry, SL and target are from the candle that confirmed it. 2020-26, 5 minutes: crosses that turn back within 6 candles 45 % -> 35 %,
the average about the same. With MACD on, MACD agreeing is what confirms it, without the GAP.

Tested on 2020-01-01 – 2026-12-04, entry at the next candle's open, out at 15:15, before charges (TEST): rare, and no
average is reliably away from zero, so nothing here is an order or a paper trade.

Each user can set their own limits on the page (user, 23 Dec 2026: "add customized upper limit and lower limit per
user"): "crosses" has every cross up below 50 and down above 50, and the page keeps those beyond the user's limits
(production/src/lib/index-levels.ts). "signals", "test" and "odds" stay at LOW / HIGH.

With MACD (user, 28 Dec 2026: "in index tab, add macd 9 21 9 combo also as toggle in rsi one"): a switch beside those limits, off
unless the user turns it on. A cross then counts on the first candle on which MACD 9/21/9 is on its side of its signal line too
(agree()), while the RSI stays on its own; entry, SL and target are from that candle. "macd" has these for every cross in
"crosses". Tested at every limit (runs/index_macd_odds.py): no reliable profit, and no better than without it.

Between boards the page moves the price and the RSI itself with the 20-second prices (user, 23 Dec 2026: "these values
also can be update 20sec"): "st" is the state after the last finished candle, [close, average gain, average loss,
RSI, smoothed line, sum of the last 13 RSIs].
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, time
from pathlib import Path

import numpy as np
import pandas as pd

from .gfs15 import wilder_states
from .srsi import _f, _lines

log = logging.getLogger(__name__)
CLOSES = Path("runs/index_close.json")                             # {"day", "close": {name: yesterday's official close}}
GROWW = {"NIFTY 50": "NSE_NIFTY", "NIFTY BANK": "NSE_BANKNIFTY"}
NAMES = {"NIFTY 50": "NIFTY 50", "NIFTY BANK": "BANK NIFTY"}       # index_intraday.py's name → shown
LOW, HIGH = 30.0, 60.0
MA = 14
GAP, PATIENCE = 2.0, 6                                              # RSI points from its line; candles a cross may wait
FRAMES = (5, 15, 30)
SWING = (240, 1440)                                                # held over days; their candles: index_long.py
CLOSE = pd.Timedelta(hours=15, minutes=30)
CHART_BARS, SIGNALS = 100, 10
FAST, SLOW, SIGNAL = 9, 21, 9                                      # MACD
MID = 50.0                                                         # a user's limits: lower up to it, upper from it
# (index, minutes, side) → signals, average % to 15:15, ± 95 %
TEST = {"NIFTY 50": {"5": {"buy": [437, -0.1, 0.08], "sell": [2325, -0.01, 0.02]}, "15": {"buy": [180, 0.05, 0.14], "sell": [847, 0.02, 0.03]}, "30": {"buy": [82, 0.11, 0.17], "sell": [404, 0.04, 0.05]}},
        "NIFTY BANK": {"5": {"buy": [388, -0.08, 0.1], "sell": [2125, -0.01, 0.03]}, "15": {"buy": [171, 0.1, 0.17], "sell": [791, 0.02, 0.05]}, "30": {"buy": [79, 0.14, 0.22], "sell": [358, 0.05, 0.07]}}}


# with plan()'s levels, the same history: signals, % that reached the target first, % the SL first (the rest neither by
# 15:15). On average −0.15 to +0.06R at 5 minutes and −0.03 to +0.01R at 15, before charges: no reliable edge
ODDS = {"NIFTY 50": {"5": {"buy": [437, 20, 63], "sell": [2324, 25, 61]}, "15": {"buy": [180, 16, 42], "sell": [847, 19, 43]}, "30": {"buy": [82, 5, 23], "sell": [404, 9, 24]}},
        "NIFTY BANK": {"5": {"buy": [388, 22, 62], "sell": [2125, 26, 55]}, "15": {"buy": [171, 10, 41], "sell": [791, 17, 39]}, "30": {"buy": [79, 10, 19], "sell": [358, 6, 23]}}}
# 4 hours (2020-26) and 1 day (2007-26), runs/index_swing_odds.py: from the next open to the SL or the target, whenever it came.
# Few signals and no result reliably away from zero; TEST's last two columns are % and its ± 95 %
SWING_TEST = {"NIFTY 50": {"240": {"buy": [6, 0.99, 5.57], "sell": [82, 0.07, 0.39]}, "1440": {"buy": [6, 10.23, 14.62], "sell": [120, -0.54, 0.46]}},
              "NIFTY BANK": {"240": {"buy": [5, 0.15, 12.55], "sell": [72, 0.06, 0.67]}, "1440": {"buy": [7, 1.5, 8.93], "sell": [106, -0.74, 0.7]}}}
SWING_ODDS = {"NIFTY 50": {"240": {"buy": [6, 50, 50], "sell": [82, 38, 62]}, "1440": {"buy": [6, 50, 50], "sell": [120, 27, 73]}},
              "NIFTY BANK": {"240": {"buy": [5, 20, 80], "sell": [72, 38, 62]}, "1440": {"buy": [7, 29, 71], "sell": [106, 24, 76]}}}
for _n in SWING_TEST:
    TEST[_n].update(SWING_TEST[_n])
    ODDS[_n].update(SWING_ODDS[_n])
STOP_BARS, TARGET_R, OUT = 10, 2.0, time(15, 15)


def plan(b: pd.DataFrame, i: int, side: str, end: pd.Timestamp, df5: pd.DataFrame, now: pd.Timestamp) -> dict:
    """SL and target of the signal on candle ``i`` of ``b`` (user, 23 Dec 2026: "when signal come can we add target and
    sl with odds"): the low (a sell: high) of the last 10 candles, and twice that risk the other way. Then what came
    first on the 5-minute candles until 15:15; both in one candle counts as the SL. {} too late in the day.
    ``best``: the closest it came to the target on the way, the entry if it never went that way. The candle that hit the
    SL is left out: nothing says which came first in it."""
    out = end.normalize() + pd.Timedelta(hours=OUT.hour, minutes=OUT.minute)
    s, entry = (1 if side == "buy" else -1), float(b["close"].iloc[i])
    w = b.iloc[max(0, i - STOP_BARS + 1):i + 1]
    sl = float(w["low"].min() if s > 0 else w["high"].max())
    risk = s * (entry - sl)
    if end >= out or risk <= 0.0002 * entry:
        return {}
    tgt = entry + s * TARGET_R * risk
    after = df5[(df5.index >= end) & (df5.index < out)]
    p = {"sl": round(sl, 2), "target": round(tgt, 2), "hit": None, "hit_at": None, "exit": None, "best": round(entry, 2)}
    for t, lo, hi in zip(after.index, after["low"], after["high"]):
        hit = "sl" if (lo <= sl if s > 0 else hi >= sl) else "target" if (hi >= tgt if s > 0 else lo <= tgt) else None
        if hit:
            return {**p, "hit": hit, "hit_at": t.strftime("%H:%M"), "exit": p[hit], **({"best": p["target"]} if hit == "target" else {})}
        p["best"] = round(max(p["best"], float(hi)) if s > 0 else min(p["best"], float(lo)), 2)
    if now >= out and len(after):
        return {**p, "hit": "out", "hit_at": OUT.strftime("%H:%M"), "exit": round(float(after["close"].iloc[-1]), 2)}
    return p


def swing_plan(b: pd.DataFrame, i: int, side: str, now_px: tuple[float, float] | None = None) -> dict:
    """plan() for 4 hours and 1 day: the same SL and target, followed on the later candles of ``b`` for as long as it takes, then
    on ``now_px``, the (low, high) since the last finished one. ``hit_day``: the day it was reached, as that can be any later one."""
    s, entry = (1 if side == "buy" else -1), float(b["close"].iloc[i])
    w = b.iloc[max(0, i - STOP_BARS + 1):i + 1]
    sl = float(w["low"].min() if s > 0 else w["high"].max())
    risk = s * (entry - sl)
    if risk <= 0.0002 * entry:
        return {}
    tgt = entry + s * TARGET_R * risk
    p = {"sl": round(sl, 2), "target": round(tgt, 2), "hit": None, "hit_at": None, "hit_day": None, "exit": None, "best": round(entry, 2)}
    lo, hi = (b[k].to_numpy(float)[i + 1:] for k in ("low", "high"))
    ends = b.index[i + 1:]
    if now_px:
        lo, hi, ends = np.r_[lo, now_px[0]], np.r_[hi, now_px[1]], [*ends, None]
    for t, a, z in zip(ends, lo, hi):
        hit = "sl" if (a <= sl if s > 0 else z >= sl) else "target" if (z >= tgt if s > 0 else a <= tgt) else None
        if hit:
            return {**p, "hit": hit, "hit_day": t.date().isoformat() if t is not None else None, "exit": p[hit], **({"best": p["target"]} if hit == "target" else {})}
        p["best"] = round(max(p["best"], float(z)) if s > 0 else min(p["best"], float(a)), 2)
    return p


def planner(b: pd.DataFrame, end: pd.DatetimeIndex, minutes: int, df5: pd.DataFrame, now: datetime):
    """``at(i, side)``: the levels of a signal on candle ``i`` and what became of them, whichever timeframe it is."""
    done = df5[df5.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now)]
    if minutes in SWING:
        since = done[done.index >= end[-1]]
        px = (float(since["low"].min()), float(since["high"].max())) if len(since) else None
        day = done.index[-1].date().isoformat() if len(done) else None

        def swing(i: int, side: str) -> dict:
            p = swing_plan(b, i, side, px)
            return {**p, "hit_day": day} if p.get("hit") and not p["hit_day"] else p
        return swing
    by_day = {k: g for k, g in done.groupby(done.index.normalize())}
    return lambda i, side: plan(b, i, side, end[i], by_day.get(end[i].normalize(), done.iloc[:0]), pd.Timestamp(now))


def cross_level(r0, m0, r1, m1):
    """The RSI level where the RSI and its line, straight from one candle to the next, meet (rsi60-index.tsx has it too)."""
    with np.errstate(invalid="ignore", divide="ignore"):
        return r0 + (r1 - r0) * (m0 - r0) / ((m0 - r0) + (r1 - m1))


def crosses(close: np.ndarray, low: float | None = None, high: float | None = None) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """RSI, its smoothed line, the candles that give a buy / a sell (at LOW / HIGH unless given), and the level of each cross."""
    low, high = LOW if low is None else low, HIGH if high is None else high
    r = _lines(close)[0]
    m = pd.Series(r).rolling(MA).mean().to_numpy()
    p, q = r - m, np.r_[np.nan, (r - m)[:-1]]
    with np.errstate(invalid="ignore"):
        up, dn = (p > 0) & (q <= 0), (p < 0) & (q >= 0)
    at = np.full(len(r), np.nan)
    at[1:] = cross_level(r[:-1], m[:-1], r[1:], m[1:])
    with np.errstate(invalid="ignore"):
        return r, m, up & (at < low), dn & (at > high), at


def macd(close: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """EMA 9, EMA 21, MACD (the first less the second) and its signal line (EMA 9 of it)."""
    ema = lambda v, n: pd.Series(v).ewm(span=n, adjust=False).mean().to_numpy()  # noqa: E731
    f, s = ema(close, FAST), ema(close, SLOW)
    return f, s, f - s, ema(f - s, SIGNAL)


def hold(side: str, lead: np.ndarray, osc: np.ndarray, need: np.ndarray, day: np.ndarray, i: int, over: bool = False) -> tuple[str, int, str | None]:
    """What became of the signal on candle ``i``, for every index rule: (state, the candle that decided it or the latest one, why
    cancelled). ``lead``: the gap that must reach ``need``; ``osc``: RSI less its line; both must stay on the signal's side.
    ``over``: the last candle's day is done. Why: "back" a pair crossed back, "slow" the gap stayed too small, for PATIENCE
    candles or to the end of the day."""
    s, n = 1 if side == "buy" else -1, len(day)
    for j in range(i, min(i + PATIENCE + 1, n)):
        if day[j] != day[i]:
            return "cancelled", j - 1, "slow"
        if not (s * lead[j] > 0 and s * osc[j] > 0):
            return "cancelled", j, "back"
        if s * lead[j] >= need[j]:
            return "confirmed", j, None
    j = min(i + PATIENCE, n - 1)
    return ("cancelled", j, "slow") if over or j < n - 1 or j == i + PATIENCE else ("waiting", j, None)


def agree(i: int, side: str, osc: np.ndarray, hist: np.ndarray, day: np.ndarray) -> tuple[str, int]:
    """What MACD makes of the RSI's cross on candle ``i``: ("yes", the first candle on which it is on the same side),
    ("no", the candle on which the RSI crossed back, or the day's last), or ("waiting", the latest candle). ``osc``: RSI less
    its line; ``hist``: MACD less its signal line; ``day``: each candle's day, all the same where a signal may wait overnight."""
    s = 1 if side == "buy" else -1
    for j in range(i, len(osc)):
        if day[j] != day[i]:
            return "no", j - 1
        if not s * osc[j] > 0:
            return "no", j
        if s * hist[j] > 0:
            return "yes", j
    return "waiting", len(osc) - 1


def bars(df5: pd.DataFrame, minutes: int) -> tuple[pd.DataFrame, pd.DatetimeIndex]:
    """Candles of ``minutes`` and when each ends. They count from 09:15, as on Groww's and TradingView's charts, so the
    last one at 30 minutes is short: 15:15 to 15:30. 4 hours: 09:15 to 13:15 and 13:15 to 15:30."""
    b = df5
    if minutes > 5:
        b = df5.resample(f"{minutes}min", offset="9h15min" if minutes in SWING else "15min").agg({"open": "first", "high": "max", "low": "min", "close": "last"}).dropna()
    return b, ends(b.index, minutes)


def ends(start: pd.DatetimeIndex, minutes: int) -> pd.DatetimeIndex:
    return pd.DatetimeIndex(np.minimum(start + pd.Timedelta(minutes=minutes), start.normalize() + CLOSE))


def candles_of(df5: pd.DataFrame, minutes: int, now: datetime, long: pd.DataFrame | None = None) -> tuple[pd.DataFrame, pd.DatetimeIndex]:
    """The finished candles of a timeframe and when each ended; ``long``: index_long.py's, for 4 hours and 1 day."""
    b, end = bars(df5, minutes) if long is None else (long, ends(long.index, minutes))
    over = end <= pd.Timestamp(now)
    return b[over], end[over]


def frame(df5: pd.DataFrame, minutes: int, now: datetime, long: pd.DataFrame | None = None) -> dict | None:
    """One index on one timeframe, from its finished candles only."""
    b, end = candles_of(df5, minutes, now, long)
    if len(b) < 60:
        return None
    c = b["close"].to_numpy(float)
    r, m, buy, sell, lv = crosses(c)
    if np.isnan(r[-1]) or np.isnan(m[-1]):
        return None
    ag, al = wilder_states(c, 14)
    today = b.index[-1].date()
    hits = [i for i in np.flatnonzero(buy | sell)][-SIGNALS:]
    _, _, ups, downs, _ = crosses(c, MID, MID)
    first = max(0, len(b) - CHART_BARS)
    w = b.iloc[first:]
    levels = planner(b, end, minutes, df5, now)

    fast, slow, line, signal = macd(c)
    swing = minutes in SWING
    day = np.zeros(len(b)) if swing else b.index.normalize().to_numpy()
    both = {int(i): agree(int(i), "buy" if ups[i] else "sell", r - m, line - signal, day) for i in np.flatnonzero(ups | downs)}
    over_day = not swing and (end[-1].strftime("%H:%M") >= "15:30" or pd.Timestamp(now).date() != today)
    at_cross = {j: i for i, (state, j) in both.items() if state == "yes"}
    wait = next((i for i, (state, _) in both.items() if state == "waiting"), None) if not over_day else None
    osc, need = r - m, np.full(len(b), GAP)
    held = {int(i): hold("buy" if ups[i] else "sell", osc, osc, need, day, int(i), over_day) for i in np.flatnonzero(ups | downs)}

    def fate(state: str, j: int, why: str | None) -> list:
        return [state, end[j].date().isoformat(), end[j].strftime("%H:%M"), why, round(abs(float(osc[j])), 1)]

    def cross(i: int, at: int | None = None) -> list:
        """[candles ago, side, day, time, price, level, SL, target, hit, hit at, exit, open, high, low, best, hit day], short as
        there are hundreds. ``at``: the RSI's cross, when MACD agreed on candle ``i``; its day and time are then added. Without it
        two blanks, then [state, day and time of the candle that decided it, why cancelled, the gap there]; price and levels are
        that candle's once confirmed, the rest the cross's own."""
        side, i0 = "buy" if ups[i if at is None else at] else "sell", i if at is None else at
        state, k, why = held[i] if at is None else ("confirmed", i, None)
        p = levels(k, side) if state == "confirmed" else {}
        return [int(len(b) - 1 - i), side, end[i].date().isoformat(), end[i].strftime("%H:%M"), round(c[k if state == "confirmed" else i], 2), round(float(lv[i0]), 2),
                *(p.get(k) for k in ("sl", "target", "hit", "hit_at", "exit")), *(round(float(b[k].iloc[i]), 2) for k in ("open", "high", "low")), p.get("best"), p.get("hit_day"),
                *([None, None, *fate(state, k, why)] if at is None else [end[at].date().isoformat(), end[at].strftime("%H:%M")])]

    def off(i: int) -> list:
        """cross() of one MACD has not agreed with: it waits, or the RSI crossed back ("back") or the day ended ("slow") first."""
        state, j = both[i]
        side = "buy" if ups[i] else "sell"
        why = None if i == wait else "slow" if (1 if side == "buy" else -1) * osc[j] > 0 else "back"
        return [int(len(b) - 1 - i), side, end[i].date().isoformat(), end[i].strftime("%H:%M"), round(c[i], 2), round(float(lv[i]), 2),
                *[None] * 5, *(round(float(b[k].iloc[i]), 2) for k in ("open", "high", "low")), None, None, None, None,
                *fate("waiting" if i == wait else "cancelled", j, why)]

    def usual(i: int) -> dict:
        """One at the usual limits: day, at and rsi are the cross's; price and levels the candle's that confirmed it."""
        side, (state, j, why) = "buy" if buy[i] else "sell", held[i]
        w, day_, at, _, gap = fate(state, j, why)
        ok = state == "confirmed"
        return {"side": side, "day": end[i].date().isoformat(), "at": end[i].strftime("%H:%M"), "price": round(c[j if ok else i], 2), "rsi": _f(lv[i]),
                "today": end[j if ok else i].date() == today, "ohl": [round(float(b[k].iloc[i]), 2) for k in ("open", "high", "low")],  # its candle's
                "close": round(c[i], 2), "state": w, "state_day": day_, "state_at": at, "why": why, "gap": gap, "need": GAP,
                **(levels(j, side) if ok else {})}
    return {"at": end[-1].strftime("%H:%M"), "day": today.isoformat(), "rsi": _f(r[-1]), "ma": _f(m[-1]),
            "st": [round(float(x), 6) for x in (c[-1], ag[-1], al[-1], r[-1], m[-1], r[-MA + 1:].sum())],
            "signals": [usual(int(i)) for i in reversed(hits)],
            "crosses": [cross(i) for i in np.flatnonzero(ups | downs)[::-1]],
            "macd": [cross(j, i) for j, i in sorted(at_cross.items(), reverse=True)],
            "macd_off": [off(i) for i, (state, _) in sorted(both.items(), reverse=True) if state != "yes"],
            # a cross MACD has not agreed with yet: [side, day, time, level]
            "macd_wait": None if wait is None else ["buy" if ups[wait] else "sell", end[wait].date().isoformat(), end[wait].strftime("%H:%M"), round(float(lv[wait]), 2)],
            "macd_st": [round(float(v[-1]), 6) for v in (fast, slow, signal)],
            "chart": {"t": [t.strftime("%d %b" if minutes == 1440 else "%d %b %H:%M") for t in w.index],
                      **{k[0]: [round(float(x), 2) for x in w[k]] for k in ("open", "high", "low", "close")},
                      "rsi": [_f(x) for x in r[first:]], "ma": [_f(x) for x in m[first:]],
                      "macd": [round(float(x), 2) for x in line[first:]], "macd_sig": [round(float(x), 2) for x in signal[first:]],
                      "marks": [[int(i - first), "buy" if buy[i] else "sell", held[i][0]] for i in hits if i >= first]}}


def official_close(now: datetime, g=None) -> dict[str, float]:
    """Yesterday's official close of each index, as Groww shows its % change (user, 23 Dec 2026): the last 5-minute
    candle ends some points away from it. Asked once a day and only while the market trades, because after the close the
    same field can turn into today's; kept on disk for the rest of the day. {} when unknown: board() uses the candle."""
    day = now.date().isoformat()
    try:
        held = json.loads(CLOSES.read_text())
        if held["day"] == day and all(held["close"].get(n) for n in GROWW):
            return held["close"]
    except (OSError, ValueError, KeyError):
        pass
    if now.weekday() >= 5 or not time(9, 16) <= now.time() < time(15, 29):
        return {}
    try:
        if g is None:
            from .scanner import _groww
            g = _groww()
        got = g.get_ohlc(tuple(GROWW.values()), segment=g.SEGMENT_CASH, timeout=10) or {}
        out = {n: float(got[s]["close"]) for n, s in GROWW.items() if (got.get(s) or {}).get("close")}
        if len(out) == len(GROWW):
            CLOSES.parent.mkdir(parents=True, exist_ok=True)
            CLOSES.write_text(json.dumps({"day": day, "close": out}))
        return out
    except Exception as exc:                                             # noqa: BLE001
        log.info("index closes skipped: %s", str(exc)[:120])
        return {}


def board(data: dict[str, pd.DataFrame], now: datetime, closes: dict[str, float] | None = None, long: dict | None = None) -> dict:
    """The tab's answer from ``IndexIntraday.get()``'s 5-minute candles (IST, no time zone); ``long``: index_long.history()."""
    now = now.replace(tzinfo=None)
    rows = []
    for name, shown in NAMES.items():
        d = data.get(name)
        if d is None or d.empty:
            continue
        d = d[~d.index.duplicated()].sort_index().between_time("09:15", "15:29")
        d = d[d.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now)]
        more = (long or {}).get(name) or {}
        tf = {str(n): f for n in (*FRAMES, *more) if (f := frame(d, n, now, more.get(n)))}
        if not tf:
            continue
        last, day = float(d["close"].iloc[-1]), d.index[-1].normalize()
        before = d["close"][d.index < day]
        prev = float(before.iloc[-1]) if len(before) else None
        off = (closes or {}).get(name) if day.date() == now.date() else None
        if off and (prev is None or abs(off / prev - 1) < 0.01):           # 1 % apart is not the same day's close
            prev = off
        rows.append({"name": shown, "day": day.date().isoformat(), "price": round(last, 2),
                     "prev": round(prev, 2) if prev else None,
                     "chg": round(100 * (last / prev - 1), 2) if prev else None, "tf": tf, "test": TEST[name], "odds": ODDS[name]})
    if not rows:
        return {"ok": False, "error": "no index candles yet"}
    return {"ok": True, "computed": now.strftime("%H:%M:%S"), "session": max(r["day"] for r in rows), "low": LOW, "high": HIGH, "gap": GAP, "patience": PATIENCE, "rows": rows}
