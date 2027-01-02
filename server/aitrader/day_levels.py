"""The day's map of NIFTY 50 and BANK NIFTY, for the Levels page (user, 31 Dec 2026: "in new page … can we conclude what we need every
day to predict levels or lines? can we make an analyzer … which everyday help us"). Counted, no Claude. Nothing here is a signal.

    RANGE   how far the index usually goes from the last close (before the open) or from the open (after it), in average days: the
            high less the low of the last ADR days. REACH: the share of days in 2021-26 that went at least that far
    LINES   the ones traders draw: yesterday's high, low, close; the pivot, R1, R2, S1, S2 and the CPR; 5- and 20-day highs and lows;
            the 20- and 50-day EMA; round numbers. Lines within SAME of an average day are one level
    TESTED  runs/level_study.py: on its first touch a line held no more often than a random price nearby (about 47 %
            each), and lines that meet did no better (runs/day_levels_check.py). A place to plan a stop or a target, not a wall
    OPTIONS the strikes with the most open calls and puts (index_depth.py). No past data: not tested
    BLOCKS  demand and supply zones (supply_demand.py), beside the lines and out of their score
    SCORE   the last PAST days, drawn as they would have been before their open, and what became of each: every day, good or bad

Saved as "/api/levels": with every 5-minute index board (publisher.save_index_rsi) and at EXTRA, when the official closes are out.
"""
from __future__ import annotations

import logging
import threading
import time as _time
from datetime import date, datetime, time, timedelta

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger("aitrader.day_levels")

KEY = "/api/levels"
INDEX = {"NIFTY 50": ("NIFTY 50", "NIFTY", "^NSEI", 100), "NIFTY BANK": ("BANK NIFTY", "BANKNIFTY", "^NSEBANK", 500)}   # the candles' name: the page's, NSE's, Yahoo's, the round step
ADR, SAME, STEP, SIDE, PAST = 14, 0.05, 0.2, 4, 10
FIB = (23.6, 38.2, 50.0, 61.8, 78.6)
FAR = 1.5                                                              # average days from the last price: further lines are not shown
CLOSED = time(15, 30)
EXTRA = (time(8, 30), time(16, 0), time(19, 50))
# runs/level_reach.py, 1,462 days of both, 2021-26: % of days that went at least 0, 0.1, 0.2 … 2.0 average days up / down
REACH = {"close": {"up": [86, 82, 75, 66, 57, 48, 40, 32, 26, 21, 17, 13, 11, 9, 7, 6, 4, 3, 3, 2, 2], "down": [80, 73, 66, 58, 50, 44, 37, 31, 25, 21, 18, 15, 12, 10, 9, 7, 6, 5, 4, 3, 3]},
         "open": {"up": [100, 81, 67, 54, 44, 35, 27, 21, 17, 12, 10, 7, 6, 4, 3, 3, 2, 1, 1, 1, 0], "down": [100, 91, 81, 68, 56, 46, 37, 29, 24, 19, 15, 12, 9, 8, 6, 5, 4, 3, 2, 2, 2]}}
USUAL = {"close": {"up": (0.48, 0.92), "down": (0.40, 0.94)}, "open": {"up": (0.34, 0.73), "down": (0.46, 0.87)}}      # half the days, 8 days of 10


def daily(df5: pd.DataFrame, older: pd.DataFrame | None = None, official: dict | None = None) -> pd.DataFrame:
    """Finished or running days: high, low, close, open. The 5-minute candles over ``older`` (Yahoo's), NSE's own over both."""
    g = df5.groupby(df5.index.normalize())
    d = pd.DataFrame({"open": g["open"].first(), "high": g["high"].max(), "low": g["low"].min(), "close": g["close"].last()})
    if older is not None and len(older):
        d = pd.concat([older.loc[older.index < d.index[0], ["open", "high", "low", "close"]].astype(float), d])
    for day, (h, l, c) in (official or {}).items():
        t = pd.Timestamp(day)
        if t in d.index:
            d.loc[t, ["high", "low", "close"]] = [max(h, c), min(l, c), c]
    return d


