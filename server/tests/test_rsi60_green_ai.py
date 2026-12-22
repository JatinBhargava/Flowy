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


def test_attach_asks_again_only_for_a_new_headline(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(A, "_STATE", {})
    asked = []

    class Now:                                                       # runs the job at once instead of in a thread
        def submit(self, fn, *a):
            fn(*a)
    monkeypatch.setattr(A, "_POOL", Now())
    monkeypatch.setattr(A, "_ask", lambda c: (asked.append(c["sym"]) or
                        {"read": "Order win.", "impact": "positive", "event_soon": False, "risk": ""}, 0.01,
                                               {"in": 5000, "out": 300, "searches": 1}))
    day = date(2026, 12, 21)
    c = _card()
    u = A.attach([c], day, "10:05")
    assert asked == ["AEGISLOG"] and u["calls"] == 1 and "ai" not in c      # the reading shows from the next update
    c2 = _card()
    A.attach([c2], day, "10:10")
    assert asked == ["AEGISLOG"] and c2["ai"]["read"] == "Order win." and not c2["ai"]["stale"]
    c3 = _card(verdict="EXIT")                                       # a new call, the same news: the reading stands
    A.attach([c3], day, "10:15")
    assert asked == ["AEGISLOG"] and not c3["ai"]["stale"]
    c4 = _card(titles=("Aegis bags order", "SEBI notice"))           # a new headline: asked again, old reading meanwhile
    A.attach([c4], day, "10:20")
    assert asked == ["AEGISLOG", "AEGISLOG"] and c4["ai"]["stale"]
    monkeypatch.setattr(A, "_STATE", {})                             # a restart: readings come back from the file
    c5 = _card()                                                     # and a headline that dropped off asks nothing
    u = A.attach([c5], day, "10:25")
    assert u["calls"] == 2 and c5["ai"]["read"] == "Order win." and u["usd"] == 0.02     # the day's cost kept too
    assert not c5["ai"]["stale"] and asked == ["AEGISLOG", "AEGISLOG"]
    none = _card(titles=())                                          # no headlines: nothing to read, nothing paid
    none["sym"] = "QUIET"
    A.attach([none], day, "10:30")
    assert len(asked) == 2 and "ai" not in none
    monkeypatch.setattr(A, "AI_MAX_USD", 0.02)                       # the day's money is spent: no more questions
    A.attach([_card(titles=("Another one",))], day, "10:35")
    assert len(asked) == 2


def test_a_paid_reply_without_a_reading_is_not_asked_again(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(A, "_STATE", {})
    monkeypatch.setattr(A, "_POOL", type("Now", (), {"submit": lambda self, fn, *a: fn(*a)})())
    asked = []
    monkeypatch.setattr(A, "_ask", lambda c: (asked.append(1), (None, 0.0005, {"in": 600, "out": 300}))[1])
    for at in ("10:05", "10:10"):
        A.attach([_card()], date(2026, 12, 21), at)
    assert len(asked) == 1


def test_a_file_saved_before_the_change_still_loads(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "DIR", tmp_path)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(A, "_STATE", {})
    (tmp_path / "green-ai-20261222.json").write_text(
        '{"calls": 80, "usd": 0.94, "done": {"AEGISLOG": {"read": "Old.", "impact": "none", "event_soon": false, '
        '"risk": "", "key": "[]", "at": "10:00"}}}')
    c = _card()
    u = A.attach([c], date(2026, 12, 22), "15:31")
    assert c["ai"]["read"] == "Old." and u["calls"] == 80


def test_off_without_a_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    c = _card()
    assert A.attach([c], date(2026, 12, 21), "10:00") == {"on": False} and "ai" not in c


def test_cost_of_a_reply():
    class U:
        input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens = 20_000, 1_000, 0, 0
        server_tool_use = type("S", (), {"web_search_requests": 1})()
    usd, u = A.cost(U())
    assert u == {"in": 20_000, "out": 1_000, "cache_read": 0, "cache_write": 0, "searches": 1}
    assert usd == round(20_000 * 0.10 / 1e6 + 1_000 * 0.50 / 1e6 + 0.01, 5)              # $0.0125
