"""Mr. Green, the RSI 60 board's live helper (user, 21 Dec 2026: "a live helper called mr.green, who take the top 5
stocks and fetch the latest info about them and in real time help whether to hold or exit and other important
things"). Watch only: he reads the board, he never trades.

    PICKS   (user, 21 Dec 2026: "use rsi 55 and top 10 … target delta high to low") the board's 5-minute RSI > 55
            version (monthly, weekly, daily RSI > 60, 5-minute > 55): the 10 that pass with the widest gap from the
            entry to the target (Delta %, high to low), each taken at that version's entry on its SINCE candle. (Was
            the top 5 of the > 60 version by 5-minute RSI, the same day.) A stock he picked stays followed until its
            trade ends (the SL, the target or the close), even after it drops out of the top 10: that's when an exit
            call matters.
    ALERTS  (user, 21 Dec 2026) a Telegram (or Gmail) message when the top 5's members change: who came in (with the
            entry, SL, target and delta), who went out, the top 5 now. aitrader/notify.py; market hours only.
            Saved per session (runs/rsi60/green-YYYYMMDD.json), so a restart keeps them.
    CALL    one of HOLD, TIGHTEN (move the SL up), EXIT, BOOKED (target reached), OUT (SL hit), with the reason, from
            fixed rules on the board's own numbers (no model, no forecast):
              target / SL reached                 → BOOKED / OUT
              15:10 or later                      → EXIT (intraday: don't carry it)
              the setup broke (an RSI at or under its level), below entry → EXIT; in profit → TIGHTEN to the entry
              +1.5R or more                       → TIGHTEN, SL to +1R
              +1R or more                         → TIGHTEN, SL to the entry (breakeven)
              gave back from +1R or more to under +0.25R → TIGHTEN, SL to the entry
              within 0.3R of the SL               → HOLD, with a warning: no averaging down
              otherwise                           → HOLD
    NOTES   what else matters: R now and the best so far, the gap to the target, the 5-minute RSI stretched (≥ 80),
            the NIFTY's move since the entry, the ORB · RVOL ≥ 2 view of the stock, the rule's history (odds).
    NEWS    the latest headlines (Google News, India edition, the last 2 days; cached NEWS_TTL seconds), each marked
            "+" / "−" by keywords (results, block deals, SEBI, downgrades, orders, upgrades…) so a red flag is seen.
            Keyword marks, not a reading of the article; with ANTHROPIC_API_KEY set, Claude reads the news too
            (aitrader/rsi60_green_ai.py, under each card's "ai"), never changing the call.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time as _time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime
from email.utils import parsedate_to_datetime
from pathlib import Path

import pandas as pd

log = logging.getLogger("aitrader.rsi60.green")

TOP = 10
LEVEL5 = "55"            # which version of the board's rule he follows: the 5-minute RSI above 55 (the page's switch)
EXIT_AT = "15:10"
NEWS_TTL, NEWS_N, NEWS_TIMEOUT = 900.0, 4, 6.0     # 15 minutes, 4 headlines, 6 s a request
DIR = Path("runs/rsi60")

NEG = re.compile(r"\b(fall|falls|fell|slump|slumps|plunge|plunges|crash|crashes|tank|tanks|sink|sinks|drop|drops|"
                 r"downgrade[sd]?|cut[s]? (?:target|rating|estimate)|target cut|sell rating|underperform|"
                 r"block deal|bulk deal|stake sale|offloads?|ofs|promoter (?:sells|sale|pledge)|pledge[sd]?|"
                 r"sebi|penalty|fine[sd]?|raid|probe|fraud|default|insolvency|resign[s]?|resignation|"
                 r"loss widens|profit falls|net loss|misses|weak|ban|recall|fire|strike|lower circuit|52-week low)\b", re.I)
POS = re.compile(r"\b(rise|rises|rose|jump|jumps|surge|surges|soar|soars|rally|rallies|gain|gains|"
                 r"upgrade[sd]?|target (?:raised|hike)|raises target|buy rating|outperform|"
                 r"order win|wins? (?:order|contract)|bags?|secures?|order worth|"
                 r"profit (?:rises|jumps|up)|beats|record high|all-time high|52-week high|upper circuit|"
                 r"buyback|bonus|stock split|dividend)\b", re.I)

_NEWS: dict[str, tuple[float, list]] = {}
_NEWS_LOCK = threading.Lock()


# ---------------------------------------------------------------- news

def _short(name: str) -> str:
    """The company's name as the news writes it: "ABB India Ltd." → "ABB India"."""
    s = re.sub(r"\b(Ltd|Limited|Ltd\.|Corporation of India|Co)\.?$", "", name.strip(), flags=re.I).strip(" .,&")
    return s or name


