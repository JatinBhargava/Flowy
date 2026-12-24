"""The event-driven parts: boards as events, the range watcher, candle closes, the clean-up, the table split."""

import time as _time
from datetime import datetime, timedelta

import pytest

from aitrader import announce, cleanup, cloud, events, order_feed, ranges, rsi60_live
from aitrader.config import IST


@pytest.fixture
def posted(tmp_path, monkeypatch):
    """A bus in a temp folder, inline; returns what was posted."""
    b = events.Bus("t", tmp_path, clock=lambda: datetime(2026, 12, 24, 10, 20, 5, tzinfo=IST))
    b.sync = True
    got = []
    b.listen("*", "all", lambda ev: got.append((ev["topic"], ev["id"])))
    monkeypatch.setattr(events, "BUS", b)
    return got


def board(rows):
    return {"session": "2026-12-24", "rows": rows}


def test_rsi60_board_changes_become_events_and_a_restart_repeats_none():
    prev = {}
    r = {"sym": "ABB", "all": True, "since": "10:15", "hit": None, "entry": 7700, "sl": 7680, "target": 7740}
    evs = announce.rsi60(board([r]), prev)
    assert [(t, i) for t, i, _ in evs] == [("signal.on", "signal:rsi60:ABB:2026-12-24:10:15")]
    assert announce.rsi60(board([r]), prev) == []                                  # the same board again: nothing
    evs = announce.rsi60(board([{**r, "hit": "target", "hit_at": "10:40"}]), prev)
    assert [t for t, _, _ in evs] == ["level.hit"]
    evs = announce.rsi60(board([{**r, "all": False, "since": None}]), prev)
    assert [(t, i) for t, i, _ in evs] == [("signal.off", "signal-off:rsi60:ABB:2026-12-24:10:15")]
    # a restart: prev is empty, the passing stock is announced with the SAME id (the bus ignores it)
    assert announce.rsi60(board([r]), {})[0][1] == "signal:rsi60:ABB:2026-12-24:10:15"


def test_index_signals_of_today_only():
    out = {"rows": [{"name": "NIFTY 50", "tf": {"5": {"signals": [
        {"side": "buy", "day": "2026-12-23", "at": "14:00", "today": False},
        {"side": "sell", "day": "2026-12-24", "at": "10:15", "today": True, "hit": "target", "hit_at": "10:35"}]}}}]}
    ids = [i for _, i, _ in announce.index(out)]
    assert ids == ["signal:index:NIFTY 50:5:2026-12-24:10:15:sell", "hit:index:NIFTY 50:5:2026-12-24:10:15:sell:target"]


def test_ranges_from_the_scan_then_a_break_once_a_side(posted):
    w = ranges.Ranges()
    scan = {"info": {"day": "2026-12-24"}, "picks": [{"symbol": "ABB", "or_done": True, "or_low": 7600.0, "or_high": 7700.0},
                                                     {"symbol": "NIFTY", "is_index": True, "or_done": True, "or_low": 1, "or_high": 2}]}
    assert w.from_scan(scan) == 1
    assert w.check({"ABB": [7700.0, 7700, 7600]}, "2026-12-24") == []               # not 0.05 past yet
    assert w.check({"ABB": [7700.05, 7701, 7600]}, "2026-12-24") == ["ABB:up"]
    assert w.check({"ABB": [7702.0, 7702, 7600]}, "2026-12-24") == []               # once
    assert ("breakout.started", "breakout:2026-12-24:OR:ABB:up") in posted
    assert ("range.formed", "range:2026-12-24:OR:ABB") in posted


def test_candle_closed_once_a_slot_only_while_the_feed_is_healthy(posted):
    live = rsi60_live.Live()
    live.short = {"ABB"}
    live.candles.first_full = datetime(2026, 12, 24, 10, 10)
    live.candles.bars["ABB"] = {datetime(2026, 12, 24, 10, 15): [1, 2, 0.5, 1.5]}
    live.last_any = _time.time()
    assert live.closes(datetime(2026, 12, 24, 10, 19, 59)) == []                    # the first look: nothing old
    assert live.closes(datetime(2026, 12, 24, 10, 20, 2)) == []                     # not GRACE_S after the end yet
    assert live.closes(datetime(2026, 12, 24, 10, 20, 4)) == ["10:20"]
    assert live.closes(datetime(2026, 12, 24, 10, 20, 30)) == []
    assert ("candle.closed", "candle:20261224:1020") in posted
    live.last_any = _time.time() - 120                                              # the feed went quiet: Yahoo's turn
    assert live.closes(datetime(2026, 12, 24, 10, 25, 4)) == []


def test_a_candle_the_feed_saw_only_part_of_is_not_announced(posted):
    live = rsi60_live.Live()
    live.candles.first_full = datetime(2026, 12, 24, 10, 20)                         # opened during 10:15-10:20
    live.last_any = _time.time()
    live.closes(datetime(2026, 12, 24, 10, 19, 0))
    assert live.closes(datetime(2026, 12, 24, 10, 20, 5)) == []


def test_thin_scans_keeps_0930_0945_and_the_last_of_a_past_day(tmp_path):
    for n in ("scan-20261223-0930.csv", "scan-20261223-0935.csv", "scan-20261223-0945.csv", "scan-20261223-1529.csv",
              "scan-20261223-1529-all.csv", "scan-20261223-1100-all.csv", "scan-20261224-1000.csv"):
        (tmp_path / n).write_text("x")
    gone = cleanup.thin_scans(datetime(2026, 12, 24, 16, 45, tzinfo=IST), tmp_path)
    assert gone == 2 and sorted(p.name for p in tmp_path.iterdir()) == [
        "scan-20261223-0930.csv", "scan-20261223-0945.csv", "scan-20261223-1529-all.csv", "scan-20261223-1529.csv",
        "scan-20261224-1000.csv"]


def test_table_routing_and_the_fallback_while_a_table_is_missing(monkeypatch):
    assert cloud.table_for("/api/candles?sym=ABB") == "stock_pages"
    assert cloud.table_for("/api/orb/day?d=2026-12-23") == "day_history"
    assert cloud.table_for("/api/rsi60/live") == cloud.table_for("clock:closed") == "snapshots"
    sent = []
    sb = cloud.Supabase.__new__(cloud.Supabase)
    sb.url, sb.key = "https://x", "k"

    def send(method, path, body, headers):
        sent.append(path.split("?")[0])
        if "stock_pages" in path:
            raise RuntimeError('Supabase POST /rest/v1/stock_pages: 404 b\'{"code":"PGRST205"}\'')
    monkeypatch.setattr(sb, "_send", send)
    monkeypatch.setattr(cloud, "_MISSING", set())
    sb.put("/api/candles?sym=ABB", {"x": 1})
    assert sent == ["/rest/v1/stock_pages", "/rest/v1/snapshots"] and "stock_pages" in cloud._MISSING
    sb.put("/api/candles?sym=INFY", {"x": 1})                                        # straight to snapshots now
    assert sent[-1] == "/rest/v1/snapshots" and len(sent) == 3


def test_order_updates_become_one_event_per_change():
    a = order_feed.event_of({"growwOrderId": "GMK1", "orderStatus": "EXECUTED", "filledQuantity": 3, "tradingSymbol": "ABB"})
    assert a[0] == "order:GMK1:EXECUTED:3" and a[1]["sym"] == "ABB"
    assert order_feed.event_of({}) is None
    assert order_feed.event_of({"x": 1})[0].startswith("order:")                    # unknown fields: still one id
