"""Daily swing strategy: double bottom + bullish RSI divergence, then an RSI > 60 breakout on high volume.

Rules (CE side, on daily candles; PE is the exact mirror):

1. Pivot lows: a day whose low is the lowest of the ``pivot`` days on each side
   (pivot = 3, 5 or 7). It is only *known* ``pivot`` days later, so nothing here
   looks into the future.
2. Setup = the last two pivot lows form a double bottom with RSI divergence:
     - price lows within ``bottom_tol`` of each other (double bottom),
     - RSI at the second low higher than at the first by ``min_divergence`` points
       (RSI makes a higher bottom while price does not: bullish divergence),
     - RSI at the first low at or below ``rsi_bottom_max`` (it really was a bottom),
     - ``min_gap``–``max_gap`` days apart.
3. Trigger, within ``setup_valid_days`` of the setup and before price closes
   below the second low:
     - RSI(14) > ``rsi_trigger`` (60),
     - volume > ``volume_mult`` × average volume of the previous ``volume_days`` (30) days,
     - optionally close above the neckline (highest high between the two lows).
4. Trade: enter at the next day's open. Stop just below the second low, target
   ``target_r`` × risk, or exit after ``max_hold_days``.

The detector is streaming (one bar at a time) so the same code runs a backtest,
the daily scan, and later a Java port.
"""
from __future__ import annotations

import logging
import math
from collections import deque
from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Literal

import numpy as np
import pandas as pd

from .broker.paper import option_charges
from .config import ExecutionConfig
from .indicators import StreamingRSI
from .options import black_scholes

log = logging.getLogger("aitrader.swing")
Side = Literal["CE", "PE"]
CACHE = Path("data/daily")


# --------------------------------------------------------------------------- config
@dataclass
class SwingConfig:
    pivot: int = 5                   # 3, 5 or 7 days each side
    pivot_right: int = 0             # candles needed AFTER a swing low to confirm it (0 = same as ``pivot``); fewer = earlier
    rsi_period: int = 14
    bottom_tol: float = 0.03         # two lows within 3% = double bottom
    min_divergence: float = 2.0      # RSI points higher at the second low
    rsi_bottom_max: float = 45.0     # RSI at the first low must be at or below this
    min_gap: int = 5                 # days between the two lows
    max_gap: int = 60
    setup_valid_days: int = 20       # how long after the setup the trigger may fire
    rsi_trigger: float = 60.0
    volume_days: int = 30
    volume_mult: float = 1.0
    use_volume: bool = True          # False = skip the volume condition
    need_neckline: bool = False      # also require close above the neckline
    strict_divergence: bool = False  # second low must also be at/below the first (classic divergence)
    both_oversold: bool = False      # RSI at the second (latest) low must also be at or below rsi_bottom_max
    sides: tuple[str, ...] = ("CE",)  # add "PE" for the mirror (double top, bearish divergence, RSI < 40)
    # trade management (spot levels)
    stop_buffer: float = 0.005       # stop 0.5% beyond the second low
    target_r: float = 2.0            # target = entry + 2 × risk
    max_hold_days: int = 20
    # option estimate (Black-Scholes with India VIX — an estimate, not real premiums)
    lot_size: int = 65
    strike_step: int = 50
    days_to_expiry: int = 45         # ≥ hold period + buffer, so time decay near expiry doesn't dominate
    risk_free_rate: float = 0.065
    vix_fallback: float = 15.0


