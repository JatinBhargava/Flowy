"""The agent's learning core (aitrader/agent): traits from both sources, candidate indicators, the small lesson's cap,
the weekly proposals (source, core trait, new indicator, retire), the stricter exam for indicators and the fixed guard."""
import dataclasses

import pytest

from aitrader.agent import learning as L
from aitrader.agent.traits import candidates, traits

GOOD, BAD = ["early", "rv8", "with", "tight"], ["late", "rv5", "against", "wide"]
DAYS = [f"2026-11-{i:02d}" for i in range(1, 31)] + [f"2026-12-{i:02d}" for i in range(1, 11)]


def e(day, t, r, src="orb5", cands=(), at="10:00"):
    return {"day": day, "at": at, "source": src, "traits": list(t), "cands": list(cands), "r": r, "taken": True}


def test_traits_both_sources_and_candidates():
    assert traits("09:42", "buy", 6.1, 0.4, 0.3) == ["early", "rv5", "with", "tight"]
    assert traits("11:00", "sell", 9.0, 0.8, 0.4, results=True) == ["late", "rv8", "against", "wide", "results"]
    assert traits("10:15", "buy", None, 0.5, -0.02) == ["mid", "with", "tight"]           # RSI 60: no volume trait
    assert candidates("buy", price=101, vwap=100, ema9=9, ema21=10, gap_pct=-1.2, rsi5=72, adx=30) == [
        "x:vwap_with", "x:ema_against", "x:gap_big", "x:rsi_hot", "x:adx_trend"]
    assert candidates("sell", rsi5=72) == ["x:rsi_ok"] and candidates("buy") == []


def test_one_signal_moves_scores_a_little():
    s = L.Scores()
    assert s.nudge(GOOD, 1.95) == pytest.approx(L.STEP)                                  # capped, however big the win
    assert s.expect(GOOD) == pytest.approx(L.STEP) and s.w["early"] == pytest.approx(L.STEP / 5) and "late" not in s.w
    for _ in range(500):
        s.nudge(BAD, -1.05)
    assert min(s.w.values()) >= -L.CAP and s.g >= -L.CAP


def test_core_trait_needs_proof():
    few = [e(d, BAD, -1.05) for d in DAYS[:5]] + [e(d, GOOD, 1.95) for d in DAYS[:5]]
    assert L.propose(few, {}, DAYS) == []                                                # 5 losses: not enough proof
    many = [x for d in DAYS[:30] for x in (e(d, BAD, -1.05), e(d, GOOD, 1.95))]
    (p,) = L.propose(many, {}, DAYS)
    assert p.kind == "trait" and p.rules.stop == sorted(BAD)
    assert L.propose(many, {"orb5": p.rules}, DAYS) == []                                # nothing new


def test_a_watched_source_earns_its_way_in(monkeypatch):
    monkeypatch.setattr(L, "WATCHED", {"rsi60"})
    st = L.State()
    assert not st.rules["rsi60"].on and st.rules["orb5"].on                              # watch mode from the start
    flat = [e(d, ["mid", "with", "tight"], r, "rsi60") for d in DAYS[:25] for r in (1.95, -1.05, -1.05)]
    assert L.propose(flat, st.rules, DAYS) == []                                         # about −0.05R: stays watched
    good = [e(d, ["mid", "with", "tight"], r, "rsi60") for d in DAYS[:25] for r in (1.95, -1.05)]
    (p,) = L.propose(good, st.rules, DAYS)
    assert p.source == "rsi60" and p.kind == "source" and p.rules.on                     # +0.45R a signal: switched on
    bad = [e(d, ["mid", "with", "tight"], -1.05, "rsi60") for d in DAYS[:25] for _ in range(2)]
    (q,) = L.propose(bad, {"rsi60": p.rules}, DAYS)
    assert q.kind == "source" and not q.rules.on
    assert q.rules.why_not(["mid"], 1.0) == "this source is off"


def test_new_indicator_needs_more_proof_and_a_harder_exam():
    j = [x for d in DAYS for x in (e(d, GOOD, -1.05, cands=["x:vwap_against"]), e(d, GOOD, 1.95, cands=["x:vwap_with"]))]
    (p,) = L.propose(j, {}, DAYS)
    assert p.kind == "indicator" and p.rules.stop == ["x:vwap_against"] and p.rules.uses() == ["x:vwap_against"]
    assert not L.adopt(p, 0.0, 1.5, 1.0, 0.5)                                            # +1.5R: enough for a trait, not here
    assert not L.adopt(p, 0.0, 3.0, 3.5, -0.5)                                           # worse in one half
    assert L.adopt(p, 0.0, 3.0, 1.5, 1.5)
    # used, then it stops losing: retired
    j2 = [x for d in DAYS for x in (e(d, GOOD, 1.95, cands=["x:vwap_against"]), e(d, GOOD, 1.95, cands=["x:vwap_with"]))]
    (q,) = L.propose(j2, {"orb5": p.rules}, DAYS)
    assert q.kind == "retire" and q.rules.uses() == []


def test_exam_halves_and_guard_across_sources():
    sc = {"orb5": L.Scores(), "rsi60": L.Scores()}
    unseen = [[e("d", BAD, -1.05, at="11:30"), e("d", GOOD, 1.95, at="09:45")] for _ in range(10)]
    old_r, new_r, g1, g2 = L.exam({}, {"orb5": L.Rules(v=2, stop=["late"])}, unseen, sc)
    assert (old_r, new_r) == (pytest.approx(9.0), pytest.approx(19.5)) and g1 == g2 == pytest.approx(5.25)
    g = L.Guard()
    day = [e("d", GOOD, -1.05, at="09:40"), e("d", GOOD, -1.05, "rsi60", at="09:50")] + [e("d", GOOD, 1.95, at="10:30")] * 3
    assert g.day(day, {}, sc) == pytest.approx(-2.1)                                    # stopped at -2R, both sources count
    assert L.Guard(apart=True).day(day, {}, sc) == pytest.approx(-1.05 - 1.05 + 2 * 1.95)   # each source its own 3 trades and -2R
    with pytest.raises(dataclasses.FrozenInstanceError):
        g.max_trades = 10                                                                # learning can't change the guard


def test_results_day_is_never_a_rule():
    j = [x for d in DAYS[:30] for x in (e(d, GOOD + ["results"], -1.05), e(d, GOOD, 1.95))]
    assert L.propose(j, {}, DAYS) == []


def test_save_and_load(tmp_path):
    st = L.State()
    st.scores["rsi60"].nudge(["mid", "with", "tight"], -1.05)
    st.rules["rsi60"] = L.Rules(v=2, on=False)
    st.rules["orb5"] = L.Rules(v=3, stop=["late", "x:vwap_against"])
    st.history.append({"v": 3, "why": "test"})
    L.save(st, tmp_path / "agent" / "state.json")
    back = L.load(tmp_path / "agent" / "state.json")
    assert back.rules == st.rules and back.scores["rsi60"].w == st.scores["rsi60"].w and back.history == st.history
    assert L.load(tmp_path / "none.json").rules["orb5"].v == 1


def test_rsi60_as_it_began_is_on_now_but_one_the_exam_switched_off_stays_off(tmp_path):
    p = tmp_path / "s.json"
    st = L.State()
    assert st.rules["rsi60"].on
    st.rules["rsi60"] = L.Rules(on=False)
    L.save(st, p)
    assert L.load(p).rules["rsi60"] == L.Rules(on=True)
    st.rules["rsi60"] = L.Rules(v=2, on=False)
    L.save(st, p)
    assert not L.load(p).rules["rsi60"].on
