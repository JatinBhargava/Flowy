"""The traits of a signal: what the agent learns about (README.md, "Traits of a signal").

Three sources of signals (user, 24 Dec 2026: "take use of rsi60 rules also"; 2 Jan 2027: "in breakout if use 9.45 window"):

    orb5    breakouts of the 09:15-09:30 range at 5x volume or more (breakouts.py)
    orb945  breakouts of the 09:30-09:45 candle, the same rule (breakouts.py)
    rsi60   monthly, weekly, daily and 5-minute RSI 14 all above 60 (aitrader/rsi60.py)

Core traits, one of each kind where the signal has it (the agent scores and rules on these from day one):

    time     early (before 10:00) · mid (10:00 to 11:00) · late (11:00 or after)
    volume   rv8 (8x the usual or more) · rv5 (under 8x); none when the source gives no volume
    market   with (NIFTY moved the signal's way since the open, or is flat) · against
    stop     tight (stop under 0.6 % from the entry) · wide (0.6 % or more)
    results  only when the company reports that day

Candidate indicators (user: "if need add other indicators or rules if it is increasing profitability"), all named
"x:...": recorded on every signal from day one but used by nothing until one passes the stricter path in learning.py.
"""
from __future__ import annotations

SOURCES = {"orb5": "Breakout 09:30, 5x volume", "orb945": "Breakout 09:45, 5x volume", "rsi60": "RSI 60, every timeframe"}

TRAITS: dict[str, str] = {
    "early": "Before 10:00", "mid": "10:00 to 11:00", "late": "After 11:00",
    "rv8": "Volume 8x or more", "rv5": "Volume 5 to 8x",
    "with": "With the market", "against": "Against the market",
    "tight": "Stop under 0.6%", "wide": "Stop 0.6% or more",
    "results": "Results day",
}

# the candidate indicators: each a test of the signal's own direction ("with" = it agrees with the trade)
CANDIDATES: dict[str, str] = {
    "x:vwap_with": "Price on the trade's side of VWAP", "x:vwap_against": "Price on the wrong side of VWAP",
    "x:ema_with": "15-min EMA 9 over 21 the trade's way", "x:ema_against": "15-min EMA 9 over 21 against the trade",
    "x:gap_big": "Opened 1% or more away from yesterday's close", "x:gap_small": "Opened within 1% of yesterday's close",
    "x:rsi_hot": "5-min RSI past 70 (buy) or 30 (sell): stretched", "x:rsi_ok": "5-min RSI not stretched",
    "x:adx_trend": "ADX 14 at 25 or more: trending", "x:adx_flat": "ADX 14 under 25: no trend",
}
# the index agent's own sources and traits (index_agent.py); it shares the time and market traits above
INDEX_SOURCES = {"macd5": "MACD + RSI, 5 min", "macd15": "MACD + RSI, 15 min"}
INDEX_TRAITS = {**{k: TRAITS[k] for k in ("early", "mid", "late", "with", "against")},
                "buys": "Buys", "sells": "Sells",
                "h1_with": "With the 1-hour trend", "h1_against": "Against the 1-hour trend", "d1_with": "With the daily trend", "d1_against": "Against the daily trend",
                "room": "Room before the next zone", "crowded": "Next zone close ahead", "backed": "A zone behind to hold the SL"}
NAMES = {**TRAITS, **CANDIDATES, **INDEX_TRAITS, **{f"src:{k}": v for k, v in {**SOURCES, **INDEX_SOURCES}.items()}}

FLAT = 0.05          # NIFTY within ±0.05 % of its open: neither way, counted as with the market
TIGHT = 0.6          # stop under this % from the entry
LOUD = 8.0           # volume this many times the usual or more


def traits(at: str, side: str, rvol: float | None, stop_pct: float, nifty_pct: float, results: bool = False) -> list[str]:
    """The core traits of one signal.

    at         "HH:MM", the signal's time (IST)
    side       "buy" or "sell"
    rvol       the volume against the usual, e.g. 6.2; None when the source has none
    stop_pct   how far the stop is from the entry, in % (positive)
    nifty_pct  NIFTY 50's move since the open, in % (at the signal)
    results    the company reports today
    """
    hh, mm = (int(x) for x in at.split(":"))
    mins = hh * 60 + mm
    out = ["early" if mins < 10 * 60 else "mid" if mins < 11 * 60 else "late"]
    if rvol is not None:
        out.append("rv8" if rvol >= LOUD else "rv5")
    way = 1 if side == "buy" else -1
    out.append("with" if abs(nifty_pct) <= FLAT or nifty_pct * way > 0 else "against")
    out.append("tight" if stop_pct < TIGHT else "wide")
    return out + ["results"] if results else out


def candidates(side: str, price: float | None = None, vwap: float | None = None, ema9: float | None = None,
               ema21: float | None = None, gap_pct: float | None = None, rsi5: float | None = None,
               adx: float | None = None) -> list[str]:
    """The candidate indicator traits of one signal, from whatever values are known (a missing one gives no trait)."""
    way = 1 if side == "buy" else -1
    out = []
    if price is not None and vwap is not None:
        out.append("x:vwap_with" if (price - vwap) * way >= 0 else "x:vwap_against")
    if ema9 is not None and ema21 is not None:
        out.append("x:ema_with" if (ema9 - ema21) * way >= 0 else "x:ema_against")
    if gap_pct is not None:
        out.append("x:gap_big" if abs(gap_pct) >= 1 else "x:gap_small")
    if rsi5 is not None:
        out.append("x:rsi_hot" if (rsi5 >= 70 if way > 0 else rsi5 <= 30) else "x:rsi_ok")
    if adx is not None:
        out.append("x:adx_trend" if adx >= 25 else "x:adx_flat")
    return out