# --------------------------------------------------------------------------- data
def fetch_daily(symbol: str = "^NSEI", refresh: bool = True) -> pd.DataFrame:
    """All daily candles for ``symbol`` from Yahoo, cached in data/daily/. Index: date."""
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{symbol.strip('^').replace('.', '_').lower()}_1d.csv"
    if path.exists() and not refresh:
        return pd.read_csv(path, index_col=0, parse_dates=True)
    try:
        import yfinance as yf
        raw = yf.Ticker(symbol).history(period="max", interval="1d", auto_adjust=False)
        if raw is None or raw.empty:
            raise RuntimeError(f"Yahoo returned no data for {symbol}")
        df = raw.rename(columns=str.lower)[["open", "high", "low", "close", "volume"]]
        df.index = pd.to_datetime(df.index.date)
        df = df[~df.index.duplicated(keep="last")].dropna(subset=["close"])
        df.to_csv(path)
        return df
    except Exception as exc:
        if path.exists():
            log.warning("Yahoo download failed (%s); using cached %s", exc, path)
            return pd.read_csv(path, index_col=0, parse_dates=True)
        raise


# --------------------------------------------------------------------------- detector
@dataclass
class Pivot:
    i: int
    day: date
    price: float
    rsi: float


@dataclass
class Setup:
    side: Side
    p1: Pivot
    p2: Pivot
    neckline: float
    armed_at: int                    # bar index when the setup became known

    def brief(self) -> str:
        word = "bottoms" if self.side == "CE" else "tops"
        return (f"double {word} {self.p1.day} {self.p1.price:,.0f} (RSI {self.p1.rsi:.1f}) → "
                f"{self.p2.day} {self.p2.price:,.0f} (RSI {self.p2.rsi:.1f}), neckline {self.neckline:,.0f}")


@dataclass
class Signal:
    side: Side
    i: int
    day: date
    close: float
    rsi: float
    volume: float
    avg_volume: float
    setup: Setup


@dataclass
class DayState:
    """What the detector knows after one daily bar (for the scan / checklist)."""
    i: int
    day: date
    close: float
    rsi: float | None
    volume: float
    avg_volume: float | None
    setups: dict[str, Setup | None]
    signal: Signal | None


