"""NIFTY 50 and BANK NIFTY: EMA 9 crossing EMA 21 together with RSI crossing its SMA (the website's "Index EMA" page).
Watch only: nothing here is an order or a paper trade.

The user's rule (25 Dec 2026: "ema 9 cross ema 21 upward and rsi cross sma upward - buy and 9 cross 21 ema downwards, rsi
cross sma downwards - sell, new page also show signals"):
    BUY    EMA 9 crosses above EMA 21 and RSI 14 crosses above its SMA 14
    SELL   EMA 9 crosses below EMA 21 and RSI 14 crosses below its SMA 14
The two crosses seldom land on one candle (the RSI turns first), so they may be any number of candles apart, in either order
(user, 28 Dec 2026: "no need to limit candle", after a buy missed as they came 5 candles apart; it was 3 before). Both must
still hold: the signal is the candle that completes the pair. One signal for each EMA cross: the RSI crosses its line again and
again while the EMAs stay crossed, and counting each gave 8 signals a day instead of 3 on 5 minutes, with a worse average. The RSI line is the simple average of 14, as on the Index tab. Finished candles only.

Waiting / confirmed / cancelled (user, 27 Dec 2026, after a buy that flipped on the next candle: "how to save our self from
trades like 9.25-9.30 on nifty 50"): a cross is confirmed once EMA 9 and 21 are GAP x ATR 14 apart; until then it waits, up to
PATIENCE candles of the same day; either pair crossing back cancels it. 2020-26, 5 minutes: signals that flip within 6 candles
25 % -> 19 %, the average trade about the same, -0.014 % after costs (runs/index_ema_false.py). The gap was 0.1 for an evening,
then only a note, and back at 0.05 the same day ("push the waiting, cancelled confirm thing also").

SL, target and result: index_rsi.plan from the candle that confirmed it (the last 10 candles' low / high, twice that risk,
out at 15:15). A signal that waits or was cancelled has none.
4 hours and 1 day (user, 28 Dec 2026: "add 4hr and 1 day time frame also in index for all"): the same rule on index_long.py's
candles. A signal may wait over days there, its ATR counts the overnight gaps, and index_rsi.swing_plan follows its levels
until one is reached.
TEST and ODDS: 2020-01-01 to 2026-12-04, runs/index_ema_odds.py, before charges: confirmed signals only; none is reliably
above zero once charges are paid.
"""
from __future__ import annotations

from datetime import datetime

import numpy as np
import pandas as pd

from .index_rsi import FRAMES, MA, NAMES, SWING, candles_of, planner
from .srsi import _f, _lines

FAST, SLOW = 9, 21
GAP, ATR, PATIENCE = 0.05, 14, 6
WARM = 60                                                          # candles before EMA 21 has forgotten where it began
CHART_BARS, SIGNALS = 100, 20
# {index: {minutes: {side: [signals, average % from the next open to 15:15, ± 95 %]}}}
TEST = {"NIFTY 50": {"5": {"buy": [2196, 0.01, 0.02], "sell": [2200, 0.02, 0.02]}, "15": {"buy": [651, 0.02, 0.05], "sell": [654, 0.04, 0.05]}, "30": {"buy": [334, 0.03, 0.07], "sell": [336, 0.07, 0.08]}},
        "NIFTY BANK": {"5": {"buy": [2212, 0.02, 0.03], "sell": [2240, 0.02, 0.03]}, "15": {"buy": [658, 0.03, 0.07], "sell": [650, 0.04, 0.07]}, "30": {"buy": [351, 0.06, 0.09], "sell": [352, 0.04, 0.07]}}}
# the same, with plan()'s levels: [signals, % that reached the target first, % the SL first]
ODDS = {"NIFTY 50": {"5": {"buy": [2196, 11, 35], "sell": [2200, 16, 35]}, "15": {"buy": [651, 3, 16], "sell": [654, 3, 16]}, "30": {"buy": [334, 1, 8], "sell": [336, 1, 7]}},
        "NIFTY BANK": {"5": {"buy": [2212, 12, 35], "sell": [2240, 14, 35]}, "15": {"buy": [658, 3, 15], "sell": [650, 4, 12]}, "30": {"buy": [351, 2, 8], "sell": [352, 1, 6]}}}
# 4 hours (2020-26) and 1 day (2007-26), runs/index_swing_odds.py: from the next open to the SL or the target, whenever it came.
# Few signals; only BANK NIFTY's buys are above zero, in a market that rose: not to be relied on. TEST: [n, %, ± 95 %]
SWING_TEST = {"NIFTY 50": {"240": {"buy": [58, 0.69, 1.4], "sell": [61, -0.56, 0.91]}, "1440": {"buy": [86, 1.15, 1.79], "sell": [87, -0.05, 1.47]}},
              "NIFTY BANK": {"240": {"buy": [70, 2.45, 1.57], "sell": [72, -1.02, 1.06]}, "1440": {"buy": [86, 2.91, 2.56], "sell": [86, -0.29, 2.16]}}}
