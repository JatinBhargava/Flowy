"""The News page (user, 23 Dec 2026: "news mode new page, which pull all the important finance, economics what ever is
related to stocks over the internet? ... using claude or without ... by the end of the day or start of day?").

    FEED    without Claude, free: FEEDS (Indian business sites' RSS and a few Google News searches) every FEED_S from
            FROM to TO IST, every day. Each headline is put under its topics by keywords (TOPICS), tagged with the
            NIFTY 500 stocks it names (aliases), given a tone (Mr. Green's words), and the same story from several
            sites is kept once, with the sites that carry it: a story many sites carry is usually the one that
            matters. Ranked by score(); the last KEEP_H hours, at most KEEP_N, saved as "/api/news".
    BRIEF   Claude Haiku 5.5 on weekdays, from the headlines only (no web search, so ~5K tokens in: ~$0.001 a brief):
              morning  at MORNING, before the 09:00 pre-open: the news since the last close, what to watch today
              evening  at EVENING, after the close reports: what moved the market today, what is due tomorrow
            Each point cites the headlines it comes from. Counted in the day's Claude total (rsi60_green_ai.charge)
            but not held back by Mr. Green's cap: two a day at most. Only with ANTHROPIC_API_KEY.
            Kept in runs/news/briefs.json (the last BRIEFS_KEPT).

Moneycontrol's feeds were left out: they stopped in April 2024 (checked 23 Dec 2026). Paper and watch only: nothing
here places an order or changes a board.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import time as _time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time, timedelta
from email.utils import parsedate_to_datetime
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.news")

KEY = "/api/news"
DIR = Path("runs/news")
FEED_S = 600
FROM, TO = time(6, 0), time(23, 30)
KEEP_H, KEEP_N = 36, 300
TOP_H, TOP_N = 12, 8
TIMEOUT = 15
MORNING, MORNING_LATE = time(8, 40), time(11, 0)      # a brief missed at 08:40 (a restart) is still made until 11:00
EVENING, EVENING_LATE = time(16, 5), time(20, 0)      # the close reports are out by 16:00
BRIEF_MAX = 100                                       # headlines given to Claude: the best-scored of the window
BRIEFS_KEPT = 10


def _google(q: str, world: bool = False) -> str:
    loc = {"hl": "en-US", "gl": "US", "ceid": "US:en"} if world else {"hl": "en-IN", "gl": "IN", "ceid": "IN:en"}
    return "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": f"{q} when:1d", **loc})


# (site, url, world, general). world: matched to NIFTY 500 stocks by their full names only (global "Siemens", "Oracle"
# or "ABB" news is about the parent, not the Indian company). general: a site's everything feed (city news, cricket,
# films), so only its headlines with a topic or a stock are kept. site None: Google News, which names each item's site
FEEDS = [
    ("Economic Times", "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms", False, False),
    ("Economic Times", "https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms", False, False),
    ("Mint", "https://www.livemint.com/rss/markets", False, False),
    ("Mint", "https://www.livemint.com/rss/economy", False, False),
    ("Business Standard", "https://www.business-standard.com/rss/markets-106.rss", False, False),
    ("Business Standard", "https://www.business-standard.com/rss/economy-102.rss", False, False),
    ("BusinessLine", "https://www.thehindubusinessline.com/markets/feeder/default.rss", False, False),
    ("NDTV Profit", "https://feeds.feedburner.com/ndtvprofit-latest", False, True),
    ("CNBC", "https://www.cnbc.com/id/100003114/device/rss/rss.html", True, True),
    ("CNBC", "https://www.cnbc.com/id/20910258/device/rss/rss.html", True, False),
    (None, _google('sensex OR nifty OR "stock market"'), False, False),
    (None, _google("RBI OR inflation OR GDP OR rupee economy India"), False, True),
    (None, _google('"Wall Street" OR "Federal Reserve" OR "crude oil"', world=True), True, True),
]
GOOGLE_N = 40                                         # a Google search brings 100: its newest 40

TOPICS = {
    "markets": r"sensex|nifty|bank ?nifty|dalal street|stock markets?|share markets?|equit(?:y|ies)|midcaps?|"
               r"smallcaps?|fiis?|fpis?|diis?|foreign (?:investors|inflows|outflows)|gift nifty|india vix|f&o|expiry|"
               r"market (?:cap|crash|rally|outlook|today)",
    "economy": r"rbi|reserve bank|repo|monetary policy|inflation|cpi|wpi|gdp|iip|pmi|fiscal|deficit|budget|gst|"
               r"rupee|forex|bonds?|bond yields?|g-secs?|economy|economic|exports?|imports?|jobs|unemployment|"
               r"credit growth|interest rates?|rate (?:cut|hike)s?|banks|banking|lenders?|loans?|nbfcs?|"
               r"mutual funds?|sips?|insurers?|demat|brokers?|diesel|petrol|fuel prices?|tax(?:es)?",
    "world": r"fed|fomc|powell|federal reserve|wall street|dow|nasdaq|s&p ?500|treasur(?:y|ies)|ecb|boj|"
             r"bank of japan|china|chinese|japan|europe|u\.?s\.? (?:economy|stocks|markets|futures)|dollar|tariffs?|"
             r"trump|global markets?|asian markets?|opec",
    "companies": r"q[1-4](?:fy\d\d)?|results?|earnings|net profit|profit|revenue|orders?|contracts?|acquires?|"
                 r"acquisition|merger|stake|block deal|bulk deal|dividend|buyback|bonus|stock split|upgrades?|"
                 r"downgrades?|target price|promoters?|board meeting|fund ?rais\w*|qip|shares? (?:jump|fall|rise|surge|"
                 r"slump|rally|tank|gain)\w*",
    "ipo": r"ipos?|listing|lists|gmp|grey market|anchor investors|subscribed|subscription status|sme",
    "commodities": r"crude|oil prices?|brent|gold|silver|copper|aluminium|metals?|natural gas|commodit(?:y|ies)",
    "rules": r"sebi|regulator\w*|circular|penalty|penalt(?:y|ies)|probe|bars?|ban(?:s|ned)?|cci|enforcement "
             r"directorate|income tax department|new rules?|norms",
}
# sites whose word is enough: a story only smaller sites carry is ranked down, and the brief names the site or leaves
# it out (23 Dec 2026: "RBI repo rate hiked to 6%" from one city site, in no other feed)
MAJOR = {"Economic Times", "The Economic Times", "Mint", "Livemint", "Business Standard", "BusinessLine",
         "The Hindu BusinessLine", "NDTV Profit", "CNBC", "CNBC TV18", "CNBCTV18", "Moneycontrol", "Moneycontrol.com",
         "Reuters", "Bloomberg", "Bloomberg.com", "The Financial Express", "Financial Express", "Financial Times", "WSJ",
         "The Wall Street Journal", "The New York Times", "The Washington Post", "MarketWatch", "Yahoo Finance", "BBC",
         "The Hindu", "Hindustan Times", "The Times of India", "Times of India", "The Indian Express", "Fortune India",
         "Associated Press", "AP News", "Barron's", "Nikkei Asia", "Business Today", "ET Now", "Zee Business", "PTI",
         "Press Trust of India", "Deccan Herald", "Outlook Business", "Forbes India"}


def major(it: dict) -> bool:
    return any(s in MAJOR for s in it["sources"])


_TOPICS = {k: re.compile(rf"(?<![a-z0-9])(?:{v})(?![a-z0-9])", re.I) for k, v in TOPICS.items()}
# news that moves the whole market: ranked up
BIG = re.compile(r"(?<![a-z])(?:rbi policy|monetary policy|repo rate|rate (?:cut|hike)|fed|fomc|federal reserve|powell|"
                 r"inflation|cpi|gdp|budget|crude|brent|war|tariffs?|sebi|fii|fpi|foreign investors|rupee|"
                 r"sensex|nifty)(?![a-z])", re.I)
# formats with little news in them: ranked down
NOISE = re.compile(r"live updates?|live blog|stocks? to buy|predictions?|buy or sell|stock picks|technical picks|quiz|horoscope|"
                   r"in pics|photos|web stor(?:y|ies)|podcast|watch:|video:", re.I)

# names the news uses that the NIFTY 500 list doesn't: alias → symbol (used only when the symbol is in the list)
EXTRA = {"SBI": "SBIN", "L&T": "LT", "RIL": "RELIANCE", "HUL": "HINDUNILVR", "Airtel": "BHARTIARTL",
         "Zomato": "ETERNAL", "Paytm": "PAYTM", "Nykaa": "NYKAA", "M&M": "M&M", "Mahindra & Mahindra": "M&M",
         "Bajaj Auto": "BAJAJ-AUTO", "HDFC Life": "HDFCLIFE", "SBI Life": "SBILIFE", "SBI Card": "SBICARD",
         "Kotak Bank": "KOTAKBANK", "Kotak Mahindra": "KOTAKBANK", "IndusInd": "INDUSINDBK", "Bharat Electronics": "BEL",
         "HAL": "HAL", "Hindustan Aeronautics": "HAL", "Vodafone Idea": "IDEA", "Adani Ports": "ADANIPORTS",
         "Adani Enterprises": "ADANIENT", "Adani Green": "ADANIGREEN", "Adani Power": "ADANIPOWER",
         "Jio Financial": "JIOFIN", "Coal India": "COALINDIA", "Dr Reddy's": "DRREDDY", "Dr. Reddy's": "DRREDDY"}
# symbols that are words in the news too: never matched as a symbol
SYM_STOP = {"BSE", "NSE", "MCX", "IDEA", "OIL", "ABB", "GOLD", "IEX", "CAMS", "NAM", "ACE", "JUST", "BEST", "FACT",
            "HOME", "MAN", "SUN", "TATA", "INDIA", "POWER", "BANK", "IT", "AI", "EV", "IPO", "RBI", "GDP", "US", "UK"}
# first words that are ordinary words, or global parents whose own news isn't the Indian company's: never matched alone
FIRST_STOP = {"india", "indian", "great", "power", "global", "capital", "central", "union", "national", "general",
              "bharat", "hindustan", "state", "first", "prime", "grand", "premier", "super", "metro", "supreme",
              "united", "finance", "gujarat", "southern", "eastern", "western", "northern", "standard", "green",
              "action", "route", "signature", "safari", "concord", "sapphire", "rainbow", "sterling", "jupiter",
              "craftsman", "orient", "happiest", "chalet", "aster", "oracle", "honeywell", "siemens", "whirlpool",
              "abbott", "bayer", "pfizer", "sanofi", "hitachi", "linde", "timken", "schaeffler", "gillette", "procter",
              "nestle", "hyundai", "castrol", "cummins", "kansai", "akzo", "asian", "shriram", "chennai", "mumbai",
              "delhi", "kolkata", "bengaluru", "hyderabad", "kerala", "karnataka", "andhra", "rajasthan", "tamil"}

_LOCK = threading.RLock()
_ITEMS: dict[str, dict] = {}                          # id → item, kept across fetches (a story that drops off its feed)
_ALIAS: dict = {"day": None}
_LAST = {"at": 0.0}


# ---------------------------------------------------------------- stocks named in a headline

def _short(name: str) -> str:
    s = re.sub(r"\b(Ltd|Limited|Ltd\.|Co)\.?$", "", str(name).strip(), flags=re.I).strip(" .,&")
    return s or str(name)


def aliases(uni) -> dict:
    """Matchers for the NIFTY 500 stocks in a headline, from the list (index = symbol, column "name"):
        names   the company's name without "Ltd" ("HDFC Bank", "Larsen & Toubro"), any case, and EXTRA
        syms    its symbol in capitals ("TCS", "ITC"), 3+ letters, not SYM_STOP
        firsts  its name's first word, capitalised ("Suzlon"), 5+ letters, the only name with that first word,
                not FIRST_STOP
    Returns {"names": …, "world": …, "loose": …}, each (regex, {text: sym}; "names" and "world" keyed in lower case):
    world feeds use "world" only, the names without the one-word ones in FIRST_STOP ("Siemens": the German parent)."""
    syms = set(uni.index)
    names: dict[str, str] = {}
    loose: dict[str, str] = {}
    firsts: dict[str, list[str]] = {}
    for sym, row in uni.iterrows():
        short = _short(row["name"])
        if len(short) >= 4:
            names[short.lower()] = sym
        w = short.split()
        if w:
            firsts.setdefault(w[0], []).append(sym)
        if len(sym) >= 3 and sym.isalpha() and sym.isupper() and sym not in SYM_STOP:
            loose[sym] = sym
    for word, ss in firsts.items():
        if len(ss) == 1 and len(word) >= 5 and word[0].isupper() and word.lower() not in FIRST_STOP \
                and word.lower() not in names:
            loose.setdefault(word, ss[0])
    for text, sym in EXTRA.items():
        if sym in syms:
            names[text.lower()] = sym

    def rx(keys, flags=0):
        alt = "|".join(re.escape(k) for k in sorted(keys, key=len, reverse=True))
        return re.compile(rf"(?<![A-Za-z0-9&])(?:{alt})(?![A-Za-z0-9&])", flags) if alt else None
    world = {k: v for k, v in names.items() if " " in k or k not in FIRST_STOP}
    return {"names": (rx(names, re.I), names), "world": (rx(world, re.I), world), "loose": (rx(loose), loose)}


def stocks_in(title: str, al: dict, world: bool = False) -> list[str]:
    out: list[str] = []
    kinds = ("world",) if world else ("names", "loose")
    for k in kinds:
        rx, m = al.get(k) or (None, {})
        if rx is None:
            continue
        for hit in rx.finditer(title):
            s = m.get(hit.group(0) if k == "loose" else hit.group(0).lower())
            if s and s not in out:
                out.append(s)
    return out[:4]


def _aliases_today() -> dict:
    today = datetime.now(IST).date().isoformat()
    if _ALIAS.get("day") != today:
        try:
            from .signal_board import universe
            _ALIAS.update(day=today, al=aliases(universe()))
        except Exception as exc:                                       # noqa: BLE001
            log.info("news: no NIFTY 500 list (%s)", exc)
            _ALIAS.update(day=today, al={})
    return _ALIAS["al"]


# ---------------------------------------------------------------- feeds

def _words(title: str) -> set[str]:
    stop = {"the", "and", "for", "with", "from", "after", "over", "into", "amid", "its", "his", "her", "this", "that",
            "what", "why", "how", "are", "was", "will", "has", "have", "says", "said", "check", "today", "here", "more",
            "than", "about", "india", "indian", "shares", "share", "stock", "stocks"}
    return {w for w in re.findall(r"[a-z0-9]+", title.lower()) if len(w) >= 3 and w not in stop}


def same_story(a: set[str], b: set[str]) -> bool:
    """Two headlines tell the same story: most of the shorter one's words are in the other (at least 4 of them)."""
    common = len(a & b)
    return common >= 4 and common >= 0.7 * min(len(a), len(b))


