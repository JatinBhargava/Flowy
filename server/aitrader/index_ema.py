"""NIFTY 50 and BANK NIFTY: EMA 9 crossing EMA 21 together with RSI crossing its SMA (the website's "Index EMA" page).
Watch only: nothing here is an order or a paper trade.

The user's rule (25 Dec 2026: "ema 9 cross ema 21 upward and rsi cross sma upward - buy and 9 cross 21 ema downwards, rsi
cross sma downwards - sell, new page also show signals"):
    BUY    EMA 9 crosses above EMA 21 and RSI 14 crosses above its SMA 14
    SELL   EMA 9 crosses below EMA 21 and RSI 14 crosses below its SMA 14
The two crosses seldom land on one candle (the RSI turns first), so both must come within WINDOW candles, in either order,
and both must still hold: the signal is the candle that completes the pair (ema_rsi.py's reading of the user's earlier
EMA 5/15 + RSI rule). The RSI line is the simple average of 14, as on the Index tab. Finished candles only.

The gap note (user, 27 Dec 2026: "remove that .1 atr gap condition keep it as optional like it will just show as notification
and use .05 not .1"): each signal says whether EMA 9 and 21 got GAP x ATR 14 apart within PATIENCE candles. Information only:
it never delays, blocks or cancels a signal. 2020-26, 5 minutes: 26 % of all signals flip within 6 candles, 19 % of those that
get the gap; the average trade is the same (runs/index_ema_false.py).

SL, target and result: index_rsi.plan (the last 10 candles' low / high, twice that risk, out at 15:15).
TEST and ODDS: 2020-01-01 to 2026-12-04, runs/index_ema_odds.py, before charges: no average is reliably away from zero.
"""
from __future__ import annotations

from datetime import datetime

import numpy as np
import pandas as pd

from .index_rsi import FRAMES, MA, NAMES, bars, plan
from .srsi import _f, _lines

FAST, SLOW, WINDOW = 9, 21, 3
GAP, ATR, PATIENCE = 0.05, 14, 6                                  # the gap note only
WARM = 60                                                          # candles before EMA 21 has forgotten where it began
CHART_BARS, SIGNALS = 100, 20
# {index: {minutes: {side: [signals, average % from the next open to 15:15, ± 95 %]}}}
TEST = {"NIFTY 50": {"5": {"buy": [1131, 0.0, 0.03], "sell": [1072, 0.0, 0.04]}, "15": {"buy": [320, 0.07, 0.09], "sell": [296, 0.02, 0.07]}, "30": {"buy": [145, 0.01, 0.12], "sell": [137, 0.07, 0.16]}},
        "NIFTY BANK": {"5": {"buy": [1178, 0.02, 0.04], "sell": [1147, -0.01, 0.05]}, "15": {"buy": [295, 0.06, 0.1], "sell": [273, 0.07, 0.1]}, "30": {"buy": [151, 0.07, 0.14], "sell": [157, 0.05, 0.12]}}}
# the same, with plan()'s levels: [signals, % that reached the target first, % the SL first]
ODDS = {"NIFTY 50": {"5": {"buy": [1131, 14, 41], "sell": [1072, 20, 40]}, "15": {"buy": [320, 5, 21], "sell": [296, 3, 24]}, "30": {"buy": [145, 1, 16], "sell": [137, 1, 9]}},
        "NIFTY BANK": {"5": {"buy": [1178, 15, 39], "sell": [1147, 17, 43]}, "15": {"buy": [295, 7, 18], "sell": [273, 8, 19]}, "30": {"buy": [151, 4, 12], "sell": [157, 3, 8]}}}


