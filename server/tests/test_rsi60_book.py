from datetime import date

import numpy as np
import pandas as pd

from aitrader import rsi60_book as B

DAY = date(2026, 12, 22)


def _frame(path, low_dip=None):
    """A day of 5-minute candles from 09:15 (closes ``path``), lows 1.0 under the close (an SL ~1 % away, delta ~2 %);
    ``low_dip``: {k: low}."""
    idx = pd.date_range(f"{DAY} 09:15", periods=len(path), freq="5min")
    c = np.asarray(path, float)
    d = pd.DataFrame({"open": c, "high": c + 0.1, "low": c - 1.0, "close": c}, index=idx)
    for k, v in (low_dip or {}).items():
        d.iloc[k, d.columns.get_loc("low")] = v
    return d


def test_five_slots_refilled_only_when_a_trade_ends(monkeypatch):
    n = 72                                                   # 09:15 … 15:10
    flat = [100.0] * n
    frames, ok = {}, {}
    for k in range(6):                                       # six pass from 09:15; S5 has the smallest stop
        frames[f"S{k}"] = _frame(flat)
        ok[f"S{k}"] = [True] * n
    frames["S5"]["low"] = 99.2                                # narrower 15-minute low → smaller delta (1.7 %): last
    frames["S0"] = _frame(flat, {3: 98.0})                    # S0 breaks its SL (98.95) on the 09:30 candle
    out = B.simulate(DAY, frames, ok, 200_000, final=True)
    first = sorted(t["sym"] for t in out["trades"] if t["in_at"] == "09:15")
    assert first == ["S0", "S1", "S2", "S3", "S4"]           # 5 slots, widest deltas
    s0 = next(t for t in out["trades"] if t["sym"] == "S0")
    assert s0["why"] == "SL" and s0["out_at"] == "09:30"
    s5 = next(t for t in out["trades"] if t["sym"] == "S5")
    assert s5["in_at"] == "09:30"                             # its slot refilled on that candle, not before
    assert all(t["why"] == "15:10" for t in out["trades"] if t["sym"] != "S0")
    assert out["open"] == [] and len(out["trades"]) == 6
    assert all(t["qty"] == 399 for t in out["trades"] if t["sym"] != "S5")   # ₹40,000 ÷ (100 × 1.0005)
    assert s0["net"] < s0["gross"] < 0                         # charges on top of the loss


def test_one_trade_a_stock_a_day_and_open_trades_marked_before_the_close():
    path = [100.0] * 20 + [100.0 + k * 0.5 for k in range(10)]
    frames, ok = {"A": _frame(path)}, {"A": [True] * 30}
    out = B.simulate(DAY, frames, ok, 200_000, final=False)
    assert out["trades"] == [] or all(t["sym"] == "A" for t in out["trades"])
    taken = [t["sym"] for t in out["trades"]] + [t["sym"] for t in out["open"]]
    assert taken.count("A") == 1                               # never twice the same day
    if out["open"]:
        assert "r_now" in out["open"][0] and out["open"][0]["now"] == 104.5


def test_days_carry_the_equity_and_the_view_adds_up(tmp_path, monkeypatch):
    monkeypatch.setattr(B, "FILE", tmp_path / "book.json")
    frames = {"A": _frame([100.0] * 72, {3: 98.0})}
    v = B.update(DAY, frames, {"A": [True] * 72}, final=True)
    assert v["trades"] == 1 and v["realised"] < 0 and v["equity"] == round(200_000 + v["realised"], 2)
    day2 = date(2026, 12, 23)
    frames2 = {"A": _frame([100.0] * 72).set_axis(pd.date_range(f"{day2} 09:15", periods=72, freq="5min"))}
    B.update(day2, frames2, {"A": [True] * 72}, final=True)
    book = B._load()
    assert book["days"]["2026-12-23"]["equity_start"] == round(200_000 + v["realised"], 2)


def test_only_signals_with_a_target_at_least_1_5_percent_away():
    flat = [100.0] * 72
    frames = {"WIDE": _frame(flat),                                       # 15-minute low 99 → risk 1.05 % → delta 2.1 %
              "TIGHT": _frame(flat)}
    frames["TIGHT"]["low"] = 99.9                                           # low 99.9 → risk 0.15 % → delta 0.3 %
    out = B.simulate(DAY, frames, {"WIDE": [True] * 72, "TIGHT": [True] * 72}, 200_000, final=True)
    assert [t["sym"] for t in out["trades"]] == ["WIDE"]


def test_the_1r_rule_moves_the_stop_to_the_entry_from_the_next_candle():
    # entry 100 at 09:15 (SL 98.95, risk 1.05): 09:20 reaches +1R (high 101.2), 09:25 falls back to 100 (low 99.0)
    path = [100.0, 101.1, 100.0] + [100.0] * 69
    d = _frame(path)
    out = B.simulate(DAY, {"A": d}, {"A": [True] + [False] * 71}, 200_000, final=True)
    t = out["trades"][0]
    assert t["why"] == "breakeven" and t["out_at"] == "09:25" and t["r"] == 0.0 and t["net"] < 0   # charges
    # the same day without reaching +1R: stopped at the SL
    d2 = _frame([100.0, 100.5, 98.0] + [100.0] * 69)
    t2 = B.simulate(DAY, {"A": d2}, {"A": [True] + [False] * 71}, 200_000, final=True)["trades"][0]
    assert t2["why"] == "SL" and t2["r"] == -1.0


def test_one_re_entry_a_day_and_only_on_a_new_signal():
    n = 72
    d = _frame([100.0] * n, {3: 98.0, 10: 98.0, 15: 98.0})          # SL hits at 09:30, 09:55 and 10:20
    flags = [True] * n                                               # passing all day: no new signal after 09:30
    out = B.simulate(DAY, {"A": d}, {"A": flags}, 200_000, final=True)
    assert [(t["in_at"], t["why"]) for t in out["trades"]] == [("09:15", "SL")]     # not re-entered
    flags = [True] * 4 + [False] * 2 + [True] * 4 + [False] * 2 + [True] * 60   # runs start 09:15, 09:45, 10:15
    out = B.simulate(DAY, {"A": d}, {"A": flags}, 200_000, final=True)
    assert [t["in_at"] for t in out["trades"]] == ["09:15", "09:45"]               # the first and one re-entry only
