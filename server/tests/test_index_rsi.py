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
            assert [*s["ohl"], s["close"]] == [round(float(k[c]), 2) for c in ("open", "high", "low", "close")]


def test_every_cross_is_sent_so_a_user_can_set_their_own_limits():
    df = _walk(days=40)
    now = df.index[-1] + pd.Timedelta(minutes=5)
    for minutes in X.FRAMES:
        f = X.frame(df, minutes, now)
        keys = ("ago", "side", "day", "at", "price", "level", "sl", "target", "hit", "hit_at", "exit", "o", "h", "l", "best", "hit_day", "_", "_", "state", "state_day", "state_at", "why", "gap")
        rows = [dict(zip(keys, r, strict=True)) for r in f["crosses"]]
        assert all(r["level"] <= 50 if r["side"] == "buy" else r["level"] >= 50 for r in rows)
        # the page's filter at the usual limits gives the server's own signals and marks
        mine = [r for r in rows if (r["level"] < X.LOW if r["side"] == "buy" else r["level"] > X.HIGH)][:X.SIGNALS]
        assert len(rows) > len(mine) > 0
        for r, s in zip(mine, f["signals"], strict=True):
            assert all(r[k] == s.get(k) for k in keys[1:5] + keys[6:11] + ("best",) + keys[18:]) and [r["o"], r["h"], r["l"]] == s["ohl"]
        n = len(f["chart"]["t"])
        assert sorted([n - 1 - r["ago"], r["side"], r["state"]] for r in mine if r["ago"] < n) == f["chart"]["marks"]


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


def test_macd_agrees_on_the_first_candle_on_its_side_while_the_rsi_holds():
    one = np.zeros(5)
    osc, hist = np.array([-1, 2, 2, 2, 2.0]), np.array([-1, -1, -1, 1, 1.0])
    assert X.agree(1, "buy", osc, hist, one) == ("yes", 3)
    assert X.agree(1, "buy", osc, abs(hist), one) == ("yes", 1)                            # at once
    assert X.agree(1, "buy", np.array([-1, 2, -1, 2, 2.0]), hist, one) == ("no", 2)        # the RSI crossed back first
    assert X.agree(1, "buy", osc, hist, np.array([0, 0, 0, 1, 1])) == ("no", 2)            # the day ended
    assert X.agree(1, "buy", osc, -abs(hist), one) == ("waiting", 4)
    assert X.agree(1, "sell", -osc, -hist, one) == ("yes", 3)


def test_the_macd_rows_are_the_same_crosses_once_macd_agrees():
    d, now = _walk(days=30), datetime(2026, 12, 23, 11, 7)
    f = X.frame(d[d.index < "2026-12-23 11:05"], 5, now)
    c = d[d.index < "2026-12-23 11:05"]["close"]
    e = lambda v, n: v.ewm(span=n, adjust=False).mean()                                    # noqa: E731
    line = e(c, 9) - e(c, 21)
    hist = line - e(line, 9)
    ends = c.index + pd.Timedelta(minutes=5)
    assert f["macd"] and len(f["macd"]) <= len(f["crosses"])
    rsi = {(x[1], x[2], x[3]): x for x in f["crosses"]}
    assert [x[0] for x in f["macd"]] == sorted(x[0] for x in f["macd"])                    # newest first
    for x in f["macd"]:
        k, side = len(c) - 1 - x[0], x[1]
        first = rsi[side, x[16], x[17]]                                                    # the RSI's own cross
        assert len(x) == 18 and x[5] == first[5] and x[2] == x[16] and first[0] >= x[0]
        assert x[3] == ends[k].strftime("%H:%M") and x[4] == round(c.iloc[k], 2)
        s = 1 if side == "buy" else -1
        assert s * hist.iloc[k] > 0 and not (s * hist.iloc[len(c) - 1 - first[0]:k] > 0).any()
        if first[0] == x[0]:
            assert first[11:14] == x[11:14] and (first[20] != first[3] or first[18] != "confirmed" or first[4:16] == x[4:16])   # at once: the same signal
    fast, slow, signal = f["macd_st"]
    assert abs((fast - slow - signal) - hist.iloc[-1]) < 1e-3
    assert f["chart"]["macd"][-1] == round(line.iloc[-1], 2) and len(f["chart"]["macd_sig"]) == X.CHART_BARS


