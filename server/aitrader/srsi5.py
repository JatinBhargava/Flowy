"""The Watchlist's RSI Reversal paper portfolio: up to 5 RSI Reversal buys a day on a ₹2 lakh purse. Paper only.

Rules (the RSI Reversal board's default view, aitrader/srsi.py; user, 8 Dec 2026):
    which    buy signals only (sells lost in all 7 tested years), "same 15 min" (the 5-minute cross inside the
             confirming 15-minute candle), weekly and monthly RSI both above 50 at the previous close, signal by 15:00;
             the first 5 of the day by time, one per stock
    entry    the 5-minute open as the confirming 15-minute candle completes
    exit     stop 0.05 below that 15-minute candle's low, target 2R, else the 15:15 close; stop first in one candle
    size     1 % of the purse at risk a trade, position value ≤ purse × 5 (MIS margin) ÷ 5 slots
    costs    Groww intraday charges and 0.05 % slippage a fill, as the ORB books (aitrader/intraday5.py)
Tested (runs/srsi_htf.py, 222 F&O stocks 2020–26): this filter made the intraday buy safer (worst fall −21 % instead of
−40 %) but it still lost after charges (₹2L → ₹1.82L). A forward test of that, not a strategy with an edge.
Trades are booked once a day, when the board's candles reach 15:15; during the day the page shows the signals live.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

import numpy as np

from .config import IST
from .intraday5 import CAPITAL, LEVERAGE, RISK_PCT, SLIP, SLOTS
from .scan_backtest import Account, charges_groww

log = logging.getLogger(__name__)
STATE = Path("runs/paper/srsi5.json")
LAST_SIGNAL = "15:00"
LABEL = "RSI Reversal"
RULE = ("Each trading day: the first 5 RSI Reversal buys (5-minute then 15-minute RSI crossing up through its smoothed "
        "average inside 30–40, same 15 minutes) in stocks with weekly and monthly RSI above 50, by 15:00; stop below that "
        "15-minute candle, target 2R, out at 15:15; 1% of the purse at risk a trade.")
BACKTEST = ("weekly and monthly RSI > 50, 2020–26 (runs/srsi_htf.py): ₹2L → ₹1.82L, worst fall −21% "
            "(₹1.29L and −40% without the filter): safer, still below charges")
STATE_OF = {None: ("active", "bought {at}"), "stop": ("stopped", "stopped {hit_at}"),
            "target": ("target", "target {hit_at}"), "15:15": ("closed", "closed 15:15")}


def load() -> dict:
    try:
        if STATE.exists():
            return json.loads(STATE.read_text())
    except Exception:                                                    # noqa: BLE001
        log.warning("srsi5 state unreadable; starting again")
    return {"capital": CAPITAL, "started": None, "equity": CAPITAL, "days": [], "today": None}


def save(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st, indent=1))


def picks(rows: list[dict]) -> list[dict]:
    """The day's signals under the rules, first by time: [{sym, sig}]."""
    out = []
    for r in rows:
        w, m = r.get("rsi_w"), r.get("rsi_m")
        if w is None or m is None or w <= 50 or m <= 50:
            continue
        sigs = [s for s in r.get("signals") or [] if s.get("side") == "buy" and s.get("w") == 15 and s.get("stop") is not None
                and s.get("target") is not None and (s.get("at") or "99") <= LAST_SIGNAL]
        if sigs:
            out.append({"sym": r["sym"], "sig": min(sigs, key=lambda s: s["at"]), "price": r.get("price")})
    return sorted(out, key=lambda x: (x["sig"]["at"], x["sym"]))[:SLOTS]


