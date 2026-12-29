"""index_chain: live premiums for the option planner."""

import threading
from datetime import date, datetime

from aitrader import index_chain as C
from aitrader import live_px
from aitrader.config import IST


def rows(u, expiries, mid, gap, lot):
    return [[u, e, float(mid + i * gap), k, f"{u}{e}{mid + i * gap}{k}", lot] for e in expiries for i in range(-30, 31) for k in ("CE", "PE")]


ROWS = rows("NIFTY", ["2026-12-29", "2027-01-05", "2027-01-12"], 25300, 50, 65) + rows("BANKNIFTY", ["2026-12-29", "2027-01-25"], 63000, 100, 30)


class G:
    SEGMENT_FNO = "FNO"

    def __init__(self, px=100.0):
        self.asked, self.px = [], px

    def get_ltp(self, names, segment, timeout):
        assert segment == "FNO" and len(names) <= 50
        self.asked.append(names)
        return {n: self.px for n in names if not n.endswith("63000PE")}


def test_strikes_around_the_index_of_the_nearest_expiry():
    (e, ks), = C.near(ROWS, "NIFTY", 25338, date(2026, 12, 30))
    assert e == "2027-01-05" and len(ks) == 2 * C.SIDE + 1 and ks[C.SIDE][0] == 25350 and ks[0][3] == 65


def test_on_expiry_day_the_next_expiry_too():
    assert [e for e, _ in C.near(ROWS, "BANKNIFTY", 63010, date(2026, 12, 29))] == ["2026-12-29", "2027-01-25"]


def test_no_contracts_for_the_index():
    assert C.near([], "NIFTY", 25338, date(2026, 12, 30)) == []


def test_snapshot_in_two_requests_a_missing_premium_is_null():
    g = G()
    out = C.snapshot(g, ROWS, {"NIFTY": 25338.0, "BANKNIFTY": 63010.0}, datetime(2026, 12, 30, 10, 0, 5, tzinfo=IST))
    assert len(g.asked) == 2 and out["at"] == "10:00:05" and out["idx"]["BANKNIFTY"]["lot"] == 30
    assert next(k for k in out["idx"]["BANKNIFTY"]["exp"][0][1] if k[0] == 63000) == [63000.0, 100.0, None]


def test_nothing_saved_without_any_premium():
    assert C.snapshot(G(0), ROWS, {"NIFTY": 25338.0}, datetime(2026, 12, 30, 10, 0, tzinfo=IST)) is None


def run(monkeypatch, now, g):
    """The loop's waits and what it saved, over three rounds."""
    waits, saved = [], []

    class Stop(threading.Event):
        def wait(self, s=None):
            waits.append(s)
            return len(waits) > 3

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return now

    px = live_px.Prices()
    px.pulse({"NIFTY": [25338.0, 25400.0, 25200.0]}, now.date())
    monkeypatch.setattr(live_px, "PX", px)
    monkeypatch.setattr(C, "datetime", Clock)
    monkeypatch.setattr("aitrader.index_options.contracts", lambda day: ROWS)
    monkeypatch.setattr("aitrader.scanner._groww", lambda: g)
    C.loop(type("SB", (), {"put": lambda self, k, v: saved.append((k, v))})(), Stop())
    return waits, saved


def test_loop_saves_in_market_hours_only(monkeypatch):
    waits, saved = run(monkeypatch, datetime(2026, 12, 30, 10, 0, tzinfo=IST), G())
    assert len(saved) == 3 and saved[0][0] == "/api/index/chain" and set(waits) == {C.EVERY_S}
    g = G()
    assert run(monkeypatch, datetime(2026, 12, 30, 16, 0, tzinfo=IST), g)[1] == [] and not g.asked


def test_loop_rests_after_an_error(monkeypatch):
    class Bad(G):
        def get_ltp(self, *a, **k):
            raise RuntimeError("rate limit")
    waits, saved = run(monkeypatch, datetime(2026, 12, 30, 10, 0, tzinfo=IST), Bad())
    assert saved == [] and waits[1:] == [C.REST_S] * 3
