"""The News page (aitrader/news.py): feeds read, stories merged and tagged, Claude's briefs checked and timed."""
from datetime import datetime, timedelta

import pandas as pd
import pytest

from aitrader import news
from aitrader.config import IST

NOW = datetime(2026, 12, 23, 19, 0, tzinfo=IST)          # a Wednesday

UNI = pd.DataFrame({"name": ["HDFC Bank Ltd.", "Tata Consultancy Services Ltd.", "ITC Ltd.", "Suzlon Energy Ltd.",
                             "Asian Paints Ltd.", "Siemens Ltd.", "State Bank of India", "Larsen & Toubro Ltd.",
                             "Tata Steel Ltd.", "BSE Ltd."]},
                   index=["HDFCBANK", "TCS", "ITC", "SUZLON", "ASIANPAINT", "SIEMENS", "SBIN", "LT", "TATASTEEL", "BSE"])
AL = news.aliases(UNI)


def rss(*items):
    body = "".join(f"<item><title>{t}</title><link>https://x/{i}</link><pubDate>{d}</pubDate>"
                   + (f"<source url='https://s'>{s}</source>" if s else "") + "</item>"
                   for i, (t, d, s) in enumerate(items))
    return f"<rss><channel>{body}</channel></rss>".encode()


def test_parse_feed_strips_google_site_and_drops_old():
    raw = rss(("Sensex ends higher - Mint", "Wed, 23 Dec 2026 16:00:00 +0530", "Mint"),
              ("Old story - Mint", "Tue, 23 Apr 2024 13:41:02 +0530", "Mint"),
              ("No date", "", "Mint"))
    got = news.parse_feed(raw, None, False, NOW)
    assert [g["title"] for g in got] == ["Sensex ends higher"]
    assert got[0]["source"] == "Mint" and got[0]["at"] == "2026-12-23T16:00:00+05:30"


def test_parse_feed_names_its_site_and_limits():
    raw = rss(*[(f"Story {i}", "Wed, 23 Dec 2026 10:00:00 GMT", None) for i in range(5)])
    got = news.parse_feed(raw, "CNBC", True, NOW, limit=2, general=True)
    assert len(got) == 2 and got[0]["source"] == "CNBC" and got[0]["world"] and got[0]["general"]
    assert got[0]["at"] == "2026-12-23T15:30:00+05:30"                # GMT to IST


@pytest.mark.parametrize("title,want", [
    ("HDFC Bank shares slip as sellers dominate", ["HDFCBANK"]),
    ("TCS Q3 results date announced", ["TCS"]),
    ("ITC Hotels and ITC rally", ["ITC"]),
    ("Suzlon rebounds from a 52-week low", ["SUZLON"]),
    ("Asian shares mixed after Wall Street slide", []),             # "Asian" alone: a word, not Asian Paints
    ("Asian Paints cuts prices", ["ASIANPAINT"]),
    ("SBI and L&T lead the Sensex", ["SBIN", "LT"]),                 # names the news uses (EXTRA)
    ("State Bank of India raises FD rates", ["SBIN"]),
    ("BSE Sensex ends flat", []),                                    # BSE: the exchange, not the stock
    ("itc in lower case is not the symbol", []),
    ("Tata Steel outlook negative", ["TATASTEEL"]),
])
def test_stocks_in(title, want):
    assert news.stocks_in(title, AL) == want


def test_world_feeds_match_full_names_only():
    assert news.stocks_in("Siemens to cut 5,000 jobs in Germany", AL, world=True) == []
    assert news.stocks_in("HDFC Bank in focus", AL, world=True) == ["HDFCBANK"]
    assert news.stocks_in("TCS wins deal", AL, world=True) == []


def test_topics():
    assert news.topics("RBI keeps repo rate unchanged, rupee firm") == ["economy"]
    assert set(news.topics("Sensex falls as Fed signals more hikes")) == {"markets", "world"}
    assert news.topics("Mumbai water cut on Friday") == []


def item(title, at="2026-12-23T16:00:00+05:30", source="Mint", world=False, general=False):
    return {"title": title, "source": source, "url": "u", "at": at, "world": world, "general": general}


