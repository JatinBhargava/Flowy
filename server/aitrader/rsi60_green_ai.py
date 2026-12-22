"""Mr. Green's news desk (user, 21 Dec 2026: "yes" to Claude reading each stock's news): Claude reads the latest about
each stock Mr. Green follows (its headlines only, no web search) and says in one or two sentences
what the news is and whether it matters today. It never makes the hold / exit call: that stays the fixed rules'.

    WHEN    only with ANTHROPIC_API_KEY in .env (the SDK is imported only then: ~100 MB on the 1 GB droplet). Once per
            stock, and again only when a headline it hasn't read appears: not when the call changes or a headline drops
            off, and never for a stock with no headlines. At most AI_MAX_CALLS and AI_MAX_USD a day
            (runs/rsi60/green-ai-YYYYMMDD.json, which also keeps the readings through a restart).
    HOW     in the background (AI_WORKERS threads): the board never waits; a reading shows from the next 5-minute
            update. Claude Haiku 5.5 at low effort.
    COST    each reading's tokens are counted and priced (PRICE), and the day's total is shown on the page. Until
            22 Dec 2026 each reading had a web search and cost $0.012 ($0.94 that day, 80 readings gone by 10:41: the
            searches $0.74, the pages they brought in most of the rest); the user asked for less, so the search went.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

log = logging.getLogger("aitrader.rsi60.green.ai")

AI_MODEL = "claude-haiku-5-5"
AI_EFFORT = "low"
# Claude Haiku 5.5's list price in $ per million tokens (a prompt over 100K tokens: the "long" card), $ per search
PRICE = {"in": 0.10, "out": 0.50, "long_in": 0.50, "long_out": 2.50, "search": 0.01}
AI_MAX_CALLS = 80          # 40 until 21 Dec 2026, when Mr. Green went from 5 stocks to 10
AI_MAX_USD = 0.05          # and no new reading once the day has cost this much (user, 22 Dec 2026: "costing me too much")
AI_WORKERS = 2
AI_TIMEOUT = 120.0
DIR = Path("runs/rsi60")
IMPACTS = ("negative", "positive", "mixed", "none")

SYSTEM = """You are the news desk for Mr. Green, a helper on an Indian stock-market watch page. A fixed rule has \
picked an NSE stock for an intraday long trade; you are given the stock and the latest Google News headlines about the \
company. You see only the headlines, not the articles.

Say what the news is and whether it matters for holding the stock for the rest of today's session: results or a board \
meeting today or tomorrow, a block or bulk deal, a promoter sale, a regulator action, a large order, a broker upgrade \
or downgrade, sector news. Old, generic or price-recap stories ("shares rise 3%", "stocks to watch") and headlines \
about another company are not news: say there is no material news. Use only what the headlines say: add no facts, \
figures or dates of your own. Do not tell the reader to buy, sell, hold or exit: the rule makes that call.

Reply with one JSON object and nothing else:
{"read": "one or two short plain-English sentences", "impact": "negative" | "positive" | "mixed" | "none", \
"event_soon": true or false (a scheduled event in the next two sessions that can move the price sharply), \
"risk": "a few words naming the main risk from the news, or an empty string"}"""

_LOCK = threading.RLock()
_POOL: ThreadPoolExecutor | None = None
_CLIENT = None
_STATE: dict = {}             # {"day": iso, "calls": n, "done": {sym: reading}, "tried": {sym: titles}, "pending": set()}


def enabled() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY"))


def _file(day: date) -> Path:
    return DIR / f"green-ai-{day:%Y%m%d}.json"


def _state(day: date) -> dict:
    """Today's readings and call count, loaded from the file once a day (so a restart reuses what was paid for)."""
    if _STATE.get("day") != day.isoformat():
        try:
            saved = json.loads(_file(day).read_text())
        except Exception:                                              # noqa: BLE001
            saved = {}
        _STATE.clear()
        _STATE.update(day=day.isoformat(), calls=int(saved.get("calls", 0)), done=saved.get("done", {}), pending=set(),
                      tried={k: v.get("titles") or [] for k, v in saved.get("done", {}).items()},
                      usd=float(saved.get("usd", 0.0)), tokens=saved.get("tokens", {}))
    return _STATE


def _save(day: date) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    f = _file(day)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps({"calls": _STATE["calls"], "done": _STATE["done"], "usd": _STATE.get("usd", 0.0),
                               "tokens": _STATE.get("tokens", {})}))
    tmp.replace(f)
    for old in sorted(DIR.glob("green-ai-*.json"))[:-3]:
        old.unlink(missing_ok=True)


def room(day: date) -> bool:
    """Whether the day's money (AI_MAX_USD, shared with the ORB page's picks: orb_claude.py) is not used up yet."""
    with _LOCK:
        return _state(day).get("usd", 0.0) < AI_MAX_USD


def charge(day: date, usd: float, u: dict) -> None:
    """Another Claude call's cost, added to the day's total."""
    with _LOCK:
        st = _state(day)
        st["usd"] = round(st.get("usd", 0.0) + usd, 5)
        for f in ("in", "out", "searches"):
            st["tokens"][f] = st["tokens"].get(f, 0) + u.get(f, 0)
        _save(day)


def titles(card: dict) -> list[str]:
    return sorted({n["title"] for n in card.get("news") or []})


def _new(card: dict, read: list[str] | None) -> bool:
    """Whether the card has a headline that isn't among those already ``read``."""
    return bool(set(titles(card)) - set(read or []))


