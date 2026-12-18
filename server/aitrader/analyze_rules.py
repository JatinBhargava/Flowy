"""One stock under the project's two intraday rule sets, for the Analysis page. Paper only.

    ORB      the candidate rules with RVOL ≥ 2 (user's choice for this page, 5 Dec 2026; the scanner's tested candidate
             is RVOL ≥ 5: +0.049R a trade 2020–26 vs +0.005R at RVOL ≥ 2), ATR 2.5–6 %, price ≥ ₹100, not in the F&O ban: today's opening range,
             plan and state from the scanner's own code, a pass / fail check per rule, and this stock's own ORB record
             on the 5-minute history on disk (2020–26 where available), every day it was in play.

A single stock's record is a small sample: it describes the stock, it does not prove an edge.
"""
from __future__ import annotations

import logging
from dataclasses import replace
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger(__name__)
NEW, OLD = Path("data/groww/stocks5m"), Path("data/groww/stocks5m_old")


ANALYSIS_RVOL = 2.0          # the Analysis page's in-play threshold (the scanner's tested candidate uses 5)


def candidate_cfg():
    from .scanner import ScanConfig
    return replace(ScanConfig(), min_rvol=ANALYSIS_RVOL, atr_min=2.5, atr_max=6.0, top=3)


def _history(sym: str) -> pd.DataFrame | None:
    """All 5-minute candles on disk for ``sym`` (the 2020–24 archive plus the recent panel), tz-naive IST."""
    parts = []
    for d in (OLD, NEW):
        f = d / f"{sym}.pkl.gz"
        if f.exists():
            try:
                x = pd.read_pickle(f)
            except Exception as exc:
                log.debug("history %s: %s", f, exc)
                continue
            if len(x):
                if x.index.tz is not None:
                    x = x.tz_convert("Asia/Kolkata").tz_localize(None)
                parts.append(x)
    if not parts:
        return None
    df = pd.concat(parts).sort_index()
    return df[~df.index.duplicated()]


def orb_record(sym: str, cfg=None) -> dict:
    """Every day this stock passed the ORB rules in the 5-minute history, traded by the scanner's plan."""
    from .scan_backtest import Account, build_features, run_account
    cfg = cfg or candidate_cfg()
    df = _history(sym)
    if df is None:
        return {"ok": False, "why": "no 5-minute history on disk for this stock"}
    try:
        feats, bars = build_features(df, cfg)
    except Exception as exc:
        return {"ok": False, "why": f"history could not be prepared: {type(exc).__name__}"}
    in_play = int((feats.rvol >= cfg.min_rvol).sum()) if len(feats) else 0
    t = run_account({sym: feats}, {sym: bars}, cfg, Account(capital=1e9, max_positions=100_000))
    out = {"ok": True, "from": str(df.index[0].date()), "to": str(df.index[-1].date()), "days": int(len(feats)), "in_play": in_play,
           "trades": int(len(t)), "rules": {"min_rvol": cfg.min_rvol, "atr_min": cfg.atr_min, "atr_max": cfg.atr_max}}
    if len(t):
        cnt = t.reason.value_counts()
        t["year"] = pd.to_datetime(t["day"]).dt.year
        out.update({
            "targets": int(cnt.get("target", 0)), "stops": int(cnt.get("stop", 0)), "eod": int(cnt.get("eod", 0)),
            "won": round(100 * float((t.r > 0).mean()), 1), "avg_r": round(float(t.r.mean()), 3),
            "total_r": round(float(t.r.sum()), 2),
            "by_year": [{"year": int(y), "trades": int(len(g)), "avg_r": round(float(g.r.mean()), 3)} for y, g in t.groupby("year")],
            "last": [{"day": str(pd.Timestamp(r.day).date()), "side": r.side, "rvol": r.rvol, "reason": r.reason, "r": r.r}
                     for r in t.sort_values("day").tail(8).itertuples()],
        })
    return out


def orb_view(sym: str, market=None, keep: dict | None = None) -> dict:
    """Today under the candidate rules: the plan (as a scan pick) and a check per rule. ``keep`` receives the candles."""
    from .analyze import intraday_view
    cfg = candidate_cfg()
    v = intraday_view(sym, market, "auto", cfg, return_intra=True)
    intra = v.pop("_intra", None)
    if keep is not None and intra is not None:
        keep["intra"] = intra
    if not v.get("ok"):
        return {"ok": False, "why": v.get("why"), "source": v.get("source")}
    r, p = v["row"], v["plan"]
    rv, atr, px = r.get("rvol"), r.get("atr_pct"), r.get("price")
    checks = [
        {"rule": f"RVOL ≥ {cfg.min_rvol:g} (volume so far vs the usual by this time)", "value": None if rv is None else f"{rv:.1f}×",
         "ok": rv is not None and rv >= cfg.min_rvol},
        {"rule": f"ATR {cfg.atr_min:g}–{cfg.atr_max:g}% of price (moves enough, not wild)", "value": None if atr is None else f"{atr:.2f}%",
         "ok": atr is not None and cfg.atr_min <= atr <= cfg.atr_max},
        {"rule": f"Price ≥ ₹{cfg.min_price:g}", "value": None if px is None else f"₹{px:,.2f}", "ok": px is not None and px >= cfg.min_price},
        {"rule": "Not in the F&O ban list", "value": "banned" if r.get("banned") else "not banned", "ok": not r.get("banned")},
        {"rule": f"Opening range done (first {cfg.or_minutes} minutes)", "value": "done" if r.get("or_done") else "forming",
         "ok": bool(r.get("or_done"))},
    ]
    candles = v["candles"]
    try:                                            # the scanner's EMA 9 / 21 on each candle, as on the ORB page
        from .scanner_server import ema_lines
        if intra is not None:
            now = datetime.now(IST)
            em = ema_lines(intra, now if intra.index.tz is not None else now.replace(tzinfo=None), cfg.ema_tf)
            if em is not None:
                bar = pd.Timedelta(minutes=5)
                day = pd.Timestamp(v["day"]).date()
                d = intra[np.asarray(intra.index.date) == day]
                known = em.reindex(d.index + bar, method="ffill")
                by_t = {ts.strftime("%H:%M"): k for k, ts in enumerate(d.index)}
                for c in candles:
                    k = by_t.get(c["t"])
                    if k is not None and not np.isnan(known.e9.iloc[k]):
                        c["e9"], c["e21"] = round(float(known.e9.iloc[k]), 2), round(float(known.e21.iloc[k]), 2)
    except Exception as exc:
        log.debug("orb view ema %s: %s", sym, exc)
    pick = {**r, **p, "symbol": sym, "candles": candles}
    return {"ok": True, "day": v["day"], "as_of": v["as_of"], "source": v["source"], "market_open": v.get("market_open"),
            "in_play": v["in_play"], "why": v["why"], "checks": checks, "plan": pick}


def analyse_rules(sym: str, market=None) -> dict:
    sym = sym.strip().upper()
    out = {"ok": True, "sym": sym, "built": datetime.now(IST).strftime("%d %b %Y %H:%M")}
    keep: dict = {}
    for key, fn in (("orb", lambda: orb_view(sym, market, keep)), ("orb_record", lambda: orb_record(sym))):   # MTF Pullback removed 18 Dec 2026
        try:
            out[key] = fn()
        except Exception as exc:
            log.exception("analyse rules %s %s", key, sym)
            out[key] = {"ok": False, "why": f"{type(exc).__name__}: {exc}"}
    return out
