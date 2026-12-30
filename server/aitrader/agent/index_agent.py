"""Dr. Kungfu Panda's index agent (user, 30 Dec 2026: "add one agent for index also who use macd+rsi and only 5 and 15 min
signals"). NIFTY 50 and BANK NIFTY, on paper: nothing here can place an order. Real trades from its signals, when the owner turns
them on, are the order service's (../index_live.py), which only reads this book.

    signals   index_macd.py's, the ones the Index tab shows: MACD 9/21/9 and RSI 14 both crossed the same way, once
              confirmed, on 5 and 15 minutes only. Each timeframe is a source with its own scores and rules
    trade     entry at the close of the candle that confirmed it, the Index tab's SL (last 10 candles);
              followed on the live price every 5 s; out at 15:14
    trailing  (user, 30 Dec 2026: "add stop loss trailing what best for it") once TRAIL_FROM R is made the SL follows TRAIL_ATR x
              ATR 14 of the 5-minute candles behind the best price, moved at each finished candle, never back; no target, which
              would cut the few long moves that pay for it. The best trailing of 54 ways on 2020-26: runs/index_trail_study.py, README.md
    guard     3 trades a day, the day stops at -2R (learning.Guard, as the stock agent, counted apart from it), and one
              trade at a time on each index: 5 and 15 minutes can point opposite ways
    paper     its own ₹2,00,000, 1 % at risk a trade, on the index's points: not an option's premium, and not whole lots
              (1 % of ₹2,00,000 is often less than one lot's risk)
    costs     COST of the price a round trip, as runs/panda_banknifty.py: with stops this near, far more than a stock's 0.05R
    learn     the coach after each signal, the weekly exam on Fridays: panda.py and learning.py, on its own journal

Runs in the publisher: on_board() at each MACD + RSI board (every 5 minutes), the manager's loop beside it. Saved in
runs/agent/index.json and index_state.json. What the rule made in the past: runs/index_agent_study.py; it lost after costs (README.md).
"""
from __future__ import annotations

import logging
import threading
import time as _time
from datetime import date, datetime

from . import learning as L
from . import panda as P
from . import panda_live as V
from .traits import INDEX_SOURCES as SOURCES, INDEX_TRAITS, NAMES

log = logging.getLogger("aitrader.agent.index")

NAME = "Dr. Kungfu Panda · Index"
BOOK, STATE = P.DIR / "index.json", P.DIR / "index_state.json"
FRAMES = {"5": "macd5", "15": "macd15"}                    # the only timeframes it trades
PX = {"NIFTY 50": "NIFTY", "BANK NIFTY": "BANKNIFTY"}      # the board's name → the live price's
COST = 0.00025
FRESH_MIN = 6                                             # a signal confirmed longer ago is missed, not entered late
STAGES = [s for s in P.STAGES if s != "News"]             # an index has no results day
TRAIL_FROM, TRAIL_ATR, ATR_N = 1.0, 3.0, 14
SAVE_S = 30                                               # how often a price that only moved is saved, for the page
_LOCK = threading.Lock()
_SAVED = {"t": 0.0}


def fresh_state() -> L.State:
    return L.State(scores={s: L.Scores() for s in SOURCES}, rules={s: L.Rules() for s in SOURCES})


def load_state() -> L.State:
    st, new = L.load(STATE), fresh_state()
    return L.State(scores={s: st.scores.get(s, new.scores[s]) for s in SOURCES}, rules={s: st.rules.get(s, new.rules[s]) for s in SOURCES}, history=st.history)


def _save(book: dict, st: L.State) -> None:
    P.save_book(book, BOOK)
    L.save(st, STATE)


def signals_of(board: dict, now: datetime) -> list[dict]:
    """The board's signals confirmed in the last FRESH_MIN minutes, on 5 and 15 minutes, oldest first."""
    day, mins, out = now.date().isoformat(), now.hour * 60 + now.minute, []
    for row in board.get("rows") or []:
        name = row["name"]
        if name not in PX:
            continue
        moves = P.nifty_moves(board, day, name)
        for tf, src in FRAMES.items():
            for s in (row["tf"].get(tf) or {}).get("signals") or []:
                if s.get("state") != "confirmed" or s.get("state_day") != day or not s.get("sl") or not s.get("target"):
                    continue
                at = s["state_at"]
                if not 0 <= mins - int(at[:2]) * 60 - int(at[3:]) <= FRESH_MIN:
                    continue
                entry, stop, up = s["price"], s["sl"], s["side"] == "buy"
                move = P._at(moves, at)
                t = "early" if at < "10:00" else "mid" if at < "11:00" else "late"
                out.append({"id": f"{day}:{name}:{tf}:{s['side']}:{at}", "source": src, "sym": name, "px": PX[name], "unit": "", "side": s["side"], "at": at,
                            "entry": entry, "stop": stop, "target": s["target"], "stop_pct": round(100 * abs(entry - stop) / entry, 3),
                            "cost_r": round(COST * entry / abs(entry - stop), 3), "option": s.get("option"),
                            "traits": [t, "with" if abs(move) <= 0.05 or (move > 0) == up else "against", PX[name].lower(), "buys" if up else "sells"]})
    return sorted(out, key=lambda s: s["at"])


