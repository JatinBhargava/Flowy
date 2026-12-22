import json
from datetime import date, datetime
from types import SimpleNamespace

import pytest

from aitrader import orb_live as L
from tests.test_orb_claude import _stock

DAY = date(2026, 12, 23)


def at(h, m, s=0):
    return datetime(2026, 12, 23, h, m, s, tzinfo=L.IST)


def msg(t, px, vol=0, hi=0, lo=0):
    return SimpleNamespace(tsInMillis=t.timestamp() * 1000, ltp=px, volume=vol, high=hi, low=lo, open=0, close=0)


@pytest.fixture
def rec(tmp_path, monkeypatch):
    monkeypatch.setattr(L, "DIR", tmp_path)
    r = L.Recorder(DAY)
    r.syms = {"1": "A"}
    return r


def test_every_message_counts_and_only_the_days_own(rec):
    for t, px, v in ((at(9, 7), 90, 5), (at(9, 15, 1), 100, 10), (at(9, 15, 2), 104, 20), (at(9, 15, 2), 99, 30), (at(9, 19, 59), 101, 40), (at(9, 20), 102, 50)):
        rec.add("price", "1", msg(t, px, v), now=t.timestamp() + 0.2)
    rec.add("price", "1", msg(at(9, 16), 500), now=at(9, 21).timestamp())      # older than the last one: ignored
    rec.add("price", "9", msg(at(9, 21), 500))                                 # not one of ours
    assert rec.bars["price"]["A"] == {"09:15": [100, 104, 99, 101, 40, 0, 0], "09:20": [102, 102, 102, 102, 50, 0, 0]}
    assert rec.stats["price"]["messages"] == 7 and rec.stats["price"]["filled"]["volume"] == 6 and rec.bars["detailed"] == {}


def test_copies_are_taken_on_time_or_not_at_all(rec):
    rec.add("price", "1", msg(at(9, 29), 100))
    assert not rec.tick(at(9, 30, 2)) and not rec.snaps
    rec.tick(at(9, 30, 4))
    rec.add("price", "1", msg(at(9, 29, 59), 110))                             # came after the copy
    assert rec.snaps["09:30+3"]["price"]["A"]["09:25"][1] == 100
    rec.tick(at(9, 45, 40))
    assert set(rec.snaps) == {"09:30+3", "09:45+30"}
    assert rec.tick(at(9, 47))


def test_a_broken_feed_never_raises():
    class Bad:
        def _subscribe_topics(self, *a):
            raise RuntimeError("refused")
    L.attach(Bad(), DAY, set(), toks={"A": "1"})
    L.on_message({"feed_type": "ltp", "feed_key": "1"})
    L.on_message({})
    L.tick(at(9, 30))


def test_the_library_calls_us_with_messages_we_can_read(rec, monkeypatch):
    from growwapi.groww.constants import FeedConstants as C
    from growwapi.groww.feed import Feed, FeedStation
    from growwapi.groww.proto.stocks_socket_response_pb2 import StocksSocketResponseProtoDto
    station = FeedStation()
    monkeypatch.setattr(L, "REC", rec)
    monkeypatch.setitem(L._FEED, "feed", SimpleNamespace(_feed_station=station))
    for make, kind in ((C.get_live_price_topic, "price"), (C.get_live_price_detailed_topic, "detailed")):
        t = make("CASH", "NSE", "1")
        station.add_feed(t.get_topic(), Feed(t.get_topic(), L.on_message, t.get_meta()))
        d = StocksSocketResponseProtoDto()
        d.stockLivePrice.tsInMillis, d.stockLivePrice.ltp, d.stockLivePrice.volume = at(9, 16).timestamp() * 1000, 101.5, 77
        station.get_feed(t.get_topic()).update(d.SerializeToString())
        assert rec.bars[kind]["A"]["09:15"][3:5] == [101.5, 77] and rec.stats[kind]["unreadable"] == 0


def test_compare_finds_what_a_wrong_range_or_volume_changes(rec):
    a, b = _stock("A", rvol=6.0), _stock("B", rvol=6.0)
    scan = {"info": {"day": "2026-12-23", "as_of": "16:40"}, "picks": [a, b]}
    for p in (a, b):
        p["rv"] = [["09:30", 6.0]]
    def feed(p, share):
        cum, out = 0, {}
        for c in [c for c in p["candles"] if c["t"] < "09:30"]:
            cum += c.setdefault("v", 1000)
            out[c["t"]] = [c["o"], c["h"], c["l"], c["c"], cum * share, 0, 0]
        return out
    for p in (a, b):
        for c in p["candles"]:
            c.setdefault("v", 1000)
    rec.snaps = {"09:30+3": {"price": {"A": feed(a, 1.0), "B": feed(b, 0.1)}, "detailed": {}}}
    rec.save()
    r = L.compare(scan)["at"]["09:30+3s price"]
    assert (r["stocks"], r["high_exact"], r["low_exact"], r["volume_within_3pct"]) == (2, 100.0, 100.0, 50.0)
    assert r["pass"] == ["A", "B"] and r["missed"] == ["B"] and r["missed_range_only"] == [] and r["extra"] == []
    assert json.loads((L.DIR / "compare-20261223.json").read_text())["day"] == "2026-12-23"
    assert L.compare({"info": {"day": "2026-12-22", "as_of": "16:40"}, "picks": []}) is None
