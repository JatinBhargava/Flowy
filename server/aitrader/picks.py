"""Daily picks: the project's own rules applied to every stock, ranked by how well each rule tested. Paper only.

Nothing here trades. Every day the picker writes three lists of suggestions to runs/picks/<date>.json:

    today   intraday, from the ORB scanner with the Phase 1 candidate rules (RVOL ≥ 5, ATR 2.5–6 %), the top 3 longs and
            the top 3 shorts separately (shorts were the stronger half: +0.10R vs +0.04R a trade, 2024–26):
            the only rule with a tested edge (+0.089R a trade, 2020–26, positive all 7 years)
    swing   days to weeks: the GFS rules (monthly + weekly RSI > 60, daily RSI 35–45; 15-minute RSI cross as the
            trigger) and the user's RSI screen (weekly RSI 35–45, daily RSI > 60, last 3 daily RSI lows rising)
    long    weeks to months: RSI-Divergence weekly (the roadmap variant w5ot) and weekly pull-backs inside a monthly
            up-trend, scored up for a long-term up-trend (price above its 200-day average, 50 above 200)

Each rule carries points by its evidence in this project's backtests, so a pick backed by a tested rule outranks one
backed only by an untested screen:

    edge 3   tested edge (ORB candidate)
    thin 2   thin edge: GFS setup beats a random entry in the same stock (the 15-minute timing adds nothing)
    nifty 2  RSI-Divergence weekly: beat NIFTY buy-and-hold with smaller falls, but per trade ≈ a random entry
    screen 1 the user's RSI screen: not backtested

Modifiers (only for a stock that already has a rule): +0.5 monthly and weekly RSI above 60, +0.5 RSI moving up from
its last lows, +1 / −0.5 price above / below its 200-day average (long list).

Indices (NIFTY 50, NIFTY 500, NEXT 50 and 11 sector indices) get the same RSI and trend reading as a backdrop, not as picks:
none of these rules was backtested on indices. They nudge stock picks a little and are labelled as such: ±0.25 for the
stock's sector index in an up / down-trend, −0.5 when NIFTY 50 itself is in a long-term down-trend.

The track record compares every saved pick with what the stock did next and with NIFTY over the same days.
"""
from __future__ import annotations

import json
import logging
import threading
from datetime import datetime, time
from pathlib import Path

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger(__name__)
PICKS = Path("runs/picks")

EVIDENCE = {
    "edge": "Tested edge: +0.089R a trade over 7 years",
    "thin": "Thin edge: the setup beats a random entry; the 15-minute timing adds nothing",
    "nifty": "Beat NIFTY buy-and-hold with smaller falls; per trade ≈ a random entry",
    "screen": "Your screen: not backtested",
}

# ORB candidate rules (ROADMAP.md phase 1)
TODAY_RULE = 3     # the tested rule: up to 3 ORB trades a day in all (₹2L → ₹5.18L 2020–26; 1 a day: ₹3.01L)
ORB_PAYLOAD = {"universe": "fno", "min_rvol": 5, "atr_min": 2.5, "atr_max": 6, "top": 2 * TODAY_RULE, "sides": "mixed",   # one list by RVOL
               "capital": 200_000, "risk_pct": 1}


