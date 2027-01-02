"""The stock agent's own breakouts (user, 2 Jan 2027: "in breakout if use 9.45 window", "show their result also like traded strategy 9.45 and rsi").

Read from the every-stock scan the publisher saves every 15 minutes, NOT from a paper book: the agent read the ORB · RVOL ≥ 5 book until
2 Jan 2027, and that book was switched off on 24 Dec 2026, before the agent's first day. Its only "breakouts" were one old BOSCHLTD plan, sold
again on 28 Dec, 30 Dec and 1 Jan at a price the stock was nowhere near.

    WINDOWS  orb5: the 09:15-09:30 range. orb945: the 09:30-09:45 candle alone
    PICKS    the 5 loudest F&O stocks at the window's end: volume 5x the usual or more, ATR 14 between 2.5 and 6 % of the price, price 100 or more.
             Fixed by the first scan that has the whole window (saved about 3 minutes after it)
    ENTRY    the first side broken, 0.05 past the range, until 15:00. SL the range's other side, at most half an ATR away
    FEED     the 09:30 picks are made from Groww's live feed at 09:30:02 (user, 2 Jan 2027: "but now we are getting data with the event right at
             9.30"), so a break counts at once: from the feed's volume and trades (orb_live's recording), Groww's own day high and low for the
             minutes before the feed opened, and the usual volume and ATR read before 09:30 (usual()). On 28-31 Dec 2026 its stocks were the
             candles' own every day. The scan at 09:33 checks them. Anything missing: no feed picks, and the scan's from 09:35 as before.
             Entered on time the first 5 minutes' breaks made +0.065R a trade, the later ones +0.043R; on 09:45 +0.053R against +0.092R, so that
             one stays at 09:50 (runs/orb_late_entry_study.py)
    SKIPPED  without the feed: a break in the 5 minutes after the window, before the scan is in: entered late those take nearly all of the rule away
             (runs/orb_late_entry_study.py, 2020-26, the day's first 3, after charges: 09:45 +0.098R a trade without them, +0.029R with them
             entered late; 09:30 +0.033R against +0.005R)
"""
from __future__ import annotations

import logging
import threading
import time as _time
from datetime import date, datetime, time

log = logging.getLogger("aitrader.agent.breakouts")

WINDOWS = {"orb5": ("09:15", "09:30", "09:35"), "orb945": ("09:30", "09:45", "09:50")}      # from, to, breaks count from
RVOL, ATR, LEAST_PRICE, PICKS, TICK = 5.0, (2.5, 6.0), 100.0, 5, 0.05
FEED_AT, FEED_UNTIL, FEED_STOCKS = time(9, 30, 2), time(9, 31), 150    # the feed's picks are made then or not at all; stocks it must cover
SOON = "broke out in the first 5 minutes, before the scan was in"


def side_of(bar: dict, hi: float, lo: float) -> str | None:
    """The side a candle broke; both in one candle: the side of its own direction."""
    up, dn = bar["h"] >= hi + TICK - 1e-6, bar["l"] <= lo - TICK + 1e-6
    return None if not (up or dn) else ("buy" if bar["c"] >= bar["o"] else "sell") if up and dn else "buy" if up else "sell"


def plans(scan: dict, source: str) -> list[dict] | None:
    """The window's picks from a scan, loudest first; None while the window isn't complete. ``broke``: [side, "HH:MM"] of the first candle
    after it that left the range."""
    a, b, _ = WINDOWS[source]
    last = f"{b[:3]}{int(b[3:]) - 5:02d}"
    out, ready = [], False
    for p in scan.get("picks") or []:
        bars = p.get("candles") or []
        inside = [c for c in bars if a <= c["t"] < b]
        if p.get("is_index") or not inside or inside[-1]["t"] != last or inside[0]["t"] != a:
            continue
        ready = True
        px, atr, rv = inside[-1]["c"], p.get("atr_rs") or 0, dict(p.get("rv") or []).get(b) or 0
        hi, lo = max(c["h"] for c in inside), min(c["l"] for c in inside)
        if not passes(px, atr, rv, hi, lo):
            continue
        broke = next(([s, c["t"]] for c in bars if c["t"] >= b and (s := side_of(c, hi, lo))), None)
        out.append({"sym": p["symbol"], "rvol": round(rv, 1), "hi": hi, "lo": lo, "atr": atr, "broke": broke})
    return sorted(out, key=lambda x: -x["rvol"])[:PICKS] if ready else None