def test_merge_keeps_one_story_with_its_sites():
    items = {}
    n = news.merge([item("Sensex settles 134 points higher, Nifty above 25,500 as banks gain"),
                    item("Sensex settles 134 points higher; Nifty above 25,500 as banks gain", source="Business Standard",
                         at="2026-12-23T16:05:00+05:30"),
                    item("Gold prices hit record as dollar weakens")], items, AL, NOW)
    assert n == 2
    sensex = next(it for it in items.values() if it["title"].startswith("Sensex"))
    assert sensex["sources"] == ["Mint", "Business Standard"] and sensex["at"] == "2026-12-23T16:00:00+05:30"
    news.merge([item("Sensex settles 134 points higher, Nifty above 25,500 as banks gain", source="Mint")],
               items, AL, NOW)
    assert sensex["sources"] == ["Mint", "Business Standard"]        # the same site again adds nothing


def test_merge_drops_general_feed_items_without_topic_or_stock_and_old_ones():
    items = {}
    news.merge([item("Mumbai water cut on Friday", general=True),
                item("HDFC Bank opens a branch", general=True),
                item("Rupee falls to a record low", general=True),
                item("A story from two days ago about Sensex", at=(NOW - timedelta(hours=40)).isoformat())],
               items, AL, NOW)
    assert sorted(it["title"] for it in items.values()) == ["HDFC Bank opens a branch", "Rupee falls to a record low"]


def test_score_ranks_shared_big_news_up_and_tips_and_small_sites_down():
    base = {"topics": ["markets"], "syms": [], "at": NOW.isoformat()}
    big = news.score({**base, "title": "Sensex falls 800 points as crude jumps", "sources": ["Mint", "CNBC TV18"]}, NOW)
    tip = news.score({**base, "title": "Stocks to buy tomorrow: 3 picks", "sources": ["Mint"]}, NOW)
    small = news.score({**base, "title": "Sensex falls 800 points as crude jumps", "sources": ["LiveChennai"]}, NOW)
    wire = news.score({**base, "title": "x", "sources": ["Yahoo Finance"] + [f"Paper {i}" for i in range(20)]}, NOW)
    assert big > small > tip
    assert wire <= 6 + 1                                             # many sites count 3 at most
    old = news.score({**base, "title": "Sensex falls", "sources": ["Mint"], "at": (NOW - timedelta(hours=24)).isoformat()}, NOW)
    assert old < news.score({**base, "title": "Sensex falls", "sources": ["Mint"]}, NOW)


