"""Dr. Kungfu Panda's index agent (user, 30 Dec 2026: "add one agent for index also who use macd+rsi and only 5 and 15 min
signals"). NIFTY 50 and BANK NIFTY, on paper: nothing here can place an order. Real trades from its signals, when the owner turns
them on, are the order service's (../index_live.py), which only reads these books.

    books     one an index (user, 2 Jan 2027: "two section one for nifty 50 and other is bank so we can check seprate trades both with
              their owon capital"): its own ₹2,00,000, trades, limits, scores, rules and exam. What NIFTY teaches changes nothing in BANK NIFTY
    signals   index_macd.py's, the ones the Index tab shows: MACD 9/21/9 and RSI 14 both crossed the same way, once
              confirmed, on 5 and 15 minutes only. Each timeframe is a source with its own scores and rules
    map       (user, 2 Jan 2027: "check higher timeframe where market is going and use supply and demand zones") at each signal: the 1-hour
              trend (close against EMA 21), the daily one (yesterday's close against EMA 20), and the nearest zones (supply_demand.py).
              On past prices none of it helped as a fixed rule (README.md), so none is one: they are traits the scores and the exam
              learn from (user, the same day: "i want agent decide based on the trades it take")
    checks    three, all of them or no trade (user, 2 Jan 2027: "use which every indicator if needed"): the price outside the range of the
              first 30 minutes, ADX 14 under ADX_MAX, and the futures' volume of the last 30 minutes more in candles that went the
              trade's way. The best three of 26 on 2020-23, all three together +0.063R ± 0.060 a trade on 2020-26, +0.053R ± 0.090 on
              2024-26 (runs/order_block_study.py, order_block_pick.py): promising, not proven. Order blocks were no help. What
              can't be checked isn't traded
    plans     two ways to set the SL and target, both followed on every signal: "candle", the SL of the last 10 candles and no target;
              "zone", the SL just beyond the zone behind and the target at the zone ahead. It trades one, candle first; on Fridays
              it changes to the other when that made PLAN_BY R more over PLAN_N signals or more, in both halves of them
    trade     entry at the close of the candle that confirmed it; followed on the live price every 5 s; out at 15:14
    trailing  (user, 30 Dec 2026: "add stop loss trailing what best for it") once TRAIL_FROM R is made the SL follows TRAIL_ATR x
              ATR 14 of the 5-minute candles behind the best price, moved at each finished candle, never back. The best trailing of 54
              ways on 2020-26: runs/index_trail_study.py, README.md
    guard     fixed, learning can't change it: no SL closer than MIN_STOP % (runs/index_rules_study.py; such a signal teaches nothing
              either, nor one that fails a check), 3 trades a day, the day stops at -2R (learning.Guard), one trade at a time; each index apart
    paper     (user, 2 Jan 2027: "but i am trading in options") one lot of a call or put about 1 % in the money, bought and sold at Groww's live
              prices, after charges: paper_option.py. The book's ₹ and wins are the option's; R, the guard and the lessons stay the index's, so a
              signal not traded can be compared. No live price, or a lot dearer than the capital: no trade. To 1 Jan 2027 it was 1 % at risk on
              the index's points: that record is kept as "before", and the ₹2,00,000 began again with options
    costs     COST of the price a round trip, as runs/panda_banknifty.py: with stops this near, far more than a stock's 0.05R
    learn     the coach after each signal that passes the fixed rules, taken or not, and the weekly exam on Fridays: panda.py and learning.py, on its own journal

Runs in the publisher: on_board() at each MACD + RSI board (every 5 minutes), the manager's loop beside it. Saved in
runs/agent/index-nifty.json, index-bank.json and their _state.json; the one book before 2 Jan 2027 (index.json) is split into them once
and left as it was. What the rule made in the past: runs/index_agent_study.py; it lost after costs (README.md).
"""
from __future__ import annotations

import json
import logging
import threading
import time as _time
from datetime import date, datetime, time, timedelta

from . import learning as L
from . import paper_option as O
from . import panda as P
from . import panda_live as V
from .traits import INDEX_SOURCES as SOURCES, INDEX_TRAITS, NAMES

log = logging.getLogger("aitrader.agent.index")

