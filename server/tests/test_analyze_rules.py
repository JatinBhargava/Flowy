from aitrader import analyze_rules
from aitrader.analyze_rules import candidate_cfg, orb_record


def test_analysis_rules_use_rvol_2_with_the_candidate_atr_band():
    c = candidate_cfg()
    assert (c.min_rvol, c.atr_min, c.atr_max, c.top) == (2.0, 2.5, 6.0, 3)


def test_orb_record_without_history_says_why(tmp_path, monkeypatch):
    monkeypatch.setattr(analyze_rules, "NEW", tmp_path / "new")
    monkeypatch.setattr(analyze_rules, "OLD", tmp_path / "old")
    r = orb_record("NOSUCH")
    assert r["ok"] is False and "history" in r["why"]