# --------------------------------------------------------------------------- RSI lows (same rule as the web app)
def rsi_lows(values, lookback: int = 60, min_rise: float = 3.0, count: int = 3, pivot: int = 2) -> dict | None:
    """The last ``count`` swing lows of an RSI series in the last ``lookback`` bars and whether RSI is moving up from them:
    at least ``min_rise`` above the latest low, not down on the latest bar, and each low higher than the one before.
    A swing low is lower than the ``pivot`` bars before it and not above the (up to ``pivot``) bars after it."""
    v = [None if x is None or (isinstance(x, float) and np.isnan(x)) else float(x) for x in values]
    e = len(v) - 1
    while e >= 0 and v[e] is None:
        e -= 1
    if e < 2 or v[e - 1] is None:
        return None
    start = max(0, e - lookback)
    swings = []
    for k in range(start + 1, e):
        x = v[k]
        if x is None:
            continue
        left = [v[j] for j in range(max(start, k - pivot), k) if v[j] is not None]
        right = [v[j] for j in range(k + 1, min(e, k + pivot) + 1) if v[j] is not None]
        if all(y > x for y in left) and all(y >= x for y in right):
            swings.append((k, x))
    lows = swings[-count:]
    if not lows:
        return None
    higher = all(lows[i][1] > lows[i - 1][1] for i in range(1, len(lows)))
    rise = v[e] - lows[-1][1]
    rising = rise >= min_rise and v[e] >= v[e - 1] and len(lows) >= count and higher
    return {"lows": [round(x, 1) for _, x in lows], "now": round(v[e], 1), "rise": round(rise, 1), "bars": e - lows[-1][0],
            "higher": higher, "rising": rising}


def _rsi_series(sym: str) -> tuple[np.ndarray, np.ndarray] | None:
    """Daily RSI 14 and weekly RSI 14 (weeks ending Friday; this week so far counts) from the stock's daily file."""
    from .gfs import daily_rsi
    from .signal_board import load
    df = load(sym)
    if df is None:
        return None
    close = df["close"].astype(float)
    weekly = close.resample("W-FRI").last().dropna()
    return daily_rsi(close.to_numpy()), daily_rsi(weekly.to_numpy())


# --------------------------------------------------------------------------- indices
# (display name, Yahoo symbol, kind). Midcap / smallcap / media return only today's bar from Yahoo, so they are left out.
INDICES = [
    ("NIFTY 50", "^NSEI", "market"), ("NIFTY 500", "^CRSLDX", "market"), ("NIFTY NEXT 50", "^NSMIDCP", "market"),
    ("NIFTY BANK", "^NSEBANK", "sector"), ("NIFTY FIN SERVICE", "NIFTY_FIN_SERVICE.NS", "sector"), ("NIFTY PSU BANK", "^CNXPSUBANK", "sector"),
    ("NIFTY IT", "^CNXIT", "sector"), ("NIFTY AUTO", "^CNXAUTO", "sector"), ("NIFTY PHARMA", "^CNXPHARMA", "sector"),
    ("NIFTY FMCG", "^CNXFMCG", "sector"), ("NIFTY METAL", "^CNXMETAL", "sector"), ("NIFTY ENERGY", "^CNXENERGY", "sector"),
    ("NIFTY REALTY", "^CNXREALTY", "sector"), ("NIFTY INFRA", "^CNXINFRA", "sector"),
]
# the board's industry → the sector index that best describes it (banks are picked out by name)
SECTOR_OF = {
    "Financial Services": "NIFTY FIN SERVICE", "Information Technology": "NIFTY IT", "Healthcare": "NIFTY PHARMA",
    "Automobile and Auto Components": "NIFTY AUTO", "Fast Moving Consumer Goods": "NIFTY FMCG", "Metals & Mining": "NIFTY METAL",
    "Oil Gas & Consumable Fuels": "NIFTY ENERGY", "Power": "NIFTY ENERGY", "Realty": "NIFTY REALTY", "Construction": "NIFTY INFRA",
    "Construction Materials": "NIFTY INFRA", "Capital Goods": "NIFTY INFRA", "Telecommunication": "NIFTY INFRA",
}


def _index_df(symbol: str) -> pd.DataFrame | None:
    """Daily candles of an index from Yahoo, re-downloaded at most once a day (data/daily cache)."""
    from .swing import CACHE, fetch_daily
    path = CACHE / f"{symbol.strip('^').replace('.', '_').lower()}_1d.csv"
    fresh = path.exists() and datetime.fromtimestamp(path.stat().st_mtime).date() == datetime.now().date()
    try:
        df = fetch_daily(symbol, refresh=not fresh)
    except Exception as exc:
        log.warning("index %s failed: %s", symbol, exc)
        return None
    return df if df is not None and len(df) >= 260 else None


