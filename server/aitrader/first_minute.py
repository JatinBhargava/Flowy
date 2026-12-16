"""ORB on the first minute (user, 16 Dec 2026): a shadow-only forward test beside the other strategies.

The range is the 09:15–09:16 one-minute candle. RVOL = that minute's volume ÷ the average of the same minute over the
past 20 sessions; the stocks are ranked by it with ORB · RVOL ≥ 2's other rules (RVOL ≥ 2, ATR 1.5–6 %, the colour
and strong-red rules from the minute's candle). The plan is made at ~09:16, entries from then.

No backtest: the history used for every other test is 5-minute candles (Groww 2020–26), so a 1-minute range can't
be tested on it (the shortest tested, 5 minutes, made ₹3.61L to the 15-minute range's ₹6.84L).

The first minute of every F&O stock is kept in STORE ({stock: {day: [open, high, low, close, volume]}}, the last
KEEP days). It is filled once from Groww (one request a stock: 30 days of 1-minute candles, the most one request
allows) by bootstrap(), and topped up by each morning's scan.
"""
from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path

import pandas as pd

from .config import IST

log = logging.getLogger("aitrader.first_minute")

STORE = Path("runs/autotrade/first_minute.json")
KEEP = 30                     # days kept per stock
NEED = 20                     # past sessions for the RVOL average (fewer than MIN_DAYS: the stock is left out)
MIN_DAYS = 10


def load_store(path: Path = STORE) -> dict:
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return {}


def save_store(st: dict, path: Path = STORE) -> None:
    for s, days in st.items():
        if len(days) > KEEP:
            st[s] = dict(sorted(days.items())[-KEEP:])
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(st, separators=(",", ":")))
    tmp.replace(path)


def first_rows(df: pd.DataFrame) -> dict[str, list[float]]:
    """{day: [o, h, l, c, v]} of each session's 09:15 one-minute candle."""
    if df is None or df.empty:
        return {}
    idx = df.index.tz_convert(IST) if df.index.tz is not None else df.index
    out = {}
    for t, r in zip(idx, df.itertuples()):
        if t.hour == 9 and t.minute == 15:
            out[t.date().isoformat()] = [float(r.open), float(r.high), float(r.low), float(r.close), float(r.volume)]
    return out


def _minutes(g, sym: str, start: str, end: str) -> pd.DataFrame:
    from .autotrade import _pace, _retry
    from .data.groww import candles
    _pace()
    return _retry(candles, g, f"NSE-{sym}", start, end, segment=g.SEGMENT_CASH, interval=g.CANDLE_INTERVAL_MIN_1)


def bootstrap(g, syms: list[str], today: date, store: Path = STORE) -> int:
    """Fill the past sessions of every stock with fewer than NEED of them before today: one request a stock for the
    30 days to yesterday's close. Returns how many stocks were fetched."""
    st = load_store(store)
    end = datetime.combine(today - timedelta(days=1), datetime.min.time()).replace(hour=15, minute=30)
    start = end.replace(hour=9, minute=15) - timedelta(days=29)
    todo = [s for s in syms if sum(d < today.isoformat() for d in st.get(s, {})) < NEED]
    done = 0
    for s in todo:
        try:
            rows = first_rows(_minutes(g, s, f"{start:%Y-%m-%d %H:%M:%S}", f"{end:%Y-%m-%d %H:%M:%S}"))
        except Exception as exc:                                       # noqa: BLE001
            log.info("first minute: %s history failed (%s)", s, str(exc)[:80])
            continue
        st.setdefault(s, {}).update(rows)
        done += 1
        if done % 25 == 0:
            save_store(st, store)                                      # a long run keeps what it has so far
    save_store(st, store)
    log.info("first minute: past sessions fetched for %d of %d stocks", done, len(todo))
    return done


def scan(g, payload: dict, now: datetime | None = None, store: Path = STORE) -> dict:
    """The day's picks on the 09:15 one-minute candle, ranked by its RVOL, in the shape plan_day takes."""
    from .scanner import ScanConfig, atr_pct, ban_list, fetch_daily, range_color, universe
    now = now or datetime.now(IST)
    today = now.date()
    cfg = ScanConfig()
    lo, hi = float(payload.get("atr_min", 1.5)), float(payload.get("atr_max", 6.0))
    min_rvol, min_price = float(payload.get("min_rvol", 2.0)), float(payload.get("min_price", cfg.min_price))
    syms = [s for s in universe("fno") if s not in ban_list()]
    daily = fetch_daily(syms)
    atr = {}
    for s in syms:
        a = atr_pct(daily[s], today) if daily.get(s) is not None and not daily[s].empty else None
        if a and lo <= a[1] <= hi:
            atr[s] = a
    st = load_store(store)
    day = today.isoformat()
    t0, t1 = f"{day} 09:15:00", f"{day} 09:16:00"

    def one(s):
        try:
            return s, first_rows(_minutes(g, s, t0, t1)).get(day)
        except Exception as exc:                                       # noqa: BLE001
            log.info("first minute: %s today failed (%s)", s, str(exc)[:80])
            return s, None

    with ThreadPoolExecutor(3) as ex:                                  # spaced by _pace: ~3 requests a second
        got = dict(ex.map(one, list(atr)))
    picks = []
    for s, row in got.items():
        if not row:
            continue
        st.setdefault(s, {})[day] = row
        past = [v[4] for d, v in sorted(st[s].items()) if d < day][-NEED:]
        if len(past) < MIN_DAYS or not sum(past):
            continue
        o, h, l_, c, v = row
        rvol = v / (sum(past) / len(past))
        if rvol < min_rvol or c < min_price or h <= l_:
            continue
        atr_rs, atr_p = atr[s]
        picks.append({"symbol": s, "rvol": round(rvol, 2), "or_open": o, "or_high": h, "or_low": l_, "or_close": c,
                      "or_color": range_color(o, c), "or_done": True, "price": c, "atr_rs": atr_rs, "atr_pct": atr_p})
    save_store(st, store)
    picks.sort(key=lambda p: -p["rvol"])
    log.info("first minute: %d stocks fetched, %d pass", sum(1 for v in got.values() if v), len(picks))
    return {"picks": picks, "info": {"as_of": now.strftime("%H:%M"), "day": day, "range": "09:15–09:16",
                                     "fetched": sum(1 for v in got.values() if v)}}
