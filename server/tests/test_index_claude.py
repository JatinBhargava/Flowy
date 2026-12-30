"""Claude's reading of an index signal (aitrader/index_claude.py): what is asked, when, once, and how it reaches the board."""
import json
from datetime import datetime, timedelta

import pandas as pd
import pytest

from aitrader import index_claude as C, news, world
from aitrader.config import IST

NOW = datetime(2026, 12, 30, 13, 45, 12, tzinfo=IST)


def candles():
    out = []
    for d, base in (*((f"2026-12-{x}", 25200 + x) for x in (18, 21, 22, 23, 24, 28, 29)), ("2026-12-30", 25300)):
        for i, t in enumerate(pd.date_range(f"{d} 09:15", f"{d} 15:25", freq="5min")):
            c = base - i * 3.0 if d == "2026-12-30" else base + (i % 7)
            out.append((t, c + 1, c + 4, c - 4, c))
    return pd.DataFrame(out, columns=["t", "open", "high", "low", "close"]).set_index("t")


def signal(**k):
    return {"side": "buy", "day": "2026-12-30", "at": "13:45", "state": "confirmed", "state_at": "13:45", "state_day": "2026-12-30", "today": True, "price": 25140.0, "sl": 25120.0, "target": 25180.0,
            "rsi": 30.0, "macd_at": "13:40", "rsi_at": "13:45", **k}


def board(*sigs):
    f = {"rsi": 30.0, "ma": 25.0, "macd_turn": {"side": "buy", "day": "2026-12-30", "at": "13:40"}, "osc": {"side": "buy", "day": "2026-12-30", "at": "13:45"}, "signals": list(sigs)}
    return {"ok": True, "rows": [{"name": "NIFTY 50", "day": "2026-12-30", "tf": {"5": f}}]}


HEAD = {"title": "Sensex falls 500 points", "url": "https://x.y/1", "sources": ["Mint"], "at": "2026-12-30T13:30:00+05:30", "topics": ["markets"], "syms": [], "score": 1.0}
SAID = {"why": "A bounce.", "points": [{"area": "chart", "side": "against", "text": "The 15-minute trend is down.", "refs": []}, {"area": "news", "side": "against", "text": "The market fell.", "refs": [1, 1, 9]}],
        "watch": "The day's low.", "summary": "Only a bounce.", "verdict": "against", "confidence": "medium"}


@pytest.fixture
def asked(tmp_path, monkeypatch):
    monkeypatch.setattr(C, "FILE", tmp_path / "c.json")
    monkeypatch.setattr(news, "_load_items", lambda: None)
    monkeypatch.setattr(news, "_ITEMS", {"1": HEAD, "old": {**HEAD, "at": "2026-12-28T10:00:00+05:30"}, "later": {**HEAD, "at": "2026-12-30T14:00:00+05:30"}, "film": {**HEAD, "topics": []}})
    monkeypatch.setattr(world, "LAST", {"india": {"vix": {"price": 13.6, "chg": 6.8}}, "world": [{"name": "Brent crude", "price": 88.1, "chg": -1.2, "open": True}]})
    calls = []

    def ask(text, shape, system):
        calls.append(text)
        return SAID, 0.003, {}
    calls_ask = ask
    return calls, calls_ask


def test_one_reading_a_signal_and_it_reaches_the_board(asked):
    calls, ask = asked
    out, data = board(signal()), {"NIFTY 50": candles()}
    assert C.read_all(out, data, NOW, ask=ask) == 1 and C.read_all(out, data, NOW, ask=ask) == 0 and len(calls) == 1
    got = C.attach(out)["rows"][0]["tf"]["5"]["signals"][0]["claude"]
    assert got["verdict"] == "against" and got["points"][1]["refs"] == [{"title": HEAD["title"], "url": HEAD["url"]}] and got["headlines"] == 1
    json.dumps(out, allow_nan=False)


def test_what_claude_is_given_stops_at_the_signal(asked):
    calls, ask = asked
    C.read_all(board(signal(), signal(at="10:15", state_at="10:15", side="sell", price=25280.0, hit="target")), {"NIFTY 50": candles()}, NOW, ask=ask)
    t = calls[0]
    assert "BUY NIFTY 50 on 5 minutes" in t and "20.0 points, 0.08% away" in t and "15-minute MACD down" in t and "below the day's open" in t
    assert C.KINDS["tight"] in t and C.KINDS["low"] in t and C.KINDS["against"] in t and C.KINDS["with"] not in t
    assert "sell 10:15 at 25280.0 (reached its target)" in t and "India VIX 13.6" in t and "Brent crude" in t and "20-day" in t
    assert "13:45 " in t and "13:50 " not in t and "14:00" not in t and t.count(HEAD["title"]) == 1          # no candle or headline from later


def test_only_fresh_confirmed_signals_of_today(asked):
    st = {"read": {}}
    no = [signal(state="waiting"), signal(state="cancelled"), signal(state_at="13:30"), signal(today=False), signal(state_at="13:50")]
    assert C.due(board(*no), st, NOW) == [] and len(C.due(board(signal()), st, NOW)) == 1


def test_a_failure_is_tried_once_more_and_the_day_has_a_limit(asked, monkeypatch):
    calls = []

    def fails(text, shape, system):
        calls.append(1)
        return None, 0.001, {}
    out, data = board(signal()), {"NIFTY 50": candles()}
    for i in range(4):
        C.read_all(out, data, NOW + timedelta(minutes=i), ask=fails)
    assert len(calls) == 2 and "claude" not in C.attach(out)["rows"][0]["tf"]["5"]["signals"][0]
    monkeypatch.setattr(C, "MAX_CALLS", 2)
    C.read_all(board(signal(side="sell")), data, NOW, ask=fails)
    assert len(calls) == 2


def test_the_board_goes_out_again_and_nothing_is_asked_without_a_key(asked, monkeypatch):
    calls, ask = asked
    sent = []
    sb = type("SB", (), {"put": lambda self, k, v: sent.append((k, json.dumps(v)))})()
    monkeypatch.setattr("aitrader.scanner._groww", lambda: None)
    monkeypatch.setattr("aitrader.outlook.ask", ask)
    monkeypatch.setattr(C.threading, "Thread", lambda target, **k: type("T", (), {"start": lambda self: target()})())
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    C.on_board(sb, "/k", board(signal()), {"NIFTY 50": candles()}, NOW)
    assert not calls and not sent
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    C.on_board(sb, "/k", board(signal()), {"NIFTY 50": candles()}, NOW)
    assert len(sent) == 1 and '"verdict": "against"' in sent[0][1]


def test_share_moves_since_the_open():
    class G:
        SEGMENT_CASH = "CASH"
        def get_ltp(self, s, segment, timeout): return {x: 101.0 for x in s}
        def get_ohlc(self, s, segment, timeout): return {x: "{open: 100.0,high: 102.0,low: 99.0,close: 98.0}" if i else {"open": 202.0} for i, x in enumerate(s)}
    got = C.shares_of(G(), "BANK NIFTY")
    assert got["HDFCBANK"] == -50.0 and got["SBIN"] == 1.0 and C.shares_of(None, "BANK NIFTY") == {}
