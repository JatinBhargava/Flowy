from datetime import datetime

import numpy as np
import pandas as pd

from aitrader import index_rsi as X
from aitrader.srsi import _lines


def _walk(seed=3, days=20):
    rng = np.random.default_rng(seed)
    t = [x for d in pd.bdate_range("2026-11-26", periods=days) for x in pd.date_range(f"{d:%Y-%m-%d} 09:15", periods=75, freq="5min")]
    c = 25000 + np.cumsum(rng.normal(0, 14, len(t)))
    return pd.DataFrame({"open": c, "high": c + 5, "low": c - 5, "close": c}, index=pd.DatetimeIndex(t))


def test_a_buy_is_a_cross_up_under_30_and_a_sell_a_cross_down_over_70():
    c = np.concatenate([_walk(s)["close"].to_numpy() for s in range(6)])
    r, m, buy, sell = X.crosses(c)
    assert buy.any() and sell.any()
    for i in np.flatnonzero(buy):
        assert r[i] < 30 and r[i] > m[i] and r[i - 1] <= m[i - 1]
    for i in np.flatnonzero(sell):
        assert r[i] > 70 and r[i] < m[i] and r[i - 1] >= m[i - 1]
    _, _, up, dn = _lines(c)
    assert up.sum() > buy.sum() and dn.sum() > sell.sum()              # a cross between 30 and 70 gives nothing


def test_only_finished_candles_count():
    d = _walk()
    now = datetime(2026, 12, 23, 11, 7)
    out = X.board({"NIFTY 50": d, "NIFTY BANK": d * 2}, now)
    assert out["ok"] and [r["name"] for r in out["rows"]] == ["NIFTY 50", "BANK NIFTY"]
    tf = out["rows"][0]["tf"]
    assert tf["5"]["at"] == "11:05" and tf["15"]["at"] == "11:00"
    later = d.copy()
    later.loc[later.index >= "2026-12-23 11:05", ["open", "high", "low", "close"]] = 1.0
    assert X.board({"NIFTY 50": later, "NIFTY BANK": later * 2}, now) == out
    ch = tf["5"]["chart"]
    assert len(ch["t"]) == len(ch["rsi"]) == len(ch["ma"]) == X.CHART_BARS


def test_no_candles_is_said_not_raised():
    assert X.board({}, datetime(2026, 12, 23, 11, 0))["ok"] is False


def test_the_state_gives_the_next_candles_rsi_and_line():
    d, now = _walk(), datetime(2026, 12, 23, 11, 7)
    a = X.board({"NIFTY 50": d}, now)["rows"][0]
    b = X.board({"NIFTY 50": d}, datetime(2026, 12, 23, 11, 12))["rows"][0]["tf"]["5"]
    close, gain, loss, rsi, line = a["tf"]["5"]["st"]
    assert abs(rsi - (100 - 100 / (1 + gain / loss))) < 1e-3
    px = b["st"][0]                                                    # as the page does it (rsi60-index.tsx liveRsi)
    g, x = (gain * 13 + max(px - close, 0)) / 14, (loss * 13 + max(close - px, 0)) / 14
    live = 100 - 100 / (1 + g / x)
    assert abs(live - b["st"][3]) < 1e-3 and abs(line + (live - line) / 14 - b["st"][4]) < 1e-3
    assert a["prev"] == round(float(d.loc["2026-12-22", "close"].iloc[-1]), 2)