def topics(title: str) -> list[str]:
    return [k for k, r in _TOPICS.items() if r.search(title)]


def tone(title: str) -> str:
    from .rsi60_green import _tone
    return _tone(title)


def parse_feed(raw: bytes, site: str | None, world: bool, now: datetime, limit: int | None = None,
               general: bool = False) -> list[dict]:
    """The feed's headlines from the last KEEP_H hours: {title, source, url, at (IST ISO), world, general}."""
    out = []
    root = ET.fromstring(raw)
    for it in root.iter("item"):
        title = re.sub(r"\s+", " ", it.findtext("title") or "").strip()
        src = (it.findtext("source") or "").strip() if site is None else site
        if site is None and src and title.endswith(f" - {src}"):     # Google adds " - <site>"
            title = title[: -len(src) - 3].strip()
        if not title or not src:
            continue
        try:
            at = parsedate_to_datetime(it.findtext("pubDate") or "").astimezone(IST)
        except (TypeError, ValueError):
            continue
        if not now - timedelta(hours=KEEP_H) <= at <= now + timedelta(minutes=30):
            continue                                                   # old (a stale feed) or a wrong clock
        out.append({"title": title, "source": src, "url": (it.findtext("link") or "").strip(),
                    "at": at.isoformat(timespec="seconds"), "world": world, "general": general})
        if limit and len(out) >= limit:
            break
    return out


