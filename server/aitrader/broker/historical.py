"""Paper broker that fills at REAL historical option prices (Groww candles).

Fills still get slippage + charges, and no order is ever sent anywhere.
"""
from __future__ import annotations

from bisect import bisect_right
from datetime import date, datetime, timedelta

import pandas as pd

from ..config import ExecutionConfig, OptionsConfig
from ..data.groww import GrowwOptionStore, groww_symbol
from ..data.sources import resample_ohlcv
from ..models import OptionContract
from .base import NoQuote
from .paper import PaperBroker


class HistoricalOptionBroker(PaperBroker):
    def __init__(self, opt_cfg: OptionsConfig, exec_cfg: ExecutionConfig, interval_minutes: int,
                 expiries: list[date], store: GrowwOptionStore | None = None):
        super().__init__(opt_cfg, exec_cfg)
        self.interval = interval_minutes
        self.bar_len = timedelta(minutes=interval_minutes)
        self.expiries = expiries
        self.store = store or GrowwOptionStore()
        self._bars: dict[tuple[str, date], tuple[list[datetime], pd.DataFrame]] = {}

    def _day(self, contract: OptionContract, day: date):
        sym = groww_symbol(contract.underlying, contract.expiry, contract.strike, contract.opt_type)
        key = (sym, day)
        if key not in self._bars:
            df = resample_ohlcv(self.store.day(sym, day), self.interval)
            self._bars[key] = ([t.to_pydatetime() for t in df.index], df)
        return self._bars[key]

    def quote(self, contract: OptionContract, spot: float, ts: datetime) -> float:
        """Close of the latest real option candle that had finished by ``ts``."""
        starts, df = self._day(contract, ts.date())
        i = bisect_right(starts, ts - self.bar_len) - 1
        if i < 0:
            raise NoQuote(f"no real candles for {contract.symbol} before {ts:%Y-%m-%d %H:%M}")
        return float(df["close"].iloc[i])

    def option_bar(self, contract: OptionContract, bar_start: datetime):
        starts, df = self._day(contract, bar_start.date())
        i = bisect_right(starts, bar_start) - 1
        if i < 0 or starts[i] != bar_start:          # nobody traded it in this candle → flat at last price
            try:
                last = self.quote(contract, 0.0, bar_start + self.bar_len)
            except NoQuote:
                return None
            return last, last, last, last
        r = df.iloc[i]
        return float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])