def passes(px: float, atr: float, rv: float, hi: float, lo: float) -> bool:
    return lo > 0 and rv >= RVOL and px >= LEAST_PRICE and ATR[0] <= 100 * atr / px <= ATR[1] and min(hi - lo + TICK, atr / 2) > 0.1 * atr


def usual(day: date, folder=None) -> dict[str, tuple[float, float]]:
    """{sym: (its mean volume 09:15-09:30 over the last 20 sessions, its ATR 14 in rupees)} from the morning's files (scanner.load_intraday,
    fetch_daily): what analyse() measures today against. Empty while the files aren't there."""
    import numpy as np
    import pandas as pd
    from ..scanner import CACHE, atr_pct
    folder = folder or CACHE
    old = sorted(folder.glob(f"intra-hist-{day:%Y%m%d}*.pkl"), key=lambda f: f.stat().st_mtime)
    daily = folder / f"daily-{day:%Y%m%d}.pkl"
    if not old or not daily.exists():
        return {}
    past, days, out = pd.read_pickle(old[-1]), pd.read_pickle(daily), {}
    for sym, d in past.items():
        if sym.startswith("_") or days.get(sym) is None or d is None or d.empty:
            continue
        dates = np.asarray(d.index.date)
        prev = sorted({x for x in dates if x < day})[-20:]
        a = atr_pct(days[sym], day)
        if len(prev) < 10 or not a:
            continue
        v = d["volume"][np.isin(dates, prev) & (np.asarray(d.index.time) < time(9, 30))]
        if v.sum() > 0:
            out[sym] = (float(v.sum()) / len(prev), a[0])
    return out


def feed_plans(bars: dict, day_px: dict, usual_: dict) -> list[dict] | None:
    """The 09:30 picks from the live feed. ``bars``: orb_live's recording {sym: {"HH:MM": [o, h, l, c, day volume, ..]}}; ``day_px``: {sym: [last,
    day high, day low]} just before 09:30. None when it covers too few stocks."""
    out, seen = [], 0
    for sym, (base, atr) in usual_.items():
        mine = [x for t, x in sorted((bars.get(sym) or {}).items()) if "09:15" <= t < "09:30"]
        vol = max((x[4] for x in mine), default=0)
        if sym not in day_px or not vol:
            continue
        seen += 1
        hi, lo = max([x[1] for x in mine] + [day_px[sym][1]]), min([x[2] for x in mine] + [day_px[sym][2]])
        if passes(mine[-1][3], atr, vol / base, hi, lo):
            out.append({"sym": sym, "rvol": round(vol / base, 1), "hi": hi, "lo": lo, "atr": atr, "broke": None, "feed": True})
    return sorted(out, key=lambda x: -x["rvol"])[:PICKS] if seen >= FEED_STOCKS else None


def signal(source: str, day: str, p: dict, side: str, at: str, price: float | None = None) -> dict:
    """A pick's break as the agent's signal; ``price``: the live price it was seen at (at or past the level)."""
    way = 1 if side == "buy" else -1
    level = p["hi"] + TICK if side == "buy" else p["lo"] - TICK
    stop = round(max(p["lo"], level - p["atr"] / 2) if side == "buy" else min(p["hi"], level + p["atr"] / 2), 2)
    entry = round(price if price is not None and way * (price - level) >= 0 else level, 2)
    risk = abs(entry - stop)
    return {"id": f"agent:{day}:{source}:{p['sym']}", "source": source, "sym": p["sym"], "side": side, "at": at, "entry": entry, "stop": stop,
            "target": round(entry + way * 2 * risk, 2), "rvol": p["rvol"], "stop_pct": round(100 * risk / entry, 3),
            "skip": SOON if at < WINDOWS[source][2] and not p.get("feed") else None}