def _fetch(feed: tuple, now: datetime) -> list[dict]:
    site, url, world, general = feed
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (aitrader news)"})
    try:
        raw = urllib.request.urlopen(req, timeout=TIMEOUT).read()
        return parse_feed(raw, site, world, now, GOOGLE_N if site is None else None, general)
    except Exception as exc:                                           # noqa: BLE001
        log.info("news: %s skipped (%s)", site or "Google News", str(exc)[:80])
        return []


def score(it: dict, now: datetime) -> float:
    s = 2.0 * min(len(it["sources"]) - 1, 3)                        # a wire story on 20 small sites: 3 at most
    s += 3 if BIG.search(it["title"]) else 0
    s += 1 if set(it["topics"]) & {"markets", "economy", "world"} else 0
    s += 1 if it["syms"] else 0
    s -= 3 if NOISE.search(it["title"]) else 0
    s -= 0 if major(it) else 2
    age_h = (now - datetime.fromisoformat(it["at"])).total_seconds() / 3600
    return round(s - age_h / 6, 2)                                    # a day-old story needs 4 points more


def merge(found: list[dict], items: dict[str, dict], al: dict, now: datetime) -> int:
    """Add the headlines to ``items``: a story already held gains the site (and keeps its first time); a new one is
    tagged and added. Then drops what is past KEEP_H and scores the rest. Returns how many new stories."""
    held = [(it, _words(it["title"])) for it in items.values()]
    new = 0
    for f in sorted(found, key=lambda x: x["at"]):
        w = _words(f["title"])
        hit = next((it for it, iw in held if same_story(w, iw)), None)
        if hit is not None:
            if f["source"] not in hit["sources"]:
                hit["sources"].append(f["source"])
            continue
        it = {"id": hashlib.sha1(f["title"].lower().encode()).hexdigest()[:12], "title": f["title"], "url": f["url"],
              "sources": [f["source"]], "at": f["at"], "topics": topics(f["title"]),
              "syms": stocks_in(f["title"], al, f["world"]), "tone": tone(f["title"])}
        if f.get("general") and not it["topics"] and not it["syms"]:
            continue                                                   # city news, sport, films
        items[it["id"]] = it
        held.append((it, w))
        new += 1
    cut = now - timedelta(hours=KEEP_H)
    for k in [k for k, it in items.items() if datetime.fromisoformat(it["at"]) < cut]:
        del items[k]
    for it in items.values():
        it["score"] = score(it, now)
    if len(items) > KEEP_N:
        for k in sorted(items, key=lambda k: (items[k]["score"], items[k]["at"]))[: len(items) - KEEP_N]:
            del items[k]
    return new