class SwingDetector:
    def __init__(self, cfg: SwingConfig):
        self.cfg = cfg
        self.rsi = StreamingRSI(cfg.rsi_period)
        k, kr = cfg.pivot, cfg.pivot_right or cfg.pivot
        self.win: deque[tuple[int, date, float, float, float | None]] = deque(maxlen=k + kr + 1)
        self.vols: deque[float] = deque(maxlen=cfg.volume_days)
        self.lows: list[Pivot] = []
        self.highs: list[Pivot] = []
        self.setup: dict[str, Setup | None] = {"CE": None, "PE": None}
        self.i = -1
        self._hist_high: list[float] = []
        self._hist_low: list[float] = []

    # pivots ---------------------------------------------------------------
    def _confirm_pivots(self) -> tuple[Pivot | None, Pivot | None]:
        k, kr = self.cfg.pivot, self.cfg.pivot_right or self.cfg.pivot
        if len(self.win) < k + kr + 1:                   # k candles before the candidate, kr after it
            return None, None
        i, d, hi, lo, r = self.win[k]
        if r is None:
            return None, None
        lows = [w[3] for w in self.win]
        highs = [w[2] for w in self.win]
        new_low = new_high = None
        # first occurrence of the window min/max, so a flat bottom gives one pivot
        if lo == min(lows) and lows.index(lo) == k:
            new_low = Pivot(i, d, lo, r)
            self.lows.append(new_low)
        if hi == max(highs) and highs.index(hi) == k:
            new_high = Pivot(i, d, hi, r)
            self.highs.append(new_high)
        return new_low, new_high

    def _between_extreme(self, a: Pivot, b: Pivot, side: Side) -> float:
        """Neckline: highest high (CE) or lowest low (PE) between the two pivots."""
        vals = self._hist_high if side == "CE" else self._hist_low
        seg = vals[a.i:b.i + 1]
        return max(seg) if side == "CE" else min(seg)

    def _check_setup(self, side: Side) -> Setup | None:
        c = self.cfg
        piv = self.lows if side == "CE" else self.highs
        if len(piv) < 2:
            return None
        p1, p2 = piv[-2], piv[-1]
        gap = p2.i - p1.i
        if not (c.min_gap <= gap <= c.max_gap):
            return None
        if abs(p2.price / p1.price - 1) > c.bottom_tol:
            return None
        if c.strict_divergence and (p2.price > p1.price if side == "CE" else p2.price < p1.price):
            return None
        if side == "CE":
            if not (p1.rsi <= c.rsi_bottom_max and p2.rsi >= p1.rsi + c.min_divergence):
                return None
            if c.both_oversold and p2.rsi > c.rsi_bottom_max:
                return None
        else:
            if not (p1.rsi >= 100 - c.rsi_bottom_max and p2.rsi <= p1.rsi - c.min_divergence):
                return None
            if c.both_oversold and p2.rsi < 100 - c.rsi_bottom_max:
                return None
        return Setup(side, p1, p2, self._between_extreme(p1, p2, side), self.i)

    # main ----------------------------------------------------------------
    def update(self, day: date, o: float, h: float, l: float, cl: float, v: float,
               ref_volume: float | None | object = ...) -> DayState:
        """``ref_volume``: the volume to beat. By default the mean of the previous ``volume_days``
        bars; intraday callers pass a same-time-of-day average instead (None = not known yet)."""
        c = self.cfg
        self.i += 1
        self._hist_high.append(h)
        self._hist_low.append(l)
        if ref_volume is ...:
            avg_vol = sum(self.vols) / c.volume_days if len(self.vols) == c.volume_days else None
        else:
            avg_vol = ref_volume
        r = self.rsi.update(cl)
        self.win.append((self.i, day, h, l, r))

        new_low, new_high = self._confirm_pivots()
        if new_low is not None:
            s = self._check_setup("CE")
            if s:
                self.setup["CE"] = s
        if new_high is not None:
            s = self._check_setup("PE")
            if s:
                self.setup["PE"] = s

        signal = None
        for side in ("CE", "PE"):
            s = self.setup[side]
            if s is None:
                continue
            broken = cl < s.p2.price if side == "CE" else cl > s.p2.price
            if broken or self.i - s.armed_at > c.setup_valid_days:
                self.setup[side] = None
                continue
            if side not in c.sides or r is None:
                continue
            if c.use_volume and (avg_vol is None or not avg_vol > 0):
                continue
            rsi_ok = r > c.rsi_trigger if side == "CE" else r < 100 - c.rsi_trigger
            vol_ok = (not c.use_volume) or v > c.volume_mult * avg_vol
            neck_ok = (not c.need_neckline or (cl > s.neckline if side == "CE" else cl < s.neckline))
            if rsi_ok and vol_ok and neck_ok and signal is None:
                signal = Signal(side, self.i, day, cl, r, v, avg_vol, s)
                self.setup[side] = None          # one trade per setup
        self.vols.append(v)
        return DayState(self.i, day, cl, r, v, avg_vol, dict(self.setup), signal)

    def checklist(self, st: DayState) -> dict[str, list[dict]]:
        c = self.cfg

        def item(rule, ok, value):
            return {"rule": rule, "ok": bool(ok), "value": value}
        out = {}
        for side in c.sides:
            s = st.setups.get(side)
            word = "bottom" if side == "CE" else "top"
            rsi_ok = st.rsi is not None and (st.rsi > c.rsi_trigger if side == "CE" else st.rsi < 100 - c.rsi_trigger)
            vol_ok = st.avg_volume is not None and st.volume > c.volume_mult * st.avg_volume
            out[side] = [
                item(f"Double {word} + RSI divergence (pivot {c.pivot})", s is not None,
                     s.brief() if s else "none active"),
                item(f"RSI {'>' if side == 'CE' else '<'} {c.rsi_trigger if side == 'CE' else 100 - c.rsi_trigger:g}",
                     rsi_ok, f"{st.rsi:.1f}" if st.rsi is not None else "—"),
                item(f"Volume > {c.volume_days}-day average", vol_ok,
                     f"{st.volume:,.0f} vs {st.avg_volume:,.0f}" if st.avg_volume else "—"),
            ]
        return out