def _tone(title: str) -> str:
    neg, pos = bool(NEG.search(title)), bool(POS.search(title))
    return "-" if neg and not pos else "+" if pos and not neg else ""


def _about(title: str, sym: str, name: str) -> bool:
    """The headline names the company: its symbol, its name, or the name's first word (the first two when that one
    is short, "360 ONE")."""
    t = title.lower()
    words = _short(name).lower().split()
    keys = {sym.lower(), " ".join(words)}
    if words:
        keys.add(words[0] if len(words[0]) >= 4 or len(words) == 1 else " ".join(words[:2]))
    return any(re.search(rf"(?<![a-z0-9]){re.escape(k)}(?![a-z0-9])", t) for k in keys if k)


def _fetch_news(sym: str, name: str) -> list[dict]:
    q = f'"{_short(name)}" when:2d'
    url = "https://news.google.com/rss/search?" + urllib.parse.urlencode({"q": q, "hl": "en-IN", "gl": "IN",
                                                                          "ceid": "IN:en"})
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (aitrader)"})
    raw = urllib.request.urlopen(req, timeout=NEWS_TIMEOUT).read()
    items = []
    for it in ET.fromstring(raw).iter("item"):
        title = (it.findtext("title") or "").strip()
        src = (it.findtext("source") or "").strip()
        if src and title.endswith(f" - {src}"):                       # Google appends " - <source>"
            title = title[: -len(src) - 3].strip()
        try:
            at = parsedate_to_datetime(it.findtext("pubDate") or "")
        except (TypeError, ValueError):
            at = None
        if not _about(title, sym, name):                               # a page that only mentions it in passing
            continue
        items.append({"title": title, "source": src, "url": it.findtext("link") or "",
                      "at": at.isoformat() if at else None, "tone": _tone(title)})
    items.sort(key=lambda x: x["at"] or "", reverse=True)
    seen, out = set(), []
    for x in items:                                                    # the same story from several sites: once
        k = re.sub(r"[^a-z0-9]", "", x["title"].lower())[:60]
        if k not in seen:
            seen.add(k)
            out.append(x)
    return out[:NEWS_N]


def news(sym: str, name: str) -> list[dict]:
    """The stock's latest headlines, from memory when fetched in the last NEWS_TTL seconds. [] when Google is down."""
    now = _time.time()
    with _NEWS_LOCK:
        hit = _NEWS.get(sym)
        if hit and now - hit[0] < NEWS_TTL:
            return hit[1]
    try:
        got = _fetch_news(sym, name)
    except Exception as exc:                                           # noqa: BLE001
        log.info("green: no news for %s (%s)", sym, exc)
        got = hit[1] if hit else []
    with _NEWS_LOCK:
        _NEWS[sym] = (now, got)
        for k in [k for k, (t, _) in _NEWS.items() if now - t > 4 * NEWS_TTL]:
            del _NEWS[k]
    return got


def _all_news(stocks: list[tuple[str, str]]) -> dict[str, list]:
    from concurrent.futures import ThreadPoolExecutor
    if not stocks:
        return {}
    with ThreadPoolExecutor(min(5, len(stocks))) as ex:
        return dict(zip([s for s, _ in stocks], ex.map(lambda x: news(*x), stocks)))


# ---------------------------------------------------------------- the market

