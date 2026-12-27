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


def test_a_buy_is_a_cross_up_meeting_under_30_and_a_sell_a_cross_down_over_60():
    c = np.concatenate([_walk(s)["close"].to_numpy() for s in range(6)])
    r, m, buy, sell, at = X.crosses(c)
    assert buy.any() and sell.any()
    for i in np.flatnonzero(buy):
        assert at[i] < 30 and r[i] > m[i] and r[i - 1] <= m[i - 1]
    for i in np.flatnonzero(sell):
        assert at[i] > 60 and r[i] < m[i] and r[i - 1] >= m[i - 1]
    _, _, up, dn = _lines(c)
    assert up.sum() > buy.sum() and dn.sum() > sell.sum()              # a cross between 30 and 60 gives nothing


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
    close, gain, loss, rsi, line, last13 = a["tf"]["5"]["st"]
    assert abs(rsi - (100 - 100 / (1 + gain / loss))) < 1e-3
    px = b["st"][0]                                                    # as the page does it (rsi60-index.tsx liveRsi)
    g, x = (gain * 13 + max(px - close, 0)) / 14, (loss * 13 + max(close - px, 0)) / 14
    live = 100 - 100 / (1 + g / x)
    assert abs(live - b["st"][3]) < 1e-3 and abs((last13 + live) / 14 - b["st"][4]) < 1e-3
    assert a["prev"] == round(float(d.loc["2026-12-22", "close"].iloc[-1]), 2)


def test_the_change_is_from_groww_s_official_close(tmp_path, monkeypatch):
    monkeypatch.setattr(X, "CLOSES", tmp_path / "c.json")

    class G:
        SEGMENT_CASH, calls = "CASH", 0

        def get_ohlc(self, names, segment, timeout=None):
            G.calls += 1
            return {"NSE_NIFTY": {"close": 25465.2}, "NSE_BANKNIFTY": {"close": 62739.0}}
    assert X.official_close(datetime(2026, 12, 23, 15, 40), G()) == {} and G.calls == 0          # after the close: not asked
    want = {"NIFTY 50": 25465.2, "NIFTY BANK": 62739.0}
    assert X.official_close(datetime(2026, 12, 23, 9, 21), G()) == want
    assert X.official_close(datetime(2026, 12, 23, 18, 0), G()) == want and G.calls == 1         # kept for the evening
    assert X.official_close(datetime(2026, 12, 24, 8, 0), G()) == {}                             # not for the next day

    d, now = _walk(), datetime(2026, 12, 23, 11, 7)
    last = float(d.loc["2026-12-22", "close"].iloc[-1])
    row = lambda c, t=now: X.board({"NIFTY 50": d}, t, c)["rows"][0]                             # noqa: E731
    r = row({"NIFTY 50": last + 20})
    assert r["prev"] == round(last + 20, 2) and r["chg"] == round(100 * (r["price"] / (last + 20) - 1), 2)
    assert row({"NIFTY 50": last * 1.05})["prev"] == round(last, 2) == row({})["prev"]           # not that day's / unknown


def test_a_fast_cross_counts_by_where_the_lines_meet():
    # BANK NIFTY, 22 Dec 2026, 12:50 candle: RSI 23.8 → 32.4, line 24.1 → 24.7: met at 24, ended over 30
    at = X.cross_level(23.8, 24.1, 32.4, 24.7)
    assert 24.1 < at < 24.2
    c = np.concatenate([_walk(s)["close"].to_numpy() for s in range(6)])
    r, _, buy, sell, _ = X.crosses(c)
    assert (r[buy] >= 30).any() and (r[sell] <= 60).any()


def test_a_signals_sl_target_and_what_came_first():
    t = pd.date_range("2026-12-22 10:00", periods=66, freq="5min")                     # to 15:30
    d = pd.DataFrame({"open": 100.0, "high": 100.5, "low": 99.5, "close": 100.0}, index=t)
    d.loc[t[8], "low"] = 98.0                                                            # the last 10 candles' low
    end, late = t[13], pd.Timestamp("2026-12-22 15:40")
    p = X.plan(d, 12, "buy", end, d, late)
    assert (p["sl"], p["target"]) == (98.0, 104.0) and (p["hit"], p["hit_at"], p["exit"]) == ("out", "15:15", 100.0)
    assert X.plan(d, 12, "buy", end, d, pd.Timestamp("2026-12-22 12:00"))["hit"] is None    # still open
    up = d.copy()
    up.loc[t[20], "high"] = 104.0
    assert X.plan(up, 12, "buy", end, up, late)["hit"] == "target"
    up.loc[t[20], "low"] = 97.0
    assert X.plan(up, 12, "buy", end, up, late)["hit"] == "sl"                            # both in one candle: the SL
    sell = X.plan(up, 12, "sell", end, up, late)
    assert (sell["sl"], sell["target"], sell["hit"]) == (100.5, 99.0, "sl")
    assert X.plan(d, 64, "buy", pd.Timestamp("2026-12-22 15:15"), d, late) == {}          # too late in the day