def test_a_cross_that_waits_for_macd_is_said_until_the_day_ends():
    waits = 0
    for seed in range(4):
        d = _walk(seed)
        for hm in pd.date_range("2026-12-23 10:00", "2026-12-23 15:25", freq="5min"):
            f = X.frame(d[d.index < hm], 5, hm.to_pydatetime())
            if f["macd_wait"]:
                waits += 1
                side, day, at, level = f["macd_wait"]
                x = f["crosses"][0]
                assert [side, day, at, level] == [x[1], x[2], x[3], x[5]] and not any(y[16:] == [day, at] for y in f["macd"])
        assert X.frame(d[d.index < "2026-12-23 15:30"], 5, datetime(2026, 12, 23, 15, 31))["macd_wait"] is None
    assert waits


def test_a_cross_waits_until_the_rsi_is_two_points_from_its_line():
    seen = set()
    for seed in range(4):
        d = _walk(seed, days=30)
        c = d["close"].to_numpy()
        r, m, *_ = X.crosses(c)
        ends = d.index + pd.Timedelta(minutes=5)
        f = X.frame(d, 5, d.index[-1] + pd.Timedelta(minutes=5))
        for x in f["crosses"]:
            i, s = len(c) - 1 - x[0], 1 if x[1] == "buy" else -1
            state, day, at, why, gap = x[18:]
            j = ends.get_loc(pd.Timestamp(f"{day} {at}"))
            osc = s * (r - m)
            seen.add((state, why))
            assert i <= j <= i + X.PATIENCE and day == x[2] and gap == round(abs(osc[j]), 1)
            assert (osc[i:j] > 0).all() and (osc[i:j] < X.GAP).all()                       # until then it only waited
            if state == "confirmed":
                assert osc[j] >= X.GAP and x[4] == round(c[j], 2)
                if x[6] is not None:                                                       # levels from the confirming candle
                    w = d.iloc[max(0, j - X.STOP_BARS + 1):j + 1]
                    assert x[6] == round(w["low"].min() if s > 0 else w["high"].max(), 2)
            else:
                assert x[6:11] == [None] * 5 and x[4] == round(c[i], 2) and (osc[j] <= 0 if why == "back" else 0 < osc[j] < X.GAP)
    assert seen == {("confirmed", None), ("cancelled", "back"), ("cancelled", "slow")}


def test_every_cross_is_either_agreed_with_by_macd_or_off():
    for seed in range(3):
        d = _walk(seed, days=30)
        for hm in ("11:05", "13:00", "15:30"):
            now = pd.Timestamp(f"2026-12-23 {hm}")
            f = X.frame(d[d.index < now], 5, now.to_pydatetime())
            off = f["macd_off"]
            assert sorted([x[2:4] for x in off] + [x[16:18] for x in f["macd"]]) == sorted(x[2:4] for x in f["crosses"])
            assert all(len(x) == 23 and x[6:11] == [None] * 5 for x in off) and [x[0] for x in off] == sorted(x[0] for x in off)
            waits = [x for x in off if x[18] == "waiting"]
            assert ([[x[1], x[2], x[3], x[5]] for x in waits] == ([f["macd_wait"]] if f["macd_wait"] else []))
            assert all(x[21] in ("back", "slow") for x in off if x[18] == "cancelled")


def test_a_signal_never_changes_once_it_is_confirmed_or_cancelled():
    d, held = _walk(2), {}
    for hm in pd.date_range("2026-12-23 09:30", "2026-12-23 15:30", freq="5min"):
        for x in X.frame(d[d.index < hm], 5, hm.to_pydatetime())["crosses"]:
            was = held.get((x[2], x[3]))
            assert was in (None, "waiting") or was == x[4:8] + x[18:]
            held[x[2], x[3]] = "waiting" if x[18] == "waiting" else x[4:8] + x[18:]
    assert "waiting" not in held.values()
