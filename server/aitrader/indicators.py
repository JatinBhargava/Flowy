"""EMA, RSI (Wilder), VWAP (session), ADX/DI (Wilder).

Two implementations of the same maths:

* ``IndicatorEngine`` — streaming, one bar at a time. The trading engine uses
  this, so the backtest, the simulator and live paper trading compute exactly
  the same values with no look-ahead.
* ``compute_indicators`` — vectorised pandas version for research and charts.
  The tests check that both give the same numbers.

Smoothing convention: each Wilder/EMA average is seeded with the simple mean of
its first ``n`` inputs and then updated recursively.
"""
from __future__ import annotations

from datetime import date

import numpy as np
import pandas as pd

from .config import IndicatorConfig
from .models import Bar, Snapshot


# --------------------------------------------------------------------------- streaming
class SeededAverage:
    """x_t = alpha*v_t + (1-alpha)*x_{t-1}, seeded with the SMA of the first n inputs."""

    def __init__(self, n: int, alpha: float):
        self.n, self.alpha = n, alpha
        self._buf: list[float] = []
        self.value: float | None = None

    def update(self, x: float) -> float | None:
        if self.value is None:
            self._buf.append(x)
            if len(self._buf) == self.n:
                self.value = float(np.mean(self._buf))
                self._buf = []
        else:
            self.value = (1 - self.alpha) * self.value + self.alpha * x
        return self.value


def ema_average(n: int) -> SeededAverage:
    return SeededAverage(n, 2.0 / (n + 1))


def wilder_average(n: int) -> SeededAverage:
    return SeededAverage(n, 1.0 / n)


def _rsi_value(avg_gain: float, avg_loss: float) -> float:
    if avg_loss == 0:
        return 50.0 if avg_gain == 0 else 100.0
    return 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)


class StreamingRSI:
    def __init__(self, n: int):
        self.gain, self.loss = wilder_average(n), wilder_average(n)
        self._prev: float | None = None
        self.value: float | None = None

    def update(self, close: float) -> float | None:
        if self._prev is not None:
            d = close - self._prev
            g, l = self.gain.update(max(d, 0.0)), self.loss.update(max(-d, 0.0))
            if g is not None and l is not None:
                self.value = _rsi_value(g, l)
        self._prev = close
        return self.value


class StreamingADX:
    def __init__(self, n: int):
        self.tr, self.pdm, self.mdm = wilder_average(n), wilder_average(n), wilder_average(n)
        self.dx = wilder_average(n)
        self._prev: Bar | None = None
        self.adx: float | None = None
        self.plus_di: float | None = None
        self.minus_di: float | None = None

    def update(self, bar: Bar) -> None:
        p = self._prev
        self._prev = bar
        if p is None:
            return
        tr = max(bar.high - bar.low, abs(bar.high - p.close), abs(bar.low - p.close))
        up, down = bar.high - p.high, p.low - bar.low
        pdm = up if (up > down and up > 0) else 0.0
        mdm = down if (down > up and down > 0) else 0.0
        atr, sp, sm = self.tr.update(tr), self.pdm.update(pdm), self.mdm.update(mdm)
        if atr is None:
            return
        self.plus_di = 100.0 * sp / atr if atr > 0 else 0.0
        self.minus_di = 100.0 * sm / atr if atr > 0 else 0.0
        s = self.plus_di + self.minus_di
        dx = 100.0 * abs(self.plus_di - self.minus_di) / s if s > 0 else 0.0
        self.adx = self.dx.update(dx)


class SessionVWAP:
    def __init__(self, zero_volume_weight: float = 1.0):
        self.zero_w = zero_volume_weight
        self._day: date | None = None
        self._pv = self._v = 0.0
        self.value: float | None = None

    def update(self, bar: Bar) -> float:
        d = bar.ts.date()
        if d != self._day:
            self._day, self._pv, self._v = d, 0.0, 0.0
        w = bar.volume if bar.volume > 0 else self.zero_w
        self._pv += (bar.high + bar.low + bar.close) / 3.0 * w
        self._v += w
        self.value = self._pv / self._v if self._v > 0 else bar.close
        return self.value