class Watch:
    """The day's picks and which of them have broken, from the scans and the live prices. Made again from the next scan after a restart."""

    def __init__(self) -> None:
        self.lock, self.day, self.picks = threading.Lock(), None, {}
        self.usual, self.before, self.tried = (None, {}), None, 0.0    # (day, usual()), the last look before 09:30

    def scan(self, scan: dict) -> None:
        day = str((scan.get("info") or {}).get("day") or "")[:10]
        with self.lock:
            if day != self.day:
                self.day, self.picks = day, {}
            for src in WINDOWS:
                got = plans(scan, src)
                if got is None:
                    continue
                if src not in self.picks:
                    self.picks[src] = [{**p, "told": False} for p in got]
                    continue
                real = {p["sym"]: p for p in got}
                if any("checked" not in p and p.get("feed") for p in self.picks[src]):
                    self.checked(src, real)
                for p in self.picks[src]:
                    p["broke"] = p["broke"] or (real.get(p["sym"]) or {}).get("broke")

    def checked(self, src: str, real: dict) -> None:
        """The first scan after the feed's picks: one it has and the candles don't goes, unless it broke already; the candles' range and ATR count
        from here; one only the candles have is added, its early break skipped as without the feed."""
        mine = {p["sym"]: p for p in self.picks[src]}
        off = {s: [p["lo"], p["hi"], real[s]["lo"], real[s]["hi"]] for s, p in mine.items() if s in real and (p["hi"], p["lo"]) != (real[s]["hi"], real[s]["lo"])}
        log.info("breakouts: the feed's 09:30 picks %s, the candles' %s; other ranges: %s", list(mine), list(real), off or "none")
        keep = []
        for s, p in mine.items():
            p["checked"] = True
            if s in real and not p["told"]:
                p.update({k: real[s][k] for k in ("hi", "lo", "atr")})
            if s in real or p["told"]:
                keep.append(p)
        self.picks[src] = keep + [{**p, "told": False} for s, p in real.items() if s not in mine]

    def prepare(self, now: datetime) -> None:
        """Called every look from 09:16 to 09:31: the usual volumes read once, the day's highs and lows kept, and at FEED_AT the 09:30 picks."""
        from .. import live_px, orb_live
        at, day = now.time(), now.date()
        if not time(9, 16) <= at < FEED_UNTIL or now.weekday() >= 5:
            return
        if at < time(9, 30):
            if self.usual[0] != day and _time.time() - self.tried > 30:
                self.tried = _time.time()
                if got := usual(day):
                    self.usual = (day, got)
                    log.info("breakouts: the usual volume of %d stocks is ready for 09:30", len(got))
            pulse = datetime.fromtimestamp(live_px.PX.last_pulse, now.tzinfo)
            if live_px.PX.day == day and pulse.date() == day and pulse.time() >= time(9, 29):   # Groww's highs and lows to 09:29; the feed has the rest
                self.before = (day, live_px.PX.snapshot())
            return
        rec = orb_live.REC
        if at < FEED_AT or (self.day == day.isoformat() and "orb5" in self.picks):
            return
        if self.usual[0] != day or not self.before or self.before[0] != day or rec is None or rec.day != day or rec.began > "09:28":
            return
        with rec.lock:
            bars = {s: {t: list(x) for t, x in b.items()} for s, b in rec.bars["detailed"].items()}
        got = feed_plans(bars, self.before[1], self.usual[1])
        if got is None:
            return
        with self.lock:
            if self.day != day.isoformat():
                self.day, self.picks = day.isoformat(), {}
            if "orb5" not in self.picks:
                self.picks["orb5"] = [{**p, "told": False} for p in got]
                log.info("breakouts: 09:30 picks from the feed at %s: %s", now.strftime("%H:%M:%S"), [(p["sym"], p["rvol"], p["lo"], p["hi"]) for p in got])

    def check(self, px: dict, now: datetime) -> list[dict]:
        """The breaks not told yet, as signals: one seen on the live price is entered at it, one only the candles show is skipped."""
        at, out = now.strftime("%H:%M"), []
        with self.lock:
            if self.day != now.date().isoformat() or not "09:30" <= at < "15:00":
                return []
            for src, rows in self.picks.items():
                for p in rows:
                    if p["told"]:
                        continue
                    last = (px.get(p["sym"]) or [None])[0]
                    if p["broke"]:
                        side, t = p["broke"]
                        s = signal(src, self.day, p, side, t)
                        s["skip"] = s["skip"] or "it broke out while the agent wasn't watching"
                    elif last is not None and (side := side_of({"o": p["lo"], "c": last, "h": last, "l": last}, p["hi"], p["lo"])):
                        s = signal(src, self.day, p, side, at, last)
                        p["broke"] = [side, at]
                    else:
                        continue
                    p["told"] = True
                    out.append(s)
        return out


