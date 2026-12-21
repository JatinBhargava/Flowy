from datetime import date

from aitrader import rsi60_green_ai as A


def _card(verdict="HOLD", titles=("Aegis bags order",)):
    return {"sym": "AEGISLOG", "name": "Aegis Logistics Ltd.", "verdict": verdict, "why": "x", "now": 101.0,
            "entry": 100.0, "since": "10:00", "sl": 99.0, "sl_now": 99.0, "target": 102.0, "r_now": 1.0,
            "news": [{"title": t, "source": "ET", "at": None} for t in titles]}


def test_parse():
    got = A.parse('Searching…\n{"read": "An order win.", "impact": "positive", "event_soon": false, "risk": ""}')
    assert got == {"read": "An order win.", "impact": "positive", "event_soon": False, "risk": ""}
    assert A.parse('{"read": "x", "impact": "sideways"}')["impact"] == "none"        # unknown impact → none
    assert A.parse("no json here") is None
    assert A.parse('{"read": ""}') is None
    assert A.parse('{"a": {"b": 1}} then {"read": "last", "impact": "mixed", "event_soon": true}')["event_soon"] is True


def test_attach_asks_once_per_headlines_and_call(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(A, "_STATE", {})
    asked = []

    class Now:                                                       # runs the job at once instead of in a thread
        def submit(self, fn, *a):
            fn(*a)
    monkeypatch.setattr(A, "_POOL", Now())
    monkeypatch.setattr(A, "_ask", lambda c: asked.append(c["sym"]) or
                        {"read": "Order win.", "impact": "positive", "event_soon": False, "risk": ""})
    day = date(2026, 12, 21)
    c = _card()
    u = A.attach([c], day, "10:05")
    assert asked == ["AEGISLOG"] and u["calls"] == 1 and "ai" not in c      # the reading shows from the next update
    c2 = _card()
    A.attach([c2], day, "10:10")
    assert asked == ["AEGISLOG"] and c2["ai"]["read"] == "Order win." and not c2["ai"]["stale"]
    c3 = _card(verdict="EXIT")                                       # a new call: asked again, old reading kept meanwhile
    A.attach([c3], day, "10:15")
    assert asked == ["AEGISLOG", "AEGISLOG"] and c3["ai"]["stale"]
    monkeypatch.setattr(A, "_STATE", {})                             # a restart: readings come back from the file
    c4 = _card(verdict="EXIT")
    assert A.attach([c4], day, "10:20")["calls"] == 2 and c4["ai"]["read"] == "Order win."
    assert asked == ["AEGISLOG", "AEGISLOG"]


def test_off_without_a_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    c = _card()
    assert A.attach([c], date(2026, 12, 21), "10:00") == {"on": False} and "ai" not in c
