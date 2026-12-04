from __future__ import annotations

from datetime import datetime
from typing import Literal

from ..config import ExecutionConfig, OptionsConfig
from ..models import Fill, OptionContract
from ..options import BlackScholesPricer, round_tick
from .base import Broker


def option_charges(side: Literal["BUY", "SELL"], price: float, qty: int, cfg: ExecutionConfig) -> float:
    """Approximate Indian broker + statutory charges for one option order."""
    if not cfg.apply_charges:
        return 0.0
    turnover = price * qty
    brokerage = cfg.brokerage_per_order
    txn = turnover * cfg.exchange_txn_pct
    sebi = turnover * cfg.sebi_per_crore / 1e7
    stt = turnover * cfg.stt_sell_pct if side == "SELL" else 0.0
    stamp = turnover * cfg.stamp_buy_pct if side == "BUY" else 0.0
    gst = cfg.gst_pct * (brokerage + txn + sebi)
    return round(brokerage + txn + sebi + stt + stamp + gst, 2)


class PaperBroker(Broker):
    """Virtual fills: model price ± slippage, plus realistic charges. No real orders."""

    def __init__(self, opt_cfg: OptionsConfig, exec_cfg: ExecutionConfig):
        self.pricer = BlackScholesPricer(opt_cfg)
        self.opt_cfg, self.exec_cfg = opt_cfg, exec_cfg

    def set_iv(self, iv: float) -> None:
        self.pricer.iv = iv

    def quote(self, contract: OptionContract, spot: float, ts: datetime) -> float:
        return self.pricer.price(contract, spot, ts)

    def _fill(self, side: Literal["BUY", "SELL"], contract: OptionContract, qty: int,
              ts: datetime, ref_price: float) -> Fill:
        slip = self.exec_cfg.slippage_pct
        raw = ref_price * (1 + slip) if side == "BUY" else ref_price * (1 - slip)
        price = max(round_tick(raw, self.opt_cfg.tick_size), self.opt_cfg.tick_size)
        return Fill(contract, side, qty, price, ts, option_charges(side, price, qty, self.exec_cfg))

    def buy(self, contract, qty, ts, ref_price):
        return self._fill("BUY", contract, qty, ts, ref_price)

    def sell(self, contract, qty, ts, ref_price):
        return self._fill("SELL", contract, qty, ts, ref_price)
