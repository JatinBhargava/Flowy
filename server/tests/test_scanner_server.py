import json
import math

import numpy as np
import pandas as pd

from aitrader.scanner import ScanConfig, why_not
from aitrader.scanner_server import _clean, config_from


def test_config_from_payload_types_and_bounds():
    cfg = config_from({"universe": "bogus", "min_rvol": "2.5", "top": 999, "or_minutes": 7, "capital": 500000, "at": ""})
    assert cfg.universe == "fno" and cfg.min_rvol == 2.5 and cfg.top == 200 and cfg.or_minutes == 15
    assert isinstance(cfg.lookback, int) and cfg.capital == 500000.0


def test_clean_makes_json_safe():
    vals = [_clean(float("nan")), _clean(np.float64(1.23456)), _clean(np.int64(3)), _clean(np.bool_(True)),
            _clean(pd.Timestamp("2026-11-27 09:30"))]
    json.dumps(vals)
    assert vals[0] is None and vals[2] == 3 and vals[3] is True


def test_why_not_explains_failures():
    r = {"banned": False, "price": 50.0, "rvol": 1.2, "atr_pct": 5.0, "gap_pct": 0.2}
    w = why_not(r, ScanConfig(min_gap=1))
    assert "price" in w and "RVOL 1.2" in w and "too wild" in w and "gap" in w
    assert why_not({"banned": False, "price": 500, "rvol": 3, "atr_pct": 2, "gap_pct": 2}, ScanConfig()) == ""


def test_refresh_lists_reports_changes(tmp_path, monkeypatch):
    import aitrader.scanner as sc
    monkeypatch.setattr(sc, "CACHE", tmp_path)
    head = "UNDERLYING,SYMBOL,DEC-26\n"
    (tmp_path / "fo_mktlots.csv").write_text(head + "A,AAA,100\nB,BBB,200\nN,NIFTY,65\n")
    new = head + "A,AAA,100\nC,CCC,300\n"
    ban = "Securities in Ban For Trade Date 30-NOV-2026:\n1,CCC\n"

    def fake_get(url, cache, max_age_h=20, force=False):
        if force:
            cache.write_text(ban if "secban" in url else new)
        return cache.read_text() if cache.exists() else ""
    monkeypatch.setattr(sc, "_get", fake_get)
    r = sc.refresh_lists("fno")
    assert r["added"] == ["CCC"] and r["removed"] == ["BBB"] and r["count"] == 2
    assert r["ban"] == ["CCC"] and r["ban_day"] == "30-NOV-2026"
