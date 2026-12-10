import os
from datetime import datetime

from aitrader import publisher as P
from aitrader.config import IST


def _at(h, m, s=0, day=11):
    return datetime(2026, 12, day, h, m, s, tzinfo=IST)                # 11 Dec 2026: a Friday


def test_live_runs_60_s_after_each_5_minute_close_once():
    st = {"day": "2026-12-11", "done": [], "closed": False}
    assert P.due(_at(9, 15, 30), st) is None                          # 09:15's run is due at 09:16
    assert P.due(_at(9, 16), st) == ("live", "09:15")
    assert P.due(_at(10, 41, 5), st) == ("live", "10:40")
    assert P.due(_at(10, 44, 0), st) == ("live", "10:40")              # still the 10:40 one until 10:46
    assert P.due(_at(10, 44), {**st, "done": ["10:40"]}) is None        # once a slot
    assert P.due(_at(10, 52), {**st, "done": ["10:40"]}) == ("live", "10:50")   # 10:45 missed: only the latest
    assert P.due(_at(15, 21), st) == ("live", "15:20")
    assert P.due(_at(15, 26), st) is None                              # after the last mark
    assert P.due(_at(9, 10), st) is None


def test_nothing_starts_around_the_real_order_plan_at_09_31():
    st = {"day": "2026-12-11", "done": ["09:15"], "closed": False}
    assert P.due(_at(9, 21), st) == ("live", "09:20")
    for h, m in ((9, 24), (9, 26), (9, 31), (9, 35, )):
        assert P.due(_at(h, m, 30), st) is None
    assert P.due(_at(9, 36), st) == ("live", "09:35")


def test_daily_after_the_close_weekends_and_closed_days():
    st = {"day": "2026-12-11", "done": [], "closed": False}
    assert P.due(_at(16, 29), st) is None
    assert P.due(_at(16, 30), st) == ("daily", "daily")
    assert P.due(_at(20, 0), {**st, "done": ["daily"]}) is None
    assert P.due(_at(11, 1, day=12), st) is None                       # Saturday
    assert P.due(_at(11, 1), {**st, "closed": True}) is None           # a holiday found at 09:45
    assert P.due(_at(16, 30), {**st, "closed": True}) is None


def test_state_is_per_day(tmp_path, monkeypatch):
    monkeypatch.setattr(P, "STATE", tmp_path / "pub.json")
    P.save_state({"day": "2026-12-10", "done": ["daily"], "closed": False})
    assert P.load_state("2026-12-10")["done"] == ["daily"]
    assert P.load_state("2026-12-11") == {"day": "2026-12-11", "done": [], "closed": False}


def test_housekeeping_keeps_the_newest_caches_and_recent_scans(tmp_path):
    cache, scans = tmp_path / "scanner", tmp_path / "scans"
    cache.mkdir(); scans.mkdir()
    for d in ("20261205", "20261206", "20261208", "20261209", "20261210"):
        for name in (f"daily-{d}.pkl", f"intra-hist-{d}.pkl", f"intra-hist-{d}-groww.pkl"):
            (cache / name).write_bytes(b"x")
    (cache / "intra-59d.pkl").write_bytes(b"x")                        # other caches are left alone
    (cache / "fo_mktlots.csv").write_text("x")
    (scans / "scan-20261001-0931.csv").write_text("x")
    (scans / "scan-20261210-0931-all.csv").write_text("x")
    gone = P.housekeep(cache, scans, now=_at(8, 30))
    left = sorted(p.name for p in cache.iterdir())
    assert gone == 3 * 2 + 1
    assert [n for n in left if n.startswith("daily-")] == ["daily-20261208.pkl", "daily-20261209.pkl", "daily-20261210.pkl"]
    assert "intra-hist-20261206-groww.pkl" not in left and "intra-hist-20261208-groww.pkl" in left
    assert "intra-59d.pkl" in left and "fo_mktlots.csv" in left
    assert [p.name for p in scans.iterdir()] == ["scan-20261210-0931-all.csv"]


def test_groww_token_file_shares_todays_login_and_never_reuses_a_rejected_one(tmp_path, monkeypatch):
    import sys
    import types
    from aitrader.data import groww as G
    path = tmp_path / "t" / "token.json"
    monkeypatch.setenv("GROWW_TOKEN_FILE", str(path))
    logins = []

    class FakeAPI:
        def __init__(self, token):
            self.token = token

        @staticmethod
        def get_access_token(api_key=None, totp=None, secret=None):
            logins.append(1)
            return f"tok{len(logins)}"

    monkeypatch.setitem(sys.modules, "growwapi", types.SimpleNamespace(GrowwAPI=FakeAPI))
    monkeypatch.setattr(G, "load_env", lambda: None)
    monkeypatch.setenv("GROWW_API_KEY", "k")
    monkeypatch.setenv("GROWW_API_SECRET", "s")
    monkeypatch.delenv("GROWW_TOTP_SECRET", raising=False)
    a = G.connect()
    assert a.token == "tok1" and path.exists() and oct(path.stat().st_mode & 0o777) == "0o600"
    b = G.connect()                                                    # another program: today's saved token
    assert b.token == "tok1" and len(logins) == 1
    c = G.connect(reject="tok1")                                       # Groww refused it: log in, save the new one
    assert c.token == "tok2" and G.connect().token == "tok2" and len(logins) == 2
    monkeypatch.delenv("GROWW_TOKEN_FILE")
    assert G.connect().token == "tok3"                                 # unset: each program logs in, as before
    assert os.path.exists(path)


def test_the_first_scan_after_the_range_waits_for_the_real_order_plan(tmp_path):
    import json
    st, day = tmp_path / "state.json", tmp_path / "2026-12-11.json"
    assert not P.plan_pending(_at(9, 37), tmp_path)                    # no order service state: never waits
    st.write_text(json.dumps({"mode": "shadow", "strategy": "orb2"}))
    assert P.plan_pending(_at(9, 37), tmp_path)                        # no record for today yet
    day.write_text(json.dumps({"day": "2026-12-11"}))
    assert P.plan_pending(_at(9, 44, 59), tmp_path)                    # record, but not planned
    assert not P.plan_pending(_at(9, 45), tmp_path)                    # waits at most to 09:45
    assert not P.plan_pending(_at(9, 21), tmp_path)                    # before the range: the early runs go ahead
    day.write_text(json.dumps({"day": "2026-12-11", "planned_at": "09:31:40"}))
    assert not P.plan_pending(_at(9, 37), tmp_path)
    day.unlink()
    st.write_text(json.dumps({"mode": "off", "strategy": "orb2"}))
    assert not P.plan_pending(_at(9, 37), tmp_path)                    # off: nothing to wait for
