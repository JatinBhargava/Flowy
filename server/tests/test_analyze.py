from aitrader.analyze import advise


def _row(m, w, d, close=100.0, lot=None, long_state="none", short_state="none", rule_state="none"):
    g = {"m": m, "w": w, "d": d, "levels": {"long": {"stop": 92.0, "target": 116.0}, "short": {"stop": 108.0, "target": 84.0}},
         "long": {"swing": {"state": long_state}, "rule": {"state": rule_state}}, "short": {"swing": {"state": short_state}}}
    return {"close": close, "atr": 3.0, "gfs": g, **({"lot": lot} if lot else {})}


def test_no_position_buy_watch_avoid():
    v = advise(_row(65, 66, 40, long_state="entry"), None)
    assert v["action"] == "BUY" and v["levels"] == {"entry": 100.0, "stop": 92.0, "target": 116.0}
    assert advise(_row(65, 66, 50), None)["action"] == "WATCH"
    assert advise(_row(65, 66, 68), None)["action"] == "WAIT"
    v = advise(_row(30, 35, 50), None)
    assert v["action"] == "AVOID" and "can't be shorted" in v["headline"]
    assert advise(_row(30, 35, 60, lot=500, short_state="entry"), None)["action"] == "SHORT"


def test_holding_advice():
    up = _row(65, 66, 50)
    v = advise(up, None, {"side": "long", "avg": 90.0, "qty": 10})
    assert v["action"] == "HOLD" and v["position"]["pnl"] == 100.0 and v["position"]["pnl_pct"] > 11
    assert v["levels"]["stop"] == 92.0                                       # the GFS swing stop
    assert advise(_row(65, 66, 75), None, {"side": "long", "avg": 90, "qty": 10})["action"] == "BOOK PARTIAL PROFIT"
    assert advise(_row(65, 66, 40), None, {"side": "long", "avg": 99, "qty": 10})["action"] == "HOLD / ADD"
    assert advise(_row(30, 35, 50), None, {"side": "long", "avg": 120, "qty": 10})["action"] == "EXIT"
    assert advise(_row(50, 50, 50), None, {"side": "long", "avg": 99, "qty": 10})["action"] == "HOLD WITH TIGHT STOP"
    s = advise(_row(30, 35, 50), None, {"side": "short", "avg": 110, "qty": 100})
    assert s["action"] == "HOLD" and s["position"]["pnl"] == 1000.0 and s["levels"]["stop"] >= 100   # stop above price
    big = advise(_row(65, 66, 50, close=130.0), None, {"side": "long", "avg": 100.0, "qty": 1})
    assert big["levels"]["stop"] >= 100                                     # far in profit: stop raised to break-even


def test_key_points_sections_and_flags(monkeypatch):
    import numpy as np
    import pandas as pd
    import aitrader.analyze as an
    idx = pd.bdate_range("2024-01-01", periods=400)
    c = pd.Series(np.linspace(100, 200, 400), index=idx)                    # steady up-trend
    df = pd.DataFrame({"open": c * 0.999, "high": c * 1.01, "low": c * 0.99, "close": c, "volume": 1e6}, index=idx)
    nifty = pd.DataFrame({"close": np.linspace(100, 110, 400)}, index=idx)
    monkeypatch.setattr(an, "_index_daily", lambda s: nifty if s == "^NSEI" else pd.DataFrame({"close": [25.0]}, index=idx[-1:]))
    monkeypatch.setattr(an, "_events", lambda s: {"earnings": (pd.Timestamp.now() + pd.Timedelta(days=3)).date().isoformat(), "exdiv": None})
    monkeypatch.setattr(an, "ban_list", lambda: set())
    pts = an.key_points(df, "TEST", {"close": 200.0, "atr": 3.0}, {"side": "long", "avg": 150, "qty": 10})
    by = {s["title"]: {i["label"]: i for i in s["items"]} for s in pts}
    assert by["Trend"]["vs 200-day average"]["flag"] == "good"
    assert by["Returns and relative strength (vs NIFTY)"]["Return 1 year"]["flag"] == "good"   # beat NIFTY
    assert by["Upcoming events"]["Next results"]["flag"] == "bad"                             # results in 3 days
    assert by["Market mood"]["India VIX (fear gauge)"]["flag"] == "warn"                      # VIX 25
    assert "Your position" in by and by["Liquidity"]["F&O"]["value"] == "not an F&O stock"


