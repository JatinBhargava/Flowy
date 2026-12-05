from __future__ import annotations

from datetime import time
from pathlib import Path

import pandas as pd

from ..config import IST
from ..models import Bar

SESSION_OPEN, SESSION_CLOSE = time(9, 15), time(15, 30)
COLUMNS = ["open", "high", "low", "close", "volume"]


def normalize_ohlcv(df: pd.DataFrame) -> pd.DataFrame:
    """Lower-case columns, IST index, regular session only, sorted, no duplicates/NaNs."""
    out = df.rename(columns=str.lower)
    if "volume" not in out:
        out["volume"] = 0.0
    out = out[COLUMNS].astype(float)
    idx = pd.DatetimeIndex(out.index)
    idx = idx.tz_localize(IST) if idx.tz is None else idx.tz_convert(IST)
    out.index = idx
    out = out[~out.index.duplicated(keep="last")].sort_index().dropna(subset=["open", "high", "low", "close"])
    t = out.index.time
    out = out[(t >= SESSION_OPEN) & (t < SESSION_CLOSE)]
    out["volume"] = out["volume"].fillna(0.0)
    out.index.name = "timestamp"
    return out


def load_csv(path: str | Path) -> pd.DataFrame:
    """CSV with a timestamp column (timestamp/datetime/date/time) + open, high, low, close[, volume]."""
    raw = pd.read_csv(path)
    raw.columns = [c.strip().lower() for c in raw.columns]
    for col in ("timestamp", "datetime", "date", "time"):
        if col in raw:
            raw = raw.set_index(pd.to_datetime(raw.pop(col)))
            break
    else:
        raise ValueError(f"{path}: need a timestamp/datetime/date column")
    return normalize_ohlcv(raw)


def df_to_bars(df: pd.DataFrame) -> list[Bar]:
    return [Bar(ts.to_pydatetime(), r.open, r.high, r.low, r.close, r.volume)
            for ts, r in zip(df.index, df.itertuples(index=False))]


def resample_ohlcv(df: pd.DataFrame, minutes: int) -> pd.DataFrame:
    """5-minute → N-minute candles aligned to the 09:15 open (09:15, 09:45, … for 30 min)."""
    if minutes == 5 or df.empty:
        return df
    out = df.resample(f"{minutes}min", origin="start_day", offset="15min", label="left", closed="left").agg(
        {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"})
    return out.dropna(subset=["open"])
