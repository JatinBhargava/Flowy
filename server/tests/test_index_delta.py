"""Futures volume and the estimated delta (aitrader/index_delta.py)."""
import io
from datetime import date, datetime

import pandas as pd

from aitrader import index_delta as X
from aitrader.config import IST

T0 = datetime(2027, 1, 1, 9, 20, tzinfo=IST).timestamp() * 1000
C = {"sym": "NIFTY27JANFUT", "token": "1", "gsym": "g", "expiry": "2027-01-25", "lot": 65}


def test_a_trade_goes_to_the_side_it_hit():
    f = X.Flow()
    f.add(T0, 100, 1000)                                       # where we start: its volume is not ours to split
    assert f.copy() == {}
    f.book(T0 + 100, 99, 101)
    f.add(T0 + 1000, 101, 1300)                                # at the seller's price
    f.add(T0 + 2000, 99, 1400)                                 # at the buyer's
    f.add(T0 + 3000, 100, 1450)                                # between them, up from 99
    f.add(T0 + 4000, 100, 1460)                                # unchanged: as last time
    assert f.copy() == {"09:20": [360, 100, 0]}
    f.add(T0 + 3500, 99, 1470)                                 # late
    f.add(T0 + 4500, 99, 1459)                                 # an older copy of the volume
    f.add(T0 + 5000, 101, 1460)                                # nothing traded
    assert f.copy() == {"09:20": [360, 100, 0]}


def test_a_silence_or_no_direction_gives_no_side():
    f = X.Flow()
    f.add(T0, 100, 1000)
    f.add(T0 + 1000, 100, 1100)                                # never moved, no book
    f.add(T0 + 60_000, 105, 1500)                              # a minute was missed
    assert f.copy() == {"09:20": [0, 0, 500]}
    f.book(T0 + 60_000, 104, 106)
    f.add(T0 + 69_000, 104, 1600)                              # the book is 9 s old: the price fell, so sold
    assert f.copy()["09:20"] == [0, 100, 500]


def test_the_row_in_lots_and_only_a_delta_the_candles_confirm():
    candles = [["09:15", 100.0, 6500], ["09:20", 101.0, 6500], ["09:25", 102.0, 6500], ["09:30", 103.0, 650]]
    flow = {"09:20": [3900, 1950, 650], "09:25": [650, 650, 5200], "09:30": [1300, 0, 0]}
    r = X.row("NIFTY", C, candles, flow, "09:30", {"09:15": 5000, "09:20": 5000, "09:25": 5000}, {"open_interest": 102.0, "previous_open_interest": 100.0})
    assert [b[:4] for b in r["bars"]] == [["09:15", 100, 100, None], ["09:20", 101, 100, 30], ["09:25", 102, 100, None], ["09:30", 103, 20, 20]]
    assert (r["delta"], r["since"], r["missing"], r["usual"], r["oi"]) == (50, "09:20", 1, 1.3, {"now": 102, "chg": 2.0})


def test_the_feed_may_count_lots():
    candles = [["09:15", 100.0, 6500], ["09:20", 101.0, 6500]]
    assert X.row("NIFTY", C, candles, {"09:15": [60, 40, 0]}, "09:20")["bars"][0][3] == 20


def test_a_feed_that_does_not_add_up_shows_no_delta():
    candles = [[f"09:{m:02d}", 100.0, 6500] for m in range(15, 60, 5)]
    r = X.row("NIFTY", C, candles, {t: [900, 100, 0] for t, _, _ in candles[1:]} | {"09:15": [6000, 0, 0]}, "10:00")
    assert r["delta"] is None and r["since"] is None and all(b[3] is None for b in r["bars"]) and r["volume"] == 900
    assert X.row("NIFTY", C, [], {}, "09:15") is None


def test_the_reading():
    b = lambda a, z, d: [["t", a, 100, d]] + [["t", z, 100, d]] * 6  # noqa: E731
    assert [X.reading(b(100, z, d)) for z, d in ((101, 20), (101, -20), (99, 20), (99, -20), (100.01, 20), (101, 1))] == ["up_up", "up_down", "down_up", "down_down", "flat", "flat"]
    assert X.reading(b(100, 101, 20)[:5]) is None and X.reading(b(100, 101, 20)[:-1] + [["t", 101, 100, None]]) is None