NAME = "Dr. Kungfu Panda · Index"
DIR = P.DIR
BOOKS = {"nifty": "NIFTY 50", "bank": "BANK NIFTY"}        # the book → the board's name
FRAMES = {"5": "macd5", "15": "macd15"}                    # the only timeframes it trades
FEED = {"NIFTY 50": "NIFTY 50", "BANK NIFTY": "NIFTY BANK"}   # the board's name → the candles'
PX = {"NIFTY 50": "NIFTY", "BANK NIFTY": "BANKNIFTY"}      # the board's name → the live price's
COST = 0.00025
FRESH_MIN = 6                                             # a signal confirmed longer ago is missed, not entered late
STAGES = ["Scout", "Map", "Checks", *(s for s in P.STAGES if s not in ("Scout", "News"))]   # an index has no results day
TRAIL_FROM, TRAIL_ATR, ATR_N = 1.0, 3.0, 14
MIN_STOP, MAX_STOP = 0.2, 1.0                             # % of the price: the nearest SL it trades; the farthest a zone may set
BEYOND = 0.0002                                           # the zone plan's SL this share of the price past the zone
ROOM = 1.5                                                # R to the zone ahead, or it is "crowded"
ADX_MAX, ADX_N, RANGE_BARS, FLOW_BARS = 25, 14, 6, 6
PLANS = {"candle": "SL from the last 10 candles", "zone": "SL and target from the zones"}
PLAN_N, PLAN_BY = 24, 2.0
SHUT = time(15, 30)                                       # no option price after it
SAVE_S = 30                                               # how often a price that only moved is saved, for the page
_LOCK = threading.Lock()
_SAVED = {"t": 0.0}


def paths(k: str) -> tuple:
    return DIR / f"index-{k}.json", DIR / f"index-{k}_state.json"


def fresh_state() -> L.State:
    return L.State(scores={s: L.Scores() for s in SOURCES}, rules={s: L.Rules() for s in SOURCES})


def load_state(k: str) -> L.State:
    st, new = L.load(paths(k)[1]), fresh_state()
    return L.State(scores={s: st.scores.get(s, new.scores[s]) for s in SOURCES}, rules={s: st.rules.get(s, new.rules[s]) for s in SOURCES}, history=st.history)


def _save(k: str, book: dict, st: L.State) -> None:
    P.save_book(book, paths(k)[0])
    L.save(st, paths(k)[1])


def _fresh(k: str) -> dict:
    return {**P._fresh(), "name": f"{NAME} · {BOOKS[k]}", "plan": "candle", "plans": [], "options_from": "", "before": None}


def split(old: dict, k: str) -> tuple[dict, L.State]:
    """The one book of both indexes, as it was to 1 Jan 2027, as if this index had had its own from the first day: its own trades with
    the R they made, sized on its own capital. Its lessons start afresh: those signals were taken without the checks."""
    book = {**_fresh(k), "started": old["started"], "booked": list(old["booked"])}
    p = book["paper"]
    for d in [*old["days"], *([{**old["today"], "running": True}] if old.get("today") else [])]:
        sig = [json.loads(json.dumps(s)) for s in d["signals"] if s["sym"] == BOOKS[k]]
        day = {"r": 0.0, "net": 0.0, "n": 0}
        for s in sorted(sig, key=lambda s: s["at"]):
            s["traits"] = [t for t in s["traits"] if t in INDEX_TRAITS]
            s["lesson"] = False
            if not s["taken"]:
                continue
            was, s["risk_rs"] = s["risk_rs"], p["equity"] * P.RISK              # one trade at a time: the one before it has ended
            for t in s["trace"]:
                t[2] = t[2].replace(f"₹{was:,.0f} at risk", f"₹{s['risk_rs']:,.0f} at risk")
            if s["state"] == "open":
                continue
            net = s["r"] * s["risk_rs"]
            p.update(trades=p["trades"] + 1, wins=p["wins"] + (s["r"] > 0), r=p["r"] + s["r"], net=p["net"] + net, equity=round(p["equity"] + net, 2))
            day.update(r=day["r"] + s["r"], net=day["net"] + net, n=day["n"] + 1)
        rec = {"day": d["day"], "signals": sig, "paper": day, "live": d["live"]}
        if d.get("running"):
            book["today"] = {**rec, "n": sum(s["taken"] for s in sig), "tot": day["r"]}
        else:
            book["days"].append(rec)
    return book, fresh_state()