def nifty(now: datetime, session: date) -> pd.Series | None:
    """The NIFTY 50's finished 5-minute closes on ``session`` (Yahoo), or None."""
    try:
        import yfinance as yf
        raw = yf.download("^NSEI", period="5d", interval="5m", progress=False, auto_adjust=False)
        if raw is None or raw.empty:
            return None
        c = raw["Close"]
        c = c.iloc[:, 0] if isinstance(c, pd.DataFrame) else c
        if c.index.tz is not None:
            c = c.tz_convert("Asia/Kolkata").tz_localize(None)
        c = c[(c.index.normalize() == pd.Timestamp(session)) & (c.index + pd.Timedelta(minutes=5) <= pd.Timestamp(now))]
        return c.dropna().astype(float) if len(c) else None
    except Exception:                                                  # noqa: BLE001
        log.info("green: no NIFTY candles", exc_info=True)
        return None


# ---------------------------------------------------------------- the call

def track(d: pd.DataFrame, since: str, session: date) -> dict | None:
    """The trade taken on the ``since`` candle of ``session`` (finished 5-minute candles ``d``): the board's levels and
    what happened (rsi60.levels), plus the best R reached so far and when."""
    from .rsi60 import levels
    day = d.index.normalize() == pd.Timestamp(session)
    if not day.any():
        return None
    start = int(day.argmax())
    t = d.index.strftime("%H:%M")
    hits = [k for k in range(start, len(d)) if day[k] and t[k] == since]
    if not hits:
        return None
    i = hits[0]
    lv = levels(d, i, start)
    if lv is None:
        return None
    risk = lv["entry"] - lv["sl"]
    after = d.iloc[i + 1:]
    if lv["hit"]:                                                      # the best before the trade ended
        after = after[after.index.strftime("%H:%M") <= lv["hit_at"]]
    if len(after):
        k = int(after["high"].to_numpy().argmax())
        lv["best_r"] = round((float(after["high"].iloc[k]) - lv["entry"]) / risk, 2)
        lv["best_at"] = after.index[k].strftime("%H:%M")
    else:
        lv["best_r"], lv["best_at"] = 0.0, None
    lv["since"] = since
    lv["now"] = round(float(d["close"].iloc[-1]), 2)
    return lv


def call(lv: dict, row: dict | None, t: str) -> tuple[str, str, float | None]:
    """(verdict, why, the SL to use now) for a followed trade ``lv`` at ``t`` (HH:MM); ``row`` is the stock's line on
    the board now (its RSI and whether it still passes), None if it's gone from the board."""
    e, sl, r = lv["entry"], lv["sl"], lv["r_now"]
    risk = e - sl
    if lv["hit"] == "target":
        return "BOOKED", f"Target {lv['target']:,.2f} reached at {lv['hit_at']}: +2R booked, done for the day.", None
    if lv["hit"] == "sl":
        return "OUT", f"SL {sl:,.2f} hit at {lv['hit_at']}: −1R, out. No re-entry on the same signal.", None
    if t >= EXIT_AT:
        return "EXIT", f"{t}: square off now ({r:+.2f}R). Intraday rule: don't carry it past the close.", None
    broke = row is not None and not row.get("all")
    if row is None or broke:
        what = ", ".join(row.get("miss") or []) if row else "its candles"
        why = f"The setup broke ({what} no longer above its level)"
        if r < 0:
            return "EXIT", f"{why} and it's {r:+.2f}R, below the entry: the reason to hold is gone.", None
        return "TIGHTEN", f"{why}, still {r:+.2f}R: move the SL to the entry {e:,.2f}, or book it.", e
    if r >= 1.5:
        trail = round(e + risk, 2)
        return "TIGHTEN", f"{r:+.2f}R: trail the SL to +1R ({trail:,.2f}) and let it run to the target.", trail
    if r >= 1:
        return "TIGHTEN", f"{r:+.2f}R: move the SL to the entry {e:,.2f}; a winner shouldn't turn into a loser.", e
    if lv.get("best_r", 0) >= 1 and r < 0.25:
        return "TIGHTEN", (f"It was +{lv['best_r']:.2f}R at {lv['best_at']} and gave it back ({r:+.2f}R): SL to the "
                           f"entry {e:,.2f}."), e
    if r <= -0.7:
        return "HOLD", f"{r:+.2f}R, close to the SL {sl:,.2f}: let the SL decide, no averaging down.", sl
    return "HOLD", f"The RSI still pass (monthly, weekly, daily > 60, 5-min > 55), {r:+.2f}R. SL {sl:,.2f}, target {lv['target']:,.2f}.", sl


