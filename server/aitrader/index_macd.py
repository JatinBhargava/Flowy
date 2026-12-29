"""NIFTY 50 and BANK NIFTY: MACD 9/21/9 crossing its signal line together with RSI 14 crossing its SMA 14. Watch only: nothing
here is an order or a paper trade.

The user's rule (29 Dec 2026: "one more combo in index tab, rsi with its sma and macd(9,21,9) when both cut upwards - buy, when
both cut downwards - sell on all time frames"):
    BUY    RSI crosses above its SMA and MACD crosses above its signal line
    SELL   RSI crosses below its SMA and MACD crosses below its signal line
At any RSI level: the user's limits belong to the other rule (index_rsi.py, whose MACD switch is a filter on it). As with EMA + RSI
(index_ema.py) the two crosses may be any number of candles apart, in either order, while both still hold: the signal is the
candle that completes the pair, and each MACD cross gives one at most. Counting every time the pair completes gave 5 signals a
day instead of 3 on 5 minutes, with the same averages. Finished candles only; it counts at once, nothing waits.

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
from .index_ema import CHART_BARS, SIGNALS, WARM, _cross, _first
from .index_rsi import MA, candles_of, macd, planner
from .srsi import _f, _lines

# {index: {minutes: {side: [signals, average %, ± 95 %]}}}: to 15:15; on 240 and 1440 to the SL or the target
TEST = {"NIFTY 50": {"5": {"buy": [5291, -0.01, 0.02], "sell": [5285, -0.0, 0.02]}, "15": {"buy": [1598, 0.01, 0.03], "sell": [1608, 0.01, 0.03]}, "30": {"buy": [786, 0.01, 0.05], "sell": [760, 0.08, 0.04]}, "240": {"buy": [144, 0.6, 0.63], "sell": [146, 0.09, 0.49]}, "1440": {"buy": [209, 1.47, 1.05], "sell": [208, -0.41, 0.69]}},
        "NIFTY BANK": {"5": {"buy": [5322, 0.01, 0.02], "sell": [5340, -0.02, 0.02]}, "15": {"buy": [1663, 0.01, 0.04], "sell": [1664, 0.02, 0.04]}, "30": {"buy": [765, 0.06, 0.06], "sell": [753, 0.06, 0.06]}, "240": {"buy": [139, 1.66, 0.93], "sell": [137, -0.84, 0.6]}, "1440": {"buy": [212, 2.12, 1.18], "sell": [208, -0.67, 0.94]}}}
# the same with the levels: [signals, % that reached the target first, % the SL first]
ODDS = {"NIFTY 50": {"5": {"buy": [5291, 17, 45], "sell": [5278, 21, 49]}, "15": {"buy": [1597, 7, 29], "sell": [1608, 13, 32]}, "30": {"buy": [786, 2, 17], "sell": [760, 7, 15]}, "240": {"buy": [144, 41, 59], "sell": [146, 34, 66]}, "1440": {"buy": [209, 43, 57], "sell": [208, 29, 71]}},
        "NIFTY BANK": {"5": {"buy": [5322, 18, 46], "sell": [5337, 19, 48]}, "15": {"buy": [1663, 8, 27], "sell": [1663, 10, 30]}, "30": {"buy": [765, 3, 14], "sell": [753, 5, 15]}, "240": {"buy": [139, 46, 54], "sell": [137, 29, 71]}, "1440": {"buy": [212, 49, 51], "sell": [208, 28, 72]}}}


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


def frame(df5: pd.DataFrame, minutes: int, now: datetime, long: pd.DataFrame | None = None) -> dict | None:
    """One index on one timeframe, from its finished candles only."""
    b, end = candles_of(df5, minutes, now, long)
    if len(b) <= WARM:
        return None
    c = b["close"].to_numpy(float)
    x = lines(c)
    today = end[-1].date()
    plan = planner(b, end, minutes, df5, now)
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
        return {"side": side, **when(i), "price": round(c[i], 2), "rsi": _f(x["rsi"][i]), "today": end[i].date() == today,
                **when(at["m"], "macd_"), **when(at["r"], "rsi_"), **plan(i, side)}
    first = max(0, len(b) - CHART_BARS)
    w = b.iloc[first:]
    return {"at": end[-1].strftime("%H:%M"), "day": today.isoformat(), "rsi": _f(x["rsi"][-1]), "ma": _f(x["ma"][-1]),
            "macd_turn": state("m"), "osc": state("r"),
            "signals": [signal(int(i)) for i in hits[::-1]],
            "chart": {"t": [t.strftime("%d %b" if minutes == 1440 else "%d %b %H:%M") for t in w.index],
                      **{k[0]: [round(float(v), 2) for v in w[k]] for k in ("open", "high", "low", "close")},
                      "rsi": [_f(v) for v in x["rsi"][first:]], "ma": [_f(v) for v in x["ma"][first:]],
                      "macd": [round(float(v), 2) for v in x["macd"][first:]], "macd_sig": [round(float(v), 2) for v in x["sig"][first:]],
                      "marks": [[int(i - first), "buy" if x["buy"][i] else "sell"] for i in hits if i >= first]}}


def board(data: dict[str, pd.DataFrame], now: datetime, closes: dict[str, float] | None = None, long: dict | None = None) -> dict:
    """The answer from ``IndexIntraday.get()``'s 5-minute candles, as index_ema.board."""
    out = index_ema.board(data, now, closes, long, frame, TEST, ODDS)
    for k in ("gap", "patience"):                                        # the EMA rule's own
        out.pop(k, None)
    return out
