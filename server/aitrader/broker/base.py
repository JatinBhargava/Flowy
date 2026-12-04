from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import datetime

from ..models import Fill, OptionContract


class NoQuote(Exception):
    """No price is available for this contract at this time."""


class Broker(ABC):
    """What the engine needs from any broker: paper, or live later."""

    @abstractmethod
    def quote(self, contract: OptionContract, spot: float, ts: datetime) -> float:
        """Current premium for ``contract``. A paper broker models it from ``spot``;
        a live broker ignores ``spot`` and returns the real LTP."""

    @abstractmethod
    def buy(self, contract: OptionContract, qty: int, ts: datetime, ref_price: float) -> Fill: ...

    @abstractmethod
    def sell(self, contract: OptionContract, qty: int, ts: datetime, ref_price: float) -> Fill: ...

    def set_iv(self, iv: float) -> None:  # only meaningful for model-priced brokers
        pass

    expiries: list | None = None          # real expiry calendar, if the broker knows it

    def option_bar(self, contract: OptionContract, bar_start: datetime):
        """Real (open, high, low, close) of the option for this bar, or None to model it from spot."""
        return None