def _feed_file() -> Path:
    return DIR / "feed.json"


def _load_items() -> None:
    if _ITEMS:
        return
    try:
        _ITEMS.update({it["id"]: it for it in json.loads(_feed_file().read_text())})
    except Exception:                                                  # noqa: BLE001
        pass


def refresh(now: datetime | None = None) -> int:
    """Read every feed now (4 at a time) and merge. Returns how many new stories."""
    now = now or datetime.now(IST)
    with ThreadPoolExecutor(4) as ex:
        found = [x for got in ex.map(lambda f: _fetch(f, now), FEEDS) for x in got]
    al = _aliases_today()
    with _LOCK:
        _load_items()
        new = merge(found, _ITEMS, al, now)
        DIR.mkdir(parents=True, exist_ok=True)
        tmp = _feed_file().with_suffix(".tmp")
        tmp.write_text(json.dumps(list(_ITEMS.values())))
        tmp.replace(_feed_file())
        _LAST["at"] = _time.time()
    log.info("news: %s headlines read, %s new stories, %s held", len(found), new, len(_ITEMS))
    return new


# ---------------------------------------------------------------- Claude's briefs

SYSTEM = """You write the market brief on Flowy, an Indian stock-market watch page for intraday traders of NSE stocks. \
You are given numbered headlines from Indian business sites and a few global ones, with each one's time (IST), its \
sites and its topics. You see only the headlines, not the articles.

{task}

Use only what the headlines say: add no facts, figures, levels or dates of your own, and say nothing about a story \
the headlines don't carry. A headline marked "small sites only" may be wrong: leave out a big claim (a rate \
decision, a ban, a crash) that only such a headline makes, or name its site. Put the stories that move the whole market first (RBI, the Fed, inflation, crude, foreign \
investors' flows, the index close, SEBI rules), then sectors, then single companies. Leave out price recaps with no \
reason, tip columns ("stocks to buy") and stories about other countries that don't touch Indian markets. Plain, short \
English. Do not tell the reader to buy or sell anything.

Reply with one JSON object and nothing else:
{{"mood": "one sentence: {mood}",
 "points": [{{"text": "one or two short sentences", "topic": "markets" | "economy" | "world" | "companies" | "ipo" | \
"commodities" | "rules", "impact": "positive" | "negative" | "mixed" | "none", "refs": [the headline numbers it comes \
from]}}] (4 to 7, most important first),
 "watch": [{{"name": "a stock, sector or index", "why": "a few words, from the headlines"}}] (0 to 5),
 "events": ["a scheduled event the headlines name for {when}, a few words each"] (0 to 4)}}"""

