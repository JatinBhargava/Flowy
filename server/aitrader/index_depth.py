"""What stands behind an index signal, for Claude's reading of it and its card (index_claude.py; user, 30 Dec 2026: "consider all the
important factors like greek symbols data, major institute stake status", "nifty bank has 5 major bank what there status at time of
signal"). Counted here, never by Claude; any part that can't be had is left out.

    shares()   the index's biggest shares when the signal came: since the open, the last 15 minutes, above or below the 5-minute EMA 21,
               and what they did to the index together. WEIGHT: NSE's factsheets, the largest it names
    options()  Groww's option chain of the expiry the signal's option has: that option's Greeks, the implied volatility, the open
               interest of puts to calls, the strikes near the index with the most, and the move the market prices in
    held()     who holds the index's futures and options, FII, DII, brokers (Pro) and clients: NSE's file of each evening, so always
               the last finished day's; kept in FILE
"""
from __future__ import annotations

import csv
import json
import logging
import time as _time
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

import pandas as pd

log = logging.getLogger("aitrader.index_depth")

AS_OF = "2026-11-30"                                                    # niftyindices.com/Factsheet/ind_nifty50.pdf, ind_nifty_bank.pdf
WEIGHT = {"NIFTY 50": {"HDFCBANK": 11.09, "ICICIBANK": 9.99, "RELIANCE": 7.65, "BHARTIARTL": 5.40, "LT": 4.07, "SBIN": 3.98, "INFY": 3.46, "AXISBANK": 3.31, "KOTAKBANK": 3.12, "M&M": 2.59},
          "BANK NIFTY": {"HDFCBANK": 19.36, "ICICIBANK": 15.25, "KOTAKBANK": 10.55, "SBIN": 10.16, "AXISBANK": 9.62}}
NEAR = 0.05                                                            # strikes further from the index than this say little
FILE = Path("runs/participant_oi.json")
URL = "https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_{:%d%m%Y}.csv"
AGAIN_S = 1800
_ASKED = {"t": 0.0}


def share(c: pd.DataFrame, now: datetime) -> dict | None:
    """One share from its 5-minute candles, those finished by ``now``."""
    at = pd.Timestamp(now).tz_localize(None)
    c = c[c.index + pd.Timedelta(minutes=5) <= at]
    day = c[c.index.normalize() == at.normalize()]
    if day.empty:
        return None
    px = float(day["close"].iloc[-1])
    before = float(day["close"].iloc[-4]) if len(day) > 3 else float(day["open"].iloc[0])
    pct = lambda a: round(100 * (px / a - 1), 2)                       # noqa: E731
    return {"day": pct(float(day["open"].iloc[0])), "m15": pct(before), "above": px > float(c["close"].ewm(span=21, adjust=False).mean().iloc[-1])}


def shares(g, name: str, now: datetime, get=None) -> list[dict]:
    """[{sym, w, day, m15, above}], the heaviest first."""
    from .data.groww import candles
    get = get or candles
    out, end = [], now.strftime("%Y-%m-%d %H:%M:%S")
    for sym, w in WEIGHT[name].items():
        try:
            c = get(g, f"NSE-{sym}", (now - timedelta(days=5)).strftime("%Y-%m-%d 09:15:00"), end, segment=g.SEGMENT_CASH)
            if c.index.tz is not None:
                c = c.tz_convert("Asia/Kolkata").tz_localize(None)
            v = share(c, now)
            if v:
                out.append({"sym": sym, "w": w, **v})
        except Exception as exc:                                       # noqa: BLE001
            log.info("index depth: %s skipped (%s)", sym, str(exc)[:80])
    return out


def pull(rows: list[dict], k: str = "day") -> float:
    """What these shares alone did to the index, in %."""
    return round(sum(r["w"] * r[k] for r in rows) / 100, 2)