def index_view(name: str, symbol: str, kind: str, df: pd.DataFrame | None = None) -> dict | None:
    """Trend and RSI reading of one index, with the project's rules that fire on it (none tested on indices)."""
    from .gfs import daily_rsi, htf_rsi
    df = _index_df(symbol) if df is None else df
    if df is None:
        return None
    close = df["close"].astype(float)
    c = float(close.iloc[-1])
    sma50, sma200 = float(close.rolling(50).mean().iloc[-1]), float(close.rolling(200).mean().iloc[-1])
    d_rsi = daily_rsi(close.to_numpy())
    w_series = daily_rsi(close.resample("W-FRI").last().dropna().to_numpy())
    m, w, d = float(htf_rsi(close, "M")[-1]), float(htf_rsi(close, "W")[-1]), float(d_rsi[-1])
    vs200, golden = 100 * (c / sma200 - 1), sma50 > sma200
    trend = "up" if c > sma200 and golden else "down" if c < sma200 and not golden else "mixed"
    dl, wl = rsi_lows(d_rsi, lookback=60), rsi_lows(w_series, lookback=52)
    rd = None
    try:
        from .signal_board import rsidiv_status
        rd = (rsidiv_status(df) or {}).get("w5ot", {}).get("state")
    except Exception as exc:
        log.debug("index rsidiv %s: %s", name, exc)
    sig = []
    if m > 60 and w > 60 and 35 <= d <= 45:
        sig.append("MTF pullback buy setup: monthly + weekly RSI > 60, daily 35–45")
    if m < 40 and w < 40 and 55 <= d <= 65:
        sig.append("MTF pullback sell setup: monthly + weekly RSI < 40, daily 55–65")
    if 35 <= w <= 45 and d > 60 and dl and dl["rising"]:
        sig.append("Your RSI screen: weekly 35–45, daily > 60, daily RSI lows rising")
    if rd in ("signal", "armed"):
        sig.append("Bullish divergence weekly " + ("buy" if rd == "signal" else "armed (waiting for RSI to turn up)"))
    if dl and dl["rising"]:
        sig.append(f"Daily RSI moving up from its last lows ({' → '.join(str(x) for x in dl['lows'])})")
    if wl and wl["rising"]:
        sig.append(f"Weekly RSI moving up from its last lows ({' → '.join(str(x) for x in wl['lows'])})")
    pct = lambda n: round(100 * (c / float(close.iloc[-1 - n]) - 1), 2) if len(close) > n else None  # noqa: E731
    return {"name": name, "symbol": symbol, "kind": kind, "asof": close.index[-1].date().isoformat(), "close": round(c, 2),
            "chg": pct(1), "chg_1m": pct(21), "chg_3m": pct(63), "vs200": round(vs200, 2), "golden": bool(golden), "trend": trend,
            "rsi": {"m": round(m, 1), "w": round(w, 1), "d": round(d, 1)}, "lows": dl, "wlows": wl, "rsidiv": rd, "signals": sig}


def index_list() -> list[dict]:
    out = [v for v in (index_view(*x) for x in INDICES) if v]
    rank = {"market": 0, "sector": 1}
    out.sort(key=lambda v: (rank[v["kind"]], 0 if v["kind"] == "market" else -v["vs200"]))
    return out


def _market(indices: list[dict] | None) -> dict:
    by = {v["name"]: v for v in indices or []}
    return {"nifty": by.get("NIFTY 50"), "by": by}


