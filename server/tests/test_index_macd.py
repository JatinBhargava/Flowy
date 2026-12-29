import json
from datetime import date, datetime

import numpy as np

from aitrader import index_ema as E, index_macd as M
from aitrader.index_rsi import bars
from tests.test_index_ema import _walk

NOW = datetime(2026, 12, 23, 15, 31)


def test_the_candle_that_completes_the_pair_once_for_each_macd_cross():
    apart = []
    for seed in range(6):
        x = M.lines(_walk(seed)["close"].to_numpy())
        for side, k, sign in (("buy", "up", 1), ("sell", "dn", -1)):
            e, r = np.flatnonzero(x[f"m_{k}"]), np.flatnonzero(x[f"r_{k}"])
            both = (sign * (x["macd"] - x["sig"]) > 0) & (sign * (x["rsi"] - x["ma"]) > 0)
            hits = np.flatnonzero(x[side])
            for i in hits:
                a, b = e[e <= i][-1], r[r <= i][-1]
                assert both[i] and i in (a, b) and not both[a:i].any()
                apart.append(i - min(a, b))
            mine = {e[e <= i][-1] for i in hits}
            assert len(mine) == len(hits)
            for a, z in zip(e, [*e[1:], len(both)]):
                assert a < M.WARM or not both[a:z].any() or a in mine    # none left out
    assert len(apart) > 40 and max(apart) > 3


def test_macd_is_9_21_9():
    c = _walk(2)["close"]
    line = c.ewm(span=9, adjust=False).mean() - c.ewm(span=21, adjust=False).mean()
    x = M.lines(c.to_numpy())
    assert np.allclose(x["macd"], line) and np.allclose(x["sig"], line.ewm(span=9, adjust=False).mean())


def test_finished_candles_only_plain_json_and_signals_stay():
    d, now = _walk(), datetime(2026, 12, 23, 11, 7)
    out = M.board({"NIFTY 50": d, "NIFTY BANK": d * 2}, now)
    json.dumps(out)
    assert out["ok"] and "gap" not in out and [r["name"] for r in out["rows"]] == ["NIFTY 50", "BANK NIFTY"]
    later = d.copy()
    later.loc[later.index >= "2026-12-23 11:05", ["open", "high", "low", "close"]] = 1.0
    assert M.board({"NIFTY 50": later, "NIFTY BANK": later * 2}, now) == out
    assert out["rows"][1]["test"] == M.TEST["NIFTY BANK"] != E.TEST["NIFTY BANK"] and out["rows"][0]["odds"] == M.ODDS["NIFTY 50"]
    ch = out["rows"][0]["tf"]["5"]["chart"]
    assert {len(ch[k]) for k in ("t", "o", "rsi", "ma", "macd", "macd_sig")} == {M.CHART_BARS} and "fast" not in ch
    full = M.lines(d["close"].to_numpy())
    for cut in range(400, 1500, 90):
        part = M.lines(d["close"].to_numpy()[:cut])
        assert (part["buy"] == full["buy"][:cut]).all() and (part["sell"] == full["sell"][:cut]).all()


def test_signals_have_their_crosses_levels_and_option(tmp_path):
    day = date(2026, 12, 23)
    rows = [["NIFTY", "2026-12-29", float(k), t, f"NIFTY{k}{t}", 75] for k in range(20000, 30000, 50) for t in ("CE", "PE")]
    (tmp_path / f"index_options-{day:%Y%m%d}.json").write_text(json.dumps(rows))
    d, named = _walk(1), 0
    out = E.with_options(M.board({"NIFTY 50": d}, NOW), NOW, folder=tmp_path)
    for tf, f in out["rows"][0]["tf"].items():
        b, end = bars(d, int(tf))
        whens = [(s["day"], s["at"]) for s in f["signals"]]
        assert whens == sorted(whens, reverse=True) and "crosses" not in f
        for s in f["signals"]:
            i = [f"{e:%Y-%m-%d%H:%M}" for e in end].index(s["day"] + s["at"])
            assert s["price"] == round(float(b["close"].iloc[i]), 2) and "state" not in s
            assert (s["day"], s["at"]) in ((s["macd_day"], s["macd_at"]), (s["rsi_day"], s["rsi_at"]))
            if s.get("sl"):
                assert (s["sl"] < s["price"] < s["target"]) if s["side"] == "buy" else (s["sl"] > s["price"] > s["target"])
            assert ("option" in s) == s["today"]
            if s["today"]:
                named += 1
                assert s["option"]["kind"] == ("CE" if s["side"] == "buy" else "PE")
    assert named


def test_no_candles_is_said_not_raised():
    assert M.board({}, NOW)["ok"] is False