def chain(r: dict, opt: dict, today: date) -> dict | None:
    """Groww's chain, in the few numbers that matter for ``opt`` (index_options.pick)."""
    spot, rows = float(r.get("underlying_ltp") or 0), {float(k): v for k, v in (r.get("strikes") or {}).items()}
    if not spot or not rows:
        return None
    oi = lambda v, leg: int((v.get(leg) or {}).get("open_interest") or 0)  # noqa: E731
    near = {k: v for k, v in rows.items() if abs(k / spot - 1) <= NEAR}
    calls, puts = sum(oi(v, "CE") for v in rows.values()), sum(oi(v, "PE") for v in rows.values())
    top = lambda leg, ok: [k for k, v in sorted(near.items(), key=lambda x: -oi(x[1], leg)) if ok(k) and oi(v, leg)][:2]  # noqa: E731
    mid = rows[min(rows, key=lambda k: abs(k - spot))]
    both = [float((mid.get(x) or {}).get("ltp") or 0) for x in ("CE", "PE")]
    mine = (rows.get(float(opt["strike"])) or {}).get(opt["kind"]) or {}
    q = mine.get("greeks") or {}
    out = {"expiry": opt["expiry"], "left": (date.fromisoformat(opt["expiry"]) - today).days, "pcr": round(puts / calls, 2) if calls else None,
           "calls": top("CE", lambda k: k >= spot), "puts": top("PE", lambda k: k <= spot), "move": round(100 * sum(both) / spot, 2) if all(both) else None}
    if mine.get("ltp") and q.get("delta"):
        out["mine"] = {"strike": opt["strike"], "kind": opt["kind"], "px": float(mine["ltp"]), **{k: round(float(q.get(k) or 0), 4) for k in ("delta", "gamma", "theta", "vega")}, "iv": round(float(q.get("iv") or 0), 1)}
    return out


def options(g, s: dict, today: date) -> dict | None:
    opt = s.get("option")
    if not opt or not opt.get("expiry"):
        return None
    try:
        return chain(g.get_option_chain(exchange="NSE", underlying=opt["under"], expiry_date=opt["expiry"]) or {}, opt, today)
    except Exception as exc:                                           # noqa: BLE001
        log.info("index depth: no option chain (%s)", str(exc)[:100])
        return None


def read(text: str) -> dict:
    """{who: {fut: [long, short], call: [...], put: [...]}} of NSE's participant file, in contracts."""
    rows = list(csv.reader(text.splitlines()))
    head = [h.strip() for h in rows[1]]
    col = {k: [head.index(f"{n} Long"), head.index(f"{n} Short")] for k, n in (("fut", "Future Index"), ("call", "Option Index Call"), ("put", "Option Index Put"))}
    return {r[0].strip().lower(): {k: [int(float(r[i])) for i in at] for k, at in col.items()} for r in rows[2:] if r and r[0].strip() in ("FII", "DII", "Pro", "Client")}


def _get(day: date) -> str:
    from .world import UA
    with urllib.request.urlopen(urllib.request.Request(URL.format(day), headers=UA), timeout=12) as r:
        return r.read().decode("utf-8", "replace")


def held(now: datetime, get=_get, file: Path = FILE) -> list[dict]:
    """The last two finished days, newest first: [{day, fii, dii, pro, client}]. Asked for again at most every AGAIN_S."""
    try:
        kept = {d["day"]: d for d in json.loads(file.read_text())}
    except (OSError, ValueError):
        kept = {}
    last = now.date() if now.hour >= 19 else now.date() - timedelta(days=1)
    want = [d for i in range(7) if (d := last - timedelta(days=i)).weekday() < 5]
    if want[0].isoformat() not in kept and _time.time() - _ASKED["t"] >= AGAIN_S:
        _ASKED["t"], got = _time.time(), 0
        for d in want:
            if got == 2:
                break
            if d.isoformat() in kept:
                got += 1
                continue
            try:
                v = read(get(d))
                if {"fii", "dii"} <= set(v):
                    kept[d.isoformat()], got = {"day": d.isoformat(), **v}, got + 1
            except Exception as exc:                                   # noqa: BLE001 - a holiday, or not out yet
                log.info("index depth: no positions for %s (%s)", d, str(exc)[:60])
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps(sorted(kept.values(), key=lambda x: x["day"])[-10:]))
    floor = (now.date() - timedelta(days=7)).isoformat()
    return sorted((d for d in kept.values() if floor <= d["day"] <= last.isoformat()), key=lambda x: x["day"], reverse=True)[:2]