def notes(lv: dict, row: dict | None, mkt: dict | None) -> list[str]:
    out = []
    risk = lv["entry"] - lv["sl"]
    if not lv["hit"]:
        to_go = lv["target"] - lv["now"]
        out.append(f"Target {to_go:,.2f} away ({100 * to_go / lv['now']:.2f}%, {to_go / risk:.2f}R to go); "
                   f"SL {lv['now'] - lv['sl']:,.2f} below the price.")
    if lv.get("best_at") and lv.get("best_r", 0) > 0.3:
        out.append(f"Best so far +{lv['best_r']:.2f}R at {lv['best_at']}.")
    if row:
        if row.get("rsi_5", 0) >= 80:
            out.append(f"5-minute RSI {row['rsi_5']:.0f}: stretched. Fine to hold, not a place to buy more.")
        if row.get("rsi_d", 0) >= 80:
            out.append(f"Daily RSI {row['rsi_d']:.0f}: a big day already; moves this far often stall into the close.")
        o = row.get("orb2") or {}
        if o.get("state") == "in":
            out.append(f"The ORB · RVOL ≥ 2 rules are long too (bought {o.get('in_at')}, {o.get('r', 0):+.2f}R there).")
        elif o.get("state") == "stopped":
            out.append(f"The ORB · RVOL ≥ 2 buy on this stock was stopped at {o.get('out_at')}: a warning on follow-through.")
    if mkt:
        out.append(mkt["line"])
    if row and row.get("p_target") is not None:
        pt, ps = row["p_target"], row.get("p_sl") or 0
        out.append(f"History of this rule ({row.get('p_basis')}): target first {100 * pt:.0f}%, SL first {100 * ps:.0f}%"
                   + (". The SL is the likelier end: size small." if ps > pt else "."))
    return out


def _market(nf: pd.Series | None, since: str) -> dict | None:
    """The NIFTY's move from the entry candle to now, as a line."""
    if nf is None or nf.empty:
        return None
    t = nf.index.strftime("%H:%M")
    at = nf[t >= since]
    if at.empty:
        return None
    ch = 100 * (float(nf.iloc[-1]) / float(at.iloc[0]) - 1)
    day = 100 * (float(nf.iloc[-1]) / float(nf.iloc[0]) - 1)
    if ch <= -0.3:
        line = f"NIFTY {ch:+.2f}% since the entry: the market is turning down; tighten sooner."
    elif ch >= 0.3:
        line = f"NIFTY {ch:+.2f}% since the entry: the market is helping."
    else:
        line = f"NIFTY {ch:+.2f}% since the entry ({day:+.2f}% today): flat behind it."
    return {"ch": round(ch, 2), "line": line}


# ---------------------------------------------------------------- the state

def _state_file(session: date) -> Path:
    return DIR / f"green-{session:%Y%m%d}.json"


def _load(session: date) -> dict:
    try:
        return json.loads(_state_file(session).read_text())
    except Exception:                                                  # noqa: BLE001
        return {"follow": {}}


def _save(session: date, st: dict) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    f = _state_file(session)
    tmp = f.with_suffix(".tmp")
    tmp.write_text(json.dumps(st))
    tmp.replace(f)
    for old in sorted(DIR.glob("green-*.json"))[:-3]:
        old.unlink(missing_ok=True)


ALERT_TOP = 5
ALERT_FROM, ALERT_TO = "09:15", "15:30"