def parse(text: str) -> dict | None:
    """The reading from Claude's reply: the last JSON object in it, checked field by field. None if it isn't one."""
    dec, found = json.JSONDecoder(), None
    for m in re.finditer(r"\{", text):                                # every object in the text; the last one wins
        try:
            d, _ = dec.raw_decode(text, m.start())
        except ValueError:
            continue
        if isinstance(d, dict) and "read" in d:
            found = d
    if found is None or not isinstance(found.get("read"), str) or not found["read"].strip():
        return None
    impact = found.get("impact") if found.get("impact") in IMPACTS else "none"
    return {"read": found["read"].strip()[:600], "impact": impact, "event_soon": found.get("event_soon") is True,
            "risk": str(found.get("risk") or "").strip()[:120]}


def _prompt(card: dict) -> str:
    heads = "\n".join(f"- {n['title']} ({n['source']}, {n.get('at') or 'time unknown'})" for n in card.get("news") or [])
    return f"Stock: {card['sym']} ({card['name']}), NSE.\nHeadlines from the last two days:\n{heads}"


def cost(usage) -> tuple[float, dict]:
    """$ for one reply from its usage (cache reads at 0.1×, cache writes at 1.25× the input rate), and the counts."""
    u = {"in": int(getattr(usage, "input_tokens", 0) or 0), "out": int(getattr(usage, "output_tokens", 0) or 0),
         "cache_read": int(getattr(usage, "cache_read_input_tokens", 0) or 0),
         "cache_write": int(getattr(usage, "cache_creation_input_tokens", 0) or 0),
         "searches": int(getattr(getattr(usage, "server_tool_use", None), "web_search_requests", 0) or 0)}
    prompt = u["in"] + u["cache_read"] + u["cache_write"]
    rin, rout = (PRICE["long_in"], PRICE["long_out"]) if prompt > 100_000 else (PRICE["in"], PRICE["out"])
    usd = (u["in"] * rin + u["cache_read"] * rin * 0.1 + u["cache_write"] * rin * 1.25 + u["out"] * rout) / 1e6 \
        + u["searches"] * PRICE["search"]
    return round(usd, 5), u


def _ask(card: dict) -> tuple[dict | None, float, dict]:
    """One reading from Claude (None: no reply, a refusal, or no JSON in it), what it cost in $, and its counts."""
    global _CLIENT
    import anthropic
    if _CLIENT is None:
        _CLIENT = anthropic.Anthropic(timeout=AI_TIMEOUT, max_retries=1)
    try:
        r = _CLIENT.messages.create(
            model=AI_MODEL,
            max_tokens=4000,
            system=SYSTEM,
            output_config={"effort": AI_EFFORT},
            messages=[{"role": "user", "content": _prompt(card)}],
        )
    except anthropic.AuthenticationError:
        log.error("green ai: ANTHROPIC_API_KEY was refused")
        return None, 0.0, {}
    except anthropic.RateLimitError:
        log.warning("green ai: rate limited, %s skipped this time", card["sym"])
        return None, 0.0, {}
    except anthropic.APIStatusError as exc:
        log.warning("green ai: %s: API error %s (%s)", card["sym"], exc.status_code, getattr(exc, "message", exc))
        return None, 0.0, {}
    except anthropic.APIConnectionError as exc:
        log.warning("green ai: %s: no connection (%s)", card["sym"], exc)
        return None, 0.0, {}
    usd, u = cost(r.usage)
    log.info("green ai: %s read for $%.4f (%d in, %d out)", card["sym"], usd, u["in"], u["out"])
    if r.stop_reason == "refusal":
        log.info("green ai: %s declined", card["sym"])
        return None, usd, u
    text = "".join(b.text for b in r.content if b.type == "text")
    got = parse(text)
    if got is None:
        log.info("green ai: %s: no JSON in the reply (%s)", card["sym"], r.stop_reason)
    return got, usd, u


def _run(card: dict, day: date) -> None:
    try:
        got, usd, u = _ask(card)
    except Exception:                                                  # noqa: BLE001
        log.warning("green ai: %s failed", card["sym"], exc_info=True)
        got, usd, u = None, 0.0, {}
    with _LOCK:
        st = _state(day)
        st["pending"].discard(card["sym"])
        st["usd"] = round(st.get("usd", 0.0) + usd, 5)
        for f in ("in", "out", "searches"):
            st["tokens"][f] = st["tokens"].get(f, 0) + u.get(f, 0)
        read = sorted(set(titles(card)) | set(st["tried"].get(card["sym"], [])))
        if got or usd:                                                 # paid for: not asked again for the same headlines,
            st["tried"][card["sym"]] = read                            # even without a usable reading
        if got:
            st["done"][card["sym"]] = {**got, "titles": read, "at": card.get("at_time")}
        _save(day)


def attach(cards: list[dict], day: date, at: str | None) -> dict:
    """Put each live card's latest reading on it ("ai", with "stale" when a new headline came since), and
    ask Claude in the background for the cards with a headline it hasn't read. Returns the day's usage."""
    global _POOL
    if not enabled():
        return {"on": False}
    with _LOCK:
        st = _state(day)
        for c in cards:
            have = st["done"].get(c["sym"])
            if have:
                c["ai"] = {x: have[x] for x in ("read", "impact", "event_soon", "risk", "at")} | {"stale": _new(c, have.get("titles"))}
            if not _new(c, st["tried"].get(c["sym"])) or c["sym"] in st["pending"] \
                    or st["calls"] >= AI_MAX_CALLS or st["usd"] >= AI_MAX_USD:
                continue
            if _POOL is None:
                _POOL = ThreadPoolExecutor(AI_WORKERS, thread_name_prefix="green-ai")
            st["pending"].add(c["sym"])
            st["calls"] += 1
            _POOL.submit(_run, {**c, "at_time": at}, day)
        return {"on": True, "calls": st["calls"], "max": AI_MAX_CALLS, "pending": sorted(st["pending"]),
                "usd": round(st.get("usd", 0.0), 4), "model": AI_MODEL}
