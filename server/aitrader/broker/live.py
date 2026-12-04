"""Placeholder for real-money trading (to be added later).

To go live, implement these methods with your broker's SDK (Zerodha Kite
Connect, Upstox, Angel One SmartAPI, Dhan, …):

* ``quote``  → option LTP for ``contract.symbol`` (ignore ``spot``)
* ``buy``/``sell`` → place a MARKET or LIMIT order, wait for it to fill, and
  return a ``Fill`` with the actual average price and charges

Engine, strategy, risk rules and journaling all stay the same.
"""
from __future__ import annotations

from .base import Broker


class LiveBroker(Broker):
    def __init__(self, *args, **kwargs):
        raise NotImplementedError(
            "Live trading is not implemented yet. Use `aitrader paper` for live paper trading.")

    def quote(self, contract, spot, ts):  # pragma: no cover
        raise NotImplementedError

    def buy(self, contract, qty, ts, ref_price):  # pragma: no cover
        raise NotImplementedError

    def sell(self, contract, qty, ts, ref_price):  # pragma: no cover
        raise NotImplementedError
