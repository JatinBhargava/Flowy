import numpy as np
import pandas as pd

from aitrader.verv import prepare


def _day(d, base):
    idx = pd.date_range(f"{d} 09:15", f"{d} 15:25", freq="5min")
    c = base + np.linspace(0, 10, len(idx))
    return pd.DataFrame({"open": c - 0.5, "high": c + 1, "low": c - 1, "close": c, "volume": 1000.0}, index=idx)


def test_cpr_and_levels_come_from_the_previous_day():
    df = pd.concat([_day("2024-01-01", 100), _day("2024-01-02", 110)])
    d = prepare(df)
    y = d[d.index.date == pd.Timestamp("2024-01-01").date()]
    H, L, C = y.high.max(), y.low.min(), y.close.iloc[-1]
    P, BC = (H + L + C) / 3, (H + L) / 2
    row = d[d.index.date == pd.Timestamp("2024-01-02").date()].iloc[0]
    assert row.pdh == H and row.pdl == L
    assert abs(row.tc - max(2 * P - BC, BC)) < 1e-9 and abs(row.bc - min(2 * P - BC, BC)) < 1e-9
    assert row.orh == d[(d.index.date == row.name.date()) & (d.index.hour == 9) & (d.index.minute < 30)].high.max()
    assert d.vwap.notna().all()
