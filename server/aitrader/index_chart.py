"""What the Levels page's chart shows beside the zones (user, 2 Jan 2027: "can we add pivot, r and s and ... order flow ask and bid and
volume profile by price"; "yes"). NIFTY and BANK NIFTY. Shown only: no agent and no signal uses it.

    PROFILE  futures volume by price, from 1-minute candles: a candle's volume is spread evenly over its range, moved by what the future stood
             above the index in that HOUR. An estimate: Groww gives no list of trades. POC: the price with the most; the value area: the
             prices round it that hold AREA of it
    COLOUR   (user, 2 Jan 2027: "in volume profile show colour was buy or sell") the part traded in candles that rose, by 1-minute candle; one that
             ended where it began goes with its step from the candle before. Which way price went, not who bought: Groww does not tell that
    COMMAND  (user, 2 Jan 2027: "clarify who in command in volume profile? buyers or sellers") the page's verdict from the rising part. 60 days, Oct 2026 -
             Jan 2027, both indexes: half the days lie between 47 and 56 %, 8 of 10 between 43 and 60; five days together 49 - 55. It goes with the
             day's own move (0.8) and says nothing of the next day (the same way 39 - 46 times of 100). Morning to afternoon: NIFTY 70 of 100, but
             86 then 55 in the two halves, BANK NIFTY 53; the morning's price alone 64 and 52
    CHECKED  28 Dec - 1 Jan: the near options' volume by price had its POC within 10 points (NIFTY) and 60 (BANK NIFTY) of the futures'.
             Most of the shape is where price spent its time
    DAYS     each day from the contract nearest that day. A day Groww has no candles for (31 Dec 2026) is left out, and the page says how many count
    BUILDUP  the AROUND strikes above and below the index (user, 2 Jan 2027: "show 10 5 above the range, 5 below"): price and open interest against the day before. Own sum: Groww's oi_day_change is wrong
             (on 1 Jan 18,925 where its own two figures differ by 29,115), and so is its chain's volume (65 times too low).
             On 1 Jan the call and the put of nearly every strike both fell, from time passing: where the two move the same way the read is "both"
    SAVED    "/api/levels/chart" after every 5-minute candle and once after the close
"""
from __future__ import annotations

import logging
import threading
import time as _time
from datetime import date, datetime, time, timedelta

import numpy as np
import pandas as pd

from .config import IST

log = logging.getLogger("aitrader.index_chart")

KEY = "/api/levels/chart"
NAMES = {"NIFTY": ("NIFTY 50", 10), "BANKNIFTY": ("BANK NIFTY", 25)}   # the page's name, the height of one bar in points
SPANS, AREA, HOUR, AROUND = (1, 5), 0.70, "30min", 5
OPEN, LAST, AFTER = time(9, 16), time(15, 29), time(15, 36)
SMALL_OI, SMALL_PX = 3.0, 1.0                                          # %: less than this says nothing


def shift(fut: pd.DataFrame, idx: pd.DataFrame) -> pd.Series:
    """What the future stood above the index at each of its candles: the median of the half hour."""
    d = fut["close"] - idx["close"].reindex(fut.index)
    return d.groupby(d.index.floor(HOUR)).transform("median").fillna(d.median())


def rose(fut: pd.DataFrame) -> np.ndarray:
    """Of each candle's volume, the part that counts as rising: 1, 0, or 0.5 where price did not move at all."""
    d = np.sign(fut["close"].to_numpy(float) - fut["open"].to_numpy(float))
    step = np.sign(np.diff(fut["close"].to_numpy(float), prepend=fut["open"].iloc[0]))
    return (np.where(d == 0, step, d) + 1) / 2


def by_price(fut: pd.DataFrame, idx: pd.DataFrame, step: float) -> dict[int, tuple[float, float]]:
    """{bar: (volume, its rising part)} of one day at the index's prices; a bar holds the prices from ``bar * step`` up to the next."""
    if fut.empty or idx.empty:                                         # an empty answer has no times at all
        return {}
    fut = fut.between_time("09:15", LAST)
    s = shift(fut, idx)
    if fut.empty or s.isna().any():
        return {}
    out: dict[int, tuple[float, float]] = {}

    def add(i: int, v: float, up: float) -> None:
        a, b = out.get(i, (0.0, 0.0))
        out[i] = (a + v, b + v * up)
    for h, l, v, k, up in zip(fut["high"].to_numpy(float), fut["low"].to_numpy(float), fut["volume"].to_numpy(float), s.to_numpy(float), rose(fut)):
        if not v > 0:
            continue
        lo, hi = l - k, h - k
        a, b = int(np.floor(lo / step)), int(np.floor(hi / step))
        if a == b:
            add(a, v, up)
            continue
        for i in range(a, b + 1):
            add(i, v * (min(hi, (i + 1) * step) - max(lo, i * step)) / (hi - lo), up)
    return out


