import json
from datetime import date, datetime

import numpy as np
import pandas as pd

from aitrader import index_ema as E
from aitrader.index_rsi import bars


def _walk(seed=3, days=20):
    rng = np.random.default_rng(seed)
    t = [x for d in pd.bdate_range("2026-11-26", periods=days) for x in pd.date_range(f"{d:%Y-%m-%d} 09:15", periods=75, freq="5min")]
    c = 25000 + np.cumsum(rng.normal(0, 14, len(t)))
    return pd.DataFrame({"open": c, "high": c + 5, "low": c - 5, "close": c}, index=pd.DatetimeIndex(t))


def test_a_signal_needs_both_crosses_the_same_way_still_holding_once_for_each_ema_cross():
    apart = []
    for s in range(6):
        x = E.lines(_walk(s)["close"].to_numpy())
        for side, k, sign in (("buy", "up", 1), ("sell", "dn", -1)):
            e, r = np.flatnonzero(x[f"e_{k}"]), np.flatnonzero(x[f"r_{k}"])
            both = (sign * (x["fast"] - x["slow"]) > 0) & (sign * (x["rsi"] - x["ma"]) > 0)
            hits = np.flatnonzero(x[side])
            for i in hits:
                last_e, last_r = e[e <= i][-1], r[r <= i][-1]
                assert i in (last_e, last_r) and both[i]                 # the candle that completes the pair
                assert not both[last_e:i].any()                          # the first one since that EMA cross
                apart.append(i - min(last_e, last_r))
            mine = [e[e <= i][-1] for i in hits]
            assert len(set(mine)) == len(mine)                           # one signal for each EMA cross
            ends = [*e[1:], len(both)]
            for a, z in zip(e, ends):
                if a >= E.WARM and both[a:z].any():
                    assert a in mine                                     # and none left out, however far apart
        assert not (x["buy"] & x["sell"]).any() and not (x["buy"] | x["sell"])[:E.WARM].any()
    assert len(apart) > 40 and max(apart) > 10


def test_only_finished_candles_count_and_the_answer_is_plain_json():
    d, now = _walk(), datetime(2026, 12, 23, 11, 7)
    out = E.board({"NIFTY 50": d, "NIFTY BANK": d * 2}, now)
    json.dumps(out)
    assert out["ok"] and [r["name"] for r in out["rows"]] == ["NIFTY 50", "BANK NIFTY"]
    tf = out["rows"][0]["tf"]
    assert set(tf) == {"5", "15", "30"} and tf["5"]["at"] == "11:05" and tf["15"]["at"] == "11:00"
    later = d.copy()
    later.loc[later.index >= "2026-12-23 11:05", ["open", "high", "low", "close"]] = 1.0
    assert E.board({"NIFTY 50": later, "NIFTY BANK": later * 2}, now) == out
    ch = tf["5"]["chart"]
    assert len({len(ch[k]) for k in ("t", "o", "fast", "slow", "rsi", "ma")}) == 1 and len(ch["t"]) == E.CHART_BARS
    assert out["rows"][1]["test"] == E.TEST["NIFTY BANK"]


def test_a_signal_stays_as_later_candles_come():
    d = _walk(5)
    full = E.lines(d["close"].to_numpy())
    for cut in range(400, 1500, 90):
        part = E.lines(d["close"].to_numpy()[:cut])
        assert (part["buy"] == full["buy"][:cut]).all() and (part["sell"] == full["sell"][:cut]).all()


def test_signals_are_newest_first_with_both_cross_times_and_levels():
    d, now = _walk(1), datetime(2026, 12, 23, 15, 31)
    f = E.board({"NIFTY 50": d}, now)["rows"][0]["tf"]["5"]
    whens = [(s["day"], s["at"]) for s in f["signals"]]
    assert whens == sorted(whens, reverse=True) and len(whens) > 5
    b, end = bars(d, 5)
    x = E.lines(b["close"].to_numpy())
    for s in f["signals"]:
        i = [e.strftime("%Y-%m-%d%H:%M") for e in end].index(s["day"] + s["at"])
        assert x[s["side"]][i] and s["at"] in (s["ema_at"], s["rsi_at"])
        assert s["close"] == round(float(b["close"].iloc[i]), 2)
        if s.get("sl"):
            assert s["state"] == "confirmed"
            assert (s["sl"] < s["price"] < s["target"]) if s["side"] == "buy" else (s["sl"] > s["price"] > s["target"])


