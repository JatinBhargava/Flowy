"""Dr. Kungfu Panda: the trading agent that trades by rules and learns from every trade (user, 24 Dec 2026: "create real
thing give agent name dr.kungfupanda, only visible to me ... should show all the levels it is going with traces, two
mode paper and live, once paper start making money will turn on live, use groww capital in shadow not place order").

Runs in the order service (owner only), once a day after the close, and on start for any day not booked yet:

    signals   orb5, orb945: breakouts of the 09:15-09:30 range and of the 09:30-09:45 candle (breakouts.py, from the day's scan)
              rsi60: the RSI 60 board's signals of the day (Supabase /api/rsi60/live, "today"), taken only with more
              than LEAST ₹ from the entry to the target
    stages    each signal goes through the 9 stages of README.md and leaves a trace: one line a stage, passed or not
    paper     a ₹2,00,000 purse for each strategy, 1 % of its own at risk a trade
    live      SHADOW ONLY: the same trades sized on the owner's real Groww cash (order_service.wallet), with the orders
              it would have sent written down. Nothing here can place an order: no broker call is imported.
    promote   live switches on by itself once paper is making money (PROMOTE); it switches off again if live loses
              DEMOTE_R over its last 20 days, or when the owner turns it off ("off" stays off until "auto" again)
    learn     the coach after every signal, the weekly proposals and the exam (learning.py)

Saved in runs/agent/panda.json (the book, the traces, the journal) and runs/agent/state.json (scores, rules).
"""
from __future__ import annotations

import json
import logging
import os
import urllib.request
from datetime import date, datetime, time
from pathlib import Path

from . import breakouts
from . import learning as L
from .traits import NAMES, SOURCES, traits

log = logging.getLogger("aitrader.agent.panda")

NAME = "Dr. Kungfu Panda"
DIR = Path("runs/agent")
BOOK, STATE = DIR / "panda.json", DIR / "state.json"
CAPITAL, RISK = 200_000.0, 0.01          # the paper purse and the share of it at risk a trade
COST_R = 0.05                            # costs in R for a signal without its own charges (RSI 60: the board has none)
PROMOTE = {"trades": 30, "days": 20}     # live on once paper has 30 trades, is up overall and over its last 20 days
DEMOTE_R = -3.0                          # live off again if its last 20 days lose this much
BOOK_AT = time(16, 20)                   # the day is booked after this (the ORB book settles after the close)
KEEP_DAYS = 120                          # days of traces kept
STAGES = ["Scout", "Analyst", "News", "Risk guard", "Trade", "Manager", "Journal", "Coach", "Exam"]


def _fresh() -> dict:
    return {"name": NAME, "started": None, "booked": [],
            "paper": {"capital": CAPITAL, "equity": CAPITAL, "trades": 0, "wins": 0, "r": 0.0, "net": 0.0},
            "live": {"mode": "auto", "on": False, "since": None, "cash": None, "trades": 0, "r": 0.0, "net": 0.0},
            "days": [], "journal": [], "history": []}


def start_day(now: datetime) -> str:
    """The first day a new agent trades (user, 24 Dec 2026: "don't use old paper trades data, when new day open from there
    will start"): today if it starts before the open, else the next day. Nothing before it is booked or decided."""
    from datetime import timedelta
    d = now.date() if now.time() < time(9, 15) else now.date() + timedelta(days=1)
    return d.isoformat()


def load_book(path: Path = BOOK) -> dict:
    return own_purses({**_fresh(), **(json.loads(path.read_text()) if path.exists() else {})})


def own_purses(b: dict) -> dict:
    """Each strategy on its own ₹2,00,000 (user, 2 Jan 2027: "give each strategy its own 2 lakh"): {source: what it has now}. One that has none
    yet begins with what its trades made so far. "paper" is all of them together. The index agent's books have their own."""
    mine = b.setdefault("purses", {}) if b["name"] == NAME else None
    if mine is None or set(mine) >= set(SOURCES):
        return b
    made = results(b)
    for k in SOURCES:
        mine.setdefault(k, round(CAPITAL + made[k]["net"], 2))
    b["paper"].update(capital=CAPITAL * len(mine), equity=round(sum(mine.values()), 2))
    return b