def _to_options(book: dict) -> dict:
    """A book from before the options: its money on index points is set aside, as it was, and the capital starts again. Its days stay."""
    p, done = book["paper"], book["booked"]
    return {**book, "before": p if p["trades"] else None, "paper": P._fresh()["paper"], "options_from": (date.fromisoformat(max(done)) + timedelta(days=1)).isoformat() if done else ""}


def _open(k: str) -> tuple[dict, L.State]:
    """An index's book and state, from the old one while it has none. Writes nothing: the order service reads through here too."""
    book, old = paths(k)[0], DIR / "index.json"
    if not book.exists() and old.exists():
        b, st = split(P.load_book(old), k)
        return _to_options(b), st
    had = json.loads(book.read_text()) if book.exists() else None
    b = {**_fresh(k), **(had or {})}
    return b if had is None or "options_from" in had else _to_options(b), load_state(k)


def _done(df, at):
    """The index's finished 5-minute candles at ``at``, None when they don't reach it."""
    import pandas as pd
    if df is None or df.empty:
        return None
    df = df[~df.index.duplicated()].sort_index().between_time("09:15", "15:29")
    df = df[df.index + pd.Timedelta(minutes=5) <= at]
    return df if len(df) and df.index[-1] + pd.Timedelta(minutes=5) == at else None


