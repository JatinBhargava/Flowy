"""events.Bus: written down first, each id once, retries then the failed file, catch-up after a restart."""

import json
from datetime import datetime, timedelta

from aitrader import events as E
from aitrader.config import IST

T0 = datetime(2026, 12, 24, 10, 20, 3, tzinfo=IST)


def bus(tmp_path, now=T0):
    b = E.Bus("test", tmp_path, clock=lambda: now)
    b.sync = True
    return b


def test_written_first_then_each_listener_gets_it_once(tmp_path):
    b, got = bus(tmp_path), []
    b.listen("candle.closed", "board", lambda ev: got.append(ev["id"]))
    assert b.post("candle.closed", "candle:20261224:10:20", {"slot": "10:20"})
    assert not b.post("candle.closed", "candle:20261224:10:20", {"slot": "10:20"})    # a duplicate
    assert got == ["candle:20261224:10:20"] and b.count["duplicate"] == 1
    lines = [json.loads(x) for x in (tmp_path / "20261224-test.jsonl").read_text().splitlines()]
    assert lines[0]["e"]["topic"] == "candle.closed" and lines[1] == {"d": "candle:20261224:10:20", "by": "board"}


def test_a_failing_listener_retries_then_goes_to_the_failed_file_and_others_carry_on(tmp_path):
    b, ok, told = bus(tmp_path), [], []
    b.on_failed = lambda name, ev, why: told.append((name, ev["id"]))
    def broken(ev):
        raise RuntimeError("telegram down")
    b.listen("signal.on", "alerts", broken)
    b.listen("signal.on", "book", lambda ev: ok.append(ev["id"]))
    b.post("signal.on", "signal:rsi60:ABB:2026-12-24:10:15")
    assert ok == ["signal:rsi60:ABB:2026-12-24:10:15"]                 # the other listener did not wait
    for attempt in range(1, 4):                                         # the three retries
        b._run("alerts", {"id": "signal:rsi60:ABB:2026-12-24:10:15", "topic": "signal.on", "data": {}}, attempt)
    assert b.lstats["alerts"]["retry"] == 3 and b.lstats["alerts"]["failed"] == 1
    assert told == [("alerts", "signal:rsi60:ABB:2026-12-24:10:15")]
    failed = json.loads((tmp_path / "failed-20261224.jsonl").read_text())
    assert failed["by"] == "alerts" and "telegram down" in failed["why"]


def test_catch_up_hands_back_only_unfinished_recent_events(tmp_path):
    b, got = bus(tmp_path), []
    b.listen("candle.closed", "board", lambda ev: got.append(ev["id"]))
    b.post("candle.closed", "c1")
    # a crash: the second event was written but the board never finished it; an old one is past the replay window
    with (tmp_path / "20261224-test.jsonl").open("a") as f:
        f.write(json.dumps({"e": {"id": "c2", "topic": "candle.closed", "at": T0.isoformat(), "data": {}}}) + "\n")
        old = (T0 - timedelta(hours=1)).isoformat()
        f.write(json.dumps({"e": {"id": "c0", "topic": "candle.closed", "at": old, "data": {}}}) + "\n")
    b2, got2 = bus(tmp_path), []
    b2.listen("candle.closed", "board", lambda ev: got2.append(ev["id"]))
    assert b2.catch_up() == 1 and got2 == ["c2"]                       # c1 was done, c0 is too old
    assert not b2.post("candle.closed", "c1")                           # still known after the restart


def test_a_new_day_starts_with_no_ids(tmp_path):
    now = [T0]
    b = E.Bus("test", tmp_path, clock=lambda: now[0])
    b.sync = True
    assert b.post("x", "same-id")
    now[0] = T0 + timedelta(days=1)
    assert b.post("x", "same-id")


def test_housekeeping_keeps_a_week_of_logs_and_a_month_of_failures(tmp_path):
    for name in ("20261210-publisher.jsonl", "20261220-publisher.jsonl", "failed-20261101.jsonl", "failed-20261210.jsonl"):
        (tmp_path / name).write_text("{}\n")
    assert E.housekeep(T0, tmp_path) == 2
    assert sorted(p.name for p in tmp_path.iterdir()) == ["20261220-publisher.jsonl", "failed-20261210.jsonl"]


def test_post_without_a_bus_does_nothing():
    E.BUS = None
    assert E.post("x", "y") is False


def test_threads_a_slow_listener_never_holds_a_fast_one_and_retries_run_on_time(tmp_path, monkeypatch):
    import time
    monkeypatch.setattr(E, "RETRY_S", (0.05, 0.05, 0.05))
    b = E.Bus("thr", tmp_path)                                          # real threads, real clock
    fast, slow, flaky = [], [], {"n": 0}
    b.listen("x", "slow", lambda ev: (time.sleep(0.5), slow.append(ev["id"])))
    b.listen("x", "fast", lambda ev: fast.append(ev["id"]))

    def sometimes(ev):
        flaky["n"] += 1
        if flaky["n"] < 3:
            raise RuntimeError("not yet")
    b.listen("x", "flaky", sometimes)
    b.post("x", "e1")
    time.sleep(0.15)
    assert fast == ["e1"] and slow == []                                 # the fast one did not wait for the slow one
    deadline = time.time() + 5
    while (not slow or b.lstats["flaky"]["done"] < 1) and time.time() < deadline:
        time.sleep(0.05)
    assert slow == ["e1"] and flaky["n"] == 3 and b.lstats["flaky"]["retry"] == 2 and b.lstats["flaky"]["done"] == 1


def test_the_viewer_reads_every_bus_with_who_finished_and_who_failed(tmp_path):
    b = bus(tmp_path)
    b.listen("signal.on", "cloud", lambda ev: None)
    b.post("signal.on", "signal:rsi60:ABB:2026-12-24:10:15", {"sym": "ABB"})
    o = E.Bus("orders", tmp_path, clock=lambda: T0)
    o.sync = True
    def broken(ev):
        raise RuntimeError("down")
    o.listen("order.update", "watch-now", broken)
    o.post("order.update", "order:G1:EXECUTED:3", {"sym": "INFY"}, scope="owner")
    for attempt in range(1, 4):
        o._run("watch-now", {"id": "order:G1:EXECUTED:3", "topic": "order.update", "data": {}}, attempt)
    v = E.read("2026-12-24", folder=tmp_path)
    assert v["buses"] == ["orders", "test"] and v["total"] == 2 and v["topics"] == {"signal.on": 1, "order.update": 1}
    by = {e["id"]: e for e in v["events"]}
    assert by["signal:rsi60:ABB:2026-12-24:10:15"]["done"] == ["cloud"]
    assert by["order:G1:EXECUTED:3"]["failed"][0]["by"] == "watch-now" and by["order:G1:EXECUTED:3"]["scope"] == "owner"
    assert E.read("2026-12-24", q="infy", folder=tmp_path)["total"] == 1
    assert E.read("2026-12-24", bus="test", folder=tmp_path)["total"] == 1