def test_the_contract_is_the_nearest_not_expiring_today(tmp_path):
    csvs = "exchange,segment,instrument_type,underlying_symbol,expiry_date,trading_symbol,exchange_token,groww_symbol,lot_size\n" + "".join(
        f"NSE,FNO,{k},{u},{e},{u}{e},{i},g,65\n" for i, (k, u, e) in enumerate([("FUT", "NIFTY", "2027-02-23"), ("FUT", "NIFTY", "2027-01-25"), ("CE", "NIFTY", "2027-01-05"), ("FUT", "FINNIFTY", "2027-01-25"), ("FUT", "BANKNIFTY", "2027-01-25")]))
    got = X.contracts(date(2027, 1, 1), lambda: io.StringIO(csvs), tmp_path)
    assert set(got) == {"NIFTY", "BANKNIFTY"} and got["NIFTY"]["expiry"] == "2027-01-25"
    assert X.contracts(date(2027, 1, 1), lambda: 1 / 0, tmp_path) == got                         # kept for the day
    assert X.contracts(date(2027, 1, 25), lambda: io.StringIO(csvs), tmp_path)["NIFTY"]["expiry"] == "2027-02-23"


def test_a_restart_keeps_what_was_counted(tmp_path):
    b = X.Book(date(2027, 1, 1), {"NIFTY": C}, tmp_path)
    b.flow["1"].bars["09:20"] = [5.0, 3.0, 0.0]
    b.save([])
    assert X.Book(date(2027, 1, 1), {"NIFTY": C}, tmp_path).flow["1"].copy() == {"09:20": [5, 3, 0]}


def test_a_real_message_reaches_the_flow(tmp_path):
    from growwapi.groww.constants import FeedConstants as K
    from growwapi.groww.proto.stocks_socket_response_pb2 import StocksSocketResponseProtoDto as Dto
    b, data = X.Book(date(2027, 1, 1), {"NIFTY": C}, tmp_path), {}

    class Feed:
        class _feed_station:                                   # noqa: N801
            @staticmethod
            def get_feed(topic):
                return type("F", (), {"get_data": staticmethod(lambda: data[topic])})

        def _subscribe_topics(self, topics, cb):
            self.topics, self.cb = topics, cb
    feed = Feed()
    b.attach(feed)
    price, book = (make("NSE", "1") for make in X.Book.topics(K))
    assert [t.get_topic() for t in feed.topics] == [price.get_topic(), book.get_topic()]

    def send(topic, fill):
        d = Dto()
        fill(d)
        data[topic.get_topic()] = d.SerializeToString()
        feed.cb(topic.get_meta())

    def px(ts, p, v):
        def fill(d):
            d.stockLivePrice.tsInMillis, d.stockLivePrice.ltp, d.stockLivePrice.volume = ts, p, v
        return fill

    def depth(d):
        d.stocksMarketDepth.tsInMillis = T0 + 500
        for side, p in ((d.stocksMarketDepth.buyBook, 99), (d.stocksMarketDepth.sellBook, 101)):
            side[1].price, side[1].qty = p, 65
    send(price, px(T0, 100, 1000))
    send(book, depth)
    send(price, px(T0 + 1000, 101, 1650))
    assert b.flow["1"].copy() == {"09:20": [650, 0, 0]}
    feed.cb({"feed_key": "1"})                                 # unknown: ignored, never raises


def test_the_bid_ask_ratio_and_the_candles_way(tmp_path):
    b = X.Book(date(2027, 1, 1), {"NIFTY": C}, tmp_path)
    b.candles["NIFTY"] = [["09:15", 101.0, 6500, 100.0], ["09:20", 99.0, 6500, 101.0], ["09:25", 99.0, 650, 99.0]]
    at = lambda m, s=0: datetime(2027, 1, 1, 9, m, s, tzinfo=IST)  # noqa: E731
    for m, buy, sell in ((20, 6500, 13000), (21, 19500, 13000), (22, 0, 13000), (25, 13000, 6500)):
        b.quote("NIFTY", {"total_buy_quantity": buy, "total_sell_quantity": sell}, at(m))
    b.quote("NIFTY", {"total_buy_quantity": 65, "total_sell_quantity": 65}, datetime(2027, 1, 1, 15, 31, tzinfo=IST))     # after the close
    r = b.rows(at(25, 30))[0]
    assert [x[4:] for x in r["bars"]] == [[1, None], [-1, 1.0], [0, 2.0]] and r["orders"] == {"buy": 200, "sell": 100, "ratio": 2.0, "at": "09:25"}
    b.save([r])
    assert X.Book(date(2027, 1, 1), {"NIFTY": C}, tmp_path).orders == b.orders
    b.quote("NIFTY", {"total_buy_quantity": None}, at(26))                                      # a quote without them
    assert b.rows(at(26))[0]["orders"]["at"] == "09:25"


def test_the_usual_volume_of_each_candle():
    ix = pd.DatetimeIndex([f"{d.date()} {t}" for d in pd.bdate_range("2026-12-01", periods=22) for t in ("09:15", "09:20")])
    got = X.by_time(pd.Series([10.0, 20.0] * 22, index=ix), date(2026, 12, 30))
    assert got == {"09:15": 10, "09:20": 20} and X.by_time(pd.Series([1.0] * 4, index=ix[:4]), date(2026, 12, 30)) == {}