def test_todays_signals_name_their_option(tmp_path):
    day = date(2026, 12, 23)
    rows = [["NIFTY", "2026-12-29", float(k), t, f"NIFTY{k}{t}", 75] for k in range(20000, 30000, 50) for t in ("CE", "PE")]
    (tmp_path / f"index_options-{day:%Y%m%d}.json").write_text(json.dumps(rows))
    now = datetime(2026, 12, 23, 15, 31)
    for seed in range(8):
        out = E.with_options(E.board({"NIFTY 50": _walk(seed)}, now), now, folder=tmp_path)
        sigs = [s for f in out["rows"][0]["tf"].values() for s in f["signals"]]
        assert all("crosses" not in f and "options" not in f for f in out["rows"][0]["tf"].values())
        if any(s["today"] and s["state"] == "confirmed" for s in sigs):
            break
    assert any("option" in s for s in sigs)
    for s in sigs:
        assert ("option" in s) == (s["today"] and s["state"] == "confirmed")
        if "option" in s:
            assert s["option"]["kind"] == ("CE" if s["side"] == "buy" else "PE")


def _lines(gap, osc):
    n, g, o = len(gap), np.array(gap, float), np.array(osc, float)
    return {"fast": g, "slow": np.zeros(n), "rsi": o, "ma": np.zeros(n), "buy": np.r_[True, np.zeros(n - 1, bool)], "sell": np.zeros(n, bool)}


def test_a_signal_waits_for_the_gap_and_is_cancelled_when_a_pair_crosses_back():
    def of(gap, osc=None, day=None, over=False):
        n = len(gap)
        return E.confirm(_lines(gap, osc or [1] * n), np.full(n, 3.0), np.array(day or [1] * n), 0, over)
    assert of([5]) == ("confirmed", 0, None)                                  # wide enough at once
    assert of([1, 2, 3, 9]) == ("confirmed", 2, None)
    assert of([1, 2]) == ("waiting", 1, None)
    assert of([1, 2], over=True) == ("cancelled", 1, "slow")                  # the day is done
    assert of([1, -1, 9]) == ("cancelled", 1, "back")                         # EMA back: 24 Dec 2026, NIFTY 50 09:25
    assert of([1, 9], [1, -1]) == ("cancelled", 1, "back")                    # RSI back, though the gap is there
    assert of([1] * 7) == ("cancelled", 6, "slow") and of([1] * 6) == ("waiting", 5, None)
    assert of([1] * 6 + [3]) == ("confirmed", 6, None) and of([1] * 7 + [9]) == ("cancelled", 6, "slow")
    assert of([1, 9], day=[1, 2]) == ("cancelled", 0, "slow")                 # never into the next day
    down = _lines([-1, -4], [-1, -1])
    down["buy"], down["sell"] = down["sell"], down["buy"]
    assert E.confirm(down, np.full(2, 3.0), np.ones(2), 0) == ("confirmed", 1, None)


def test_the_24_dec_buy_needs_1_3_points():
    assert E.GAP == 0.05 and round(E.GAP * (25.0 * 13 + 48.85) / 14, 1) == 1.3


def test_atr_leaves_the_overnight_gap_out():
    t = pd.DatetimeIndex([*pd.date_range("2026-12-23 09:15", periods=75, freq="5min"), *pd.date_range("2026-12-24 09:15", periods=3, freq="5min")])
    c = np.r_[np.full(75, 100.0), np.full(3, 500.0)]
    d = pd.DataFrame({"open": c, "high": c + 1, "low": c - 1, "close": c}, index=t)
    assert np.allclose(E.atr(d), 2.0)
    d.loc[t[40], ["high", "low", "close"]] = [111.0, 109.0, 110.0]             # a jump inside the day counts
    assert E.atr(d)[40] > 2.5


def test_the_state_only_moves_on_and_a_confirmed_one_counts_from_its_candle():
    ended = set()
    for seed in range(4, 9):
        d, seen = _walk(seed), {}
        b, end = bars(d, 5)
        for m in range(9 * 60 + 40, 15 * 60 + 35, 5):
            f = E.board({"NIFTY 50": d}, datetime(2026, 12, 23, m // 60, m % 60))["rows"][0]["tf"]["5"]
            for s in f["signals"]:
                k = (s["day"], s["at"], s["side"])
                if k in seen and seen[k]["state"] != "waiting":
                    assert (s["state"], s["state_at"], s["price"]) == tuple(seen[k][x] for x in ("state", "state_at", "price"))
                seen[k] = s
                assert s["state"] != "waiting" or s["today"]
                assert (s["gap"] >= s["need"]) if s["state"] == "confirmed" else "sl" not in s
                if s["state"] == "confirmed":
                    assert s["price"] == round(float(b["close"][end == pd.Timestamp(f"{s['day']} {s['state_at']}")].iloc[0]), 2)
        ended |= {s["state"] for s in seen.values()}
    assert ended == {"confirmed", "cancelled"}                               # by the close nothing waits


def test_no_candles_is_said_not_raised():
    assert E.board({}, datetime(2026, 12, 23, 11, 0))["ok"] is False
