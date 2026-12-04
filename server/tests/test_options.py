import math
from datetime import date, datetime

import pytest

from aitrader.config import IST, OptionsConfig
from aitrader.models import OptionContract
from aitrader.options import (atm_strike, black_scholes, is_monthly_expiry, next_expiry,
                              select_contract)


def test_next_expiry_tuesday_and_roll():
    assert next_expiry(date(2026, 11, 26), 1, True) == date(2026, 12, 1)   # Thu → next Tue
    assert next_expiry(date(2026, 12, 1), 1, True) == date(2026, 12, 8)    # expiry day rolls
    assert next_expiry(date(2026, 12, 1), 1, False) == date(2026, 12, 1)


def test_monthly_detection():
    assert is_monthly_expiry(date(2026, 12, 29), 1)
    assert not is_monthly_expiry(date(2026, 12, 22), 1)


def test_symbols():
    assert OptionContract("NIFTY", date(2026, 12, 1), 26000, "CE").symbol == "NIFTY26D0126000CE"
    assert OptionContract("NIFTY", date(2026, 3, 3), 25500, "PE").symbol == "NIFTY2630325500PE"
    assert OptionContract("NIFTY", date(2026, 12, 29), 26000, "PE", monthly=True).symbol == "NIFTY26DEC26000PE"


def test_strike_selection():
    cfg = OptionsConfig()
    ts = datetime(2026, 11, 26, 10, 0, tzinfo=IST)
    assert atm_strike(26024, 50) == 26000 and atm_strike(26026, 50) == 26050
    assert select_contract(26024, "CE", ts, cfg).strike == 26000
    cfg.strike_offset = 1
    assert select_contract(26024, "CE", ts, cfg).strike == 26050   # OTM call is higher
    assert select_contract(26024, "PE", ts, cfg).strike == 25950   # OTM put is lower


def test_put_call_parity():
    S, K, t, r, v = 26000, 26100, 5 / 365, 0.065, 0.13
    c, p = black_scholes(S, K, t, r, v, "CE"), black_scholes(S, K, t, r, v, "PE")
    assert c - p == pytest.approx(S - K * math.exp(-r * t), abs=1e-6)
    assert black_scholes(S, K, 0, r, v, "PE") == 100   # intrinsic at expiry