def purse(b: dict, source: str) -> float:
    """What a strategy has to trade with."""
    return b.get("purses", {}).get(source, b["paper"]["equity"])


def save_book(b: dict, path: Path = BOOK) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(b, indent=1, default=str))
    tmp.replace(path)


# ---- the day's signals --------------------------------------------------------------------------------------------

def _board(key: str) -> dict | None:
    """A saved board from Supabase (the service key: this runs on the droplet)."""
    url, k = os.environ.get("SUPABASE_URL", "").rstrip("/"), os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not url or not k:
        return None
    req = urllib.request.Request(f"{url}/rest/v1/snapshots?select=data&key=eq.{key}", headers={"apikey": k, "Authorization": f"Bearer {k}"})
    rows = json.load(urllib.request.urlopen(req, timeout=30))
    return rows[0]["data"] if rows else None


def nifty_moves(index_board: dict | None, day: str, name: str = "NIFTY 50") -> dict[str, float]:
    """NIFTY 50's (or the index ``name``'s) move since the open, in %, at the end of each 5-minute candle of ``day`` ("HH:MM" of the candle's end)."""
    if not index_board:
        return {}
    row = next((r for r in index_board.get("rows", []) if r.get("name") == name), None)
    ch = ((row or {}).get("tf", {}).get("5") or {}).get("chart") or {}
    d = datetime.strptime(day, "%Y-%m-%d")
    tag = f"{d.day:02d} {d.strftime('%b')}"
    idx = [i for i, t in enumerate(ch.get("t", [])) if t.startswith(tag)]
    if not idx:
        return {}
    o = ch["o"][idx[0]]
    out = {}
    for i in idx:
        hh, mm = (int(x) for x in ch["t"][i][-5:].split(":"))
        end = hh * 60 + mm + 5
        out[f"{end // 60:02d}:{end % 60:02d}"] = round(100 * (ch["c"][i] / o - 1), 3)
    return out


def _at(moves: dict[str, float], at: str) -> float:
    """NIFTY's move at ``at``: the last finished candle at or before it (0 when unknown)."""
    best = 0.0
    for t in sorted(moves):
        if t <= at:
            best = moves[t]
    return best


def rsi_signals(board: dict | None, day: str, moves: dict[str, float]) -> list[dict]:
    """The RSI 60 board's signals of ``day`` (buys): target 2 x the risk, so the risk is half the way to the target."""
    if not board or board.get("session") != day:
        return []
    out = []
    for row in board.get("rows", []):
        for at, entry, hit, hit_at, end, target, *_ in row.get("today") or []:
            if not target or target <= entry:
                continue
            risk = (target - entry) / 2
            r = 2.0 if hit == "target" else -1.0 if hit == "sl" else (end - entry) / risk
            out.append({"source": "rsi60", "sym": row["sym"], "side": "buy", "at": at, "entry": entry, "stop": round(entry - risk, 2),
                        "target": target, "rvol": None, "stop_pct": round(100 * risk / entry, 3), "nifty": _at(moves, at),
                        "ended": f"{hit} at {hit_at}" if hit else f"open at the close ({end})", "exit": end, "r": round(r - COST_R, 3)})
    return out


# the stock agent's own fixed rules (user, 2 Jan 2027: "in stock in agent only take stocks in rsi who potential is more than 30")
LEAST = {"rsi60": 30.0}                                       # ₹ from the entry to the target, more than this
GUARD = L.Guard(apart=True)                                   # 3 trades and -2R a day for each strategy