def _backdrop(r: dict, market: dict | None) -> list[dict]:
    """Small, labelled nudges from the stock's sector index and from NIFTY (not tested; no evidence badge)."""
    if not market:
        return []
    out = []
    ind = r.get("industry") or ""
    sec = "NIFTY BANK" if ind == "Financial Services" and "bank" in (r.get("name") or "").lower() else SECTOR_OF.get(ind)
    v = market["by"].get(sec) if sec else None
    if v and v["trend"] == "up":
        out.append(_hit(0.25, f"Sector {sec} in an up-trend ({v['vs200']:+.1f}% vs its 200-day)"))
    elif v and v["trend"] == "down":
        out.append(_hit(-0.25, f"Sector {sec} in a down-trend ({v['vs200']:+.1f}% vs its 200-day)"))
    n = market.get("nifty")
    if n and n["trend"] == "down":
        out.append(_hit(-0.5, f"NIFTY 50 in a long-term down-trend ({n['vs200']:+.1f}% vs its 200-day)"))
    return out


# --------------------------------------------------------------------------- the lists
def _hit(points: float, label: str, evidence: str | None = None) -> dict:
    return {"points": points, "label": label, "evidence": evidence}


def _item(r: dict, horizon: str, hits: list[dict], extra: dict | None = None) -> dict:
    score = round(sum(h["points"] for h in hits), 2)
    best = max((h for h in hits if h["evidence"]), key=lambda h: h["points"], default=None)
    return {"sym": r.get("sym") or r.get("symbol"), "name": r.get("name", ""), "industry": r.get("industry", ""),
            "close": r.get("close") or r.get("price"), "horizon": horizon, "score": score,
            "evidence": best["evidence"] if best else None, "why": hits, **(extra or {})}


def _gfs_long(r: dict, kind: str):
    return (((r.get("gfs") or {}).get("long") or {}).get(kind) or {}).get("state")


def _trend_up(r: dict) -> bool:
    g = r.get("gfs") or {}
    return (g.get("m") or 0) > 60 and (g.get("w") or 0) > 60


def today_list(scan: dict | None) -> list[dict]:
    """Intraday: the ORB scanner's plans under the candidate rules, buys and sells in one list, loudest volume first.
    The first TODAY_RULE are the tested rule (up to 3 trades a day in all); any after them are kept but marked
    ``extra``: shown for information, not part of the rule, and left out of the track record."""
    if not scan or not scan.get("picks"):
        return []
    if any(not p.get("or_done", True) for p in scan["picks"]):
        return []                     # the range's last candle isn't in yet: no ranking on part of the range
    out = []
    for i, p in enumerate(scan["picks"]):
        live = p.get("state") in ("forming", "wait", "active")
        extra = i >= TODAY_RULE
        hits = [_hit(3.0, f"ORB candidate: RVOL {p.get('rvol', 0):.1f}× (≥ 5), ATR {p.get('atr_pct', 0):.1f}% (2.5–6%)", "edge")]
        if live and not extra:
            hits.append(_hit(0.5, "Still actionable now (" + str(p.get("state")) + ")"))
        if extra:
            hits.append(_hit(-1.0, f"Extra: beyond the tested {TODAY_RULE} trades a day"))
        out.append(_item({**p, "sym": p["symbol"], "close": p.get("price")}, "today", hits, {
            "plan": {k: p.get(k) for k in ("side", "entry", "stop", "target", "qty", "max_loss", "state", "status")},
            "actionable": live and not extra, "extra": extra}))
    return out


