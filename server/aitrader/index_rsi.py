"""NIFTY 50 and BANK NIFTY: RSI 14 crossing its smoothed line (the RSI 60 page's "Indexes" tab). Watch only.

The user's rule (23 Dec 2026, translated from Hindi):
    BUY    RSI 14 crosses ABOVE its smoothed line with the crossing point below 30
    SELL   RSI 14 crosses BELOW its smoothed line with the crossing point above 60
           (70 until the user asked for 60 on 23 Dec 2026: 3 to 4 times as many sells, still no reliable profit)
The smoothed line is the simple average (SMA 14) of the RSI, the usual chart setting: it was the RMA 14 of the RSI
Reversal board (srsi.py) until the user's chart crossed two 15-minute candles earlier on 22 Dec 2026. The crossing point is
where the two lines meet on the chart, not RSI at the end of that candle: BANK NIFTY on 22 Dec 2026 crossed at 24 but
ended the candle at 32 (user: "it was around 25 so it is below 30 ... it should be a signal"). Finished candles only. No timeframe was named, so 5 and 15 minutes are both kept;
30 minutes came later that day (user: "add 30 min timeframe also in index").

Tested on 2020-01-01 – 2026-12-04, entry at the next candle's open, out at 15:15, before charges (TEST): rare, and no
average is reliably away from zero, so nothing here is an order or a paper trade.

Each user can set their own limits on the page (user, 23 Dec 2026: "add customized upper limit and lower limit per
user"): "crosses" has every cross up below 50 and down above 50, and the page keeps those beyond the user's limits
(production/src/lib/index-levels.ts). "signals", "test" and "odds" stay at LOW / HIGH.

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
FRAMES = (5, 15, 30)
CLOSE = pd.Timedelta(hours=15, minutes=30)
CHART_BARS, SIGNALS = 100, 10
MID = 50.0                                                         # a user's limits: lower up to it, upper from it
# (index, minutes, side) → signals, average % to 15:15, ± 95 %
TEST = {"NIFTY 50": {"5": {"buy": [489, -0.10, 0.07], "sell": [2872, -0.01, 0.02]}, "15": {"buy": [223, 0.01, 0.12], "sell": [1067, 0.02, 0.03]}, "30": {"buy": [93, 0.12, 0.16], "sell": [502, 0.02, 0.04]}},
        "NIFTY BANK": {"5": {"buy": [452, -0.12, 0.10], "sell": [2557, -0.03, 0.03]}, "15": {"buy": [202, 0.17, 0.16], "sell": [977, 0.03, 0.05]}, "30": {"buy": [90, 0.14, 0.21], "sell": [462, 0.04, 0.06]}}}


# with plan()'s levels, the same history: signals, % that reached the target first, % the SL first (the rest neither by
# 15:15). On average −0.15 to +0.06R at 5 minutes and −0.03 to +0.01R at 15, before charges: no reliable edge
ODDS = {"NIFTY 50": {"5": {"buy": [482, 23, 62], "sell": [2864, 27, 61]}, "15": {"buy": [221, 17, 46], "sell": [1066, 21, 50]}, "30": {"buy": [93, 9, 25], "sell": [502, 13, 29]}},
        "NIFTY BANK": {"5": {"buy": [449, 24, 64], "sell": [2556, 29, 56]}, "15": {"buy": [197, 15, 46], "sell": [977, 19, 45]}, "30": {"buy": [90, 16, 23], "sell": [462, 9, 30]}}}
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


def bars(df5: pd.DataFrame, minutes: int) -> tuple[pd.DataFrame, pd.DatetimeIndex]:
    """Candles of ``minutes`` and when each ends. They count from 09:15, as on Groww's and TradingView's charts, so the
    last one at 30 minutes is short: 15:15 to 15:30."""
    b = df5
    if minutes > 5:
        b = df5.resample(f"{minutes}min", offset="15min").agg({"open": "first", "high": "max", "low": "min", "close": "last"}).dropna()
    return b, pd.DatetimeIndex(np.minimum(b.index + pd.Timedelta(minutes=minutes), b.index.normalize() + CLOSE))


def frame(df5: pd.DataFrame, minutes: int, now: datetime) -> dict | None:
    """One index on one timeframe, from its finished candles only."""
    b, end = bars(df5, minutes)
    over = end <= pd.Timestamp(now)
    b, end = b[over], end[over]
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
    done = df5[df5.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now)]
    by_day = {k: g for k, g in done.groupby(done.index.normalize())}

    def cross(i: int) -> list:
        """[candles ago, side, day, time, price, level, SL, target, hit, hit at, exit, open, high, low, best], short as there are hundreds."""
        side = "buy" if ups[i] else "sell"
        p = plan(b, i, side, end[i], by_day.get(end[i].normalize(), done.iloc[:0]), pd.Timestamp(now))
        return [int(len(b) - 1 - i), side, end[i].date().isoformat(), end[i].strftime("%H:%M"), round(c[i], 2), round(float(lv[i]), 2),
                *(p.get(k) for k in ("sl", "target", "hit", "hit_at", "exit")), *(round(float(b[k].iloc[i]), 2) for k in ("open", "high", "low")), p.get("best")]
    return {"at": end[-1].strftime("%H:%M"), "rsi": _f(r[-1]), "ma": _f(m[-1]),
            "st": [round(float(x), 6) for x in (c[-1], ag[-1], al[-1], r[-1], m[-1], r[-MA + 1:].sum())],
            "signals": [{"side": "buy" if buy[i] else "sell", "day": end[i].date().isoformat(), "at": end[i].strftime("%H:%M"),
                         "price": round(c[i], 2), "rsi": _f(lv[i]), "today": end[i].date() == today,
                         "ohl": [round(float(b[k].iloc[i]), 2) for k in ("open", "high", "low")],  # its candle; the close is the price
                         **plan(b, i, "buy" if buy[i] else "sell", end[i], done, pd.Timestamp(now))} for i in reversed(hits)],
            "crosses": [cross(i) for i in np.flatnonzero(ups | downs)[::-1]],
            "chart": {"t": [t.strftime("%d %b %H:%M") for t in w.index],
                      **{k[0]: [round(float(x), 2) for x in w[k]] for k in ("open", "high", "low", "close")},
                      "rsi": [_f(x) for x in r[first:]], "ma": [_f(x) for x in m[first:]],
                      "marks": [[int(i - first), "buy" if buy[i] else "sell"] for i in hits if i >= first]}}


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


def board(data: dict[str, pd.DataFrame], now: datetime, closes: dict[str, float] | None = None) -> dict:
    """The tab's answer from ``IndexIntraday.get()``'s 5-minute candles (IST, no time zone)."""
    now = now.replace(tzinfo=None)
    rows = []
    for name, shown in NAMES.items():
        d = data.get(name)
        if d is None or d.empty:
            continue
        d = d[~d.index.duplicated()].sort_index().between_time("09:15", "15:29")
        d = d[d.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now)]
        tf = {str(n): f for n in FRAMES if (f := frame(d, n, now))}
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
    return {"ok": True, "computed": now.strftime("%H:%M:%S"), "session": max(r["day"] for r in rows), "low": LOW, "high": HIGH, "rows": rows}