def lines(d: pd.DataFrame, step: float) -> list[tuple[str, float]]:
    """Every line for the day after the last one of ``d``."""
    p, w5, w20 = d.iloc[-1], d.iloc[-5:], d.iloc[-20:]
    h, l, c = float(p["high"]), float(p["low"]), float(p["close"])
    pv, mid = (h + l + c) / 3, (h + l) / 2
    ema = lambda n: float(d["close"].ewm(span=n, adjust=False).mean().iloc[-1])  # noqa: E731
    out = [("last day's high", h), ("last day's low", l), ("last day's close", c), ("pivot", pv), ("R1", 2 * pv - l), ("S1", 2 * pv - h), ("R2", pv + h - l), ("S2", pv - h + l),
           ("CPR top", max(mid, 2 * pv - mid)), ("CPR bottom", min(mid, 2 * pv - mid)), ("5-day high", float(w5["high"].max())), ("5-day low", float(w5["low"].min())),
           ("20-day high", float(w20["high"].max())), ("20-day low", float(w20["low"].min())), ("20-day EMA", ema(20))]
    if len(d) >= 100:
        out.append(("50-day EMA", ema(50)))
    return out + [("round number", (np.floor(c / step - 0.001) + i) * step) for i in range(-1, 4)]


def zones(ls: list[tuple[str, float]], adr: float) -> list[dict]:
    """Lines within 2 x SAME of an average day of the first of their group, as one level: [{price, why}], from the bottom up."""
    out: list[dict] = []
    for why, v in sorted(ls, key=lambda x: x[1]):
        if out and v - out[-1]["at"][0] <= 2 * SAME * adr:
            out[-1]["at"].append(v)
            out[-1]["why"].append(why)
        else:
            out.append({"at": [v], "why": [why]})
    # a round number beside a real line only marks the same place: it moves neither its price nor its name
    real = [[(v, w) for v, w in zip(z["at"], z["why"]) if w != "round number"] or list(zip(z["at"], z["why"])) for z in out]
    return [{"price": round(float(np.mean([v for v, _ in z])), 2), "why": list(dict.fromkeys(w for _, w in z))} for z in real]


def fib(day5: pd.DataFrame, high: float, low: float) -> tuple[str, list[float]]:
    """The last day's move retraced: ("fell" / "rose", the FIB prices). It fell if its low came after its high: the levels count up from
    the low; else down from the high. Shown because asked for (user, 31 Dec 2026: "also add fib levels"): on 2021-26 price turned back at
    them 49 times of 100, as at a random price nearby (runs/flip_fib_study.py), so they stay out of the lines and of the score."""
    fell = int(np.argmin(day5["low"].to_numpy(float))) >= int(np.argmax(day5["high"].to_numpy(float)))
    return ("fell", [round(low + f / 100 * (high - low), 2) for f in FIB]) if fell else ("rose", [round(high - f / 100 * (high - low), 2) for f in FIB])


def fib_map(day5: pd.DataFrame, end: pd.Series, p: dict, live: pd.DataFrame | None = None) -> dict:
    """The day's Fibonacci levels beside its plan ``p``; ``live``: its own candles so far, or all of them for a finished day."""
    way, vs = fib(day5, float(end["high"]), float(end["low"]))
    out = {"way": way, "high": round(float(end["high"]), 2), "low": round(float(end["low"]), 2), "levels": []}
    for f, v in zip(FIB, vs):
        d = v - p["ref"]
        side = "up" if d > 0 else "down"
        z = {"pct": f, "price": v, "side": side, "reach": reach(p["from"], side, abs(d) / p["adr"])}
        if live is not None and len(live):
            state, i = touch(float(live["open"].iloc[0]), live["high"].to_numpy(float), live["low"].to_numpy(float), v, STEP * p["adr"])
            if state:
                z.update(state=state, at=live.index[i].strftime("%H:%M"))
        out["levels"].append(z)
    return out


def reach(kind: str, way: str, x: float) -> int:
    return int(round(float(np.interp(x, np.arange(21) / 10, REACH[kind][way]))))


def touch(o: float, h: np.ndarray, l: np.ndarray, v: float, step: float) -> tuple[str | None, int | None]:
    """What became of a level at its first touch, coming from the open: ("held" / "broke" / "testing", the candle it was touched on),
    (None, None) untouched. Held: ``step`` back before ``step`` beyond; the touching candle can only show a break."""
    up = v > o
    hit = np.flatnonzero(h >= v if up else l <= v)
    if not len(hit):
        return None, None
    i = int(hit[0])
    for k in range(i, len(h)):
        if (h[k] >= v + step) if up else (l[k] <= v - step):
            return "broke", i
        if k > i and ((l[k] <= v - step) if up else (h[k] >= v + step)):
            return "held", i
    return "testing", i