# the trailing SL (user, 2 Jan 2027: "are we not using trailing sl in stock agent?", "use it"): (begins at, kind, step), in R. No target then.
#   orb5   nothing is sold at 2R: the SL goes there and up with every further 0.5R (+0.092R a trade 2020-26, as the 2R target's +0.091R;
#          every closer trail lost: runs/orb_step2r_study.py, orb_trail_study.py)
#   rsi60  from 1R on the SL is 1R behind the best price (the day's first 3 over 30 rupees: -0.113R against the 2R target's -0.163R, better in
#          both halves of 2020-26, still a loss: runs/rsi60_trail_study.py)
TRAIL = {"orb5": (2.0, "lock", 0.5), "rsi60": (1.0, "behind", 1.0)}
TRAIL["orb945"] = TRAIL["orb5"]           # +0.069R a trade after charges against +0.061R with the 2R target (runs/orb_0945_agent_study.py)


def trail_r(source: str, best: float) -> float | None:
    """Where the SL stands, in R from the entry, once the price was ``best`` R in profit; None: not begun."""
    start, kind, step = TRAIL[source]
    if best < start:
        return None
    return best - step if kind == "behind" else start + int((best - start) / step + 1e-9) * step


def too_small(s: dict) -> str | None:
    """Why the fixed rules never take a signal (a break too early: breakouts.SOON; a potential too small); None when they do."""
    if s.get("skip"):
        return s["skip"]
    least = LEAST.get(s["source"])
    gap = abs((s.get("target") or s["entry"]) - s["entry"])
    return None if least is None or round(gap, 2) > least else f"potential ₹{gap:,.2f}, not over ₹{least:g}"


# ---- one day through the stages -----------------------------------------------------------------------------------