def test_the_best_price_on_the_way_to_the_target():
    t = pd.date_range("2026-12-22 09:15", periods=75, freq="5min")
    d = pd.DataFrame({"open": 100.0, "high": 100.5, "low": 99.5, "close": 100.0}, index=t)
    d.loc[t[8], "low"] = 98.0                                                              # SL 98, target 104
    end, late = t[13], pd.Timestamp("2026-12-22 15:20")
    assert X.plan(d, 12, "buy", end, d, late)["best"] == 100.5
    d.loc[t[5], "high"] = 103.9                                                            # before the entry: not its own
    d.loc[t[20], "high"] = 103.0
    assert X.plan(d, 12, "buy", end, d, late)["best"] == 103.0
    d.loc[t[30], ["high", "low"]] = [103.8, 97.0]                                          # the SL's candle: which came first is not known
    d.loc[t[40], "high"] = 105.0                                                           # after the end
    p = X.plan(d, 12, "buy", end, d, late)
    assert (p["hit"], p["best"]) == ("sl", 103.0)
    d.loc[t[25], "high"] = 107.0
    p = X.plan(d, 12, "buy", end, d, late)
    assert (p["hit"], p["best"]) == ("target", 104.0)                                      # out at the target, not above it
    low = d.assign(high=100.5, low=99.5)
    low.loc[t[20], "low"] = 99.0
    low.loc[t[8], "high"] = 102.0
    assert X.plan(low, 12, "sell", end, low, late)["best"] == 99.0                          # a sell: the lowest
    assert X.plan(d.assign(high=100.0, low=99.0), 12, "buy", end, d.assign(high=100.0), late)["best"] == 100.0


def test_each_signal_carries_its_candle():
    df = _walk(days=40)
    for minutes in X.FRAMES:
        f = X.frame(df, minutes, df.index[-1] + pd.Timedelta(minutes=5))
        b, end = X.bars(df, minutes)
        assert f["signals"]
        for s in f["signals"]:
            k = b[end == pd.Timestamp(f"{s['day']} {s['at']}")].iloc[0]  # the candle that ends at the signal
            assert [*s["ohl"], s["price"]] == [round(float(k[c]), 2) for c in ("open", "high", "low", "close")]


def test_every_cross_is_sent_so_a_user_can_set_their_own_limits():
    df = _walk(days=40)
    now = df.index[-1] + pd.Timedelta(minutes=5)
    for minutes in X.FRAMES:
        f = X.frame(df, minutes, now)
        keys = ("ago", "side", "day", "at", "price", "level", "sl", "target", "hit", "hit_at", "exit", "o", "h", "l", "best", "hit_day")
        rows = [dict(zip(keys, r, strict=True)) for r in f["crosses"]]
        assert all(r["level"] <= 50 if r["side"] == "buy" else r["level"] >= 50 for r in rows)
        # the page's filter at the usual limits gives the server's own signals and marks
        mine = [r for r in rows if (r["level"] < X.LOW if r["side"] == "buy" else r["level"] > X.HIGH)][:X.SIGNALS]
        assert len(rows) > len(mine) > 0
        for r, s in zip(mine, f["signals"], strict=True):
            assert all(r[k] == s.get(k) for k in keys[1:5] + keys[6:11] + ("best",)) and [r["o"], r["h"], r["l"]] == s["ohl"]
        n = len(f["chart"]["t"])
        assert sorted([n - 1 - r["ago"], r["side"]] for r in mine if r["ago"] < n) == f["chart"]["marks"]


def test_thirty_minute_candles_count_from_the_open():
    d = _walk()
    b, end = X.bars(d, 30)
    day = b.index.normalize() == pd.Timestamp("2026-12-22")
    assert [t.strftime("%H:%M") for t in b.index[day]][:3] == ["09:15", "09:45", "10:15"] and day.sum() == 13
    assert [t.strftime("%H:%M") for t in end[day]][-2:] == ["15:15", "15:30"]              # the last one is short
    k = d.loc["2026-12-22 09:45":"2026-12-22 10:14"]
    assert list(b.loc["2026-12-22 09:45"]) == [k["open"].iloc[0], k["high"].max(), k["low"].min(), k["close"].iloc[-1]]
    old = d.resample("15min").agg({"open": "first", "high": "max", "low": "min", "close": "last"}).dropna()
    assert np.array_equal(X.bars(d, 15)[0], old) and X.bars(d, 15)[0].index.equals(old.index)  # 15 minutes: as before
    at = lambda h, m: X.board({"NIFTY 50": d}, datetime(2026, 12, 22, h, m))["rows"][0]["tf"]["30"]["at"]  # noqa: E731
    assert (at(10, 14), at(10, 15), at(15, 29), at(15, 30)) == ("09:45", "10:15", "15:15", "15:30")