def checks(df, vol, at, side: str) -> dict:
    """The three checks at a signal: {"range", "adx", "flow"}, None for one that can't be read. ``vol``: the futures' 5-minute volume,
    every monthly contract added up."""
    import numpy as np
    import pandas as pd
    out, way = {"range": None, "adx": None, "flow": None}, 1 if side == "buy" else -1
    df = _done(df, at)
    if df is None or len(df) < 10 * ADX_N:
        return out
    today, c = df[df.index.normalize() == at.normalize()], float(df["close"].iloc[-1])
    first = today.iloc[:RANGE_BARS]
    out["range"] = len(today) >= RANGE_BARS and bool(c > first["high"].max() if way > 0 else c < first["low"].min())
    h, l, pc = df["high"], df["low"], df["close"].shift(1)
    up, dn = h.diff(), -l.diff()
    mean = lambda x: x.ewm(alpha=1 / ADX_N, adjust=False).mean()                       # noqa: E731
    tr = mean(pd.concat([h - l, (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1))
    a, b = mean(up.where((up > dn) & (up > 0), 0.0)) / tr, mean(dn.where((dn > up) & (dn > 0), 0.0)) / tr
    out["adx"] = round(float(mean((100 * (a - b).abs() / (a + b)).fillna(0.0)).iloc[-1]), 1)
    if vol is not None and len(vol):
        last = df.iloc[-FLOW_BARS:]
        v = vol[~vol.index.duplicated()].reindex(last.index)
        if pd.notna(v.iloc[-1]) and v.isna().sum() <= 1 and v.sum() > 0:                # one candle without a trade is none, more is a gap
            out["flow"] = bool(way * float((np.sign(last["close"] - last["open"]) * v.fillna(0.0)).sum()) > 0)
    return out


def _failed(c: dict) -> str | None:
    """Why the checks refuse a signal; None when all three agree."""
    if c["range"] is None or c["adx"] is None:
        return "checks: no candles to check it with"
    no = [*([] if c["range"] else ["inside the first 30 minutes' range"]), *([] if c["adx"] < ADX_MAX else [f"ADX {c['adx']:.1f}, not under {ADX_MAX}"]),
          *([] if c["flow"] else ["no futures volume to check it with" if c["flow"] is None else "the last 30 minutes' volume against it"])]
    return "checks: " + ", ".join(no) if no else None


def look(df, daily, at, side: str, entry: float, stop: float) -> dict:
    """The map at a signal: the trend on 1 hour and 1 day (1 up, -1 down), the nearest zones and the zone plan. ``df``: the index's
    5-minute candles, only those finished by ``at``; ``daily``: its daily ones (index_long.py), only the days before. What there are too
    few candles for is left out."""
    import pandas as pd

    from .. import index_rsi, supply_demand
    if df is None or df.empty:
        return {}
    df = df[~df.index.duplicated()].sort_index().between_time("09:15", "15:29")
    df = df[df.index + pd.Timedelta(minutes=5) <= at]
    if df.empty or df.index[-1].date() != at.date():
        return {}
    way, out = 1 if side == "buy" else -1, {}
    b, end = index_rsi.bars(df, 60)
    hour = b["close"][end <= at]
    day = df["close"].iloc[:0] if daily is None else daily["close"][daily.index.normalize() < at.normalize()].dropna()
    for key, c, n in (("h1", hour, 21), ("d1", day, 20)):
        if len(c) >= n:
            out[key] = 1 if c.iloc[-1] >= c.ewm(span=n, adjust=False).mean().iloc[-1] else -1
    zs = [z for z in supply_demand.board(df, at) if "broke" not in z]
    behind, ahead = ("demand", "supply") if way > 0 else ("supply", "demand")
    near, far = ("low", "high") if way > 0 else ("high", "low")          # of the zone ahead; the one behind is the other way round
    back = min((z for z in zs if z["kind"] == behind and way * (entry - z[near]) > 0), key=lambda z: max(0.0, way * (entry - z[far])), default=None)
    front = min((z for z in zs if z["kind"] == ahead and way * (z[far] - entry) > 0), key=lambda z: way * (z[near] - entry), default=None)
    sl, backed = stop, False
    if back:
        out["behind"] = [back["low"], back["high"]]
        v = round(back[near] - way * BEYOND * entry, 2)
        if MIN_STOP <= 100 * way * (entry - v) / entry <= MAX_STOP:
            sl, backed = v, True
    target = None
    if front:
        out["ahead"] = [front["low"], front["high"]]
        gap = max(0.0, way * (front[near] - entry))
        out["room"] = round(gap / abs(entry - stop), 2)
        target = round(front[near], 2) if gap >= abs(entry - sl) else None       # nearer than the SL: not worth its costs
    out["backed"] = backed
    if backed or target:
        out["plan"] = {"stop": sl, "target": target}
    return out


def _traits(m: dict, side: str) -> list[str]:
    way = 1 if side == "buy" else -1
    out = [f"{k}_{'with' if m[k] == way else 'against'}" for k in ("h1", "d1") if k in m]
    if m:
        out.append("crowded" if m.get("room") is not None and m["room"] < ROOM else "room")
    return out + (["backed"] if m.get("backed") else [])


def _say(m: dict) -> str:
    if not m:
        return "no candles to read the trend and the zones from"
    w = {1: "up", -1: "down", None: "not known"}
    z = lambda k: f"{m[k][0]:,.0f} to {m[k][1]:,.0f}" if k in m else "none"           # noqa: E731
    return f"1-hour trend {w[m.get('h1')]}, daily {w[m.get('d1')]}; zone behind {z('behind')}; zone ahead {z('ahead')}" + (f", {m['room']:.1f}R away" if "room" in m else "")


def _levels(entry: float, stop: float, target: float | None) -> dict:
    return {"stop": stop, "target": target, "stop_pct": round(100 * abs(entry - stop) / entry, 3), "cost_r": round(COST * entry / abs(entry - stop), 3)}


def _volume(fetch, name: str, at):
    """The futures' volume up to the candle that ended at ``at``; asked once more when that one hasn't landed yet."""
    import pandas as pd
    v = None
    for wait in (0, 4):
        _time.sleep(wait)
        try:
            v = fetch(name) if fetch else None
        except Exception as exc:                              # noqa: BLE001
            log.warning("index agent: no futures volume of %s: %s", name, str(exc)[:120])
        if not fetch or (v is not None and at - pd.Timedelta(minutes=5) in v.index):
            break
    return v


def signals_of(board: dict, now: datetime, data: dict | None = None, long: dict | None = None, volume=None, known=frozenset()) -> list[dict]:
    """The board's signals confirmed in the last FRESH_MIN minutes, on 5 and 15 minutes, oldest first. ``data``: the 5-minute
    candles, ``long``: index_long.history()'s, both by the candles' name of the index;
    ``volume(name)``: its futures' 5-minute volume, asked only when there is a signal not in ``known`` (decided before)."""
    import pandas as pd
    day, mins, out, vols = now.date().isoformat(), now.hour * 60 + now.minute, [], {}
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
                sid = f"{day}:{name}:{tf}:{s['side']}:{at}"
                if sid in known:
                    continue
                entry, stop, up = s["price"], s["sl"], s["side"] == "buy"
                when = pd.Timestamp(f"{day} {at}")
                if name not in vols:
                    vols[name] = _volume(volume, FEED[name], when)
                try:
                    m = look((data or {}).get(FEED[name]), ((long or {}).get(FEED[name]) or {}).get(1440), when, s["side"], entry, stop)
                except Exception:                             # noqa: BLE001 - a signal is never lost for its map
                    log.warning("index agent: no map for %s %s", name, at, exc_info=True)
                    m = {}
                try:
                    ck = checks((data or {}).get(FEED[name]), vols[name], when, s["side"])
                except Exception:                             # noqa: BLE001 - not checked: not traded, but followed
                    log.warning("index agent: %s %s not checked", name, at, exc_info=True)
                    ck = {"range": None, "adx": None, "flow": None}
                move = P._at(moves, at)
                t = "early" if at < "10:00" else "mid" if at < "11:00" else "late"
                out.append({"id": sid, "source": src, "sym": name, "px": PX[name], "unit": "", "side": s["side"], "at": at,
                            "entry": entry, **_levels(entry, stop, None), "option": s.get("option"), "map": m, "checks": ck,
                            "traits": [t, "with" if abs(move) <= 0.05 or (move > 0) == up else "against", "buys" if up else "sells", *_traits(m, s["side"])]})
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
    """Every open trade's SL moved up behind the price, and the plan not taken's. True when one moved."""
    moved = False
    charts = {r["name"]: (r["tf"].get("5") or {}).get("chart") for r in board.get("rows") or []}
    for rec in (book.get("today") or {}).get("signals") or []:
        chart, way = charts.get(rec["sym"]), 1 if rec["side"] == "buy" else -1
        for x in (rec, rec.get("alt")):
            if not chart or not x or x["state"] != "open" or not rec.get("trails"):
                continue
            new, old = trail_of({**rec, "stop": x["stop"]}, chart), x.get("trail")
            if new is None or (old is not None and way * (new - old) <= 0):
                continue
            x["trail"], moved = new, True
            if x is not rec:
                continue
            made = way * (new - rec["entry"]) / abs(rec["entry"] - rec["stop"])
            step = ["Trailing SL", True, f"SL moved to {new} after the {chart['t'][-1][7:]} candle ({made:+.2f}R if hit, before costs)"]
            if rec["trace"][-1][0] == "Trailing SL":
                rec["trace"][-1] = step
            else:
                rec["trace"].append(step)
    return moved


def decide(book: dict, st: L.State, s: dict, now: datetime, guard: L.Guard = L.Guard()) -> dict:
    """One signal at the moment it comes: Scout, Map, Checks, Analyst, Risk guard, the paper trade. {} when it was decided already."""
    t = V._today(book, now.date().isoformat())
    if any(x["id"] == s["id"] for x in t["signals"]):
        return {}
    zone, use, alt = (s.get("map") or {}).get("plan"), "candle", None
    if zone:
        zone = _levels(s["entry"], zone["stop"], zone["target"])
        alt = {"plan": "zone", **zone, "state": "open"}
        if book.get("plan") == "zone":
            use, alt = "zone", {"plan": "candle", **{k: s[k] for k in zone}, "state": "open"}
            s = {**s, **zone}
    ru, score = st.rules[s["source"]], st.scores[s["source"]].expect(s["traits"])
    trace = [["Scout", True, f'{SOURCES[s["source"]]}: {s["side"]} {s["sym"]} at {s["at"]}, entry {s["entry"]}, stop {s["stop"]}'], ["Map", True, _say(s.get("map") or {})]]
    passed = not (why := _failed(s["checks"]))
    trace.append(["Checks", passed, why or f"outside the first 30 minutes' range; ADX {s['checks']['adx']:.0f}, under {ADX_MAX}; the last 30 minutes' volume its way"])
    if not why:
        why = ru.why_not(s["traits"], score)
        trace.append(["Analyst", not why, f"score {score:+.2f}R; " + (why or f"rules v{ru.v}: pass")])
    if not why:
        if s["stop_pct"] < MIN_STOP:
            why = f"its stop is only {s['stop_pct']:.3f}% away, under {MIN_STOP:g}%"
        elif t["tot"] <= guard.stop_day_r:
            why = "day stopped at -2R"
        elif t["n"] >= guard.max_trades:
            why = f"{guard.max_trades} trades already today"
        elif s["at"] >= V.LAST_ENTRY:
            why = f"no new trade from {V.LAST_ENTRY}"
        elif any(x["taken"] and x["state"] == "open" for x in t["signals"]):
            why = f"already in a trade on {s['sym']}"
        trace.append(["Risk guard", not why, why or f'trade {t["n"] + 1} of {guard.max_trades}, day {t["tot"]:+.2f}R'])
    opt = None
    if not why:
        opt = O.buy(s, now)
        if not opt:
            why = "no live price for its option"
        elif opt["cost"] > book["paper"]["equity"]:
            why, opt = f"one lot of {opt['label']} costs ₹{opt['cost']:,.0f}, more than the capital", None
        if why:
            trace.append(["Trade", False, why])
    rec = {**s, "plan": use, "alt": alt, "trails": True, "lesson": passed and s["stop_pct"] >= MIN_STOP, "score": round(score, 3), "taken": not why, "why": why, "state": "open",
           "decided": now.timestamp(), "trace": trace}
    if not why:
        t["n"] += 1
        rec["opt"] = opt
        trace.append(["Trade", True, f"paper: bought 1 lot ({opt['lot']}) {opt['label']} at ₹{opt['buy']:,.2f}, ₹{opt['cost']:,.0f} ({now:%H:%M:%S}). Sold when {s['sym']} reaches {s['stop']}"
                      + (f" or the target {s['target']}" if s["target"] else "") + f", trailing after +{TRAIL_FROM:g}R; {PLANS[use]}"])
    t["signals"].append(rec)
    return rec


def watch_alt(book: dict, px: dict, now: datetime, close: bool = False) -> bool:
    """The plan not taken, followed like the other (V.watch) for the Friday comparison only. True when one ended."""
    ended = False
    for rec in (book.get("today") or {}).get("signals") or []:
        a = rec.get("alt")
        if not a or a["state"] != "open":
            continue
        last, way = (px.get(rec["px"]) or [None])[0], 1 if rec["side"] == "buy" else -1
        if close or now.time() >= V.OUT_AT:
            out = last or a.get("now") or rec["entry"]
        elif last is None:
            continue
        elif a.get("trail") and way * (last - a["trail"]) <= 0:
            out = last
        elif way * (last - a["stop"]) <= 0:
            out = a["stop"]
        elif a["target"] and way * (last - a["target"]) >= 0:
            out = a["target"]
        else:
            a["now"] = last
            continue
        a.update(state="closed", r=round(way * (out - rec["entry"]) / abs(rec["entry"] - a["stop"]) - a["cost_r"], 3))
        ended = True
    return ended


def _propose(journal: list[dict], rules: dict[str, L.Rules], days: list[str]) -> list[L.Proposal]:
    return L.propose(journal, rules, days, SOURCES, INDEX_TRAITS, {})


def plan_exam(book: dict, day: str) -> dict | None:
    """Fridays: the SL and target plan that made more on the last WINDOW days' signals. None: too few signals to say."""
    use = book.get("plan", "candle")
    other = "zone" if use == "candle" else "candle"
    days = set(sorted({e["day"] for e in book["journal"]} | {day})[-L.WINDOW:])
    gain = [x[other] - x[use] for x in book["plans"] if x["day"] in days]
    if len(gain) < PLAN_N:
        return None
    h = len(gain) // 2
    ok = sum(gain) >= PLAN_BY and sum(gain[:h]) > 0 and sum(gain[h:]) > 0
    line = {"source": None, "kind": "plan", "why": f"{PLANS[other]}: {sum(gain):+.2f}R against the plan in use, on the same {len(gain)} signals.", "adopted": ok,
            "exam": "better in both halves: now in use" if ok else f"needs {PLAN_BY:+.0f}R and both halves better: not changed"}
    if ok:
        book["plan"] = other
        book["history"].insert(0, {"day": day, **line})
    return line


def checks_line(book: dict, day: str) -> dict | None:
    """Fridays, for the owner to see: what passed the checks against what they refused. The checks change only by hand."""
    got = [s for d in book["days"][-L.WINDOW + 1:] + [{"signals": book["today"]["signals"]}] for s in d["signals"] if s.get("checks") and s["stop_pct"] >= MIN_STOP and s.get("r") is not None]
    yes, no = ([s["r"] for s in got if (_failed(s["checks"]) is None) == w] for w in (True, False))
    if not got:
        return None
    say = lambda x: f"{len(x)} signals, {sum(x) / len(x):+.2f}R each" if x else "no signals"                 # noqa: E731
    return {"source": None, "kind": "checks", "why": f"The three checks: passed {say(yes)}; refused {say(no)}.", "adopted": False, "exam": "to look at only: the checks don't change by themselves"}


def close_day(book: dict, st: L.State) -> dict | None:
    """The day under "today" joins the record; the weekly exam on Fridays. Anything still open goes out at its last price."""
    t = book.get("today")
    if not t:
        return None
    for rec in t["signals"]:
        if rec["state"] == "open":
            V.settle(book, st, rec, rec.get("now") or rec["entry"], "squared off", "15:14", O.sell)       # its option at the last price seen
    watch_alt(book, {}, datetime.fromisoformat(t["day"]), close=True)
    book["plans"] = (book["plans"] + [{"day": t["day"], x["plan"]: x["r"], x["alt"]["plan"]: x["alt"]["r"]} for x in t["signals"] if x.get("alt") and x.get("lesson")])[-2000:]
    line = checks_line(book, t["day"])
    book.pop("today")
    rec = {"day": t["day"], "signals": t["signals"], "paper": t["paper"], "live": t["live"]}
    if date.fromisoformat(t["day"]).weekday() == 4:
        rec["exam"] = P.weekly(book, st, t["day"], _propose, L.Guard())
        rec["exam"] += [x for x in (plan_exam(book, t["day"]), line) if x]
    book["days"] = (book["days"] + [rec])[-P.KEEP_DAYS:]
    book["booked"] = (book["booked"] + [t["day"]])[-400:]
    book["journal"] = book["journal"][-6000:]
    return rec


# ---- in the publisher ---------------------------------------------------------------------------------------------

def _book(k: str, now: datetime) -> tuple[dict, L.State]:
    """The book; a new agent's first day is set as soon as the publisher runs it (tick), so an evening's update trades the
    next morning. As the stock agent: from the next open, with no past."""
    new = not paths(k)[0].exists()
    book, st = _open(k)
    if new or not book["started"]:
        book["started"] = book["started"] or P.start_day(now)
        _save(k, book, st)
    return book, st


def on_board(board: dict, now: datetime, data: dict | None = None, long: dict | None = None, volume=None) -> None:
    """Each new MACD + RSI board: decide on what was just confirmed, each index in its own book. Never raises: the board's own work goes on."""
    try:
        known = {s["id"] for k in BOOKS for s in (_open(k)[0].get("today") or {}).get("signals") or []}
        found = signals_of(board, now, data, long, volume, known)
    except Exception:                                         # noqa: BLE001
        log.exception("index agent: board not read")
        return
    for k, name in BOOKS.items():
        try:
            _on_board(k, board, [s for s in found if s["sym"] == name], now)
        except Exception:                                     # noqa: BLE001 - one index never stops the other
            log.exception("index agent: %s not decided", name)


def _on_board(k: str, board: dict, found: list[dict], now: datetime) -> None:
    day, taken = now.date().isoformat(), []
    with _LOCK:
        book, st = _book(k, now)
        if day < book["started"] or day in book["booked"]:
            return
        moved = (book.get("today") or {}).get("day") == day and trail(book, board)
        if found and (book.get("today") or {}).get("day", day) != day:     # a day that was never closed (the publisher was down)
            close_day(book, st)
        done = [r for s in found if (r := decide(book, st, s, now))]
        if done or moved:
            _save(k, book, st)
        taken = [r for r in done if r["taken"]]
    for r in taken:
        V._tell(f"Index paper: bought {r['opt']['label']} at ₹{r['opt']['buy']:,.2f} ({r['sym']} {r['side']}, {SOURCES[r['source']]}) at {r['entry']}, stop {r['stop']}, "
                + (f"target {r['target']}, " if r["target"] else "") + f"trailing after +{TRAIL_FROM:g}R ({r['at']}).")


def tick(now: datetime | None = None) -> None:
    """Every CHECK_S: open signals against the live price; after BOOK_AT the day is closed."""
    from .. import live_px
    from ..config import IST
    now = now or datetime.now(IST)
    px, ended, late = live_px.PX.snapshot() or {}, [], _time.time() - _SAVED["t"] >= SAVE_S
    if late and now.time() < V.OUT_AT:
        prem = O.prices([s["opt"]["symbol"] for k in BOOKS for s in _holding(k, now)])
    else:
        prem = {}
    for k in BOOKS:
        try:
            ended += _tick(k, px, now, late, prem)
        except Exception:                                     # noqa: BLE001
            log.exception("index agent: %s not followed", BOOKS[k])
    if late:
        _SAVED["t"] = _time.time()
    for r in ended:
        if r["taken"]:
            o = r.get("opt")
            V._tell(f"Index {r['sym']} {r['ended']}: " + (f"{o['label']} {'+' if o['net'] >= 0 else '−'}₹{abs(o['net']):,.0f} after charges, " if o else "") + f"{r['r']:+.2f}R on the index.")


def _holding(k: str, now: datetime) -> list[dict]:
    t = _open(k)[0].get("today") or {}
    return [s for s in t.get("signals") or [] if t["day"] == now.date().isoformat() and s["taken"] and s["state"] == "open" and s.get("opt")]


def _tick(k: str, px: dict, now: datetime, late: bool, prem: dict) -> list[dict]:
    with _LOCK:
        book, st = _book(k, now)
        t = book.get("today")
        if not t or t["day"] != now.date().isoformat():
            return []
        close = now.time() >= P.BOOK_AT
        if not close and not any(x["state"] == "open" or (x.get("alt") or {}).get("state") == "open" for x in t["signals"]):
            return []
        for s in t["signals"]:
            if s["taken"] and s["state"] == "open" and (v := prem.get((s.get("opt") or {}).get("symbol"))):
                s["opt"].update(now=v, now_at=now.strftime("%H:%M"))
        ended = V.watch(book, st, px, now, lambda rec: O.sell(rec, now if now.time() < SHUT else None))
        other = watch_alt(book, px, now)
        if close:
            close_day(book, st)
        if ended or other or close or late:
            _save(k, book, st)
    return ended


def _loop() -> None:
    while True:
        try:
            tick()
        except Exception:                                     # noqa: BLE001
            log.exception("index agent: tick failed")
        _time.sleep(V.CHECK_S)


def start() -> None:
    threading.Thread(target=_loop, name="panda-index", daemon=True).start()


def _paper(p: dict) -> dict:
    return {**p, "win_rate": round(100 * p["wins"] / p["trades"]) if p["trades"] else None}


def _together(a: dict | None, b: dict | None) -> dict | None:
    """Two books' records of one day as one."""
    if not a or not b:
        return a or b
    return {**a, "signals": sorted(a["signals"] + b["signals"], key=lambda s: s["at"]), "paper": {k: a["paper"][k] + b["paper"][k] for k in a["paper"]},
            **({"exam": a.get("exam", []) + b.get("exam", [])} if a.get("exam") or b.get("exam") else {})}


def view() -> dict:
    """``books``: each index as panda.view(), without the live part. Beside it both as one, as it was before they were split: the
    phone apps already out read that."""
    books = {}
    for k, name in BOOKS.items():
        b, st = _open(k)
        books[k] = {
            "sym": name, "started": b["started"], "paper": _paper(b["paper"]), "options_from": b["options_from"], "before": b["before"], "plan": b["plan"], "plan_name": PLANS[b["plan"]],
            "sources": {s: {"name": SOURCES[s], "on": st.rules[s].on, "v": st.rules[s].v, "stop": [NAMES.get(t, t) for t in st.rules[s].stop],
                            "g": round(st.scores[s].g, 3), "w": {NAMES.get(t, t): round(v, 3) for t, v in sorted(st.scores[s].w.items())}} for s in SOURCES},
            "today": b.get("today"), "days": b["days"][-10:][::-1], "history": b["history"][:30],
        }
    one, two = books.values()
    days = {d: _together(*(next((x for x in b["days"] if x["day"] == d), None) for b in (one, two))) for d in {x["day"] for b in (one, two) for x in b["days"]}}
    now = [b["today"] for b in (one, two) if b["today"]]
    now = [t for t in now if t["day"] == max(x["day"] for x in now)]
    return {
        "name": NAME, "started": min((b["started"] for b in (one, two) if b["started"]), default=None), "stages": STAGES, "books": books,
        "paper": _paper({k: one["paper"][k] + two["paper"][k] for k in ("capital", "equity", "trades", "wins", "r", "net")}),
        "sources": {f"{k}:{s}": {**v, "name": f"{b['sym']} · {v['name']}"} for k, b in books.items() for s, v in b["sources"].items()},
        "today": _together(now[0], now[1] if len(now) > 1 else None) if now else None, "days": [days[d] for d in sorted(days, reverse=True)][:10],
        "history": sorted(({**h, "why": f"{b['sym']}: {h['why']}"} for b in (one, two) for h in b["history"] if h.get("kind") != "plan"), key=lambda h: h["day"], reverse=True)[:30],
    }