def test_brief_due(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    monkeypatch.setattr(news, "_TRIED", [])
    at = lambda h, m, d=23: datetime(2026, 12, d, h, m, tzinfo=IST)
    assert news.brief_due(at(8, 39), []) is None
    assert news.brief_due(at(8, 40), []) == "morning"
    assert news.brief_due(at(10, 59), []) == "morning"
    assert news.brief_due(at(9, 0), [{"day": "2026-12-23", "kind": "morning"}]) is None
    assert news.brief_due(at(9, 0), [{"day": "2026-12-22", "kind": "morning"}]) == "morning"
    assert news.brief_due(at(12, 0), []) is None
    assert news.brief_due(at(16, 5), []) == "evening"
    assert news.brief_due(at(20, 0), []) is None
    assert news.brief_due(at(9, 0, d=26), []) is None                # Saturday
    news._TRIED.append({"day": "2026-12-23", "kind": "evening"})      # tried and failed: not again today
    assert news.brief_due(at(17, 0), []) is None
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert news.brief_due(at(8, 45), []) is None


def test_window_and_pick():
    mon = datetime(2026, 12, 28, 8, 40, tzinfo=IST)
    assert news._window("morning", mon) == datetime(2026, 12, 25, 15, 30, tzinfo=IST)   # Friday's close
    assert news._window("evening", NOW) == datetime(2026, 12, 23, 8, 0, tzinfo=IST)
    its = [{"id": str(i), "at": f"2026-12-23T{h:02d}:00:00+05:30", "score": s}
           for i, (h, s) in enumerate([(7, 9), (9, 1), (10, 5), (12, 3)])]
    got = news.pick(its, "evening", NOW)
    assert [g["id"] for g in got] == ["1", "2", "3"]                 # 07:00 is before the window; oldest first


def test_prompt_marks_small_sites():
    heads = [{"title": "RBI hikes repo rate", "at": "2026-12-23T15:07:00+05:30", "sources": ["LiveChennai"],
              "topics": ["economy"]},
             {"title": "Sensex ends higher", "at": "2026-12-22T15:50:00+05:30", "sources": ["Mint"], "topics": ["markets"]}]
    p = news.prompt("evening", heads, NOW)
    assert "1. RBI hikes repo rate (15:07; LiveChennai, small sites only; economy)" in p
    assert "2. Sensex ends higher (Tue 15:50; Mint; markets)" in p


def test_parse_brief():
    heads = [{"id": "a"}, {"id": "b"}]
    text = ('Here: {"mood": "Flat day.", "points": [{"text": "Sensex flat.", "topic": "markets", "impact": "none", '
            '"refs": [1, 2, 9, "x", 1]}, {"text": "Gold up.", "topic": "metals", "impact": "huge", "refs": []}, '
            '{"text": ""}], "watch": [{"name": "IT", "why": "results"}, {"name": ""}], "events": ["TCS results", ""]}')
    b = news.parse_brief(text, heads)
    assert b["mood"] == "Flat day."
    assert b["points"][0]["refs"] == ["a", "b"]
    assert b["points"][1] == {"text": "Gold up.", "topic": "markets", "impact": "none", "refs": []}
    assert len(b["points"]) == 2 and b["watch"] == [{"name": "IT", "why": "results"}] and b["events"] == ["TCS results"]
    assert news.parse_brief("no json", heads) is None
    assert news.parse_brief('{"mood": "x", "points": []}', heads) is None


def test_make_brief_saves_and_charges(monkeypatch, tmp_path):
    monkeypatch.setattr(news, "DIR", tmp_path)
    monkeypatch.setattr(news, "_TRIED", [])
    monkeypatch.setattr(news, "_ITEMS", {str(i): {"id": str(i), "title": f"Sensex story {i}", "sources": ["Mint"],
                                                   "at": "2026-12-23T12:00:00+05:30", "topics": ["markets"],
                                                   "syms": [], "tone": "", "score": 1.0} for i in range(6)})
    paid = []
    from aitrader import rsi60_green_ai
    monkeypatch.setattr(rsi60_green_ai, "charge", lambda day, usd, u: paid.append(usd))
    monkeypatch.setattr(news, "_ask", lambda kind, heads, now: (
        {"mood": "Up.", "points": [{"text": "p", "topic": "markets", "impact": "none", "refs": ["0"]}], "watch": [],
         "events": []}, 0.0015, {"in": 6000, "out": 1600}))
    b = news.make_brief("evening", NOW)
    assert b["kind"] == "evening" and b["headlines"] == 6 and paid == [0.0015]
    assert news.briefs()[-1]["mood"] == "Up."
    news.make_brief("evening", NOW)                                  # made again: replaces the day's evening brief
    assert len(news.briefs()) == 1
    v = news.view(NOW)
    assert v["briefs"][0]["kind"] == "evening" and len(v["items"]) == 6 and len(v["top"]) == 6
    assert v["items"][0]["major"] is True


def test_make_brief_needs_headlines(monkeypatch, tmp_path):
    monkeypatch.setattr(news, "DIR", tmp_path)
    monkeypatch.setattr(news, "_TRIED", [])
    monkeypatch.setattr(news, "_ITEMS", {"x": {"id": "x", "title": "t", "sources": ["Mint"], "score": 1,
                                               "at": "2026-12-23T12:00:00+05:30", "topics": [], "syms": []}})
    monkeypatch.setattr(news, "_ask", lambda *a: pytest.fail("Claude asked with one headline"))
    assert news.make_brief("evening", NOW) is None
    assert news._TRIED == [{"day": "2026-12-23", "kind": "evening"}]