def trail_of(rec: dict, chart: dict) -> float | None:
    """Where the trailing SL stands after the finished 5-minute candles of ``chart`` since the entry; None: not begun."""
    way = 1 if rec["side"] == "buy" else -1
    entry, risk = rec["entry"], abs(rec["entry"] - rec["stop"])
    day = datetime.fromisoformat(rec["id"][:10]).strftime("%d %b")
    atr = before = sl = None
    best = entry
    for i, (t, h, l, c) in enumerate(zip(chart["t"], chart["h"], chart["l"], chart["c"])):
        same = i and chart["t"][i - 1][:6] == t[:6]                                 # without the overnight gap, as index_ema.atr
        tr = max(h - l, abs(h - before), abs(l - before)) if same else h - l
        atr, before = tr if atr is None else atr + (tr - atr) / ATR_N, c
        if t[:6] != day or t[7:] < rec["at"]:
            continue
        best = max(best, h) if way > 0 else min(best, l)
        if way * (best - entry) >= TRAIL_FROM * risk:
            new = best - way * TRAIL_ATR * atr
            new = min(new, c) if way > 0 else max(new, c)
            if way * (new - (sl if sl is not None else rec["stop"])) > 0:
                sl = new
    return None if sl is None else round(sl, 2)


def trail(book: dict, board: dict) -> bool:
    """Every open trade's SL moved up behind the price. True when one moved."""
    moved = False
    charts = {r["name"]: (r["tf"].get("5") or {}).get("chart") for r in board.get("rows") or []}
    for rec in (book.get("today") or {}).get("signals") or []:
        chart = charts.get(rec["sym"])
        if rec["state"] != "open" or not rec.get("trails") or not chart:
            continue
        way, new, old = 1 if rec["side"] == "buy" else -1, trail_of(rec, chart), rec.get("trail")
        if new is None or (old is not None and way * (new - old) <= 0):
            continue
        rec["trail"], moved = new, True
        made = way * (new - rec["entry"]) / abs(rec["entry"] - rec["stop"])
        step = ["Trailing SL", True, f"SL moved to {new} after the {chart['t'][-1][7:]} candle ({made:+.2f}R if hit, before costs)"]
        if rec["trace"][-1][0] == "Trailing SL":
            rec["trace"][-1] = step
        else:
            rec["trace"].append(step)
    return moved


def decide(book: dict, st: L.State, s: dict, now: datetime, guard: L.Guard = L.Guard()) -> dict:
    """One signal at the moment it comes: Scout, Analyst, Risk guard, the paper trade. {} when it was decided already."""
    t = V._today(book, now.date().isoformat())
    if any(x["id"] == s["id"] for x in t["signals"]):
        return {}
    ru, score = st.rules[s["source"]], st.scores[s["source"]].expect(s["traits"])
    trace = [["Scout", True, f'{SOURCES[s["source"]]}: {s["side"]} {s["sym"]} at {s["at"]}, entry {s["entry"]}, stop {s["stop"]}']]
    why = ru.why_not(s["traits"], score)
    trace.append(["Analyst", not why, f"score {score:+.2f}R; " + (why or f"rules v{ru.v}: pass")])
    if not why:
        if t["tot"] <= guard.stop_day_r:
            why = "day stopped at -2R"
        elif t["n"] >= guard.max_trades:
            why = f"{guard.max_trades} trades already today"
        elif s["at"] >= V.LAST_ENTRY:
            why = f"no new trade from {V.LAST_ENTRY}"
        elif any(x["taken"] and x["state"] == "open" and x["sym"] == s["sym"] for x in t["signals"]):
            why = f"already in a trade on {s['sym']}"
        trace.append(["Risk guard", not why, why or f'trade {t["n"] + 1} of {guard.max_trades}, day {t["tot"]:+.2f}R'])
    rec = {**s, "target": None, "trails": True, "score": round(score, 3), "taken": not why, "why": why, "state": "open", "decided": now.timestamp(), "trace": trace}
    if not why:
        from ..index_options import label
        t["n"] += 1
        rec["risk_rs"] = book["paper"]["equity"] * P.RISK
        opt = label(s.get("option"))
        trace.append(["Trade", True, f"paper: ₹{rec['risk_rs']:,.0f} at risk on the index, {s['side']} at {s['entry']}, stop {s['stop']}, trailing after +{TRAIL_FROM:g}R ({now:%H:%M:%S})"
                      + (f"; its option on the Index tab: {opt} (not bought)" if opt else "")])
    t["signals"].append(rec)
    return rec