def _line(x: dict) -> str:
    sl = f" · SL {x['sl']:,.2f}" if x.get("sl") is not None else ""
    return (f"{x['sym']}: entry {x['entry']:,.2f}{sl} · target {x['target']:,.2f} "
            f"(+{delta_pct(x):.2f}%) since {x.get('since')}")


def top5_message(old: list[str], top: list[dict], t: str) -> tuple[str, str] | None:
    """(subject, text) when the top 5's members differ from ``old`` (a stock in or out; a new order alone is no
    change), else None."""
    now5 = top[:ALERT_TOP]
    new = [x for x in now5 if x["sym"] not in old]
    gone = [s for s in old if s not in {x["sym"] for x in now5}]
    if not new and not gone:
        return None
    first = not old
    lines = []
    if new:
        lines += ["New in the top 5:" if not first else "Today's first top 5:"] + [f"+ {_line(x)}" for x in new]
    if gone:
        lines += ["Out of the top 5:"] + [f"− {s}" for s in gone]
    lines += ["", "Top 5 now (target delta, high to low): " + (", ".join(x["sym"] for x in now5) or "none"),
              "Watch only: the board's rule (RSI 55), not a forecast."]
    head = (f"Mr. Green {t}: " + ("first top 5" if first else
                                   ", ".join([f"+{x['sym']}" for x in new] + [f"−{s}" for s in gone])))
    return head, "\n".join(lines)


def top5_changed(st: dict, top: list[dict], session: date, now: datetime) -> None:
    """A message to the owner's phone (aitrader/notify.py) when the top 5 changes, in market hours on the session's own
    day only (never on an after-hours or weekend rebuild); the last top 5 sent is kept in the day's state."""
    t = now.strftime("%H:%M")
    if now.date() != session or not ALERT_FROM <= t <= ALERT_TO:
        return
    old = st.get("top5") or []
    msg = top5_message(old, top, t)
    st["top5"] = [x["sym"] for x in top[:ALERT_TOP]]
    if msg is None:
        return
    from .notify import channel, send
    if channel():
        import threading
        threading.Thread(target=send, args=msg, daemon=True, name="notify").start()


def at_level(x: dict) -> dict:
    """A board row read at LEVEL5: its "r5_55" fields (passing, SINCE, levels, odds) over the > 60 ones."""
    return {**x, **x["r5_55"]} if LEVEL5 == "55" and x.get("r5_55") else x


def delta_pct(x: dict) -> float:
    """The gap from the entry to the target, in % of the entry (the page's "Delta %")."""
    return 100 * (x["target"] - x["entry"]) / x["entry"]