TASK = {
    "morning": ("It is the morning before the market opens (pre-open at 09:00, open at 09:15). Say what happened "
                "since the last close, here and abroad, and what a trader should know before the open.",
                "how the market is set up for today", "today or tomorrow"),
    "evening": ("The market has just closed. Say what moved it today and why, the companies and sectors in the "
                "news, and what is due next.", "how the market did today and why", "tomorrow or later this week"),
}


def _window(kind: str, now: datetime) -> datetime:
    """Where the brief's headlines start: the morning brief, the last weekday's 15:30; the evening wrap, 08:00."""
    if kind == "evening":
        return now.replace(hour=8, minute=0, second=0, microsecond=0)
    d = now.date() - timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return datetime.combine(d, time(15, 30), IST)


def pick(items: list[dict], kind: str, now: datetime) -> list[dict]:
    """The headlines a brief reads: those in its window, the best BRIEF_MAX by score, oldest first."""
    since = _window(kind, now)
    got = [it for it in items if datetime.fromisoformat(it["at"]) >= since]
    got = sorted(got, key=lambda it: it["score"], reverse=True)[:BRIEF_MAX]
    return sorted(got, key=lambda it: it["at"])


def prompt(kind: str, heads: list[dict], now: datetime) -> str:
    lines = []
    for i, it in enumerate(heads, 1):
        at = datetime.fromisoformat(it["at"])
        day = "" if at.date() == now.date() else f"{at:%a} "
        small = "" if major(it) else ", small sites only"
        lines.append(f"{i}. {it['title']} ({day}{at:%H:%M}; {', '.join(it['sources'])}{small}; "
                     f"{', '.join(it['topics']) or 'other'})")
    return f"{now:%A %d %B %Y}, {now:%H:%M} IST. {kind.title()} brief. Headlines:\n" + "\n".join(lines)


