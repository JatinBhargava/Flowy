"""Picking the option contract and modelling its premium.

Free sources have no historical NIFTY option premiums, so the simulator and
paper mode price contracts with Black-Scholes from the NIFTY spot, the time
left to expiry and an IV (fixed, or live India VIX). A live broker will later
replace this with real option quotes behind the same ``Broker.quote`` call.
"""
from __future__ import annotations

import math
from datetime import date, datetime, time, timedelta

from .config import IST, OptionsConfig
from .models import OptionContract, OptionType

EXPIRY_TIME = time(15, 30)
MINUTES_PER_YEAR = 365 * 24 * 60


def is_monthly_expiry(expiry: date, weekday: int) -> bool:
    """True if this is the last ``weekday`` of its month."""
    return (expiry + timedelta(days=7)).month != expiry.month


def next_expiry(on: date, weekday: int, roll_on_expiry_day: bool, min_days: int = 0) -> date:
    days = (weekday - on.weekday()) % 7
    while days < max(min_days, 1 if roll_on_expiry_day else 0):
        days += 7
    return on + timedelta(days=days)
    # NOTE: exchange holidays move expiry to the previous trading day; not modelled.


def atm_strike(spot: float, step: int) -> int:
    return int(round(spot / step) * step)


def expiry_from_calendar(on: date, expiries: list[date], roll_on_expiry_day: bool, min_days: int) -> date:
    need = max(min_days, 1 if roll_on_expiry_day else 0)
    for e in expiries:
        if (e - on).days >= need:
            return e
    raise ValueError(f"no known expiry on/after {on}")


def select_contract(spot: float, opt_type: OptionType, ts: datetime, cfg: OptionsConfig,
                    expiries: list[date] | None = None) -> OptionContract:
    atm = atm_strike(spot, cfg.strike_step)
    shift = cfg.strike_offset * cfg.strike_step
    strike = atm + shift if opt_type == "CE" else atm - shift
    if expiries:
        expiry = expiry_from_calendar(ts.date(), expiries, cfg.roll_on_expiry_day, cfg.min_days_to_expiry)
        later = [e for e in expiries if e > expiry]
        monthly = not later or later[0].month != expiry.month
    else:
        expiry = next_expiry(ts.date(), cfg.expiry_weekday, cfg.roll_on_expiry_day, cfg.min_days_to_expiry)
        monthly = is_monthly_expiry(expiry, cfg.expiry_weekday)
    return OptionContract(cfg.underlying, expiry, strike, opt_type, monthly=monthly)


def years_to_expiry(contract: OptionContract, ts: datetime) -> float:
    exp = datetime.combine(contract.expiry, EXPIRY_TIME, tzinfo=IST)
    return max((exp - ts).total_seconds() / 60.0, 0.0) / MINUTES_PER_YEAR


def _ncdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def black_scholes(spot: float, strike: float, t: float, r: float, sigma: float, opt_type: OptionType) -> float:
    intrinsic = max(spot - strike, 0.0) if opt_type == "CE" else max(strike - spot, 0.0)
    if t <= 0 or sigma <= 0:
        return intrinsic
    st = sigma * math.sqrt(t)
    d1 = (math.log(spot / strike) + (r + 0.5 * sigma * sigma) * t) / st
    d2 = d1 - st
    disc = math.exp(-r * t)
    if opt_type == "CE":
        return spot * _ncdf(d1) - strike * disc * _ncdf(d2)
    return strike * disc * _ncdf(-d2) - spot * _ncdf(-d1)


def round_tick(price: float, tick: float) -> float:
    return round(round(price / tick) * tick, 2)


class BlackScholesPricer:
    def __init__(self, cfg: OptionsConfig):
        self.cfg = cfg
        self.iv = cfg.iv

    def price(self, contract: OptionContract, spot: float, ts: datetime) -> float:
        t = years_to_expiry(contract, ts)
        p = black_scholes(spot, contract.strike, t, self.cfg.risk_free_rate, self.iv, contract.opt_type)
        return max(round_tick(p, self.cfg.tick_size), self.cfg.tick_size)
