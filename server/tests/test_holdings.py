from datetime import date

import numpy as np
import pandas as pd

from aitrader import holdings as H


def _series(path, start="2024-01-01"):
    idx = pd.bdate_range(start, periods=len(path))
    return pd.Series(path, index=idx, dtype=float)


def _snap(n=200, seed=0):
    rng = np.random.default_rng(seed)
    return pd.DataFrame({"mom12_1": rng.normal(0.1, 0.3, n), "vol": rng.uniform(0.15, 0.6, n)})


def test_factors_need_a_year_and_measure_trend_momentum_high_vol():
    assert H.factors(_series(np.linspace(100, 200, 200))) is None
    f = H.factors(_series(np.linspace(100, 200, 300)))
    assert f["trend200"] > 0 and f["mom12_1"] > 0 and abs(f["high52"] - 1) < 1e-9 and f["vol"] >= 0


def test_verdict_rules():
    f = {"trend200": 0.1, "high52": 0.95}
    assert H.verdict(f, 0.8) == "ADD"
    assert H.verdict({**f, "high52": 0.7}, 0.8) == "HOLD"          # strong but far from the high: not ADD
    assert H.verdict(f, 0.5) == "HOLD"
    assert H.verdict(f, 0.2) == "REVIEW"                           # above the 200-day, weak momentum
    assert H.verdict({**f, "trend200": -0.05}, 0.5) == "REVIEW"
    assert H.verdict({**f, "trend200": -0.05}, 0.2) == "REDUCE"


def test_judge_flags_size_tax_and_loss_anchoring():
    down = _series(np.r_[np.linspace(200, 220, 150), np.linspace(220, 100, 150)])   # fell hard: below 200-day, weak momentum
    f = H.factors(down)
    snap = _snap()
    r = H.judge("WEAK", f, snap, {"qty": 100, "avg": 200, "buy_date": "2025-12-01"}, weight=30.0, industry="X", today=date(2026, 3, 1))
    assert r["verdict"] == "REDUCE"
    text = " ".join(r["actions"])
    assert "Trim towards" in text and "set off against capital gains" in text and "disposition effect" in text
    up = _series(np.linspace(100, 300, 300))
    g = H.judge("UP", H.factors(up), snap, {"qty": 10, "avg": 120, "buy_date": "2025-12-15"}, weight=10.0, industry="X", today=date(2026, 1, 20))
    assert g["verdict"] in ("ADD", "HOLD") and any("200-day average" in a for a in g["actions"])
    assert not any("short-term" in a for a in g["actions"])         # tax only matters when selling is suggested


def test_portfolio_weights_sectors_and_errors(monkeypatch):
    monkeypatch.setattr(H.SNAPSHOT, "get", lambda: _snap())
    monkeypatch.setattr(H, "universe", lambda: pd.DataFrame({"industry": {"AAA": "Banks", "BBB": "Banks"}}))
    import aitrader.analyze as A
    monkeypatch.setattr(A, "resolve_symbol", lambda t, names=None: (t.upper(), []))
    frames = {"AAA": pd.DataFrame({"close": _series(np.linspace(100, 300, 300))}),
              "BBB": pd.DataFrame({"close": _series(np.linspace(300, 100, 300))})}
    out = H.analyse_portfolio([{"sym": "aaa", "qty": 10, "avg": 100}, {"sym": "BBB", "qty": 30, "avg": 300}, {"sym": "nope", "qty": 1, "avg": 1}],
                              frame=lambda s: frames.get(s))
    assert [r["sym"] for r in out["rows"]] == ["BBB", "AAA"]            # weakest first
    assert abs(sum(r["weight"] for r in out["rows"]) - 100) < 1e-6
    assert out["errors"][0]["input"] == "nope"
    assert any("Banks is 100%" in w for w in out["summary"]["warnings"])