def long_pct(v: list[int]) -> int | None:
    return round(100 * v[0] / sum(v)) if sum(v) else None


def lines(d: dict, s: dict) -> list[str]:
    """What Claude is told. ``d``: {"shares", "options", "held"}."""
    out = []
    if v := d.get("shares"):
        out += ["", f"THE INDEX'S BIGGEST SHARES at the signal (weight in the index on {AS_OF}; since the open; last 15 minutes; against their 5-minute EMA 21):"]
        out += [f"{r['sym']} {r['w']}%: {r['day']:+.2f}%, {r['m15']:+.2f}%, {'above' if r['above'] else 'below'}" for r in v]
        out.append(f"Together they moved the index by about {pull(v):+.2f}% since the open and {pull(v, 'm15'):+.2f}% in the last 15 minutes.")
    if o := d.get("options"):
        out += ["", f"OPTIONS, expiry {o['expiry']} ({o['left']} days left):"]
        if o["pcr"] is not None:
            out.append(f"Open interest, puts to calls: {o['pcr']}. Most open calls above the index: {', '.join(f'{k:.0f}' for k in o['calls']) or 'none'}. Most open puts below it: {', '.join(f'{k:.0f}' for k in o['puts']) or 'none'}.")
        if o["move"]:
            out.append(f"The at-the-money call and put together cost {o['move']}% of the index: about the move priced in until expiry.")
        if m := o.get("mine"):
            risk, gain = abs(s["price"] - s["sl"]) if s.get("sl") else 0, abs(s["target"] - s["price"]) if s.get("target") else 0
            out.append(f"The signal's option, {m['strike']:.0f} {m['kind']}: Rs {m['px']}, delta {m['delta']:.2f}, gamma {m['gamma']}, theta {m['theta']:.2f} a day, vega {m['vega']:.2f}, implied volatility {m['iv']}%."
                       + (f" At this delta the index's stop costs it about Rs {risk * abs(m['delta']):.0f} and the target makes about Rs {gain * abs(m['delta']):.0f}." if risk and gain else ""))
    if h := d.get("held"):
        out += ["", f"WHO HELD THE INDEX'S DERIVATIVES at the close of {h[0]['day']} (NIFTY, BANK NIFTY and the others together; contracts long / short):"]
        for who, label in (("fii", "FII"), ("dii", "DII"), ("pro", "Brokers' own"), ("client", "Clients")):
            if v := h[0].get(who):
                was = long_pct(h[1][who]["fut"]) if len(h) > 1 and h[1].get(who) else None
                out.append(f"{label}: futures {v['fut'][0]} / {v['fut'][1]} ({long_pct(v['fut'])}% long" + (f", {was}% the day before" if was is not None else "") + f"), calls {v['call'][0]} / {v['call'][1]}, puts {v['put'][0]} / {v['put'][1]}")
    return out


def card(d: dict) -> dict:
    """The same for the page, beside the reading."""
    out = {}
    if v := d.get("shares"):
        out["shares"] = {"rows": v, "pull": pull(v)}
    if o := d.get("options"):
        out["options"] = o
    if h := d.get("held"):
        out["held"] = {"day": h[0]["day"], "fii": long_pct(h[0]["fii"]["fut"]), "dii": long_pct(h[0]["dii"]["fut"]), "fii_was": long_pct(h[1]["fii"]["fut"]) if len(h) > 1 else None}
    return out
