"""NIFTY candles from Yahoo Finance (free, no API key).

Limits: 5-minute history covers only the last ~60 days, quotes may lag
slightly, and the ^NSEI index has no volume (see the VWAP note in config.py).
"""
from __future__ import annotations

import pandas as pd

from .sources import normalize_ohlcv


def fetch_yahoo(symbol: str = "^NSEI", days: int = 30, interval_minutes: int = 5) -> pd.DataFrame:
    import yfinance as yf

    days = min(days, 59)
    raw = yf.Ticker(symbol).history(period=f"{days}d", interval=f"{interval_minutes}m",
                                    auto_adjust=False, prepost=False)
    if raw is None or raw.empty:
        raise RuntimeError(f"Yahoo returned no data for {symbol}")
    return normalize_ohlcv(raw)


def fetch_yahoo_last(symbol: str) -> float | None:
    """Latest price (e.g. India VIX). Returns None on failure."""
    import yfinance as yf

    try:
        raw = yf.Ticker(symbol).history(period="1d", interval="1m")
        return float(raw["Close"].dropna().iloc[-1]) if not raw.empty else None
    except Exception:
        return None