def swing_list(board: dict, gfs15_rows: list[dict] | None = None, limit: int = 10, market: dict | None = None) -> list[dict]:
    """Days to weeks: GFS setups (optionally confirmed by the 15-minute trigger) and the user's RSI screen."""
    g15 = {r["sym"]: r for r in (gfs15_rows or [])}
    out = []
    for r in board.get("rows", []):
        if r.get("stale") or not r.get("close"):
            continue
        g = r.get("gfs") or {}
        hits = []
        st = _gfs_long(r, "swing")
        if st == "entry":
            hits.append(_hit(2.0, "MTF pullback buy setup today: monthly + weekly RSI > 60, daily RSI 35–45", "thin"))
        elif st == "zone":
            hits.append(_hit(1.5, "MTF pullback buy zone: the setup appeared a few days ago and still holds", "thin"))
        t = g15.get(r["sym"])
        if t and t.get("state") == "buy":
            hits.append(_hit(0.5, "15-minute RSI just crossed above its average (the MTF Pullback trigger)", "thin"))
        lows = None
        w, d = g.get("w"), g.get("d")
        if w is not None and d is not None and 35 <= w <= 45 and d > 60:
            s = _rsi_series(r["sym"])
            lows = rsi_lows(s[0], lookback=60) if s else None
            if lows and lows["rising"]:
                hits.append(_hit(1.0, f"Your RSI screen: weekly RSI {w:.0f} (35–45), daily {d:.0f} (> 60), last 3 daily RSI lows "
                                      f"{' → '.join(str(x) for x in lows['lows'])} rising", "screen"))
        if not hits:
            continue
        if _trend_up(r):
            hits.append(_hit(0.5, f"Monthly RSI {g.get('m'):.0f} and weekly {g.get('w'):.0f} above 60: up-trend"))
        if lows is None and hits:
            s = _rsi_series(r["sym"])
            lows = rsi_lows(s[0], lookback=60) if s else None
        if lows and lows["rising"] and not any(h["evidence"] == "screen" for h in hits):
            hits.append(_hit(0.5, f"Daily RSI moving up from its last lows ({' → '.join(str(x) for x in lows['lows'])}, now {lows['now']})"))
        hits += _backdrop(r, market)
        atr, c = r.get("atr") or 0.02 * r["close"], r["close"]
        out.append(_item(r, "swing", hits, {
            "rsi": {"m": g.get("m"), "w": g.get("w"), "d": d}, "lows": lows,
            "plan": {"side": "LONG", "entry": c, "stop": round(c - 2 * atr, 2), "target": round(c + 4 * atr, 2),
                     "exit_rule": "RSI 60 exit: sell after a daily close with RSI above 60; stop 2 ATR below as a guide"}}))
    out.sort(key=lambda p: (-p["score"], -(p["lows"] or {}).get("rise", 0) if p.get("lows") else 0, p["sym"]))
    return out[:limit]


def long_list(board: dict, limit: int = 10, market: dict | None = None) -> list[dict]:
    """Weeks to months: RSI-Divergence weekly and weekly pull-backs in a monthly up-trend, scored up for a long-term up-trend."""
    out = []
    for r in board.get("rows", []):
        if r.get("stale") or not r.get("close"):
            continue
        g, gold = r.get("gfs") or {}, r.get("golden") or {}
        rd = ((r.get("rsidiv") or {}).get("w5ot")) or {}
        hits = []
        if rd.get("state") == "signal":
            hits.append(_hit(2.0, f"Bullish divergence weekly buy (roadmap variant): lows {rd.get('p1', ['', ''])[1]} → "
                                  f"{rd.get('p2', ['', ''])[1]}, RSI {rd.get('rsi1')} → {rd.get('rsi2')}, strength {rd.get('score')}", "nifty"))
        elif rd.get("state") == "armed":
            hits.append(_hit(1.0, "Bullish divergence weekly armed: two lows found, waiting for RSI to turn up", "nifty"))
        m, w = g.get("m"), g.get("w")
        if m is not None and w is not None and m > 60 and 35 <= w <= 45:
            hits.append(_hit(1.0, f"Weekly RSI {w:.0f} pulled back to 35–45 while monthly RSI {m:.0f} is above 60", "screen"))
        if not hits:
            continue
        vs200 = gold.get("vs200")
        if vs200 is not None and vs200 > 0:
            hits.append(_hit(1.0, f"Price {vs200:+.1f}% above its 200-day average: long-term up-trend"))
        elif vs200 is not None:
            hits.append(_hit(-0.5, f"Price {vs200:+.1f}% below its 200-day average: the long-term trend is still down"))
        if gold.get("state") in ("holding", "golden"):
            hits.append(_hit(0.5, "50-day average above the 200-day (golden cross in force)"))
        s = _rsi_series(r["sym"])
        wl = rsi_lows(s[1], lookback=52) if s else None
        if wl and wl["rising"]:
            hits.append(_hit(0.5, f"Weekly RSI moving up from its last lows ({' → '.join(str(x) for x in wl['lows'])})"))
        hits += _backdrop(r, market)
        out.append(_item(r, "long", hits, {
            "rsi": {"m": m, "w": w, "d": g.get("d")}, "lows": wl, "vs200": vs200, "hi52": r.get("hi52"),
            "plan": {"side": "LONG", "entry": r["close"], "sell_below": rd.get("sell_below"),
                     "exit_rule": "Trailing exit: sell after a weekly close below the 10-week average"
                     if rd.get("state") in ("signal", "armed") else "Review if the weekly close falls below the 10-week average"}}))
    out.sort(key=lambda p: (-p["score"], p["sym"]))
    return out[:limit]


