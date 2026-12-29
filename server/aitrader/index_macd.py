"""NIFTY 50 and BANK NIFTY: MACD 9/21/9 crossing its signal line together with RSI 14 crossing its SMA 14. Watch only: nothing
here is an order or a paper trade.

The user's rule (29 Dec 2026: "one more combo in index tab, rsi with its sma and macd(9,21,9) when both cut upwards - buy, when
both cut downwards - sell on all time frames"):
    BUY    RSI crosses above its SMA and MACD crosses above its signal line
    SELL   RSI crosses below its SMA and MACD crosses below its signal line
At any RSI level: the user's limits belong to the other rule (index_rsi.py, whose MACD switch is a filter on it). As with EMA + RSI
(index_ema.py) the two crosses may be any number of candles apart, in either order, while both still hold: the signal is the
candle that completes the pair, and each MACD cross gives one at most. Counting every time the pair completes gave 5 signals a
day instead of 3 on 5 minutes, with the same averages. Finished candles only.

Waiting / confirmed / cancelled as with EMA + RSI (user, 29 Dec 2026: "add in other also"): confirmed once MACD is GAP x ATR 14 from
its signal line, within PATIENCE candles. 2020-26, 5 minutes: MACD crossing back within 6 candles 35 % -> 27 %, the average about the
same; half of the signals come one or more candles later.

SL, target and result: index_rsi.planner, on 4 hours and 1 day without a 15:15 exit.
TEST and ODDS: runs/index_macd_rsi_odds.py, before charges; 5 to 30 minutes and 4 hours 2020-26, 1 day 2007-26. On 5 and 15 minutes
no average is reliably above zero, and on 30 the few hundredths of a % don't cover an option's charges. The buys on 1 day (and BANK
NIFTY's on 4 hours) are above it, in a market that rose; most sells there lost.
"""
from __future__ import annotations

from datetime import datetime

import numpy as np
import pandas as pd

from . import index_ema
from .index_ema import CHART_BARS, GAP, SIGNALS, WARM, _cross, _first, atr, days
from .index_rsi import MA, SWING, candles_of, hold, macd, planner
from .srsi import _f, _lines

# {index: {minutes: {side: [signals, average %, ± 95 %]}}}: to 15:15; on 240 and 1440 to the SL or the target
TEST = {"NIFTY 50": {"5": {"buy": [4279, -0.01, 0.02], "sell": [4331, 0.0, 0.02]}, "15": {"buy": [1351, 0.01, 0.03], "sell": [1341, 0.02, 0.04]}, "30": {"buy": [635, 0.01, 0.05], "sell": [654, 0.07, 0.05]}, "240": {"buy": [124, 0.68, 0.71], "sell": [131, -0.01, 0.55]}, "1440": {"buy": [182, 1.77, 1.23], "sell": [179, -0.18, 0.77]}},
        "NIFTY BANK": {"5": {"buy": [4294, 0.01, 0.02], "sell": [4305, -0.01, 0.02]}, "15": {"buy": [1338, 0.02, 0.04], "sell": [1348, 0.04, 0.05]}, "30": {"buy": [628, 0.08, 0.06], "sell": [623, 0.07, 0.07]}, "240": {"buy": [122, 1.97, 1.04], "sell": [122, -0.66, 0.68]}, "1440": {"buy": [186, 2.02, 1.37], "sell": [176, -0.76, 1.13]}}}
# the same with the levels: [signals, % that reached the target first, % the SL first]
ODDS = {"NIFTY 50": {"5": {"buy": [4279, 15, 43], "sell": [4330, 20, 46]}, "15": {"buy": [1351, 6, 26], "sell": [1340, 12, 28]}, "30": {"buy": [635, 1, 13], "sell": [654, 5, 13]}, "240": {"buy": [124, 41, 59], "sell": [131, 33, 67]}, "1440": {"buy": [182, 43, 57], "sell": [179, 28, 72]}},
        "NIFTY BANK": {"5": {"buy": [4293, 15, 43], "sell": [4303, 18, 44]}, "15": {"buy": [1337, 7, 23], "sell": [1348, 10, 27]}, "30": {"buy": [628, 2, 11], "sell": [623, 3, 12]}, "240": {"buy": [122, 48, 52], "sell": [122, 30, 70]}, "1440": {"buy": [186, 45, 55], "sell": [176, 28, 72]}}}