# --------------------------------------------------------------------------- backtest
@dataclass
class SwingTrade:
    side: Side
    signal_day: date
    entry_day: date
    exit_day: date
    entry: float
    exit: float
    stop: float
    target: float
    days: int
    reason: str
    ret_pct: float                   # spot move in the trade's favour, %
    r_mult: float
    opt_entry: float = 0.0
    opt_exit: float = 0.0
    opt_net: float = 0.0             # ₹ per lot after charges (Black-Scholes estimate)
    setup: str = ""


def _option_leg(cfg: SwingConfig, ex: ExecutionConfig, side: Side, spot_in: float, spot_out: float,
                days_held: int, vix_in: float, vix_out: float) -> tuple[float, float, float]:
    strike = round(spot_in / cfg.strike_step) * cfg.strike_step
    t_in = cfg.days_to_expiry / 365
    t_out = max(cfg.days_to_expiry - days_held * 7 / 5, 0) / 365     # trading days → calendar days
    p_in = black_scholes(spot_in, strike, t_in, cfg.risk_free_rate, vix_in / 100, side) * (1 + ex.slippage_pct)
    p_out = black_scholes(spot_out, strike, t_out, cfg.risk_free_rate, vix_out / 100, side) * (1 - ex.slippage_pct)
    q = cfg.lot_size
    net = (p_out - p_in) * q - option_charges("BUY", p_in, q, ex) - option_charges("SELL", p_out, q, ex)
    return p_in, p_out, net


def backtest(df: pd.DataFrame, cfg: SwingConfig, vix: pd.Series | None = None,
             ex: ExecutionConfig | None = None, last_state: list | None = None) -> tuple[list[SwingTrade], list[Signal]]:
    """``last_state``: pass a list to receive the detector's final DayState (saves a second pass)."""
    ex = ex or ExecutionConfig()
    det = SwingDetector(cfg)
    days = list(df.index.date)
    o, h, l, c, v = (df[k].to_numpy(float) for k in ("open", "high", "low", "close", "volume"))
    vixs = (vix.reindex(df.index).ffill().to_numpy(float) if vix is not None else np.full(len(df), np.nan))
    trades: list[SwingTrade] = []
    signals: list[Signal] = []
    pos = None                       # dict while in a trade
    for i in range(len(df)):
        # manage an open trade on today's bar (entered at a previous bar's next open)
        if pos is not None and i >= pos["i_in"]:
            if i == pos["i_in"]:
                pos["entry"] = o[i]
                risk = (pos["entry"] - pos["stop"]) if pos["side"] == "CE" else (pos["stop"] - pos["entry"])
                if risk <= 0:            # gapped through the stop at the open: skip the trade
                    pos = None
                else:
                    sgn = 1 if pos["side"] == "CE" else -1
                    pos["risk"], pos["target"] = risk, pos["entry"] + sgn * cfg.target_r * risk
            if pos is not None:
                side, stop, tgt = pos["side"], pos["stop"], pos["target"]
                held = i - pos["i_in"] + 1
                px = reason = None
                if side == "CE":
                    if l[i] <= stop:
                        px, reason = (min(o[i], stop) if i > pos["i_in"] else stop), "stop"
                    elif h[i] >= tgt:
                        px, reason = (max(o[i], tgt) if i > pos["i_in"] else tgt), "target"
                else:
                    if h[i] >= stop:
                        px, reason = (max(o[i], stop) if i > pos["i_in"] else stop), "stop"
                    elif l[i] <= tgt:
                        px, reason = (min(o[i], tgt) if i > pos["i_in"] else tgt), "target"
                if px is None and held >= cfg.max_hold_days:
                    px, reason = c[i], "time"
                if px is None and i == len(df) - 1:
                    px, reason = c[i], "open"
                if px is not None:
                    sgn = 1 if side == "CE" else -1
                    ret = sgn * (px / pos["entry"] - 1) * 100
                    vi = vixs[pos["i_in"] - 1] if not math.isnan(vixs[pos["i_in"] - 1]) else cfg.vix_fallback
                    vo = vixs[i] if not math.isnan(vixs[i]) else cfg.vix_fallback
                    pi, po, net = _option_leg(cfg, ex, side, pos["entry"], px, held, vi, vo)
                    trades.append(SwingTrade(side, pos["sig"].day, days[pos["i_in"]], days[i], round(pos["entry"], 2),
                                             round(px, 2), round(stop, 2), round(tgt, 2), held, reason,
                                             round(ret, 3), round(sgn * (px - pos["entry"]) / pos["risk"], 2),
                                             round(pi, 2), round(po, 2), round(net, 2), pos["sig"].setup.brief()))
                    pos = None
        st = det.update(days[i], o[i], h[i], l[i], c[i], v[i])
        if st.signal:
            signals.append(st.signal)
            if pos is None and i + 1 < len(df):
                s = st.signal
                stop = (s.setup.p2.price * (1 - cfg.stop_buffer) if s.side == "CE"
                        else s.setup.p2.price * (1 + cfg.stop_buffer))
                pos = {"side": s.side, "sig": s, "i_in": i + 1, "stop": stop}
    if last_state is not None and len(df):
        last_state.append(st)
    return trades, signals