def profile(days: list[dict[int, tuple[float, float]]], step: float, lot: int) -> dict | None:
    """The days added up: {low, step, vol (lots, from the lowest bar up), up (of them in rising candles), poc, area: [low, high], days}."""
    days = [d for d in days if d]
    if not days:
        return None
    a, b = min(min(d) for d in days), max(max(d) for d in days)
    v, up = (np.array([sum(d.get(i, (0, 0))[k] for d in days) for i in range(a, b + 1)]) for k in (0, 1))
    top = i = j = int(v.argmax())
    got = v[top]
    while got < AREA * v.sum():                                        # the larger neighbour joins, as the usual value area does
        over, under = v[j + 1] if j + 1 < len(v) else -1, v[i - 1] if i else -1
        if over >= under:
            j, got = j + 1, got + over
        else:
            i, got = i - 1, got + under
    return {"low": a * step, "step": step, "vol": [round(x / lot) for x in v], "up": [round(x / lot) for x in up], "poc": (a + top + 0.5) * step, "area": [(a + i) * step, (a + j + 1) * step], "days": len(days)}


def buildup(px: float, px0: float, oi: float, oi0: float) -> dict | None:
    """One option against the day before: {px, chg, oi, oi_chg (%), read}. read: "long", "short" (new positions, price up / down),
    "cover", "unwind" (positions closed, price up / down), "flat"."""
    if min(px, px0, oi, oi0) <= 0:
        return None
    c, o = 100 * (px / px0 - 1), 100 * (oi / oi0 - 1)
    read = "flat" if abs(c) < SMALL_PX or abs(o) < SMALL_OI else ("long" if c > 0 else "short") if o > 0 else "cover" if c > 0 else "unwind"
    return {"px": round(px, 2), "chg": round(c, 1), "oi": round(oi), "oi_chg": round(o, 1), "read": read}


def strikes(chain: dict, before) -> list[dict]:
    """[{strike, call, put}] round the index, from the top down; ``before(symbol)``: (price, open interest) of the day before, or None."""
    spot, rows = float(chain.get("underlying_ltp") or 0), {float(k): v for k, v in (chain.get("strikes") or {}).items()}
    if not spot or not rows:
        return []
    ks = sorted(rows)
    at = sum(k <= spot for k in ks)                                    # a strike at the price counts as below
    out = []
    for k in reversed(ks[max(0, at - AROUND):at + AROUND]):
        r = {"strike": k}
        for leg, name in (("CE", "call"), ("PE", "put")):
            x = rows[k].get(leg) or {}
            b = before(x["trading_symbol"]) if x.get("trading_symbol") else None
            if b and (got := buildup(float(x.get("ltp") or 0), b[0], float(x.get("open_interest") or 0), b[1])):
                r[name] = got
        if "call" in r and "put" in r and min(abs(r[x]["chg"]) for x in ("call", "put")) >= SMALL_PX and r["call"]["chg"] * r["put"]["chg"] > 0:
            r["call"]["read"] = r["put"]["read"] = "both"              # time or volatility moved the two together
        if len(r) > 1:
            out.append(r)
    return out


class Maker:
    """What a day needs once (finished days by price, the options' day before) and what changes."""

    def __init__(self, day: date, c: dict[str, dict], past: dict[str, list] | None = None):
        self.day, self.c = day, c                                      # index_delta.contracts
        self.expiries = {u: [*(past or {}).get(u, []), x["expiry"]] for u, x in c.items()}
        self.done: dict[tuple, dict[int, tuple[float, float]]] = {}
        self.was: dict[str, tuple[float, float] | None] = {}

    def minutes(self, g, sym: str, a: date, b: date, seg: str) -> pd.DataFrame:
        from .data.groww import _call, candles
        d = _call(candles, g, sym, f"{a} 09:15:00", f"{b} 15:30:00", segment=seg, interval="1minute", tries=3)
        if getattr(d.index, "tz", None) is not None:
            d.index = d.index.tz_convert("Asia/Kolkata").tz_localize(None)
        return d

    def one_day(self, g, u: str, t: date, fut: str) -> dict[int, tuple[float, float]]:
        idx = self.minutes(g, f"NSE-{u}", t, t, g.SEGMENT_CASH)
        return by_price(self.minutes(g, fut, t, t, g.SEGMENT_FNO), idx, NAMES[u][1])

    def before(self, g, sym: str) -> tuple[float, float] | None:
        if sym not in self.was:
            try:
                q = g.get_quote(trading_symbol=sym, exchange=g.EXCHANGE_NSE, segment=g.SEGMENT_FNO)
            except Exception as exc:                                   # noqa: BLE001 - asked again next time
                log.info("chart: no quote of %s (%s)", sym, str(exc)[:80])
                return None
            px, oi = float((q.get("ohlc") or {}).get("close") or 0), float(q.get("previous_open_interest") or 0)
            self.was[sym] = (px, oi) if px > 0 and oi > 0 else None
        return self.was[sym]

    def future(self, u: str, day: date) -> str:
        """The contract nearest ``day``."""
        e = nearest(self.expiries[u], day)
        return self.c[u]["gsym"] if e.isoformat() == self.c[u]["expiry"] else f"NSE-{u}-{e:%d%b%y}-FUT"

    def row(self, g, u: str, days: list[date], expiry: str | None) -> dict | None:
        """``days``: the sessions that count, the newest last."""
        for t in days:
            if (u, t) not in self.done or t == self.day:
                self.done[(u, t)] = self.one_day(g, u, t, self.future(u, t))
        ps = {str(n): p for n in SPANS if (p := profile([self.done[(u, t)] for t in days[-n:]], NAMES[u][1], self.c[u]["lot"]))}
        if not ps:
            return None
        out = {"name": NAMES[u][0], "day": days[-1].isoformat(), "asked": {str(n): len(days[-n:]) for n in SPANS}, "profile": ps}
        if expiry:
            try:
                out["strikes"] = strikes(g.get_option_chain(exchange="NSE", underlying=u, expiry_date=expiry) or {}, lambda s: self.before(g, s))
                out["expiry"] = expiry
            except Exception as exc:                                   # noqa: BLE001
                log.info("chart: no option chain (%s)", str(exc)[:100])
        return out