def _propose(journal: list[dict], rules: dict[str, L.Rules], days: list[str]) -> list[L.Proposal]:
    return L.propose(journal, rules, days, SOURCES, INDEX_TRAITS, {})


def close_day(book: dict, st: L.State) -> dict | None:
    """The day under "today" joins the record; the weekly exam on Fridays. Anything still open goes out at its last price."""
    t = book.get("today")
    if not t:
        return None
    for rec in t["signals"]:
        if rec["state"] == "open":
            V.settle(book, st, rec, rec.get("now") or rec["entry"], "squared off", "15:14")
    book.pop("today")
    rec = {"day": t["day"], "signals": t["signals"], "paper": t["paper"], "live": t["live"]}
    if date.fromisoformat(t["day"]).weekday() == 4:
        rec["exam"] = P.weekly(book, st, t["day"], _propose)
    book["days"] = (book["days"] + [rec])[-P.KEEP_DAYS:]
    book["booked"] = (book["booked"] + [t["day"]])[-400:]
    book["journal"] = book["journal"][-6000:]
    return rec


# ---- in the publisher ---------------------------------------------------------------------------------------------

def _book(now: datetime) -> dict:
    """The book; a new agent's first day is set as soon as the publisher runs it (tick), so an evening's update trades the
    next morning. As the stock agent: from the next open, with no past."""
    book = P.load_book(BOOK)
    if not book["started"]:
        book["started"] = P.start_day(now)
        P.save_book(book, BOOK)
    return book


def on_board(board: dict, now: datetime) -> None:
    """Each new MACD + RSI board: decide on what was just confirmed. Never raises: the board's own work goes on."""
    try:
        _on_board(board, now)
    except Exception:                                         # noqa: BLE001
        log.exception("index agent: board not read")


def _on_board(board: dict, now: datetime) -> None:
    day, taken = now.date().isoformat(), []
    with _LOCK:
        book = _book(now)
        found = signals_of(board, now)
        if day < book["started"] or day in book["booked"]:
            return
        moved = (book.get("today") or {}).get("day") == day and trail(book, board)
        if not found:
            if moved:
                P.save_book(book, BOOK)
            return
        st = load_state()
        if (book.get("today") or {}).get("day", day) != day:     # a day that was never closed (the publisher was down)
            close_day(book, st)
        done = [r for s in found if (r := decide(book, st, s, now))]
        if done or moved:
            _save(book, st)
        taken = [r for r in done if r["taken"]]
    for r in taken:
        V._tell(f"Index paper {r['side'].upper()} {r['sym']} ({SOURCES[r['source']]}) at {r['entry']}, stop {r['stop']}, trailing after +{TRAIL_FROM:g}R ({r['at']}).")


def tick(now: datetime | None = None) -> None:
    """Every CHECK_S: open signals against the live price; after BOOK_AT the day is closed."""
    from .. import live_px
    from ..config import IST
    now = now or datetime.now(IST)
    ended = []
    with _LOCK:
        book = _book(now)
        t = book.get("today")
        if not t or t["day"] != now.date().isoformat():
            return
        close = now.time() >= P.BOOK_AT
        if not close and not any(x["state"] == "open" for x in t["signals"]):
            return
        st = load_state()
        ended = V.watch(book, st, live_px.PX.snapshot() or {}, now)
        if close:
            close_day(book, st)
        if ended or close or _time.time() - _SAVED["t"] >= SAVE_S:
            _save(book, st)
            _SAVED["t"] = _time.time()
    for r in ended:
        if r["taken"]:
            V._tell(f"Index {r['sym']} {r['ended']}: {r['r']:+.2f}R.")


def _loop() -> None:
    while True:
        try:
            tick()
        except Exception:                                     # noqa: BLE001
            log.exception("index agent: tick failed")
        _time.sleep(V.CHECK_S)


def start() -> None:
    threading.Thread(target=_loop, name="panda-index", daemon=True).start()


def view() -> dict:
    """As panda.view(), without the live part."""
    b, st = P.load_book(BOOK), load_state()
    p = b["paper"]
    return {
        "name": NAME, "started": b["started"], "stages": STAGES,
        "paper": {**p, "win_rate": round(100 * p["wins"] / p["trades"]) if p["trades"] else None},
        "sources": {k: {"name": SOURCES[k], "on": st.rules[k].on, "v": st.rules[k].v, "stop": [NAMES.get(t, t) for t in st.rules[k].stop],
                        "g": round(st.scores[k].g, 3), "w": {NAMES.get(t, t): round(v, 3) for t, v in sorted(st.scores[k].w.items())}} for k in SOURCES},
        "today": b.get("today"), "days": b["days"][-10:][::-1], "history": b["history"][:30],
    }