def plan(before: pd.DataFrame, step: float, day5: pd.DataFrame | None = None) -> dict:
    """The map of the day after ``before``; ``day5``: that day's candles so far."""
    adr = float((before["high"] - before["low"]).iloc[-ADR:].mean())
    close = float(before["close"].iloc[-1])
    live = day5 is not None and len(day5) > 0
    kind, ref = ("open", float(day5["open"].iloc[0])) if live else ("close", close)
    out = {"from": kind, "ref": round(ref, 2), "close": round(close, 2), "adr": round(adr, 2), "range": {w: [round(ref + s * u * adr, 2) for u in USUAL[kind][w]] for w, s in (("up", 1), ("down", -1))}}
    o, h, l = (day5[k].to_numpy(float) for k in ("open", "high", "low")) if live else (None, None, None)
    zs = []
    # before the open the distances start at the last close: it is no level of its own then
    for z in zones([x for x in lines(before, step) if live or x[0] != "last day's close"], adr):
        d = z["price"] - ref
        if abs(d) > FAR * adr or abs(d) < 0.02 * adr:
            continue
        way = "up" if d > 0 else "down"
        z = {**z, "side": way, "reach": reach(kind, way, abs(d) / adr)}
        if live:
            state, i = touch(o[0], h, l, z["price"], STEP * adr)
            if state:
                z.update(state=state, at=day5.index[i].strftime("%H:%M"))
        zs.append(z)
    out["zones"] = zs
    if live:
        px = float(day5["close"].iloc[-1])
        out["now"] = {"px": round(px, 2), "at": (day5.index[-1] + pd.Timedelta(minutes=5)).strftime("%H:%M"), "high": round(float(h.max()), 2), "low": round(float(l.min()), 2), "used": round(100 * float(h.max() - l.min()) / adr)}
    return out


def score(before: pd.DataFrame, step: float, day5: pd.DataFrame, end: pd.Series | None = None) -> dict:
    """A finished day against its map as it stood before the open: did it stay inside, what became of each level it met.
    ``end``: the day's own daily candle, with NSE's official close; without it the 5-minute candles say it."""
    p, o = plan(before, step), float(day5["open"].iloc[0])
    h, l = day5["high"].to_numpy(float), day5["low"].to_numpy(float)
    top, low, close = (float(end[k]) for k in ("high", "low", "close")) if end is not None else (float(h.max()), float(l.min()), float(day5["close"].iloc[-1]))
    met = [(z["why"], touch(o, h, l, z["price"], STEP * p["adr"])[0]) for z in p["zones"]]
    got = [s for _, s in met]
    ls, r = dict(lines(before, step)), p["range"]
    return {"day": day5.index[0].date().isoformat(), "up": top <= r["up"][1], "down": low >= r["down"][1],
            "held": got.count("held"), "broke": got.count("broke"), "used": round(100 * (top - low) / p["adr"]),
            "map": [round(v, 2) for v in (r["down"][1], ls["S1"], ls["pivot"], ls["R1"], r["up"][1])], "prev": [round(ls["last day's low"], 2), round(ls["last day's high"], 2)],
            "low": round(low, 2), "high": round(top, 2), "close": round(close, 2), "chg": round(100 * (close / p["ref"] - 1), 2),
            "met": [[w, s] for why, s in met if s in ("held", "broke") for w in why]}


def near(zs: list[dict], px: float) -> list[dict]:
    """The SIDE nearest levels above and below, any touched one kept, from the top down."""
    up = sorted((z for z in zs if z["price"] >= px), key=lambda z: z["price"])
    dn = sorted((z for z in zs if z["price"] < px), key=lambda z: -z["price"])
    keep = [z for side in (up, dn) for i, z in enumerate(side) if i < SIDE or z.get("state")]
    return sorted(keep, key=lambda z: -z["price"])