def trade(sym: str, sig: dict, equity: float) -> dict | None:
    entry, stop, exit_px = sig.get("entry"), sig.get("stop"), sig.get("exit")
    if not entry or stop is None or exit_px is None:
        return None
    risk = entry - stop
    if risk <= 0:
        return None
    fin, fout = entry * (1 + SLIP), exit_px * (1 - SLIP)
    qty = int(min(equity * RISK_PCT / 100 / risk, equity * LEVERAGE / SLOTS / fin))
    if qty < 1:
        return None
    gross = (fout - fin) * qty
    cost = charges_groww(fin * qty, fout * qty, Account(capital=equity, max_positions=SLOTS))
    hit, hit_at = sig.get("hit"), sig.get("hit_at")
    if hit in ("stop", "target") and hit_at:                          # hit_at is the candle's end: name the candle
        hh, mm = divmod(int(hit_at[:2]) * 60 + int(hit_at[3:]) - 5, 60)
        out_at = f"{hh:02d}:{mm:02d}"
    else:
        out_at = "15:15"
    return {"sym": sym, "side": "LONG", "rvol": None, "qty": qty, "in_at": sig.get("at"), "out_at": out_at, "entry": round(fin, 2),
            "exit": round(fout, 2), "stop": round(stop, 2), "target": sig.get("target"),
            "why": {"stop": "stopped", "target": "target", "15:15": "closed 15:15"}.get(sig.get("hit"), sig.get("hit")),
            "r": round((fout - fin) / risk, 2), "gross": round(gross, 2), "charges": round(cost, 2), "net": round(gross - cost, 2)}


def _day(rows: list[dict]) -> tuple[str | None, str]:
    days = [r.get("day") for r in rows if r.get("day")]
    day = max(days) if days else None
    return day, max((r.get("time") or "00:00") for r in rows if r.get("day") == day) if day else "00:00"


def update(board: dict | None, now: datetime | None = None) -> dict:
    """Show today's signals while the day runs; book them once the board's candles reach 15:15. Idempotent for a day."""
    now = now or datetime.now(IST)
    st = load()
    rows = (board or {}).get("rows") or []
    if not (board or {}).get("ok") or not rows:
        return st
    day, as_of = _day(rows)
    if not st.get("started"):
        st["started"] = now.date().isoformat()                          # a forward test: from the first run on
    if not day or day < st["started"]:
        save(st)
        return st
    chosen = picks([r for r in rows if r.get("day") == day])
    if as_of >= "15:15":
        if not any(d["day"] == day for d in st["days"]):
            equity = st["equity"]
            trades = [t for t in (trade(c["sym"], c["sig"], equity) for c in chosen) if t]
            net = round(sum(t["net"] for t in trades), 2)
            st["equity"] = round(equity + net, 2)
            st["days"].append({"day": day, "candidates": len(chosen), "picked": [c["sym"] for c in chosen],
                               "trades": trades, "net": net, "equity": st["equity"]})
        st["today"] = None
    else:
        plans = []
        for c in chosen:
            s = c["sig"]
            state, status = STATE_OF.get(s.get("hit"), ("active", "bought {at}"))
            plans.append({"symbol": c["sym"], "side": "LONG", "entry": s["entry"], "stop": s["stop"], "target": s["target"],
                          "state": state, "status": status.format(at=s.get("at"), hit_at=s.get("hit_at")), "rvol": None,
                          "price": c.get("price")})
        st["today"] = {"day": day, "as_of": as_of, "plans": plans}
    st["updated"] = now.strftime("%d %b %Y %H:%M")
    save(st)
    return st


def view() -> dict:
    st = load()
    days = st["days"]
    trades = [t for d in days for t in d["trades"]]
    eq = [CAPITAL] + [d["equity"] for d in days]
    peak, dd = eq[0], 0.0
    for v in eq:
        peak = max(peak, v)
        dd = min(dd, v / peak - 1)
    return {"capital": st["capital"], "started": st["started"], "equity": st["equity"],
            "ret": round(100 * (st["equity"] / st["capital"] - 1), 2), "days_traded": len(days),
            "trades": len(trades), "win": round(100 * sum(t["net"] > 0 for t in trades) / len(trades), 1) if trades else None,
            "avg_r": round(float(np.mean([t["r"] for t in trades])), 3) if trades else None,
            "charges": round(sum(t["charges"] for t in trades), 2), "max_dd": round(100 * dd, 2),
            "recent": days[-10:][::-1], "today": st.get("today"), "updated": st.get("updated"),
            "book": "srsi5", "label": LABEL, "backtest": BACKTEST, "rule": RULE}