def nearest(expiries: list, day: date) -> date:
    """The month's contract on ``day``, the next one on its last day (as index_delta.contracts)."""
    from .index_intraday import monthly_contracts
    return next(e for e in monthly_contracts(expiries, day, back_days=0) if e > day)


def make(g, m: Maker, sessions: dict[str, list[date]], now: datetime) -> dict:
    """``sessions``: {"NIFTY": its trading days, the newest last}."""
    from . import index_options
    opts, rows = index_options.contracts(now.date()), []
    for u in m.c:
        try:
            o = index_options.pick(NAMES[u][0], "buy", 1.0, now.date(), opts)
            r = m.row(g, u, sessions[u][-max(SPANS):], o and o["expiry"])
            if r:
                rows.append(r)
        except Exception as exc:                                       # noqa: BLE001 - the other index goes out
            log.info("chart: no %s (%s)", u, str(exc)[:160])
    rows.sort(key=lambda r: r["name"], reverse=True)                   # NIFTY first, as on the page
    return {"ok": bool(rows), "computed": now.strftime("%Y-%m-%d %H:%M"), "rows": rows}


# ---------------------------------------------------------------- in the publisher

def past_expiries(g, day: date) -> dict[str, list]:
    """{NIFTY: this year's and, in January, last December's listed expiries}; the days before the last expiry need the older contract."""
    from .data.groww import _call
    years = sorted({(day - timedelta(days=20)).year, day.year})
    return {u: [e for y in years for e in _call(g.get_expiries, g.EXCHANGE_NSE, u, year=y, tries=3).get("expiries", [])] for u in NAMES}


def sessions(data: dict[str, pd.DataFrame]) -> dict[str, list[date]]:
    """The trading days of IndexIntraday's candles."""
    return {u: sorted(set(d.between_time("09:15", LAST).index.date)) for u, n in (("NIFTY", "NIFTY 50"), ("BANKNIFTY", "NIFTY BANK")) if (d := data.get(n)) is not None}


def loop(sb, indices, stop: threading.Event, closed=lambda day: False) -> None:
    """After every 5-minute candle in market hours, once after the close, and once when the publisher starts. Never raises."""
    from .index_delta import contracts
    from .scanner import _groww
    m: Maker | None = None
    got, tries = "", 0
    while not stop.wait(5 if m is None and not tries else 20):
        now = datetime.now(IST)
        try:
            live = now.weekday() < 5 and OPEN <= now.time() < AFTER and not closed(now.date().isoformat())
            t = now - timedelta(seconds=40)                            # the candle has landed
            mark = f"{t:%H}:{t.minute - t.minute % 5:02d}" if live else f"{now.date() if now.time() >= AFTER else ''} rest"
            if mark == got or (not live and now.time() < OPEN and m is not None):
                continue
            g, day = _groww(), now.date()
            if m is None or m.day != day:
                m = Maker(day, contracts(day), past_expiries(g, day))
            out = make(g, m, sessions(indices.get()), now)
            if out["ok"]:
                sb.put(KEY, out)
                got, tries = mark, 0
        except Exception as exc:                                       # noqa: BLE001
            tries += 1
            log.info("levels chart skipped: %s", str(exc)[:160])
            _time.sleep(min(300, 20 * tries))


def start(sb, indices, closed=lambda day: False) -> None:
    threading.Thread(target=loop, args=(sb, indices, threading.Event(), closed), daemon=True, name="index-chart").start()