class IndicatorEngine:
    def __init__(self, cfg: IndicatorConfig):
        self.ema_fast = ema_average(cfg.ema_fast)
        self.ema_slow = ema_average(cfg.ema_slow)
        self.rsi = StreamingRSI(cfg.rsi_period)
        self.adx = StreamingADX(cfg.adx_period)
        self.vwap = SessionVWAP(cfg.vwap_zero_volume_weight)

    def update(self, bar: Bar) -> Snapshot:
        self.adx.update(bar)
        return Snapshot(
            bar=bar,
            ema_fast=self.ema_fast.update(bar.close),
            ema_slow=self.ema_slow.update(bar.close),
            rsi=self.rsi.update(bar.close),
            vwap=self.vwap.update(bar),
            adx=self.adx.adx,
            plus_di=self.adx.plus_di,
            minus_di=self.adx.minus_di,
        )


# --------------------------------------------------------------------------- vectorised
def _seeded(s: pd.Series, n: int, alpha: float) -> pd.Series:
    arr = s.to_numpy(dtype=float)
    out = np.full(len(arr), np.nan)
    valid = np.flatnonzero(~np.isnan(arr))
    if len(valid) < n:
        return pd.Series(out, index=s.index)
    start = valid[n - 1]
    tail = arr[start:].copy()
    tail[0] = np.mean(arr[valid[:n]])
    out[start:] = pd.Series(tail).ewm(alpha=alpha, adjust=False).mean().to_numpy()
    return pd.Series(out, index=s.index)


def compute_indicators(df: pd.DataFrame, cfg: IndicatorConfig | None = None) -> pd.DataFrame:
    """Return a copy of an OHLCV frame (IST DatetimeIndex) with indicator columns added."""
    cfg = cfg or IndicatorConfig()
    out = df.copy()
    h, l, c = out["high"], out["low"], out["close"]

    out["ema_fast"] = _seeded(c, cfg.ema_fast, 2 / (cfg.ema_fast + 1))
    out["ema_slow"] = _seeded(c, cfg.ema_slow, 2 / (cfg.ema_slow + 1))

    d = c.diff()
    n = cfg.rsi_period
    ag = _seeded(d.clip(lower=0).where(d.notna()), n, 1 / n)
    al = _seeded((-d).clip(lower=0).where(d.notna()), n, 1 / n)
    out["rsi"] = [np.nan if np.isnan(g) else _rsi_value(g, lo) for g, lo in zip(ag, al)]

    n = cfg.adx_period
    pc, ph, pl = c.shift(), h.shift(), l.shift()
    tr = pd.concat([h - l, (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
    tr[pc.isna()] = np.nan
    up, down = h - ph, pl - l
    pdm = pd.Series(np.where((up > down) & (up > 0), up, 0.0), index=out.index).where(ph.notna())
    mdm = pd.Series(np.where((down > up) & (down > 0), down, 0.0), index=out.index).where(ph.notna())
    atr = _seeded(tr, n, 1 / n)
    pdi = (100 * _seeded(pdm, n, 1 / n) / atr).where(atr != 0, 0.0).where(atr.notna())
    mdi = (100 * _seeded(mdm, n, 1 / n) / atr).where(atr != 0, 0.0).where(atr.notna())
    ssum = pdi + mdi
    dx = (100 * (pdi - mdi).abs() / ssum).where(ssum != 0, 0.0).where(ssum.notna())
    out["plus_di"], out["minus_di"], out["adx"] = pdi, mdi, _seeded(dx, n, 1 / n)

    tp = (h + l + c) / 3
    w = out["volume"].where(out["volume"] > 0, cfg.vwap_zero_volume_weight)
    day = out.index.date
    out["vwap"] = (tp * w).groupby(day).cumsum() / w.groupby(day).cumsum()
    return out