def parse_brief(text: str, heads: list[dict]) -> dict | None:
    """The brief from Claude's reply (its last JSON object with "points"), checked field by field; each point's refs
    become the cited headlines' ids. None if there is no usable brief."""
    dec, found = json.JSONDecoder(), None
    for m in re.finditer(r"\{", text):
        try:
            d, _ = dec.raw_decode(text, m.start())
        except ValueError:
            continue
        if isinstance(d, dict) and "points" in d:
            found = d
    if not found or not isinstance(found.get("mood"), str):
        return None
    pts = []
    for p in found.get("points") or []:
        if not isinstance(p, dict) or not isinstance(p.get("text"), str) or not p["text"].strip():
            continue
        refs = [heads[r - 1]["id"] for r in p.get("refs") or [] if isinstance(r, int) and 1 <= r <= len(heads)]
        pts.append({"text": p["text"].strip()[:400],
                    "topic": p.get("topic") if p.get("topic") in TOPICS else "markets",
                    "impact": p.get("impact") if p.get("impact") in ("positive", "negative", "mixed", "none") else "none",
                    "refs": list(dict.fromkeys(refs))[:4]})
    if not pts:
        return None
    watch = [{"name": str(w.get("name", "")).strip()[:60], "why": str(w.get("why", "")).strip()[:160]}
             for w in found.get("watch") or [] if isinstance(w, dict) and str(w.get("name", "")).strip()]
    events = [str(e).strip()[:160] for e in found.get("events") or [] if str(e).strip()]
    return {"mood": found["mood"].strip()[:300], "points": pts[:7], "watch": watch[:5], "events": events[:4]}