def lines(close: np.ndarray) -> dict:
    """MACD, its signal line, RSI, its line, the candles of each cross, and the buy / sell signals."""
    _, _, line, sig = macd(close)
    r = _lines(close)[0]
    m = pd.Series(r).rolling(MA).mean().to_numpy()
    m_up, m_dn = _cross(line, sig)
    r_up, r_dn = _cross(r, m)
    with np.errstate(invalid="ignore"):
        buy = _first((line > sig) & (r > m), m_up, r_up)
        sell = _first((line < sig) & (r < m), m_dn, r_dn)
    ready = np.arange(len(close)) >= WARM
    return {"macd": line, "sig": sig, "rsi": r, "ma": m, "m_up": m_up, "m_dn": m_dn, "r_up": r_up, "r_dn": r_dn, "buy": buy & ready, "sell": sell & ready}


def confirm(x: dict, need: np.ndarray, day: np.ndarray, i: int, over: bool = False) -> tuple[str, int, str | None]:
    """index_rsi.hold() for this rule: the gap is MACD's from its signal line."""
    return hold("buy" if x["buy"][i] else "sell", x["macd"] - x["sig"], x["rsi"] - x["ma"], need, day, i, over)


def frame(df5: pd.DataFrame, minutes: int, now: datetime, long: pd.DataFrame | None = None) -> dict | None:
    """One index on one timeframe, from its finished candles only."""
    b, end = candles_of(df5, minutes, now, long)
    if len(b) <= WARM:
        return None
    c = b["close"].to_numpy(float)
    x = lines(c)
    today = end[-1].date()
    plan = planner(b, end, minutes, df5, now)
    swing = minutes in SWING
    need, held_day = GAP * atr(b, swing), days(b, swing)
    over_day = not swing and (end[-1].strftime("%H:%M") >= "15:30" or pd.Timestamp(now).date() != today)
    hits = np.flatnonzero(x["buy"] | x["sell"])[-SIGNALS:]

    def when(i: int, k: str = "") -> dict:
        return {f"{k}day": end[i].date().isoformat(), f"{k}at": end[i].strftime("%H:%M")}

    def state(k: str) -> dict | None:
        """The pair's last cross: which way, and when."""
        w = np.flatnonzero(x[f"{k}_up"] | x[f"{k}_dn"])
        return {"side": "buy" if x[f"{k}_up"][w[-1]] else "sell", **when(w[-1]), "ago": int(len(b) - 1 - w[-1])} if len(w) else None

    def signal(i: int) -> dict:
        side = "buy" if x["buy"][i] else "sell"
        k = "up" if side == "buy" else "dn"
        at = {n: int(np.flatnonzero(x[f"{n}_{k}"][:i + 1])[-1]) for n in ("m", "r")}
        state, j, why = confirm(x, need, held_day, i, over_day)
        ok = state == "confirmed"
        return {"side": side, **when(i), "price": round(c[j if ok else i], 2), "close": round(c[i], 2), "rsi": _f(x["rsi"][i]), "today": end[j if ok else i].date() == today,
                "state": state, **when(j, "state_"), "why": why, "gap": round(abs(float(x["macd"][j] - x["sig"][j])), 2), "need": round(float(need[j]), 2),
                **when(at["m"], "macd_"), **when(at["r"], "rsi_"), **(plan(j, side) if ok else {})}
    first = max(0, len(b) - CHART_BARS)
    w = b.iloc[first:]
    return {"at": end[-1].strftime("%H:%M"), "day": today.isoformat(), "rsi": _f(x["rsi"][-1]), "ma": _f(x["ma"][-1]),
            "macd_turn": state("m"), "osc": state("r"),
            "signals": [signal(int(i)) for i in hits[::-1]],
            "chart": {"t": [t.strftime("%d %b" if minutes == 1440 else "%d %b %H:%M") for t in w.index],
                      **{k[0]: [round(float(v), 2) for v in w[k]] for k in ("open", "high", "low", "close")},
                      "rsi": [_f(v) for v in x["rsi"][first:]], "ma": [_f(v) for v in x["ma"][first:]],
                      "macd": [round(float(v), 2) for v in x["macd"][first:]], "macd_sig": [round(float(v), 2) for v in x["sig"][first:]],
                      "marks": [[int(i - first), "buy" if x["buy"][i] else "sell", confirm(x, need, held_day, i, over_day)[0]] for i in hits if i >= first]}}


def board(data: dict[str, pd.DataFrame], now: datetime, closes: dict[str, float] | None = None, long: dict | None = None) -> dict:
    """The answer from ``IndexIntraday.get()``'s 5-minute candles, as index_ema.board."""
    return index_ema.board(data, now, closes, long, frame, TEST, ODDS)