def test_resolve_symbol_by_symbol_or_name():
    from aitrader.analyze import resolve_symbol
    names = {"VADILALIND": "Vadilal Industries Limited", "VADILENT": "Vadilal Enterprises Limited",
             "TATASTEEL": "Tata Steel Limited", "HAL": "Hindustan Aeronautics Limited", "M&M": "Mahindra & Mahindra Limited"}
    assert resolve_symbol("vadilal", names) == ("VADILALIND", [{"sym": "VADILENT", "name": "Vadilal Enterprises Limited"}])
    assert resolve_symbol("Vadilal Enterprises", names)[0] == "VADILENT"
    assert resolve_symbol("tata  steel", names) == ("TATASTEEL", [])
    assert resolve_symbol("HAL", names) == ("HAL", [])                       # exact symbol wins
    assert resolve_symbol("m&m", names) == ("M&M", [])
    assert resolve_symbol("NOSUCHCO", names) == ("NOSUCHCO", [])            # unknown: passed through unchanged


def test_monte_carlo_shapes_and_hits():
    import numpy as np
    import pandas as pd
    from aitrader.analyze import monte_carlo
    rng = np.random.default_rng(1)
    idx = pd.bdate_range("2022-01-03", periods=800)
    close = pd.Series(100 * np.exp(np.cumsum(rng.normal(0.002, 0.02, 800))), index=idx)
    m = monte_carlo(close, days=20, n=4000, stop=close.iloc[-1] * 0.9, target=close.iloc[-1] * 1.1)
    assert m["ok"] and len(m["fan"]["p50"]) == 21 and m["fan"]["p50"][0] == m["c0"]
    f = m["final"]
    assert f["p5"] < f["p25"] < f["p50"] < f["p75"] < f["p95"]
    r = m["result"]
    assert abs(r["target"] + r["stop"] + r["neither"] - 100) < 0.2
    assert 30 < m["p_up"] < 70                                              # trend removed by default: a coin flip
    assert 25 < m["vol_annual"] < 40                                       # 2% a day ≈ 32% a year
    past = monte_carlo(close, days=20, n=4000, drift="past")
    assert past["p_up"] > m["p_up"]                                         # keeping the +0.2%/day trend tilts it up
    bad = monte_carlo(close, stop=close.iloc[-1] * 1.05)                    # a long stop above the price is ignored
    assert bad["stop"] is None and bad["notes"]
    short = monte_carlo(close, side="short", stop=close.iloc[-1] * 1.1, target=close.iloc[-1] * 0.9)
    assert short["result"]["target"] > 0 and short["result"]["stop"] > 0
    assert not monte_carlo(close.iloc[:50])["ok"]                          # too little history


def test_seasonality_finds_a_planted_july_effect(monkeypatch):
    import numpy as np
    import pandas as pd
    import aitrader.analyze as an
    rng = np.random.default_rng(5)
    idx = pd.bdate_range("2008-01-01", "2025-12-31")
    base = rng.normal(0.0003, 0.01, len(idx))
    stock = base + rng.normal(0, 0.004, len(idx)) + np.where(idx.month == 7, 0.003, 0.0)   # ~+6% extra every July
    nifty = pd.DataFrame({"close": 100 * np.exp(np.cumsum(base))}, index=idx)
    df = pd.DataFrame({"close": 100 * np.exp(np.cumsum(stock))}, index=idx)
    monkeypatch.setattr(an, "market_months", lambda c: pd.Series(dtype=float))
    s = an.seasonality(df, nifty)
    jul = next(m for m in s["months"] if m["mon"] == "Jul")
    assert jul["verdict"] == "persistent" and jul["spec"] > 3 and jul["beat"] >= 80
    assert sum(m.get("verdict") == "persistent" for m in s["months"]) <= 2          # noise months stay "none" / rare
    assert "Jul" in s["summary"]