def _ask(kind: str, heads: list[dict], now: datetime) -> tuple[dict | None, float, dict]:
    from . import rsi60_green_ai as ai
    import anthropic
    task, mood, when = TASK[kind]
    client = anthropic.Anthropic(timeout=ai.AI_TIMEOUT, max_retries=1)
    try:
        r = client.messages.create(
            model=ai.AI_MODEL,
            max_tokens=4000,
            system=SYSTEM.format(task=task, mood=mood, when=when),
            output_config={"effort": ai.AI_EFFORT},
            messages=[{"role": "user", "content": prompt(kind, heads, now)}],
        )
    except anthropic.APIError as exc:
        log.warning("news brief (%s): API error (%s)", kind, str(exc)[:120])
        return None, 0.0, {}
    usd, u = ai.cost(r.usage)
    if r.stop_reason == "refusal":
        log.info("news brief (%s) declined", kind)
        return None, usd, u
    got = parse_brief("".join(b.text for b in r.content if b.type == "text"), heads)
    log.info("news brief (%s): %s for $%.4f (%d in, %d out)", kind, "made" if got else "no JSON", usd, u["in"], u["out"])
    return got, usd, u


def _briefs_file() -> Path:
    return DIR / "briefs.json"


def briefs() -> list[dict]:
    try:
        return json.loads(_briefs_file().read_text())
    except Exception:                                                  # noqa: BLE001
        return []


def brief_due(now: datetime, kept: list[dict]) -> str | None:
    """"morning" or "evening" when that brief is due now and not yet made or tried today; None without a key."""
    import os
    if now.weekday() >= 5 or not os.environ.get("ANTHROPIC_API_KEY"):
        return None
    t, day = now.time(), now.date().isoformat()
    done = {(b["day"], b["kind"]) for b in kept} | {(b["day"], b["kind"]) for b in _TRIED}
    for kind, a, z in (("morning", MORNING, MORNING_LATE), ("evening", EVENING, EVENING_LATE)):
        if a <= t < z and (day, kind) not in done:
            return kind
    return None


_TRIED: list[dict] = []                               # briefs tried today and failed: not asked again (a cost cap)