def advise(rows: list[dict], frames: dict[str, pd.DataFrame], session: date, now: datetime,
           fetch_news: bool = True) -> dict:
    """Mr. Green's cards for the board ``rows`` (the board's order), from each stock's finished 5-minute candles
    ``frames`` (cleaned, up to ``now``)."""
    from .rsi60 import _clean, M5
    st = _load(session)
    follow: dict = st.setdefault("follow", {})
    t_now = None
    # the 5-minute RSI > 55 version of each row (user, 21 Dec 2026: "use rsi 55 and top 10 … target delta high to
    # low"): passing now, its own SINCE, entry and target; the 10 with the widest gap from the entry to the target (in %)
    rows = [at_level(x) for x in rows]
    passing = [x for x in rows if x.get("all") and x.get("since") and x.get("entry") and x.get("target")]
    top = sorted(passing, key=lambda x: -delta_pct(x))[:TOP]
    by = {x["sym"]: x for x in rows}

    def candles(sym):
        df = frames.get(sym)
        if df is None or df.empty:
            return None
        d = _clean(df)
        return d[d.index + M5 <= pd.Timestamp(now)]

    for rank, x in enumerate(top, 1):                                 # new picks; a finished trade on the same stock
        f = follow.get(x["sym"])                                       # is replaced by its new signal
        if f is None or (f.get("done") and f["since"] != x["since"]):
            follow[x["sym"]] = {"since": x["since"], "picked": x.get("time"), "rank": rank, "name": x.get("name", x["sym"])}
    nf = nifty(now, session) if follow else None
    cards = []
    for sym, f in follow.items():
        d = candles(sym)
        lv = track(d, f["since"], session) if d is not None and len(d) else None
        if lv is None:
            continue
        t_now = d.index[-1].strftime("%H:%M")
        row = by.get(sym)
        verdict, why, sl_now = call(lv, row, t_now)
        f["done"] = verdict in ("BOOKED", "OUT") or (verdict == "EXIT" and t_now >= EXIT_AT)
        mkt = _market(nf, f["since"])
        cards.append({"sym": sym, "name": f.get("name", sym), "in_top": any(x["sym"] == sym for x in top),
                      "picked": f.get("picked"), "verdict": verdict, "why": why, "sl_now": sl_now,
                      "notes": notes(lv, row, mkt), "market": mkt["ch"] if mkt else None,
                      "rsi": {k: row.get(f"rsi_{k}") for k in ("m", "w", "d", "5")} if row else None,
                      **{k: lv[k] for k in ("since", "entry", "sl", "target", "risk_pct", "hit", "hit_at", "r_now",
                                            "best_r", "best_at", "now")}})
    top5_changed(st, top, session, now)
    _save(session, st)
    order = {"EXIT": 0, "TIGHTEN": 1, "HOLD": 2, "BOOKED": 3, "OUT": 4}
    cards.sort(key=lambda c: (order[c["verdict"]], not c["in_top"]))
    live = [c for c in cards if not follow[c["sym"]].get("done")]     # finished trades need no news
    for c in cards:
        c["news"], c["red_flag"] = [], None
    if fetch_news:
        got = _all_news([(c["sym"], c["name"]) for c in live[:2 * TOP]])
        for c in live:
            c["news"] = got.get(c["sym"], [])
            c["red_flag"] = next((n["title"] for n in c["news"] if n["tone"] == "-"), None)
    try:                                                               # Claude's reading of the news (with a key)
        from .rsi60_green_ai import attach
        ai = attach(live, session, t_now)
    except Exception as exc:                                           # noqa: BLE001
        log.warning("green: the news desk failed", exc_info=True)
        ai = {"on": False, "error": f"{type(exc).__name__}: {exc}"}
    booked = sum(c["verdict"] == "BOOKED" for c in cards)
    out_n = sum(c["verdict"] == "OUT" for c in cards)
    open_r = [c["r_now"] for c in cards if c["verdict"] not in ("BOOKED", "OUT")]
    day_r = 2 * booked - out_n + sum(open_r)
    return {"at": t_now, "cards": cards, "ai": ai, "followed": len(follow), "booked": booked, "out": out_n, "open": len(open_r),
            "day_r": round(day_r, 2), "summary": _summary(cards, day_r, t_now)}


def _summary(cards: list[dict], day_r: float, t: str | None) -> str:
    if not cards:
        return ("Nothing to follow yet: no stock passes (monthly, weekly, daily RSI > 60, 5-min > 55). I pick the top 10 "
                "by target delta when they do.")
    ex = [c["sym"] for c in cards if c["verdict"] == "EXIT"]
    ti = [c["sym"] for c in cards if c["verdict"] == "TIGHTEN"]
    fl = [c["sym"] for c in cards if c["verdict"] in ("HOLD", "TIGHTEN") and (
        c.get("red_flag") or (c.get("ai") and not c["ai"]["stale"] and (c["ai"]["impact"] == "negative"
                                                                      or c["ai"]["event_soon"])))]
    parts = []
    if ex:
        parts.append(f"Exit {', '.join(ex)}.")
    if ti:
        parts.append(f"Move the SL up on {', '.join(ti)}.")
    if fl:
        parts.append(f"Read the news on {', '.join(fl)} before holding.")
    if not parts:
        parts.append("Nothing to do: hold, the SLs are in place.")
    parts.append(f"The day so far {day_r:+.2f}R on my picks (before charges).")
    return " ".join(parts)