def board(data: dict[str, pd.DataFrame], older: dict, now: datetime, official: dict | None = None, holidays: set[str] = frozenset(), oi: dict | None = None) -> dict:
    """``older``: Yahoo's daily candles; ``official``: outlook.py's sessions, {day: {NIFTY: [high, low, close]}}."""
    from . import supply_demand
    from .outlook import next_day
    rows, at = [], pd.Timestamp(now).tz_localize(None)
    for name, (shown, under, _, step) in INDEX.items():
        df = data.get(name)
        if df is None or df.empty:
            continue
        df = df[~df.index.duplicated()].sort_index().between_time("09:15", "15:29")
        df = df[df.index + pd.Timedelta(minutes=5) <= at]
        d = daily(df, older.get(name), {k: v[under] for k, v in (official or {}).items() if under in v})
        if len(d) < 21:
            continue
        last = d.index[-1]
        today = last.date() == now.date() and now.time() < CLOSED       # the running day; after its close, the next one's map
        day5 = df[df.index.normalize() == last]
        p = plan(d.iloc[:-1], step, day5) if today else plan(d, step)
        target = now.date() if today else now.date() if now.time() < CLOSED and now.weekday() < 5 and now.date().isoformat() not in holidays and last.date() < now.date() else next_day(now.date(), holidays)
        done = [t for t in dict.fromkeys(df.index.normalize()) if not (today and t == last)][-PAST:]
        past = [score(d[d.index < t], step, df[df.index.normalize() == t], d.loc[t]) for t in done if (d.index < t).sum() >= 21]
        G = {t: g for t, g in df.groupby(df.index.normalize())}
        for s in past:
            t = pd.Timestamp(s["day"])
            b = d.index[d.index < t][-1]
            if b in G:
                s["fib"] = {"way": (m := fib_map(G[b], d.loc[b], plan(d[d.index < t], step), G[t]))["way"], "levels": [[z["price"], z.get("state")] for z in m["levels"]]}
        ls = dict(lines(d.iloc[:-1] if today else d, step))
        p["pivots"] = {k: round(ls[v], 2) for k, v in (("P", "pivot"), ("R1", "R1"), ("R2", "R2"), ("S1", "S1"), ("S2", "S2"))}     # each on its own, for the chart
        b = d.index[-2] if today else last
        if b in G:
            p["fib"] = fib_map(G[b], d.loc[b], p, day5 if today else None)
        rows.append({"name": shown, "day": target.isoformat(), "last_day": (d.index[-2] if today else last).date().isoformat(), **p, "zones": near(p["zones"], p["now"]["px"] if today else p["ref"]),
                     **({"oi": oi[shown]} if (oi or {}).get(shown) else {}), "blocks": supply_demand.board(df, at), "candles": supply_demand.chart(df), "past": past[::-1]})
    return {"ok": True, "computed": now.strftime("%Y-%m-%d %H:%M"), "rows": rows} if rows else {"ok": False, "error": "no index candles yet"}


# ---- in the publisher

_OI: dict = {"t": 0.0, "v": {}}
_HOL: dict = {"day": None, "v": set()}
_LOCK = threading.Lock()


def _options(prices: dict[str, float], today: date) -> dict:
    """{index: {expiry, left, pcr, calls, puts}}, asked again after 10 minutes; what fails is left out."""
    if _time.time() - _OI["t"] < 600:
        return _OI["v"]
    from . import index_depth, index_options
    from .scanner import _groww
    out = {}
    try:
        g, rows = _groww(), index_options.contracts(today)
        for name, px in prices.items():
            o = index_depth.options(g, {"option": index_options.pick(name, "buy", px, today, rows)}, today)
            if o:
                out[name] = {k: o[k] for k in ("expiry", "left", "pcr", "calls", "puts")}
    except Exception as exc:                                           # noqa: BLE001
        log.info("levels: no options (%s)", str(exc)[:100])
    if out:
        _OI.update(t=_time.time(), v=out)
    return out or _OI["v"]


def save(sb, indices) -> None:
    """Never raises."""
    try:
        from . import outlook, world
        with _LOCK:
            now = datetime.now(IST)
            data = indices.get()
            if _HOL["day"] != now.date():
                try:
                    _HOL.update(day=now.date(), v=outlook._holidays(world._nse))
                except Exception as exc:                               # noqa: BLE001 - weekends only, then
                    log.info("levels: no holidays (%s)", str(exc)[:80])
            older = {n: d for n in INDEX if (d := indices.daily(n)) is not None}
            px = {INDEX[n][0]: float(d["close"].iloc[-1]) for n, d in data.items() if n in INDEX and len(d)}
            out = board(data, older, now, outlook.load()["sessions"], _HOL["v"], _options(px, now.date()))
            if out["ok"]:
                sb.put(KEY, out)
    except Exception as exc:                                           # noqa: BLE001
        log.info("levels skipped: %s", str(exc)[:160], exc_info=True)


def start(sb, indices) -> None:
    """At EXTRA: before the open, after the close, and once the evening's figures are out."""
    def go() -> None:
        done = None
        while True:
            _time.sleep(30)
            now = datetime.now(IST)
            slot = next((t for t in reversed(EXTRA) if now.time() >= t), None)
            if slot and now.weekday() < 5 and (now.date(), slot) != done and now - datetime.combine(now.date(), slot, IST) < timedelta(minutes=5):
                done = (now.date(), slot)
                save(sb, indices)
    threading.Thread(target=go, daemon=True, name="day-levels").start()