def make_brief(kind: str, now: datetime) -> dict | None:
    """Claude's brief now, saved with the others. None without a key, with no headlines, or on a failed reply."""
    with _LOCK:
        _load_items()
        heads = pick(list(_ITEMS.values()), kind, now)
    _TRIED.append({"day": now.date().isoformat(), "kind": kind})
    if len(heads) < 5:
        log.info("news brief (%s): only %s headlines, none made", kind, len(heads))
        return None
    got, usd, u = _ask(kind, heads, now)
    if usd:
        from .rsi60_green_ai import charge
        charge(now.date(), usd, u)
    if not got:
        return None
    b = {"day": now.date().isoformat(), "kind": kind, "at": now.strftime("%H:%M"), "usd": usd,
         "headlines": len(heads), "since": _window(kind, now).isoformat(timespec="minutes"), **got}
    kept = [x for x in briefs() if (x["day"], x["kind"]) != (b["day"], kind)] + [b]
    DIR.mkdir(parents=True, exist_ok=True)
    tmp = _briefs_file().with_suffix(".tmp")
    tmp.write_text(json.dumps(kept[-BRIEFS_KEPT:]))
    tmp.replace(_briefs_file())
    return b


# ---------------------------------------------------------------- the page

def view(now: datetime | None = None) -> dict:
    """What the News page shows: every story held (newest first), the top TOP_N of the last TOP_H hours, the briefs
    (newest first), and when the feed was read."""
    import os
    now = now or datetime.now(IST)
    with _LOCK:
        _load_items()
        items = [{**it, "major": major(it)} for it in sorted(_ITEMS.values(), key=lambda it: it["at"], reverse=True)]
    recent = [it for it in items if datetime.fromisoformat(it["at"]) >= now - timedelta(hours=TOP_H)]
    top = [it["id"] for it in sorted(recent, key=lambda it: it["score"], reverse=True)[:TOP_N]]
    return {"ok": True, "at": now.strftime("%H:%M"), "day": now.date().isoformat(), "items": items, "top": top,
            "briefs": list(reversed(briefs())), "ai": bool(os.environ.get("ANTHROPIC_API_KEY")),
            "sites": sorted({src for it in items for src in it["sources"]}), "every_min": FEED_S // 60,
            "times": {"morning": MORNING.strftime("%H:%M"), "evening": EVENING.strftime("%H:%M")}}


def local_view() -> dict:
    """The local scanner server's answer: the feed read again when older than FEED_S."""
    if _time.time() - _LAST["at"] > FEED_S:
        refresh()
    return view()


def loop(sb, stop: threading.Event) -> None:
    """The publisher's news thread: the feed every FEED_S from FROM to TO, a brief when one is due, saved as KEY."""
    last = 0.0
    while not stop.wait(15.0):
        now = datetime.now(IST)
        kind = brief_due(now, briefs())
        if not kind and (_time.time() - last < FEED_S or not FROM <= now.time() <= TO):
            continue
        try:
            if _time.time() - last >= FEED_S or kind:
                refresh(now)
                last = _time.time()
            if kind:
                make_brief(kind, now)
            sb.put(KEY, view(now))
        except Exception as exc:                                       # noqa: BLE001
            log.info("news skipped: %s", str(exc)[:120])


def start(sb) -> threading.Thread:
    t = threading.Thread(target=loop, args=(sb, threading.Event()), daemon=True, name="news")
    t.start()
    return t


if __name__ == "__main__":                            # python -m aitrader.news [morning|evening]: read now, print
    import sys
    from .secrets import load_env
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    load_env()
    refresh()
    v = view()
    for it in v["items"][:40]:
        print(f"{it['at'][11:16]} {it['score']:>5} {len(it['sources'])} {','.join(it['topics'])[:30]:30} "
              f"{','.join(it['syms']):20} {it['title'][:90]}")
    if len(sys.argv) > 1:
        print(json.dumps(make_brief(sys.argv[1], datetime.now(IST)), indent=1))