# --------------------------------------------------------------------------- saving and the track record
def _path(day: str) -> Path:
    return PICKS / f"{day}.json"


def load_day(day: str) -> dict | None:
    p = _path(day)
    try:
        return json.loads(p.read_text()) if p.exists() else None
    except (OSError, ValueError):
        return None


def save_day(day: str, part: dict) -> dict:
    """Merge ``part`` into runs/picks/<day>.json and return the whole day."""
    PICKS.mkdir(parents=True, exist_ok=True)
    cur = load_day(day) or {"date": day}
    cur.update(part)
    _path(day).write_text(json.dumps(cur, default=str, indent=1))
    return cur


def days() -> list[str]:
    return sorted(p.stem for p in PICKS.glob("*.json")) if PICKS.exists() else []


def track_record(board: dict | None, nifty: pd.Series | None, n_days: int = 30, top: int = 3) -> dict:
    """For the top ``top`` swing and long picks of each saved day: the move since the pick's close, and NIFTY's."""
    closes = {r["sym"]: r["close"] for r in (board or {}).get("rows", []) if r.get("close")}
    asof = (board or {}).get("asof")
    rows, today_rows = [], []
    for day in days()[-n_days:]:
        d = load_day(day) or {}
        for h in ("swing", "long"):
            for p in (d.get(h) or [])[:top]:
                now = closes.get(p["sym"])
                if not now or not p.get("close") or d.get("asof") == asof:
                    continue
                ret = 100 * (now / p["close"] - 1)
                nret = None
                if nifty is not None and d.get("asof"):
                    try:
                        a = nifty[nifty.index <= pd.Timestamp(d["asof"])].iloc[-1]
                        nret = 100 * (nifty.iloc[-1] / a - 1)
                    except (IndexError, KeyError):
                        pass
                rows.append({"day": day, "horizon": h, "sym": p["sym"], "score": p["score"], "from": p["close"], "now": now,
                             "ret": round(ret, 2), "nifty": None if nret is None else round(nret, 2),
                             "vs_nifty": None if nret is None else round(ret - nret, 2)})
        for p in [p for p in (d.get("today") or []) if not p.get("extra")][:TODAY_RULE]:
            st = (p.get("plan") or {}).get("state")
            if st in ("target", "stopped", "closed"):
                today_rows.append({"day": day, "sym": p["sym"], "state": st, "status": (p.get("plan") or {}).get("status")})
    summ = {}
    for h in ("swing", "long"):
        xs = [r for r in rows if r["horizon"] == h]
        vs = [r["vs_nifty"] for r in xs if r["vs_nifty"] is not None]
        summ[h] = {"picks": len(xs), "avg": round(float(np.mean([r["ret"] for r in xs])), 2) if xs else None,
                   "won": round(100 * sum(r["ret"] > 0 for r in xs) / len(xs)) if xs else None,
                   "vs_nifty": round(float(np.mean(vs)), 2) if vs else None}
    tg = [r for r in today_rows if r["state"] == "target"]
    summ["today"] = {"picks": len(today_rows), "targets": len(tg), "stops": sum(r["state"] == "stopped" for r in today_rows)}
    return {"summary": summ, "rows": rows[-200:], "today": today_rows[-60:]}


