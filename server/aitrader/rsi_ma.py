"""RSI with a smoothed moving average (signal line), long only, on daily candles. Paper research only.

    RSI 14 (Wilder) and its smoothed MA: by default a 14-period SMMA / RMA of the RSI (TradingView's "smoothing line").

    mode "ma" (default)
        BUY   the first close where RSI is above its MA and above 40        → buy at the next open
        SELL  the first close where RSI is below its MA and below 60        → sell at the next open
    mode "levels"
        BUY   RSI crosses up through 40                                    → buy at the next open
        SELL  RSI crosses down through 60                                  → sell at the next open

Trades are in the same shape as ``ema_cross.backtest`` so the simulator and boards can share code.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .ema_cross import EmaCrossConfig, equity, futures_charges
from .indicators import StreamingRSI


@dataclass
class RsiMaConfig:
    rsi_period: int = 14
    ma_len: int = 14
    ma_type: str = "smma"            # smma (Wilder / RMA), sma or ema
    buy_level: float = 40.0
    sell_level: float = 60.0
    mode: str = "ma"                 # "ma" = RSI vs its MA, filtered by the levels; "levels" = RSI crossing the levels
    lot_size: int = 65               # NIFTY futures lot, for the ₹ per lot column
    slippage_pts: float = 2.5
    cost_pct: float = 0.25           # round trip, for the compounding ₹ account


def lines(close: np.ndarray, cfg: RsiMaConfig) -> tuple[np.ndarray, np.ndarray]:
    """RSI and its smoothed MA (NaN until each has enough data)."""
    r, rsi = StreamingRSI(cfg.rsi_period), []
    for c in close:
        v = r.update(float(c))
        rsi.append(np.nan if v is None else v)
    rsi = np.asarray(rsi, float)
    s = pd.Series(rsi)
    valid = s.dropna()
    if cfg.ma_type == "sma":
        ma = s.rolling(cfg.ma_len).mean()
    elif cfg.ma_type == "ema":
        ma = valid.ewm(span=cfg.ma_len, adjust=False).mean().reindex(s.index)
    else:                                                    # SMMA / RMA: Wilder smoothing, alpha = 1 / length
        ma = valid.ewm(alpha=1 / cfg.ma_len, adjust=False).mean().reindex(s.index)
    ma = ma.to_numpy(float)
    first = np.flatnonzero(~np.isnan(rsi))
    if cfg.ma_type != "sma" and len(first):                  # hide the warm-up of the MA itself
        ma[first[0]:first[0] + cfg.ma_len - 1] = np.nan
    return rsi, ma


def conditions(rsi: np.ndarray, ma: np.ndarray, cfg: RsiMaConfig) -> tuple[np.ndarray, np.ndarray]:
    """(buy, sell) booleans per bar. ``buy[i]`` = a fresh buy on bar i's close; ``sell[i]`` = exit on bar i's close."""
    n = len(rsi)
    ok = ~np.isnan(rsi) & ~np.isnan(ma)
    prev_ok = np.r_[False, ok[:-1]]
    if cfg.mode == "levels":
        prev = np.r_[np.nan, rsi[:-1]]
        buy = ok & prev_ok & (rsi > cfg.buy_level) & (prev <= cfg.buy_level)
        sell = ok & prev_ok & (rsi < cfg.sell_level) & (prev >= cfg.sell_level)
    else:
        b = ok & (rsi > ma) & (rsi > cfg.buy_level)
        sell = ok & (rsi < ma) & (rsi < cfg.sell_level)
        buy = b & np.r_[False, ~b[:-1]] & prev_ok
    return buy[:n], sell[:n]


def backtest(df: pd.DataFrame, cfg: RsiMaConfig | None = None) -> dict:
    """Long-only trades as bar indices: ``sig`` signal close, ``in`` next open, ``out`` exit open."""
    cfg = cfg or RsiMaConfig()
    o, c = df.open.to_numpy(float), df.close.to_numpy(float)
    rsi, ma = lines(c, cfg)
    buy, sell = conditions(rsi, ma, cfg)
    why = "RSI below its MA and 60" if cfg.mode == "ma" else "RSI crossed below 60"
    n, cur, trades = len(c), None, []

    def close_trade(j: int, px: float, reason: str) -> None:
        pts = px - cur["entry"]
        cost = futures_charges(cur["entry"], px, cfg.lot_size) + 2 * cfg.slippage_pts * cfg.lot_size
        cur.update(out=j, exit=round(px, 2), reason=reason, days=j - cur["in"], ret=round(100 * (px / cur["entry"] - 1), 2),
                   pts=round(pts, 2), lot_net=round(pts * cfg.lot_size - (cost if reason != "open" else 0)))
        trades.append(cur)

    for i in range(1, n - 1):
        j = i + 1
        if cur is not None and sell[i]:
            close_trade(j, o[j], why)
            cur = None
        elif cur is None and buy[i]:
            cur = {"side": 1, "sig": i, "in": j, "entry": round(o[j], 2)}
    if cur is not None:
        close_trade(n - 1, c[n - 1], "open")
    eq = equity(o, c, trades, EmaCrossConfig(cost_pct=cfg.cost_pct))
    return {"trades": trades, "rsi": rsi, "ma": ma, "buy": buy, "sell": sell, "equity": eq}