def replay(scan: dict, trail_r, cost_r: float) -> list[dict]:
    """A finished day's signals with what each made, from its last scan: in at the level (a candle that opens past it: its open), a candle that
    touches the SL counts as stopped first, the SL moves only after a candle, out at 15:10's close. ``trail_r(source, best)``: panda.trail_r."""
    day, out = str((scan.get("info") or {}).get("day") or "")[:10], []
    bars = {p["symbol"]: p.get("candles") or [] for p in scan.get("picks") or []}
    for src in WINDOWS:
        for p in plans(scan, src) or []:
            if not p["broke"] or p["broke"][1] >= "15:00":
                continue
            side, t = p["broke"]
            after = [c for c in bars[p["sym"]] if t <= c["t"] <= "15:10"]
            s = signal(src, day, p, side, t, after[0]["o"])
            out.append({**s, **walk(after, s, trail_r, cost_r)})
    return out


def walk(after: list[dict], s: dict, trail_r, cost_r: float) -> dict:
    """How a trade from ``after``'s first candle on ended: {"exit", "ended", "r"} (and "trail", the SL's last place)."""
    way, risk, stop, moved = 1 if s["side"] == "buy" else -1, abs(s["entry"] - s["stop"]) or 0.05, s["stop"], None
    px, why = after[-1]["c"], f"squared off at {'15:14' if after[-1]['t'] >= '15:05' else after[-1]['t']}"
    for k, c in enumerate(after):
        bad, good = (c["l"], c["h"]) if way > 0 else (c["h"], c["l"])
        if way * (bad - stop) <= 0:
            px = c["o"] if k and way * (c["o"] - stop) < 0 else stop
            why = f"{'trailing stop' if moved else 'stopped out'} at {c['t']}"
            break
        to = trail_r(s["source"], way * (good - s["entry"]) / risk)
        if to is not None and way * (s["entry"] + way * to * risk - stop) > 0:
            stop = moved = round(s["entry"] + way * to * risk, 2)
    return {"exit": round(px, 2), "ended": why, "r": round(way * (px - s["entry"]) / risk - cost_r, 3), **({"trail": moved} if moved else {})}


WATCH = Watch()


def on_saved(key: str, data) -> None:
    """events.saved's hook: the scan of every stock was saved."""
    from ..cloud import ORB_ANY, snapshot_key
    if key == snapshot_key("POST", "/api/scan", ORB_ANY) and isinstance(data, dict):
        WATCH.scan(data)
