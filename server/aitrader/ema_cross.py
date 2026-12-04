"""EMA 9/21 crossover with an RSI 50 filter, on daily candles. Paper research only.

    LONG  when EMA9 > EMA21 and RSI14 > 50   (signal on the close, buy at the next open)
    SHORT when EMA9 < EMA21 and RSI14 < 50   (only if ``sides`` includes shorts)
    EXIT  on the opposite EMA cross, or also when RSI crosses back through 50 (``exit_on_rsi``)

An entry needs a fresh signal: the first day both conditions are true. P&L is shown for one NIFTY futures lot,
after approximate charges, and as a ₹ account that compounds (for comparison with just holding NIFTY).
Backtest 2008–2026: long only made 5.8%/yr vs 8.0% for holding NIFTY, with a worst fall of −26% vs −60%.

The same engine runs the golden cross (``GOLDEN``): 50-day SMA crosses above the 200-day SMA → buy at the next open,
50 crosses back below 200 (the "death cross") → sell at the next open. No RSI filter, no stop, no target.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .indicators import StreamingRSI


@dataclass
class EmaCrossConfig:
    fast: int = 9
    slow: int = 21
    rsi_period: int = 14
    rsi_level: float = 50.0
    sides: str = "L"                 # "L" long only, "LS" long and short
    exit_on_rsi: bool = False        # also exit when RSI crosses back through the level
    lot_size: int = 65
    slippage_pts: float = 2.5        # per fill, daily open (gaps, futures roll)
    cost_pct: float = 0.25           # round trip, for the compounding ₹ account (ETF / delivery)
    ma: str = "ema"                  # "ema" or "sma" (simple moving average, used by the golden cross)
    use_rsi: bool = True             # False = the moving-average cross alone decides


GOLDEN = EmaCrossConfig(fast=50, slow=200, ma="sma", use_rsi=False)


def indicators(close: np.ndarray, cfg: EmaCrossConfig) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    s = pd.Series(close, dtype=float)
    if cfg.ma == "sma":
        fast = s.rolling(cfg.fast).mean().to_numpy()
        slow = s.rolling(cfg.slow).mean().to_numpy()
    else:
        fast = s.ewm(span=cfg.fast, adjust=False).mean().to_numpy()
        slow = s.ewm(span=cfg.slow, adjust=False).mean().to_numpy()
    r, rsi = StreamingRSI(cfg.rsi_period), []
    for c in close:
        v = r.update(float(c))
        rsi.append(np.nan if v is None else v)
    return fast, slow, np.asarray(rsi)


def futures_charges(px_in: float, px_out: float, lot: int) -> float:
    """₹ for one NIFTY futures lot, round trip: ₹20/order, STT 0.02% sell, exchange, SEBI, stamp, GST."""
    bv, sv = px_in * lot, px_out * lot
    brk, exch, sebi = 40.0, 0.0000173 * (bv + sv), 1e-6 * (bv + sv)
    return brk + exch + sebi + 0.0002 * sv + 0.00002 * bv + 0.18 * (brk + exch + sebi)


def backtest(df: pd.DataFrame, cfg: EmaCrossConfig | None = None) -> dict:
    """Trades as bar indices. ``sig`` = signal close, ``in`` = entry open (next bar), ``out`` = exit bar."""
    cfg = cfg or EmaCrossConfig()
    o, c = df.open.to_numpy(float), df.close.to_numpy(float)
    fast, slow, rsi = indicators(c, cfg)
    ok = ~np.isnan(rsi) & ~np.isnan(fast) & ~np.isnan(slow)
    up, dn = (fast > slow) & ok, (fast < slow) & ok
    if cfg.use_rsi:
        le, se = up & (rsi > cfg.rsi_level), dn & (rsi < cfg.rsi_level)
    else:
        le, se = up, dn
    n, pos, cur, trades = len(c), 0, None, []

    def close_trade(j: int, px: float, reason: str) -> None:
        s = cur["side"]
        pts = s * (px - cur["entry"])
        cost = futures_charges(cur["entry"], px, cfg.lot_size) + 2 * cfg.slippage_pts * cfg.lot_size
        cur.update(out=j, exit=round(px, 2), reason=reason, days=j - cur["in"],
                   ret=round(100 * s * (px / cur["entry"] - 1), 2), pts=round(pts, 2),
                   lot_net=round(pts * cfg.lot_size - (cost if reason != "open" else 0)))
        trades.append(cur)

    down_word, up_word = ("Death cross", "Golden cross") if cfg.ma == "sma" else ("EMA cross down", "EMA cross up")
    for i in range(1, n - 1):
        j = i + 1
        if pos == 1:
            why = down_word if fast[i] < slow[i] else ("RSI below 50" if cfg.exit_on_rsi and rsi[i] < cfg.rsi_level else None)
            if why:
                close_trade(j, o[j], why); pos, cur = 0, None
        elif pos == -1:
            why = up_word if fast[i] > slow[i] else ("RSI above 50" if cfg.exit_on_rsi and rsi[i] > cfg.rsi_level else None)
            if why:
                close_trade(j, o[j], why); pos, cur = 0, None
        if pos == 0:
            if le[i] and not le[i - 1] and ok[i - 1]:          # a real fresh signal, not the first valid bar
                pos, cur = 1, {"side": 1, "sig": i, "in": j, "entry": round(o[j], 2)}
            elif "S" in cfg.sides and se[i] and not se[i - 1] and ok[i - 1]:
                pos, cur = -1, {"side": -1, "sig": i, "in": j, "entry": round(o[j], 2)}
    if cur is not None:
        close_trade(n - 1, c[n - 1], "open")
    return {"trades": trades, "fast": fast, "slow": slow, "rsi": rsi, "equity": equity(o, c, trades, cfg)}


def equity(o: np.ndarray, c: np.ndarray, trades: list[dict], cfg: EmaCrossConfig) -> np.ndarray:
    """Growth of ₹1 in the strategy, marked at each close (cash earns nothing while flat)."""
    r = np.zeros(len(c))
    for t in trades:
        a, b, s = t["in"], t["out"], t["side"]
        if t["reason"] == "open":
            px = np.r_[t["entry"], c[a:b + 1]]
        else:
            px = np.r_[t["entry"], c[a:b], t["exit"]]
        rr = s * (px[1:] / px[:-1] - 1)
        r[a:a + len(rr)] += rr
        if t["reason"] != "open":
            r[min(b, len(c) - 1)] -= cfg.cost_pct / 100
    return np.cumprod(1 + r)
