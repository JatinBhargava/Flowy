import pandas as pd

from aitrader import portfolio5 as P


def _snap(asof, rows):
    """rows: sym → (close, mom12_1, trend200, high52)"""
    return pd.DataFrame({s: {"close": c, "mom12_1": m, "trend200": t, "high52": h, "asof": asof} for s, (c, m, t, h) in rows.items()}).T


def _universe(asof, strong, closes=None):
    rows = {f"W{i}": (100.0, -0.2 + 0.001 * i, -0.05, 0.6) for i in range(40)}              # weak filler
    for k, s in enumerate(strong):
        rows[s] = ((closes or {}).get(s, 100.0), 1.0 - 0.1 * k, 0.2, 0.95)
    return _snap(asof, rows)


def test_select_takes_the_top_5_add_stocks_by_momentum():
    snap = _universe("2026-12-04", ["A", "B", "C", "D", "E", "F"])
    assert P.select(snap) == ["A", "B", "C", "D", "E"]


def test_month_start_buys_5_then_marks_then_rebalances(tmp_path, monkeypatch):
    monkeypatch.setattr(P, "STATE", tmp_path / "p5.json")
    nifty = lambda asof: 100.0 if asof < "2026-12-31" else 110.0  # noqa: E731
    st = P.update(_universe("2026-12-04", list("ABCDEF")), nifty=nifty)
    assert set(st["positions"]) == set("ABCDE") and st["cash"] >= 0
    assert abs(P.value(st, {s: 100.0 for s in "ABCDE"}) - 200_000 * (1 - P.COST) / (1 + 0) ) < 200_000 * 0.01
    # same price date again: nothing changes
    assert P.update(_universe("2026-12-04", list("ABCDEF")), nifty=nifty)["trades"] == st["trades"]
    # prices up 10 % on the last December day: marked, no trade
    st = P.update(_universe("2026-12-31", list("ABCDEF"), {s: 110.0 for s in "ABCDE"}), nifty=nifty)
    assert len(st["trades"]) == 1 and st["last"]["value"] > 215_000
    # January: F jumps to the top, E drops out → sell E, buy F; December closed at its last value
    st = P.update(_universe("2027-01-01", list("FABCD"), {s: 110.0 for s in "ABCDEF"}), nifty=nifty)
    assert set(st["positions"]) == set("ABCDF")
    dec = st["months"][0]
    assert dec["month"] == "2026-12" and dec["ret"] > 9 and dec["nifty_ret"] == 10.0
    assert [t["sym"] for t in st["trades"][-1]["sold"]] == ["E"] and [t["sym"] for t in st["trades"][-1]["bought"]] == ["F"]
    v = P.view(P.load())
    assert v["positions"] and v["months"][0]["month"] == "2026-12" and v["month"]["month"] == "2027-01"