def run_day(book: dict, st: L.State, day: str, signals: list[dict], cash: float | None, guard: L.Guard = GUARD) -> dict:
    """Every signal of ``day`` through the stages, oldest first. Books paper (and live shadow when on), journals every
    signal, nudges the scores. Returns the day's record (its traces)."""
    p, lv = book["paper"], book["live"]
    live_on = lv["on"]
    day_rec = {"day": day, "signals": [], "paper": {"r": 0.0, "net": 0.0, "n": 0}, "live": {"on": live_on, "r": 0.0, "net": 0.0, "n": 0, "cash": cash}}
    n: dict[str, int] = {}
    tot: dict[str, float] = {}
    eq0 = {k: purse(book, k) for k in SOURCES}
    for s in sorted(signals, key=lambda x: x["at"]):
        tr = traits(s["at"], s["side"], s.get("rvol"), s["stop_pct"], s.get("nifty") or 0.0)
        ru, sc = st.rules[s["source"]], st.scores[s["source"]]
        scored = tr                                            # candidate indicators: none wired yet (no candles here)
        score = sc.expect(scored)
        trace = [["Scout", True, f'{SOURCES[s["source"]]}: {s["side"]} {s["sym"]} at {s["at"]}, entry {s["entry"]}'
                  + (f', volume {s["rvol"]:.1f}x' if s.get("rvol") else "")]]
        small = too_small(s)
        why = small or ru.why_not(scored, score)
        if why == "this source is off":
            why = "watched: journaled with what it would make, not traded" if s["source"] in L.WATCHED else "this source is switched off"
        trace.append(["Analyst", not why, f"score {score:+.2f}R; " + (why or f"rules v{ru.v}: pass")])
        taken = False
        if not why:
            trace.append(["News", True, "no results today"])                         # results days: not wired yet
            k = s["source"] if guard.apart else ""
            if tot.get(k, 0.0) <= guard.stop_day_r:
                why = "day stopped at -2R"
            elif n.get(k, 0) >= guard.max_trades:
                why = f"{guard.max_trades} trades already today"
            trace.append(["Risk guard", not why, why or f"trade {n.get(k, 0) + 1} of {guard.max_trades}, day {tot.get(k, 0.0):+.2f}R"])
        if not why:
            taken = True
            n[k] = n.get(k, 0) + 1
            tot[k] = tot.get(k, 0.0) + s["r"]
            risk_rs = eq0[s["source"]] * RISK
            qty = int(risk_rs // max(0.05, abs(s["entry"] - s["stop"])))
            note = f"paper: {qty} x {s['sym']} {s['side']} at {s['entry']}, stop {s['stop']}"
            p["trades"] += 1
            p["wins"] += s["r"] > 0
            p["r"] += s["r"]
            p["net"] += s["r"] * risk_rs
            if s["source"] in book.get("purses", {}):
                book["purses"][s["source"]] = round(book["purses"][s["source"]] + s["r"] * risk_rs, 2)
            day_rec["paper"]["r"] += s["r"]
            day_rec["paper"]["net"] += s["r"] * risk_rs
            day_rec["paper"]["n"] += 1
            if live_on and cash:
                lrisk = cash * RISK
                lqty = int(lrisk // max(0.05, abs(s["entry"] - s["stop"])))
                note += f"; live shadow: would send {'BUY' if s['side'] == 'buy' else 'SELL'} {lqty} at {s['entry']} with SL {s['stop']} (not sent)"
                lv["trades"] += 1
                lv["r"] += s["r"]
                lv["net"] += s["r"] * lrisk
                day_rec["live"]["r"] += s["r"]
                day_rec["live"]["net"] += s["r"] * lrisk
                day_rec["live"]["n"] += 1
            trace.append(["Trade", True, note])
            trace.append(["Manager", s["r"] > 0, f'{s["ended"]}: {s["r"]:+.2f}R'])
        trace.append(["Journal", True, f'saved; {"made" if taken else "would have made"} {s["r"]:+.2f}R'])
        if small:
            trace.append(["Coach", True, "not used to learn: the fixed rules never take one like it"])
        else:
            d = sc.nudge(scored, s["r"])
            trace.append(["Coach", True, f"{SOURCES[s['source']]} scores moved {d:+.3f}"])
            book["journal"].append({"day": day, "at": s["at"], "source": s["source"], "traits": tr, "cands": [], "r": s["r"], "taken": taken})
        day_rec["signals"].append({**s, "traits": tr, "score": round(score, 3), "taken": taken, "why": why, "trace": trace, **({"risk_rs": risk_rs} if taken else {})})
    p["equity"] = round(p["equity"] + day_rec["paper"]["net"], 2)
    return day_rec


def weekly(book: dict, st: L.State, day: str, propose=L.propose, guard: L.Guard = GUARD) -> list[dict]:
    """The weekly big lesson (Fridays): proposals from the last 40 days, each examined on older days neither version was
    built from. Returns the exam lines for the day's trace. ``propose``: the index agent passes its own sources."""
    days = sorted({e["day"] for e in book["journal"]})
    window = days[-L.WINDOW:]
    older = days[:-L.WINDOW][-10:]
    lines = []
    for p in propose(book["journal"], st.rules, days):
        if len(older) < 10:
            lines.append({"source": p.source, "kind": p.kind, "why": p.why, "adopted": False,
                          "exam": f"not enough unseen days yet ({len(older)} of 10 older than the {L.WINDOW}-day window): kept v{st.rules[p.source].v}"})
            continue
        unseen = [[e for e in book["journal"] if e["day"] == d] for d in older]
        new_rules = dict(st.rules, **{p.source: p.rules})
        old_r, new_r, g1, g2 = L.exam(st.rules, new_rules, unseen, st.scores, guard)
        ok = L.adopt(p, old_r, new_r, g1, g2)
        if ok:
            st.rules[p.source] = p.rules
        line = {"source": p.source, "kind": p.kind, "why": p.why, "adopted": ok, "v": p.rules.v,
                "exam": f"new {new_r:+.2f}R vs old {old_r:+.2f}R" + (f" (halves {g1:+.2f}, {g2:+.2f})" if p.kind == "indicator" else "")}
        lines.append(line)
        book["history"].insert(0, {"day": day, **line})
    if not lines:
        lines.append({"source": None, "kind": None, "why": "Nothing with enough proof to change.", "adopted": False, "exam": ""})
    return lines


def lived(book: dict) -> int:
    """Paper trades made while the market ran: a day replayed afterwards (user, 2 Jan 2027: the first week) is no proof for live."""
    return book["paper"]["trades"] - sum(d["paper"].get("n", 0) for d in book["days"] if d.get("replay"))


# each rule on 2020-26, R a trade after charges, its first 3 trades of a day (runs/orb_late_entry_study.py, rsi60_trail_study.py at the agent's own size)
PAST = {"orb5": 0.033, "orb945": 0.098, "rsi60": -0.240}


def results(book: dict) -> dict:
    """What each strategy's own trades made, over the days kept and today (user, 2 Jan 2027: "show their result also like traded strategy 9.45
    and rsi"): {source: {trades, wins, r, net, open, skipped, replay}}; ``replay``: how many of the trades were replayed afterwards."""
    out = {k: {"trades": 0, "wins": 0, "r": 0.0, "net": 0.0, "open": 0, "skipped": 0, "replay": 0} for k in SOURCES}
    for d in book["days"] + ([book["today"]] if book.get("today") else []):
        for s in d["signals"]:
            x = out.get(s["source"])
            if x is None:
                continue
            if not s["taken"]:
                x["skipped"] += 1
            elif s.get("state") == "open":
                x["open"] += 1
            else:
                x["trades"] += 1
                x["wins"] += s["r"] > 0
                x["r"] += s["r"]
                x["net"] += s["r"] * (s.get("risk_rs") or 0)
                x["replay"] += bool(d.get("replay"))
    return {k: {**x, "r": round(x["r"], 2), "net": round(x["net"], 2), "past": PAST[k], "capital": CAPITAL,
                **({"equity": book["purses"][k]} if k in book.get("purses", {}) else {})} for k, x in out.items()}


def promote(book: dict, day: str) -> str | None:
    """Live on once paper makes money (PROMOTE); off again if live loses DEMOTE_R over its last 20 days. Returns a note."""
    lv, p = book["live"], book["paper"]
    recent = book["days"][-PROMOTE["days"]:]
    paper_recent = sum(d["paper"]["r"] for d in recent)
    if not lv["on"] and lv["mode"] == "auto" and lived(book) >= PROMOTE["trades"] and p["r"] > 0 and paper_recent > 0:
        lv.update(on=True, since=day)
        note = f"Live switched on (shadow on your Groww cash): paper is up {p['r']:+.2f}R over {p['trades']} trades, {paper_recent:+.2f}R in the last {len(recent)} days."
    elif lv["on"] and sum(d["live"]["r"] for d in recent if d["live"]["on"]) <= DEMOTE_R:
        lv.update(on=False, since=None)
        note = f"Live switched off: it lost {DEMOTE_R}R or more over its last {len(recent)} days. Paper goes on."
    else:
        return None
    book["history"].insert(0, {"day": day, "source": None, "kind": "live", "why": note, "adopted": True, "exam": ""})
    return note


def book_day(day: str, scan: dict | None, rsi_board: dict | None, index_board: dict | None, cash: float | None,
             book_path: Path = BOOK, state_path: Path = STATE) -> dict | None:
    """Book one day (once) from its last scan and boards: a replay. Returns its record, or None if it was booked already."""
    book, st = load_book(book_path), L.load(state_path)
    if day in book["booked"]:
        return None
    book["started"] = book["started"] or day
    if day < book["started"]:
        return None                                             # before the agent's first day: never booked
    moves = nifty_moves(index_board, day)
    breaks = [{**s, "nifty": _at(moves, s["at"])} for s in breakouts.replay(scan or {}, trail_r, COST_R)]
    rec = run_day(book, st, day, breaks + rsi_signals(rsi_board, day, moves), cash if book["live"]["on"] else None)
    rec["replay"] = True
    if date.fromisoformat(day).weekday() == 4:
        rec["exam"] = weekly(book, st, day)
    book["days"].append(rec)
    note = promote(book, day)
    if note:
        rec["note"] = note
    book["booked"] = (book["booked"] + [day])[-400:]
    book["days"] = book["days"][-KEEP_DAYS:]
    book["journal"] = book["journal"][-6000:]
    save_book(book, book_path)
    L.save(st, state_path)
    log.info("%s booked %s: %d signals, paper %+.2fR", NAME, day, len(rec["signals"]), rec["paper"]["r"])
    return rec


# ---- in the order service -----------------------------------------------------------------------------------------

def _cash() -> float | None:
    try:
        from ..order_service import wallet
        return wallet().get("cash") or None
    except Exception as exc:                                  # noqa: BLE001
        log.warning("%s: no Groww cash (%s)", NAME, exc)
        return None


def catch_up(now: datetime | None = None) -> int:
    """Book every day with a saved scan that the agent hasn't (today only after BOOK_AT). Returns days booked."""
    from ..cloud import ARCHIVE_PREFIX, BUCKET, Supabase
    from ..config import IST
    now = now or datetime.now(IST)
    b = load_book()
    if not b["started"]:                                        # a new agent: it starts at the next open, with no past
        b["started"] = start_day(now)
        save_book(b)
    sb, booked = Supabase(), set(b["booked"])
    todo = [d for d in sorted({k[len(ARCHIVE_PREFIX):] for k in sb.keys(ARCHIVE_PREFIX)}) if d >= b["started"] and d not in booked
            and (d < now.date().isoformat() or now.time() >= BOOK_AT)]
    if not todo:
        return 0
    try:
        rsi, idx = _board("/api/rsi60/live"), _board("/api/rsi60/index")
    except Exception as exc:                                  # noqa: BLE001
        log.warning("%s: boards not read (%s)", NAME, exc)
        rsi, idx = None, None
    cash = _cash() if load_book()["live"]["on"] else None
    n = 0
    for d in todo:
        scan = json.loads(sb.get_file(BUCKET, f"api_orb_day_d_{d}.json") or b"{}")
        if book_day(d, scan, rsi, idx, cash):
            n += 1
    return n


def set_live(mode: str) -> dict:
    """The owner's switch: "auto" (on by itself once paper makes money) or "off" (stays off). Written to its own file:
    only the publisher writes the book (panda_live), and it reads this at every signal and after the close."""
    if mode not in ("auto", "off"):
        raise ValueError("mode is auto or off")
    from .panda_live import SETTINGS
    SETTINGS.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS.write_text(json.dumps({"live": mode}))
    return view()


def view() -> dict:
    """What the app shows: the book, both modes, the promotion rule, rules and scores, the latest days with their traces."""
    from .panda_live import live_mode
    b, st = load_book(), L.load(STATE)
    p, lv = b["paper"], dict(b["live"])
    lv["mode"] = live_mode()
    if lv["mode"] == "off":
        lv["on"] = False
    recent = b["days"][-PROMOTE["days"]:]
    return {
        "ok": True, "name": NAME, "started": b["started"], "stages": STAGES,
        "paper": {**p, "win_rate": round(100 * p["wins"] / p["trades"]) if p["trades"] else None},
        "live": {**lv, "shadow": True},
        "results": results(b),
        "promote": {"trades": lived(b), "need_trades": PROMOTE["trades"], "r": round(p["r"], 2),
                    "recent_r": round(sum(d["paper"]["r"] for d in recent), 2), "days": PROMOTE["days"], "demote_r": DEMOTE_R},
        "sources": {k: {"name": SOURCES[k], "on": st.rules[k].on, "v": st.rules[k].v, "stop": [NAMES.get(t, t) for t in st.rules[k].stop], "least": LEAST.get(k), "trail": k in TRAIL,
                        "g": round(st.scores[k].g, 3), "w": {NAMES.get(t, t): round(v, 3) for t, v in sorted(st.scores[k].w.items())}}
                    for k in SOURCES},
        "today": b.get("today"), "days": b["days"][-10:][::-1], "history": b["history"][:30], "index": _index_view(),
    }


def _index_view() -> dict | None:
    """The index agent beside it (index_agent.py); None when it can't be read, so this one still shows."""
    try:
        from . import index_agent
        return index_agent.view()
    except Exception as exc:                                  # noqa: BLE001
        log.warning("index agent not read (%s)", exc)
        return None


