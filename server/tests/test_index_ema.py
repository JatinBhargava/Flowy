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


def test_a_signal_needs_both_crosses_the_same_way_within_the_window_and_still_holding():
    seen = {"buy": 0, "sell": 0}
    for s in range(6):
        x = E.lines(_walk(s)["close"].to_numpy())
        for side, k, sign in (("buy", "up", 1), ("sell", "dn", -1)):
            e, r = x[f"e_{k}"], x[f"r_{k}"]
            for i in np.flatnonzero(x[side]):
                w = slice(i - E.WINDOW + 1, i + 1)
                assert e[w].any() and r[w].any()
                assert e[i] or r[i]                                     # the candle that completes the pair
                assert sign * (x["fast"][i] - x["slow"][i]) > 0 and sign * (x["rsi"][i] - x["ma"][i]) > 0
                seen[side] += 1
        assert not (x["buy"] & x["sell"]).any() and not (x["buy"] | x["sell"])[:E.WARM].any()
        assert x["buy"].sum() < x["e_up"].sum()                          # an EMA cross alone gives nothing
    assert min(seen.values()) > 10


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
        if s.get("sl"):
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
        if any(s["today"] for s in sigs):
            break
    assert any(s["today"] for s in sigs)
    for s in sigs:
        assert ("option" in s) == s["today"]
        if s["today"]:
            assert s["option"]["kind"] == ("CE" if s["side"] == "buy" else "PE")


def test_no_candles_is_said_not_raised():
    assert E.board({}, datetime(2026, 12, 23, 11, 0))["ok"] is False