def _cross(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    p = a - b
    q = np.r_[np.nan, p[:-1]]
    with np.errstate(invalid="ignore"):
        return (p > 0) & (q <= 0), (p < 0) & (q >= 0)


def _recent(x: np.ndarray, n: int) -> np.ndarray:
    return pd.Series(x.astype(float)).rolling(n, min_periods=1).max().to_numpy() > 0


def lines(close: np.ndarray) -> dict:
    """EMA 9, EMA 21, RSI, its line, the candles of each cross, and the buy / sell signals."""
    s = pd.Series(close)
    f, sl = (s.ewm(span=n, adjust=False).mean().to_numpy() for n in (FAST, SLOW))
    r = _lines(close)[0]
    m = pd.Series(r).rolling(MA).mean().to_numpy()
    e_up, e_dn = _cross(f, sl)
    r_up, r_dn = _cross(r, m)
    with np.errstate(invalid="ignore"):
        buy = _recent(e_up, WINDOW) & _recent(r_up, WINDOW) & (f > sl) & (r > m)
        sell = _recent(e_dn, WINDOW) & _recent(r_dn, WINDOW) & (f < sl) & (r < m)
    ready = np.arange(len(close)) >= WARM
    buy, sell = (x & ~np.r_[False, x[:-1]] & ready for x in (buy, sell))
    return {"fast": f, "slow": sl, "rsi": r, "ma": m, "e_up": e_up, "e_dn": e_dn, "r_up": r_up, "r_dn": r_dn, "buy": buy, "sell": sell}


def atr(b: pd.DataFrame) -> np.ndarray:
    """ATR 14 (Wilder), carried over from day to day but without the overnight gap: the first candle counts its own range."""
    h, l, c = (b[k].to_numpy(float) for k in ("high", "low", "close"))
    day = b.index.normalize().to_numpy()
    before = np.r_[np.nan, c[:-1]]
    before[np.r_[True, day[1:] != day[:-1]]] = np.nan
    tr = np.fmax(h - l, np.fmax(abs(h - before), abs(l - before)))
    return pd.Series(tr).ewm(alpha=1 / ATR, adjust=False).mean().to_numpy()


def gap_note(x: dict, need: np.ndarray, day: np.ndarray, i: int, over: bool = False) -> tuple[str, int]:
    """The gap after the signal on candle ``i``: (what, the candle that decided it or the latest one). "clear" it got as wide
    as ``need``; "small" not yet; "back" a pair crossed back first; "stayed" small for PATIENCE candles or to the end of the
    day. ``over``: the last candle's day is done."""
    s = 1 if x["buy"][i] else -1
    gap, osc = s * (x["fast"] - x["slow"]), s * (x["rsi"] - x["ma"])
    n = len(day)
    for j in range(i, min(i + PATIENCE + 1, n)):
        if day[j] != day[i]:
            return "stayed", j - 1
        if gap[j] <= 0 or osc[j] <= 0:
            return "back", j
        if gap[j] >= need[j]:
            return "clear", j
    j = min(i + PATIENCE, n - 1)
    return ("stayed" if over or j < n - 1 or j == i + PATIENCE else "small"), j


def frame(df5: pd.DataFrame, minutes: int, now: datetime) -> dict | None:
    """One index on one timeframe, from its finished candles only."""
    b, end = bars(df5, minutes)
    over = end <= pd.Timestamp(now)
    b, end = b[over], end[over]
    if len(b) <= WARM:
        return None
    c = b["close"].to_numpy(float)
    x = lines(c)
    today = end[-1].date()
    done = df5[df5.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now)]
    by_day = {k: g for k, g in done.groupby(done.index.normalize())}
    need, days = GAP * atr(b), b.index.normalize().to_numpy()
    over_day = end[-1].strftime("%H:%M") >= "15:30" or pd.Timestamp(now).date() != today
    hits = np.flatnonzero(x["buy"] | x["sell"])[-SIGNALS:]

    def when(i: int) -> dict:
        return {"day": end[i].date().isoformat(), "at": end[i].strftime("%H:%M")}

    def last(up: np.ndarray, dn: np.ndarray, upto: int) -> int | None:
        w = np.flatnonzero((up | dn)[:upto + 1])
        return int(w[-1]) if len(w) else None

    def state(up: str, dn: str) -> dict | None:
        """The pair's last cross: which way, and when."""
        i = last(x[up], x[dn], len(b) - 1)
        return None if i is None else {"side": "buy" if x[up][i] else "sell", **when(i), "ago": len(b) - 1 - i}

    def signal(i: int) -> dict:
        side = "buy" if x["buy"][i] else "sell"
        k = "up" if side == "buy" else "dn"
        none = np.zeros(len(b), bool)
        what, j = gap_note(x, need, days, i, over_day)
        return {"side": side, **when(i), "price": round(c[i], 2), "today": end[i].date() == today,
                "ema_at": end[last(x[f"e_{k}"], none, i)].strftime("%H:%M"), "rsi_at": end[last(x[f"r_{k}"], none, i)].strftime("%H:%M"),
                "rsi": _f(x["rsi"][i]),
                "note": {"gap": what, "at": end[j].strftime("%H:%M"), "is": round(abs(float(x["fast"][j] - x["slow"][j])), 2), "need": round(float(need[j]), 2)},
                **plan(b, i, side, end[i], by_day.get(end[i].normalize(), done.iloc[:0]), pd.Timestamp(now))}
    first = max(0, len(b) - CHART_BARS)
    w = b.iloc[first:]
    return {"at": end[-1].strftime("%H:%M"), "rsi": _f(x["rsi"][-1]), "ma": _f(x["ma"][-1]),
            "fast": round(float(x["fast"][-1]), 2), "slow": round(float(x["slow"][-1]), 2),
            "ema": state("e_up", "e_dn"), "osc": state("r_up", "r_dn"),
            "signals": [signal(int(i)) for i in hits[::-1]],
            "chart": {"t": [t.strftime("%d %b %H:%M") for t in w.index],
                      **{k[0]: [round(float(v), 2) for v in w[k]] for k in ("open", "high", "low", "close")},
                      "fast": [round(float(v), 2) for v in x["fast"][first:]], "slow": [round(float(v), 2) for v in x["slow"][first:]],
                      "rsi": [_f(v) for v in x["rsi"][first:]], "ma": [_f(v) for v in x["ma"][first:]],
                      "marks": [[int(i - first), "buy" if x["buy"][i] else "sell"] for i in hits if i >= first]}}


def board(data: dict[str, pd.DataFrame], now: datetime, closes: dict[str, float] | None = None) -> dict:
    """The page's answer from ``IndexIntraday.get()``'s 5-minute candles (IST, no time zone)."""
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
        if off and (prev is None or abs(off / prev - 1) < 0.01):   # the official close, as index_rsi.board
            prev = off
        rows.append({"name": shown, "day": day.date().isoformat(), "price": round(last, 2), "prev": round(prev, 2) if prev else None,
                     "chg": round(100 * (last / prev - 1), 2) if prev else None, "tf": tf,
                     "test": TEST.get(name), "odds": ODDS.get(name)})
    if not rows:
        return {"ok": False, "error": "no index candles yet"}
    return {"ok": True, "computed": now.strftime("%H:%M:%S"), "session": max(r["day"] for r in rows), "window": WINDOW, "rows": rows}


def with_options(out: dict, now: datetime, g=None, **kw) -> dict:
    """Today's signals with the call or put each names (index_options.attach, which reads a part's "crosses")."""
    from . import index_options
    parts = [f for r in out.get("rows") or [] for f in r["tf"].values()]
    for f in parts:
        f["crosses"] = [[0, s["side"], s["day"], s["at"], s["price"]] for s in f["signals"] if s["today"]]
    try:
        index_options.attach(out, now, g, **kw)
    finally:
        for f in parts:
            f.pop("crosses", None)
            f.pop("options", None)
    return out