SWING_ODDS = {"NIFTY 50": {"240": {"buy": [58, 36, 64], "sell": [61, 28, 72]}, "1440": {"buy": [86, 43, 57], "sell": [87, 33, 67]}},
              "NIFTY BANK": {"240": {"buy": [70, 49, 51], "sell": [72, 26, 74]}, "1440": {"buy": [86, 51, 49], "sell": [86, 33, 67]}}}
for _n in SWING_TEST:
    TEST[_n].update(SWING_TEST[_n])
    ODDS[_n].update(SWING_ODDS[_n])


def _cross(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    p = a - b
    q = np.r_[np.nan, p[:-1]]
    with np.errstate(invalid="ignore"):
        return (p > 0) & (q <= 0), (p < 0) & (q >= 0)


def _first(both: np.ndarray, e_cross: np.ndarray, r_cross: np.ndarray) -> np.ndarray:
    """The first candle after each EMA cross on which ``both`` pairs are on that side; the RSI's cross may be older or newer."""
    run = np.cumsum(e_cross)                                             # which EMA cross each candle belongs to
    at = np.flatnonzero(both & (run > 0) & (np.cumsum(r_cross) > 0))
    out = np.zeros(len(both), bool)
    out[at[np.unique(run[at], return_index=True)[1]]] = True
    return out


def lines(close: np.ndarray) -> dict:
    """EMA 9, EMA 21, RSI, its line, the candles of each cross, and the buy / sell signals."""
    s = pd.Series(close)
    f, sl = (s.ewm(span=n, adjust=False).mean().to_numpy() for n in (FAST, SLOW))
    r = _lines(close)[0]
    m = pd.Series(r).rolling(MA).mean().to_numpy()
    e_up, e_dn = _cross(f, sl)
    r_up, r_dn = _cross(r, m)
    with np.errstate(invalid="ignore"):
        buy = _first((f > sl) & (r > m), e_up, r_up)
        sell = _first((f < sl) & (r < m), e_dn, r_dn)
    ready = np.arange(len(close)) >= WARM
    buy, sell = buy & ready, sell & ready
    return {"fast": f, "slow": sl, "rsi": r, "ma": m, "e_up": e_up, "e_dn": e_dn, "r_up": r_up, "r_dn": r_dn, "buy": buy, "sell": sell}


def atr(b: pd.DataFrame, gaps: bool = False) -> np.ndarray:
    """ATR 14 (Wilder), carried over from day to day but without the overnight gap: the first candle counts its own range.
    ``gaps``: with it, as usual on candles that are held over days."""
    h, l, c = (b[k].to_numpy(float) for k in ("high", "low", "close"))
    day = b.index.normalize().to_numpy()
    before = np.r_[np.nan, c[:-1]]
    if not gaps:
        before[np.r_[True, day[1:] != day[:-1]]] = np.nan
    tr = np.fmax(h - l, np.fmax(abs(h - before), abs(l - before)))
    return pd.Series(tr).ewm(alpha=1 / ATR, adjust=False).mean().to_numpy()


def days(b: pd.DataFrame, swing: bool) -> np.ndarray:
    """What confirm() takes as each candle's day: all the same on 4 hours and 1 day, where a signal may wait overnight."""
    return np.zeros(len(b)) if swing else b.index.normalize().to_numpy()


def confirm(x: dict, need: np.ndarray, day: np.ndarray, i: int, over: bool = False) -> tuple[str, int, str | None]:
    """What became of the signal on candle ``i``: (state, the candle that decided it or the latest one, why cancelled).
    ``need``: the gap asked for on each candle; ``over``: the last candle's day is done. Why: "back" a pair crossed back,
    "slow" the gap stayed too small, for PATIENCE candles or to the end of the day."""
    s = 1 if x["buy"][i] else -1
    gap, osc = s * (x["fast"] - x["slow"]), s * (x["rsi"] - x["ma"])
    n = len(day)
    for j in range(i, min(i + PATIENCE + 1, n)):
        if day[j] != day[i]:
            return "cancelled", j - 1, "slow"
        if gap[j] <= 0 or osc[j] <= 0:
            return "cancelled", j, "back"
        if gap[j] >= need[j]:
            return "confirmed", j, None
    j = min(i + PATIENCE, n - 1)
    return ("cancelled", j, "slow") if over or j < n - 1 or j == i + PATIENCE else ("waiting", j, None)


def frame(df5: pd.DataFrame, minutes: int, now: datetime, long: pd.DataFrame | None = None) -> dict | None:
    """One index on one timeframe, from its finished candles only."""
    b, end = candles_of(df5, minutes, now, long)
    swing = minutes in SWING
    if len(b) <= WARM:
        return None
    c = b["close"].to_numpy(float)
    x = lines(c)
    today = end[-1].date()
    plan = planner(b, end, minutes, df5, now)
    need, day = GAP * atr(b, swing), days(b, swing)
    over_day = not swing and (end[-1].strftime("%H:%M") >= "15:30" or pd.Timestamp(now).date() != today)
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
        state, j, why = confirm(x, need, day, i, over_day)
        levels = plan(j, side) if state == "confirmed" else {}
        k_ema, k_rsi = last(x[f"e_{k}"], none, i), last(x[f"r_{k}"], none, i)
        return {"side": side, **when(i), "price": round(c[j] if state == "confirmed" else c[i], 2), "close": round(c[i], 2), "state": state, "state_at": end[j].strftime("%H:%M"), "state_day": end[j].date().isoformat(), "why": why,
                "gap": round(abs(float(x["fast"][j] - x["slow"][j])), 2), "need": round(float(need[j]), 2), "today": end[j if state == "confirmed" else i].date() == today,
                "ema_at": end[k_ema].strftime("%H:%M"), "rsi_at": end[k_rsi].strftime("%H:%M"),
                "ema_day": end[k_ema].date().isoformat(), "rsi_day": end[k_rsi].date().isoformat(),
                "rsi": _f(x["rsi"][i]),
                **levels}
    first = max(0, len(b) - CHART_BARS)
    w = b.iloc[first:]
    return {"at": end[-1].strftime("%H:%M"), "day": today.isoformat(), "rsi": _f(x["rsi"][-1]), "ma": _f(x["ma"][-1]),
            "fast": round(float(x["fast"][-1]), 2), "slow": round(float(x["slow"][-1]), 2),
            "ema": state("e_up", "e_dn"), "osc": state("r_up", "r_dn"),
            "signals": [signal(int(i)) for i in hits[::-1]],
            "chart": {"t": [t.strftime("%d %b" if minutes == 1440 else "%d %b %H:%M") for t in w.index],
                      **{k[0]: [round(float(v), 2) for v in w[k]] for k in ("open", "high", "low", "close")},
                      "fast": [round(float(v), 2) for v in x["fast"][first:]], "slow": [round(float(v), 2) for v in x["slow"][first:]],
                      "rsi": [_f(v) for v in x["rsi"][first:]], "ma": [_f(v) for v in x["ma"][first:]],
                      "marks": [[int(i - first), "buy" if x["buy"][i] else "sell", confirm(x, need, day, i, over_day)[0]] for i in hits if i >= first]}}


def board(data: dict[str, pd.DataFrame], now: datetime, closes: dict[str, float] | None = None, long: dict | None = None,
          make=None, test: dict | None = None, odds: dict | None = None) -> dict:
    """The page's answer from ``IndexIntraday.get()``'s 5-minute candles (IST, no time zone); ``long``: index_long.history().
    ``make``, ``test``, ``odds``: another rule's frame() and past results (index_macd.py)."""
    make, test, odds = make or frame, TEST if test is None else test, ODDS if odds is None else odds
    now = now.replace(tzinfo=None)
    rows = []
    for name, shown in NAMES.items():
        d = data.get(name)
        if d is None or d.empty:
            continue
        d = d[~d.index.duplicated()].sort_index().between_time("09:15", "15:29")
        d = d[d.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now)]
        more = (long or {}).get(name) or {}
        tf = {str(n): f for n in (*FRAMES, *more) if (f := make(d, n, now, more.get(n)))}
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
                     "test": test.get(name), "odds": odds.get(name)})
    if not rows:
        return {"ok": False, "error": "no index candles yet"}
    return {"ok": True, "computed": now.strftime("%H:%M:%S"), "session": max(r["day"] for r in rows), "gap": GAP, "patience": PATIENCE, "rows": rows}


def with_options(out: dict, now: datetime, g=None, **kw) -> dict:
    """Today's signals (with the EMA rule the confirmed ones) with the call or put each names (index_options.attach, which reads a part's "crosses")."""
    from . import index_options
    parts = [f for r in out.get("rows") or [] for f in r["tf"].values()]
    for f in parts:
        f["crosses"] = [[0, s["side"], s.get("state_day", s["day"]), s["at"], s["price"]] for s in f["signals"]
                        if s["today"] and s.get("state", "confirmed") == "confirmed"]
    try:
        index_options.attach(out, now, g, **kw)
    finally:
        for f in parts:
            f.pop("crosses", None)
            f.pop("options", None)
    return out
