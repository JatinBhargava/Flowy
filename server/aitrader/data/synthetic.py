"""Synthetic NIFTY-like 5-minute candles for offline testing.

Random-walk prices with trending/sideways regimes, opening gaps, intraday
volatility that is higher at the open and close, and U-shaped volume. Use it to
test the plumbing, NOT to judge whether the strategy has an edge.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd

from ..config import IST


def _trading_days(n: int, end: date) -> list[date]:
    days, d = [], end
    while len(days) < n:
        if d.weekday() < 5:
            days.append(d)
        d -= timedelta(days=1)
    return days[::-1]


def generate_synthetic(days: int = 30, start_price: float = 26_000.0, seed: int = 42,
                       interval_minutes: int = 5, annual_vol: float = 0.14,
                       end: date | None = None) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    end = end or (datetime.now(IST).date() - timedelta(days=1))
    n_bars = 375 // interval_minutes
    sigma = annual_vol / np.sqrt(252 * n_bars)
    sub = 6
    x = np.linspace(0, 1, n_bars)
    vol_shape = 1.0 + 0.8 * np.exp(-x * 12) + 0.3 * np.exp(-(1 - x) * 10)
    volume_shape = 1.0 + 1.5 * np.exp(-x * 8) + 0.8 * np.exp(-(1 - x) * 8)

    price, rows, idx = start_price, [], []
    for d in _trading_days(days, end):
        price *= np.exp(rng.normal(0, 0.004))
        drift, left = 0.0, 0
        session = datetime(d.year, d.month, d.day, 9, 15, tzinfo=IST)
        for i in range(n_bars):
            if left <= 0:
                drift = rng.choice([-1, 0, 0, 1]) * sigma * rng.uniform(0.2, 0.5)
                left = int(rng.integers(8, 30))
            left -= 1
            s = sigma * vol_shape[i]
            path = price * np.exp(np.cumsum(rng.normal(drift / sub, s / np.sqrt(sub), sub)))
            o, c = price, path[-1]
            h, lo = max(o, path.max()), min(o, path.min())
            rows.append((round(o, 2), round(h, 2), round(lo, 2), round(c, 2),
                         float(int(volume_shape[i] * rng.lognormal(11, 0.35)))))
            idx.append(session + timedelta(minutes=i * interval_minutes))
            price = c
    df = pd.DataFrame(rows, columns=["open", "high", "low", "close", "volume"],
                      index=pd.DatetimeIndex(idx, name="timestamp"))
    return df