# --------------------------------------------------------------------------- the daily job
class Picker:
    """Runs inside the scanner server. ``tick()`` (every few minutes) rebuilds the swing and long lists when a new daily
    board is ready, and the intraday list from 09:35 to 15:15 every 30 minutes (once more after the close).
    Every input is a callable so the job never blocks a web request: board() → dict | None, scan(cached) → dict,
    gfs15() → list of live rows | None, nifty() → close Series | None, indices() → index views."""

    def __init__(self, board, scan, gfs15=None, nifty=None, indices=index_list, books=None, gfs15_live=None, srsi=None,
                 intra=None, frames=None, books_now=None):
        self.board, self.scan, self.gfs15, self.nifty, self.indices = board, scan, gfs15, nifty, indices
        self.books = books or {}               # book → scan(cached): the ORB scans for the intraday paper books (aitrader/intraday5.py)
        self.books_now = books_now or {}       # book → scan(cached) on today's volume so far: the books' late movers (shown only)
        self.gfs15_live = gfs15_live           # () → the live GFS 15m board rows, refreshed when stale (for aitrader/gfs5.py)
        self.srsi = srsi                       # () → the RSI Reversal board the server last built (for aitrader/srsi5.py)
        self.intra = intra                     # () → {sym: 5-minute candles} the ORB scan loaded (to time older trades)
        self.frames = frames                   # () → (intra, daily) of the ORB scan's source: the Rotation book (rotate5.py)
        self.lock = threading.Lock()
        self.status, self.error = "idle", None

    def today(self) -> str:
        return datetime.now(IST).date().isoformat()

    def build_daily(self, force: bool = False) -> dict | None:
        b = self.board()
        if not b:
            return None
        day = self.today()
        cur = load_day(day) or {}
        if not force and cur.get("asof") == b.get("asof") and cur.get("swing") is not None and "indices" in cur:
            self.update_portfolio()                       # idempotent: does nothing for a price date it already marked
            return cur
        rows = None
        try:
            rows = self.gfs15() if self.gfs15 else None
        except Exception as exc:
            log.debug("picks: gfs15 rows unavailable: %s", exc)
        try:
            indices = self.indices() if self.indices else []
        except Exception as exc:
            log.warning("picks: indices failed: %s", exc)
            indices = []
        mk = _market(indices)
        out = save_day(day, {"asof": b.get("asof"), "board_built": b.get("built"), "built": datetime.now(IST).strftime("%d %b %Y %H:%M"),
                             "indices": indices, "swing": swing_list(b, rows, market=mk), "long": long_list(b, market=mk)})
        self.update_portfolio()
        return out

    def update_intraday5(self, after_close: bool) -> None:
        """The 5-a-day intraday paper portfolio: plans shown live in market hours, booked once after the close.
        Uses the candles the ORB scan just loaded (cached), so it costs no Groww requests of its own."""
        from . import intraday5
        for book, scan in self.books.items():
            try:
                s5 = scan(True)
                if after_close:
                    intraday5.settle(s5, book=book)
                else:
                    now_scan = None
                    if book in self.books_now:
                        try:
                            now_scan = self.books_now[book](True)      # the candles just loaded: no Groww request
                        except Exception:
                            log.exception("intraday book %s: late movers failed", book)
                    intraday5.live(s5, book=book, now_scan=now_scan)
            except Exception:
                log.exception("intraday book %s failed", book)
        if self.frames:
            try:
                from . import rotate5
                rotate5.update(self.frames)
            except Exception:
                log.exception("rotation book failed")
            try:
                from . import gapsell5
                gapsell5.update(self.frames)
            except Exception:
                log.exception("gap-up sell book failed")
        if self.intra:
            try:
                frames = self.intra()
                for book in self.books:
                    if (n := intraday5.fill_times(frames, book)):
                        log.info("intraday book %s: times added to %s older trades", book, n)
            except Exception:
                log.exception("filling trade times failed")

    def update_srsi5(self) -> None:
        """The RSI Reversal paper portfolio (aitrader/srsi5.py): from the board the server already built, no fetch."""
        if not self.srsi:
            return
        try:
            from . import srsi5
            srsi5.update(self.srsi())
        except Exception:
            log.exception("srsi5 update failed")

    def update_gfs5(self) -> None:
        """The GFS 15m paper portfolio (aitrader/gfs5.py): every tick, on the board's latest rows."""
        if not self.gfs15_live:
            return
        try:
            rows = self.gfs15_live()
            if rows:
                from . import gfs5
                gfs5.update(rows)
        except Exception:
            log.exception("gfs5 update failed")

    def update_portfolio(self) -> None:
        """The monthly 5-stock paper portfolio (aitrader/portfolio5.py): marked at every new daily board."""
        try:
            from .holdings import SNAPSHOT
            from . import portfolio5
            portfolio5.update(SNAPSHOT.get())
        except Exception:
            log.exception("portfolio5 update failed")

    def build_today(self, cached: bool) -> dict | None:
        scan = self.scan(cached)
        self.update_intraday5(after_close=datetime.now(IST).time() > time(15, 30))
        self.update_srsi5()
        info = (scan or {}).get("info") or {}
        return save_day(self.today(), {"today": today_list(scan), "today_built": datetime.now(IST).strftime("%H:%M"),
                                       "today_info": {k: info.get(k) for k in ("day", "as_of", "passed", "market_open", "source")}})

    def tick(self) -> None:
        if not self.lock.acquire(blocking=False):
            return
        try:
            self.status = "running"
            self.build_daily()
            self.update_gfs5()
            self.update_srsi5()
            now = datetime.now(IST)
            if now.weekday() < 5:
                cur = load_day(self.today()) or {}
                done = cur.get("today_built")
                age_ok = done and (now - datetime.combine(now.date(), datetime.strptime(done, "%H:%M").time(), IST)).total_seconds() < 1800
                if time(9, 35) <= now.time() <= time(15, 15) and not age_ok:
                    self.build_today(cached=False)
                elif now.time() > time(15, 30) and (not done or done < "15:30"):
                    self.build_today(cached=True)          # the day's final states from the candles already held
            self.status, self.error = "idle", None
        except Exception as exc:
            log.exception("picks failed")
            self.status, self.error = "error", f"{type(exc).__name__}: {exc}"
        finally:
            self.lock.release()

    def latest(self) -> dict:
        ds = days()
        cur = load_day(ds[-1]) if ds else None
        b = self.board()
        try:
            n = self.nifty() if self.nifty else None
        except Exception:
            n = None
        from . import portfolio5
        from . import gapsell5, gfs5, intraday5, rotate5, srsi5
        return {"ok": cur is not None, "status": self.status, "error": self.error, "days": ds[-30:], "picks": cur,
                "evidence": EVIDENCE, "record": track_record(b, n), "portfolio": portfolio5.view(portfolio5.load()),
                "intraday": intraday5.view("orb5"), "intraday_rvol2": intraday5.view("orb2"), "intraday_rot": rotate5.view(), "gapsell": gapsell5.view(), "gfs15": gfs5.view(),
                "srsi": srsi5.view()}