def baseline(df: pd.DataFrame, horizons=(5, 10, 20)) -> dict[int, float]:
    """Average forward return (next open → close h days later) from EVERY day: what 'no signal' earns."""
    o, c = df["open"].to_numpy(float), df["close"].to_numpy(float)
    out = {}
    for hzn in horizons:
        r = [(c[i + hzn] / o[i + 1] - 1) * 100 for i in range(len(df) - hzn - 1)]
        out[hzn] = float(np.mean(r)) if r else float("nan")
    return out


def forward_returns(df: pd.DataFrame, signals: list[Signal], horizons=(5, 10, 20)) -> dict[int, list[float]]:
    o, c = df["open"].to_numpy(float), df["close"].to_numpy(float)
    out = {hzn: [] for hzn in horizons}
    for s in signals:
        sgn = 1 if s.side == "CE" else -1
        for hzn in horizons:
            if s.i + hzn < len(df):
                out[hzn].append(sgn * (c[s.i + hzn] / o[s.i + 1] - 1) * 100)
    return out


def summarize(trades: list[SwingTrade]) -> dict:
    """Closed trades only (a trade still running at the end of the data is left out)."""
    trades = [t for t in trades if t.reason != "open"]
    n = len(trades)
    if not n:
        return {"trades": 0}
    rets = [t.ret_pct for t in trades]
    opt = [t.opt_net for t in trades]
    wins = [x for x in opt if x > 0]
    losses = [-x for x in opt if x <= 0]
    eq = np.cumsum(opt)
    dd = float(np.max(np.maximum.accumulate(np.concatenate([[0], eq]))[1:] - eq)) if n else 0.0
    return {
        "trades": n,
        "spot_win_pct": round(100 * sum(r > 0 for r in rets) / n, 1),
        "spot_avg_ret_pct": round(float(np.mean(rets)), 2),
        "avg_r": round(float(np.mean([t.r_mult for t in trades])), 2),
        "avg_days": round(float(np.mean([t.days for t in trades])), 1),
        "opt_net": round(sum(opt)),
        "opt_win_pct": round(100 * len(wins) / n, 1),
        "opt_pf": round(sum(wins) / sum(losses), 2) if losses and sum(losses) > 0 else None,
        "opt_max_dd": round(dd),
        "exits": {r: sum(t.reason == r for t in trades) for r in ("target", "stop", "time", "open")},
    }


def trades_frame(trades: list[SwingTrade]) -> pd.DataFrame:
    return pd.DataFrame([asdict(t) for t in trades])
