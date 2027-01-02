"""Demand and supply zones of an index, for the Levels page (user, 1 Jan 2027: "can we know demand and supply zone?"). Where price paused
and then left fast: a guess from the candles' shape at where orders wait, not the orders themselves.

    PAUSE   1 to 3 candles of 15 minutes, each at most QUIET of the average candle of the SPAN before, together at most TALL of it
    LEFT    a close LEAVE average candles beyond the pause, within 3 candles: above it a demand zone, below it a supply zone
    TESTED  runs/zone_study.py, 2021-26, both indexes, 1,919 first returns, the stop just beyond the zone: a target as far as the stop was
            met 46 times of 100, at a random band the same distance away 45; twice as far 32 and 31. No edge: a place to watch, not a signal
"""
from __future__ import annotations

import pandas as pd

SPAN, QUIET, TALL, LEAVE = 50, 0.8, 1.2, 2.0
SIDE = 3                                                               # zones shown above and below
DAYS = 15                                                              # sessions on the page's chart (user, 1 Jan 2027: "can you create chart with demand and supply zones?")


def _all(df5: pd.DataFrame) -> list[dict]:
    """The 15-minute candles, the running one too; ``i``: the last 5-minute candle in each."""
    out: list[dict] = []
    for i, (t, o, h, l, c) in enumerate(zip(df5.index, df5["open"].to_numpy(float), df5["high"].to_numpy(float), df5["low"].to_numpy(float), df5["close"].to_numpy(float))):
        k = t.floor("15min")
        if out and out[-1]["t"] == k:
            out[-1].update(h=max(out[-1]["h"], h), l=min(out[-1]["l"], l), c=c, i=i)
        else:
            out.append({"t": k, "o": o, "h": h, "l": l, "c": c, "i": i})
    return out


def groups(df5: pd.DataFrame, at: pd.Timestamp) -> list[dict]:
    """The finished ones at ``at``: only they make a zone."""
    return [g for g in _all(df5) if g["t"] + pd.Timedelta(minutes=15) <= at]


def chart(df5: pd.DataFrame) -> list[list]:
    """[["YYYY-MM-DD HH:MM", open, high, low, close]] of the last DAYS sessions, for the page to draw the zones on."""
    days = df5.index.normalize().unique()[-DAYS:]
    return [[f"{g['t']:%Y-%m-%d %H:%M}", *(round(g[k], 1) for k in "ohlc")] for g in _all(df5[df5.index >= days[0]])] if len(days) else []


def find(g: list[dict]) -> list[dict]:
    out, last = [], -1
    for j in range(SPAN + 1, len(g) - 1):
        a = sum(x["h"] - x["l"] for x in g[j - SPAN:j]) / SPAN
        for n in (3, 2, 1):
            base = g[j - n + 1:j + 1]
            lo, hi = min(x["l"] for x in base), max(x["h"] for x in base)
            if j - n < last or hi - lo > TALL * a or any(x["h"] - x["l"] > QUIET * a for x in base):
                continue
            k = next((k for k in range(j + 1, min(j + 4, len(g))) if g[k]["c"] - hi >= LEAVE * a or lo - g[k]["c"] >= LEAVE * a), None)
            if k is not None:
                out.append({"kind": "demand" if g[k]["c"] > hi else "supply", "lo": lo, "hi": hi, "t": base[0]["t"], "i": g[k]["i"]})
                last = j
                break
    return out


def board(df5: pd.DataFrame, at: pd.Timestamp) -> list[dict]:
    """The SIDE nearest zones still standing on each side, overlapping ones as one, and those that broke on the last day; from the top down.
    Broke: a 5-minute close beyond the far edge. ``back``: how often price has come back into it since."""
    if df5.empty:
        return []
    h, l, c = (df5[k].to_numpy(float) for k in ("high", "low", "close"))
    px, day = c[-1], df5.index[-1].normalize()
    stand: list[dict] = []
    broke: list[dict] = []
    for z in find(groups(df5, at)):
        up, s = z["kind"] == "demand", z["i"] + 1
        z["back"], z["last"], z["from"], end = 0, None, z["t"], None
        for k in range(s, len(c)):
            if (l[k] <= z["hi"] < l[k - 1]) if up else (h[k] >= z["lo"] > h[k - 1]):
                z["back"], z["last"] = z["back"] + 1, df5.index[k]
            if c[k] < z["lo"] if up else c[k] > z["hi"]:
                end = df5.index[k]
                break
        if end is None:
            stand.append(z)
        elif end.normalize() == day:
            broke.append({**z, "broke": end})
    one: list[dict] = []
    for z in sorted(stand, key=lambda z: (z["kind"], z["lo"])):
        p = one[-1] if one else None
        if p and p["kind"] == z["kind"] and z["lo"] <= p["hi"]:
            p.update(hi=max(p["hi"], z["hi"]), t=max(p["t"], z["t"]), **{"from": min(p["from"], z["from"])}, back=max(p["back"], z["back"]), last=max((x for x in (p["last"], z["last"]) if x is not None), default=None))
        else:
            one.append(dict(z))
    gap = lambda z: max(0.0, z["lo"] - px, px - z["hi"])  # noqa: E731
    near = [z for k in ("supply", "demand") for z in sorted((z for z in one if z["kind"] == k), key=gap)[:SIDE]] + sorted(broke, key=gap)[:SIDE]
    return [{"kind": z["kind"], "low": round(z["lo"], 2), "high": round(z["hi"], 2), "formed": z["t"].date().isoformat(), "from": f"{z['from']:%Y-%m-%d %H:%M}", "back": z["back"],
             **({"last": z["last"].date().isoformat()} if z["last"] is not None else {}), **({"broke": z["broke"].strftime("%H:%M")} if "broke" in z else {})}
            for z in sorted(near, key=lambda z: -(z["lo"] + z["hi"]))]
