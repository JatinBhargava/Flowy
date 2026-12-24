"""Strategy / risk / execution settings.

All values have sensible defaults. Override any of them in a TOML file
(see ``config.toml``) and pass it with ``--config``.
"""
from __future__ import annotations

import os
import tomllib
from dataclasses import dataclass, field, fields, is_dataclass
from datetime import time
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")


def parse_hhmm(value: str) -> time:
    hh, mm = value.split(":")
    return time(int(hh), int(mm))


@dataclass
class IndicatorConfig:
    ema_fast: int = 5
    ema_slow: int = 15
    rsi_period: int = 14
    adx_period: int = 14
    # NSE index data from Yahoo has zero volume. When a bar has no volume it gets
    # weight 1, so VWAP becomes a session time-weighted average of the typical price.
    vwap_zero_volume_weight: float = 1.0


@dataclass
class StrategyConfig:
    # CE (bullish): EMA fast > EMA slow, close > VWAP, RSI in [ce_min, ce_max], ADX >= adx_min
    rsi_ce_min: float = 55.0
    rsi_ce_max: float = 75.0
    # PE (bearish): EMA fast < EMA slow, close < VWAP, RSI in [pe_min, pe_max], ADX >= adx_min
    rsi_pe_min: float = 25.0
    rsi_pe_max: float = 45.0
    adx_min: float = 20.0
    use_di_filter: bool = True          # also require +DI > -DI for CE, -DI > +DI for PE
    entry_start: str = "09:30"          # no entries on bars that close before this (IST)
    entry_end: str = "14:45"            # no entries on bars that close after this
    squareoff: str = "15:15"            # force-exit any open position at this bar close
    max_trades_per_day: int = 4
    exit_on_ema_cross: bool = True      # exit CE when EMA fast < slow (PE: fast > slow)
    reversal_needs_vwap: bool = False   # …only if the close is also on the wrong side of VWAP
    min_bars_before_reversal: int = 0   # ignore EMA reversals during the first N bars of a trade


@dataclass
class RiskConfig:
    initial_capital: float = 200_000.0
    lots: int = 1
    stop_loss_pct: float = 0.20         # exit if premium falls 20% from entry
    target_pct: float = 0.40            # exit if premium rises 40% from entry
    breakeven_at_pct: float = 0.20      # move SL to entry once premium is up 20% (0 = off)
    trail_pct: float = 0.0              # trailing stop: SL ≥ peak premium × (1 − trail_pct) (0 = off)
    max_daily_loss: float = 6_000.0     # stop new entries for the day after this net loss (0 = off)
    min_premium: float = 5.0            # skip contracts cheaper than this


@dataclass
class OptionsConfig:
    underlying: str = "NIFTY"
    lot_size: int = 65                  # NSE revises lot sizes periodically — verify before trading
    strike_step: int = 50
    strike_offset: int = 0              # 0 = ATM, +1 = one strike OTM, -1 = one strike ITM
    expiry_weekday: int = 1             # 0=Mon … 1=Tue (NIFTY weekly expiry since Sep 2025)
    roll_on_expiry_day: bool = True     # on expiry day trade next week's contract instead
    min_days_to_expiry: int = 0         # e.g. 2 → on Monday skip Tuesday's expiry, use next week's
    iv: float = 0.13                    # implied vol used by the Black-Scholes pricer
    risk_free_rate: float = 0.065
    tick_size: float = 0.05


# The paper order books (user, 24 Dec 2026: "stop paper order books on websites like in lab and watchlist ... on rsi60
# board stop their calls ... make them off"): the Watchlist page's ORB / RSI Reversal paper books (picks.build_today and
# their order book), the Lab's experiments and the RSI 60 record book. Off: not computed, not saved, not shown; what was
# saved stays. FLOWY_PAPER_BOOKS=on in server/.env turns them back on (the website's pages: lib/features.ts).
PAPER_BOOKS = os.environ.get("FLOWY_PAPER_BOOKS", "off").strip().lower() == "on"

@dataclass
class ExecutionConfig:
    slippage_pct: float = 0.005         # 0.5% worse than reference price on every fill
    apply_charges: bool = True
    brokerage_per_order: float = 20.0
    # Approximate NSE F&O option charges (as % of premium turnover). Update if they change.
    exchange_txn_pct: float = 0.0003503
    stt_sell_pct: float = 0.001
    stamp_buy_pct: float = 0.00003
    sebi_per_crore: float = 10.0
    gst_pct: float = 0.18


@dataclass
class DataConfig:
    yahoo_symbol: str = "^NSEI"
    vix_symbol: str = "^INDIAVIX"
    use_india_vix: bool = False         # paper mode: use live India VIX as the pricer IV
    interval_minutes: int = 5
    warmup_days: int = 5
    poll_seconds: int = 20


@dataclass
class Config:
    indicators: IndicatorConfig = field(default_factory=IndicatorConfig)
    strategy: StrategyConfig = field(default_factory=StrategyConfig)
    risk: RiskConfig = field(default_factory=RiskConfig)
    options: OptionsConfig = field(default_factory=OptionsConfig)
    execution: ExecutionConfig = field(default_factory=ExecutionConfig)
    data: DataConfig = field(default_factory=DataConfig)

    def to_dict(self) -> dict[str, Any]:
        return {f.name: vars(getattr(self, f.name)).copy() for f in fields(self)}


def _apply(obj: Any, values: dict[str, Any], path: str) -> None:
    known = {f.name: f for f in fields(obj)}
    for key, val in values.items():
        if key not in known:
            raise ValueError(f"Unknown config key: {path}{key}")
        current = getattr(obj, key)
        if is_dataclass(current):
            if not isinstance(val, dict):
                raise ValueError(f"Config section {path}{key} must be a table")
            _apply(current, val, f"{path}{key}.")
        else:
            if isinstance(current, float) and isinstance(val, int):
                val = float(val)
            setattr(obj, key, val)


def load_config(path: str | Path | None = None) -> Config:
    cfg = Config()
    if path:
        with open(path, "rb") as fh:
            _apply(cfg, tomllib.load(fh), "")
    return cfg
