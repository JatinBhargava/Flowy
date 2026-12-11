"""Daily signal board: which NIFTY 500 stocks pass the simulator's conditions at the latest close. Paper only.

For each stock (data/daily/stocks/<SYM>.csv, Yahoo daily candles, split/dividend adjusted):

  Swing  double bottom + RSI divergence, then RSI > 60 on volume above the 30-day average (pivot 3, 5 or 7)
         signal today (buy at the next open) · holding (the virtual trade is still open) · armed (waiting for the trigger)
  EMA    EMA 9 > EMA 21 and RSI 14 > 50, long only, exit on the opposite EMA cross
         buy signal today · exit signal today · holding · trend up / down

Served by ``aitrader scan dashboard`` at http://127.0.0.1:8766/signals; each stock's simulator page
(/sim/<SYM>.html) is built the first time it is opened, to replay how the stock got there.
The history columns use the same stock's past only, on today's NIFTY 500 list (so survivorship bias applies).
Backtests found no proven edge in either rule on stocks; treat the board as a watchlist for paper trading.
"""
from __future__ import annotations

import json
import logging
import threading
from dataclasses import replace
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd

from . import ema_cross, gfs, rsi_div, rsi_ma
from .swing import SwingConfig, backtest
from .web import render

log = logging.getLogger("aitrader.signals")
STOCKS = Path("data/daily/stocks")
LIST = Path("data/daily/ind_nifty500list.csv")
NIFTY500_URL = "https://archives.nseindia.com/content/indices/ind_nifty500list.csv"
PIVOTS = (3, 5, 7)
COST_PCT = 0.25                  # round trip, delivery equity
MIN_BARS = 120


# --------------------------------------------------------------------------- data
def universe() -> pd.DataFrame:
    """NIFTY 500 list: index = symbol, columns name / industry (downloaded from NSE if missing)."""
    if not LIST.exists():
        import io
        import urllib.request
        req = urllib.request.Request(NIFTY500_URL, headers={"User-Agent": "Mozilla/5.0"})
        LIST.parent.mkdir(parents=True, exist_ok=True)
        LIST.write_bytes(urllib.request.urlopen(req, timeout=30).read())
        pd.read_csv(io.BytesIO(LIST.read_bytes()))          # fail early on a bad download
    u = pd.read_csv(LIST)
    return (u.rename(columns={"Symbol": "sym", "Company Name": "name", "Industry": "industry"})
             .set_index("sym")[["name", "industry"]])


def download(symbols: list[str], start: str = "2005-01-01", batch: int = 50) -> int:
    """Re-download full daily history for ``symbols`` from Yahoo (adjusted). Returns files written.
    open / high / low / close are adjusted for splits, bonuses and dividends (as yfinance's auto_adjust); close_raw
    (user, 11 Dec 2026) is the close adjusted for splits and bonuses only, as Groww's charts show it: the weekly and
    monthly RSI on the RSI Reversal board use it, so they match Groww's (PETRONET monthly 61.3, not 64.2)."""
    import yfinance as yf
    STOCKS.mkdir(parents=True, exist_ok=True)
    done = 0
    for k in range(0, len(symbols), batch):
        part = symbols[k:k + batch]
        raw = yf.download([f"{s}.NS" for s in part], start=start, interval="1d", auto_adjust=False,
                          group_by="ticker", threads=True, progress=False)
        for s in part:
            try:
                x = raw[f"{s}.NS"].rename(columns=str.lower)
                f = x["adj close"] / x["close"]                         # the dividend (and split) factor auto_adjust uses
                d = pd.DataFrame({"open": x["open"] * f, "high": x["high"] * f, "low": x["low"] * f, "close": x["adj close"],
                                  "volume": x["volume"], "close_raw": x["close"]}).dropna()
            except Exception:
                continue
            d.index = pd.to_datetime(d.index.date)
            d = d[(d.volume > 0) & (d.close > 0)]
            d = d[~d.index.duplicated(keep="last")]
            if len(d) >= MIN_BARS:
                d.to_csv(STOCKS / f"{s}.csv")
                done += 1
        log.info("downloaded %d/%d", min(k + batch, len(symbols)), len(symbols))
    try:
        fix_scale(symbols)
    except Exception as exc:                          # a failed check must not lose the download
        log.warning("price check against 5-minute data failed: %s", exc)
    return done


FIXES = STOCKS / "_fixes.json"


def fix_scale(symbols: list[str], tolerance: float = 0.10) -> dict[str, float]:
    """Compare each daily file's last close with Yahoo's 5-minute close for the same day. A gap over ``tolerance``
    almost always means a split / bonus that Yahoo's daily series is already adjusted for (TECHM, ex-date
    30 Nov 2026: adjusted ×0.5 the day before), so the files are NOT changed; the stock is only listed in _fixes.json
    as {symbol: traded price ÷ adjusted price} and flagged on the boards."""
    from .scanner import fetch_intraday
    live = fetch_intraday(symbols, 1, period="5d")
    flags = {}
    for s, x in live.items():
        p = STOCKS / f"{s}.csv"
        if x.empty or not p.exists():
            continue
        d = pd.read_csv(p, index_col=0, parse_dates=True)
        same = x[np.asarray(x.index.date) == d.index[-1].date()]
        if same.empty or not d["close"].iloc[-1] > 0:
            continue
        ratio = float(same["close"].iloc[-1]) / float(d["close"].iloc[-1])
        if abs(ratio - 1) > tolerance:
            flags[s] = round(ratio, 4)
            log.warning("%s: last daily close is adjusted ×%.3f vs the traded price (split / bonus?)", s, 1 / ratio)
    FIXES.write_text(json.dumps(flags))
    return flags


def load(sym: str) -> pd.DataFrame | None:
    p = STOCKS / f"{sym}.csv"
    if not p.exists():
        return None
    df = pd.read_csv(p, index_col=0, parse_dates=True)
    df = df[(df["volume"] > 0) & (df["close"] > 0)].dropna()
    return df if len(df) >= MIN_BARS else None


# --------------------------------------------------------------------------- conditions
def _f(x, d=2):
    return None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), d)


def swing_status(df: pd.DataFrame, pivot: int, base: SwingConfig | None = None) -> dict:
    """Where the double-bottom swing rule stands on the last bar, plus this stock's own trade history."""
    cfg = replace(base or SwingConfig(), pivot=pivot, sides=("CE",), strike_step=1)    # strike 1: no zero strike on cheap stocks
    last: list = []
    trades, _ = backtest(df, cfg, last_state=last)
    st, c = last[0], df["close"].to_numpy(float)
    closed = [t for t in trades if t.reason != "open"]
    opened = trades[-1] if trades and trades[-1].reason == "open" else None
    rsi_ok = bool(st.rsi is not None and st.rsi > cfg.rsi_trigger)
    vol_ok = bool(st.avg_volume is not None and st.volume > cfg.volume_mult * st.avg_volume)
    out = {"rsi_ok": rsi_ok, "vol_ok": vol_ok}

    def setup(s):
        return {"p1": [s.p1.day.isoformat(), _f(s.p1.price), _f(s.p1.rsi, 1)],
                "p2": [s.p2.day.isoformat(), _f(s.p2.price), _f(s.p2.rsi, 1)], "neck": _f(s.neckline)}
    if st.signal:
        s = st.signal.setup
        out.update(state="signal", **setup(s), stop=_f(s.p2.price * (1 - cfg.stop_buffer)))
    elif opened:
        t = opened
        out.update(state="holding", entry_day=t.entry_day.isoformat(), entry=t.entry, ret=round(t.ret_pct, 2),
                   day=t.days, max_days=cfg.max_hold_days, stop=t.stop, target=t.target)
    elif st.setups.get("CE"):
        s = st.setups["CE"]
        out.update(state="armed", **setup(s), left=cfg.setup_valid_days - (st.i - s.armed_at),
                   cancel=_f(s.p2.price), room=_f(100 * (c[-1] / s.p2.price - 1)))
    else:
        out["state"] = "none"
    rets = [t.ret_pct - COST_PCT for t in closed]
    out["hist"] = {"n": len(closed), "win": round(100 * sum(x > 0 for x in rets) / len(rets)) if rets else None,
                   "avg": round(float(np.mean(rets)), 2) if rets else None}
    if closed:
        t = closed[-1]
        out["last"] = [t.exit_day.isoformat(), t.reason, round(t.ret_pct, 2)]
    return out


def ema_status(df: pd.DataFrame) -> dict:
    """EMA 9/21 + RSI 50, long only, exit on the opposite cross: the state on the last bar and the history."""
    cfg = ema_cross.EmaCrossConfig()
    r = ema_cross.backtest(df, cfg)
    f, s, rsi, n = r["fast"], r["slow"], r["rsi"], len(df)
    c = df["close"].to_numpy(float)
    ok = ~np.isnan(rsi)
    le = (f > s) & (rsi > cfg.rsi_level) & ok
    trades = r["trades"]
    holding = trades[-1] if trades and trades[-1]["reason"] == "open" else None
    diff = np.sign(f - s)
    flips = np.nonzero(diff[1:] != diff[:-1])[0]
    cross_i = int(flips[-1] + 1) if len(flips) else None
    if holding and f[-1] < s[-1]:
        state = "exit"                          # cross down on today's close: sell at the next open
    elif holding:
        state = "holding"
    elif le[-1] and not le[-2]:
        state = "buy"                           # first close with both true: buy at the next open
    else:
        state = "up" if f[-1] > s[-1] else "down"
    out = {"state": state, "e9": _f(f[-1]), "e21": _f(s[-1]), "rsi": _f(rsi[-1], 1),
           "bull": bool(le[-1]), "bear": bool(f[-1] < s[-1] and ok[-1] and rsi[-1] < cfg.rsi_level),
           "cross": None if cross_i is None else ["up" if f[cross_i] > s[cross_i] else "down", n - 1 - cross_i]}
    if holding:
        out.update(entry_day=df.index[holding["in"]].date().isoformat(), entry=holding["entry"],
                   ret=round(100 * (c[-1] / holding["entry"] - 1), 2), days=n - 1 - holding["in"] + 1)
    closed = [t for t in trades if t["reason"] != "open"]
    rets = [t["ret"] - COST_PCT for t in closed]
    yrs = max((df.index[-1] - df.index[0]).days / 365.25, 0.5)
    eq = r["equity"]
    out["hist"] = {"n": len(closed), "win": round(100 * sum(x > 0 for x in rets) / len(rets)) if rets else None,
                   "avg": round(float(np.mean(rets)), 2) if rets else None,
                   "cagr": round(100 * (eq[-1] ** (1 / yrs) - 1), 1),
                   "hold": round(100 * ((c[-1] / c[0]) ** (1 / yrs) - 1), 1),
                   "since": df.index[0].year}
    return out


def golden_status(df: pd.DataFrame) -> dict | None:
    """Golden cross (SMA 50 vs SMA 200, long only, sell on the death cross): today's state and the stock's history."""
    cfg = ema_cross.GOLDEN
    if len(df) < cfg.slow + 20:
        return None
    r = ema_cross.backtest(df, cfg)
    f, s, n = r["fast"], r["slow"], len(df)
    c = df["close"].to_numpy(float)
    gap = 100 * (f / s - 1)
    trades = r["trades"]
    holding = trades[-1] if trades and trades[-1]["reason"] == "open" else None
    up, was_up = f[-1] > s[-1], f[-2] > s[-2]
    if up and not was_up:
        state = "golden"                         # crossed up on today's close: buy at the next open
    elif was_up and not up and holding:
        state = "death"                          # crossed down today: sell at the next open
    elif holding:
        state = "holding"
    else:
        state = "above" if up else "below"       # "above" = 50 > 200 but the cross came before the data (no trade)
    near = None                                  # within 2% of a cross and closing in over the last 10 days
    if not up and gap[-1] > -2 and gap[-1] > gap[-11]:
        near = "golden"
    elif up and gap[-1] < 2 and gap[-1] < gap[-11]:
        near = "death"
    ok = ~np.isnan(gap)
    side = np.sign(gap)
    flips = np.nonzero(ok[1:] & ok[:-1] & (side[1:] != side[:-1]))[0]
    cross_i = int(flips[-1] + 1) if len(flips) else None
    out = {"state": state, "near": near, "sma50": _f(f[-1]), "sma200": _f(s[-1]), "gap": _f(gap[-1]),
           "vs200": _f(100 * (c[-1] / s[-1] - 1)),
           "cross": None if cross_i is None else ["up" if gap[cross_i] > 0 else "down", n - 1 - cross_i,
                                                   df.index[cross_i].date().isoformat()]}
    if holding:
        out.update(entry_day=df.index[holding["in"]].date().isoformat(), entry=holding["entry"],
                   ret=round(100 * (c[-1] / holding["entry"] - 1), 2), days=n - holding["in"])
    closed = [t for t in trades if t["reason"] != "open"]
    rets = [t["ret"] - COST_PCT for t in closed]
    yrs = max((df.index[-1] - df.index[0]).days / 365.25, 0.5)
    eq = r["equity"]
    peak = np.maximum.accumulate(eq)
    hpeak = np.maximum.accumulate(c)
    out["hist"] = {"n": len(closed), "win": round(100 * sum(x > 0 for x in rets) / len(rets)) if rets else None,
                   "avg": round(float(np.mean(rets)), 1) if rets else None,
                   "cagr": round(100 * (eq[-1] ** (1 / yrs) - 1), 1),
                   "hold": round(100 * ((c[-1] / c[0]) ** (1 / yrs) - 1), 1),
                   "dd": round(100 * float(np.min(eq / peak - 1))), "hdd": round(100 * float(np.min(c / hpeak - 1))),
                   "since": df.index[0].year}
    return out


def rsi_ma_status(df: pd.DataFrame, cfg: rsi_ma.RsiMaConfig | None = None) -> dict:
    """RSI 14 vs its smoothed MA (buy > MA and > 40, sell < MA and < 60), long only: today's state and the history."""
    cfg = cfg or rsi_ma.RsiMaConfig()
    r = rsi_ma.backtest(df, cfg)
    rsi, ma, buy, sell, n = r["rsi"], r["ma"], r["buy"], r["sell"], len(df)
    c = df["close"].to_numpy(float)
    trades = r["trades"]
    holding = trades[-1] if trades and trades[-1]["reason"] == "open" else None
    if holding and sell[-1]:
        state = "sell"                            # exit condition on today's close: sell at the next open
    elif holding:
        state = "holding"
    elif buy[-1]:
        state = "buy"                             # fresh buy on today's close: buy at the next open
    else:
        state = "flat"
    out = {"state": state, "rsi": _f(rsi[-1], 1), "ma": _f(ma[-1], 1), "above": bool(rsi[-1] > ma[-1])}
    if holding:
        out.update(entry_day=df.index[holding["in"]].date().isoformat(), entry=holding["entry"],
                   ret=round(100 * (c[-1] / holding["entry"] - 1), 2), days=n - holding["in"])
    closed = [t for t in trades if t["reason"] != "open"]
    rets = [t["ret"] - COST_PCT for t in closed]
    yrs = max((df.index[-1] - df.index[0]).days / 365.25, 0.5)
    out["hist"] = {"n": len(closed), "win": round(100 * sum(x > 0 for x in rets) / len(rets)) if rets else None,
                   "avg": round(float(np.mean(rets)), 2) if rets else None,
                   "cagr": round(100 * (r["equity"][-1] ** (1 / yrs) - 1), 1),
                   "hold": round(100 * ((c[-1] / c[0]) ** (1 / yrs) - 1), 1), "since": df.index[0].year}
    return out


GFS_VARIANTS = {"swing": dict(stop="swing", target_r=2.0), "rule": {}}      # swing stop + 2R target | RSI exit only


def _gfs_side(df: pd.DataFrame, L: dict, side: str, variant: str) -> dict:
    """One GFS side / exit method: today's state, the open trade's levels and the stock's own history."""
    from dataclasses import replace
    cfg = replace(gfs.GfsConfig(side=side, cost_pct=0.25 if side == "long" else 0.10), **GFS_VARIANTS[variant])
    r = gfs.backtest(df, cfg, L)
    ok, fresh, trades, n = r["setup"], r["fresh"], r["trades"], len(df)
    c = df["close"].to_numpy(float)
    sgn = 1 if side == "long" else -1
    d, w, m = L["d"][-1], L["w"][-1], L["m"][-1]
    holding = trades[-1] if trades and trades[-1]["reason"] == "open" else None
    closed_today = trades[-1] if trades and trades[-1]["reason"] in ("stop", "target") and trades[-1]["out"] == n - 1 else None
    trend = (m > 60 and w > 60) if side == "long" else (m < 40 and w < 40)
    rsi_exit = d > 60 if side == "long" else d < 40
    if holding and rsi_exit:
        state = "exit"                                  # leave at the next open
    elif holding:
        state = "holding"
    elif closed_today:
        state = closed_today["reason"]                  # "stop" / "target": hit during today's session, trade closed
    elif fresh[-1]:
        state = "entry"                                 # buy (long) / short (short) at the next open
    elif ok[-1]:
        state = "zone"
    elif trend and (d < 55 if side == "long" else d > 45):
        state = "watch"
    elif trend:
        state = "trend"
    else:
        state = "none"
    zone_days = 0
    while zone_days < n and ok[n - 1 - zone_days]:
        zone_days += 1
    out = {"state": state, "zone_days": zone_days}
    t = holding or closed_today
    if t:
        out.update(entry_day=df.index[t["in"]].date().isoformat(), entry=t["entry"], stop=t.get("stop"), target=t.get("target"),
                   ret=round(t["ret"] if closed_today else 100 * sgn * (c[-1] / t["entry"] - 1), 2),
                   days=(n - t["in"]) if holding else t["days"], exit=t.get("exit") if closed_today else None)
    closed = [x for x in trades if x["reason"] != "open"]
    rets = [x["ret"] - cfg.cost_pct for x in closed]
    out["hist"] = {"n": len(closed), "win": round(100 * sum(x > 0 for x in rets) / len(rets)) if rets else None,
                   "avg": round(float(np.mean(rets)), 2) if rets else None,
                   "days": round(float(np.mean([x["days"] for x in closed]))) if closed else None,
                   "stops": sum(x["reason"] == "stop" for x in closed), "targets": sum(x["reason"] == "target" for x in closed)}
    return out


def gfs_status(df: pd.DataFrame) -> dict | None:
    """GFS long (monthly, weekly RSI > 60; daily 35–45) and short (< 40; daily 55–65) for both exit methods, plus
    the swing levels a new trade would use (stop beyond the 10-day low / high, within 0.5–3 × ATR; target 2R)."""
    if len(df) < 330:                                   # ~15 months for the monthly RSI
        return None
    base = gfs.GfsConfig()
    L = gfs.lines(df, base)
    d, w, m = L["d"][-1], L["w"][-1], L["m"][-1]
    if np.isnan(m) or np.isnan(w) or np.isnan(d):
        return None
    atr = float(gfs._atr(df)[-1])
    lo10 = float(df["low"].iloc[-base.swing_days:].min())
    hi10 = float(df["high"].iloc[-base.swing_days:].max())
    c = float(df["close"].iloc[-1])
    lv = {}
    for side in ("long", "short"):
        cfg = gfs.GfsConfig(side=side, stop="swing", target_r=2.0)
        st = gfs.stop_level(side, c, lo10, hi10, atr, cfg)
        if st is not None:
            sgn = 1 if side == "long" else -1
            lv[side] = {"stop": round(st, 2), "target": round(c + sgn * 2.0 * abs(c - st), 2), "rps": round(abs(c - st), 2)}
    return {"m": round(float(m), 1), "w": round(float(w), 1), "d": round(float(d), 1), "d_prev": _f(L["d"][-2], 1),
            "atr": round(atr, 2), "lo10": round(lo10, 2), "hi10": round(hi10, 2), "levels": lv,
            "long": {v: _gfs_side(df, L, "long", v) for v in GFS_VARIANTS},
            "short": {v: _gfs_side(df, L, "short", v) for v in GFS_VARIANTS}}


def rsidiv_status(df: pd.DataFrame) -> dict:
    """RSI-Divergence on weekly candles at swing sizes 3–7, with Low 2 confirmed after the full swing size or after
    2 / 1 weeks (keys "w5", "w5r2", "w5r1"; see rsi_div.variant_key)."""
    out = {}
    recent = df.iloc[-1250:]                           # daily candles: the last ~5 years are enough for today's state
    for tf, pre, data, pivots in (("weekly", "w", df, rsi_div.PIVOTS), ("daily", "d", recent, rsi_div.DAILY_PIVOTS)):
        for k in pivots:
            for r in rsi_div.RIGHTS:
                for ob in rsi_div.OVERSOLD:            # "w5" both lows ≤ 40, "w5o" first low only
                    key = pre + rsi_div.variant_key(k, r, ob)
                    if key in out:
                        continue
                    try:                               # one detection, both exit styles ("w5" fixed, "w5t" trailing)
                        st = rsi_div.run_styles(data, tf, k, right=r, both=ob)
                        out[key], out[key + "t"] = st["fixed"], st["trail"]
                    except Exception as exc:           # a stock with too little history
                        log.debug("rsidiv %s: %s", key, exc)
    return out


_NIFTY_RET: pd.Series | None = None


def beta_1y(df: pd.DataFrame, days: int = 252) -> float | None:
    """Beta vs NIFTY from the last year of daily returns (cov / var). None with under ~6 months of overlap."""
    global _NIFTY_RET
    if _NIFTY_RET is None:                              # once per worker process
        try:
            n = pd.read_csv(Path("data/daily/nsei_1d.csv"), index_col=0, parse_dates=True)["close"].dropna()
            _NIFTY_RET = n.pct_change().dropna()
        except (OSError, KeyError):
            _NIFTY_RET = pd.Series(dtype=float)
    r = df["close"].astype(float).pct_change().dropna()
    j = pd.concat([r, _NIFTY_RET], axis=1, join="inner").dropna().iloc[-days:]
    if len(j) < 120 or j.iloc[:, 1].var() <= 0:
        return None
    return round(float(j.cov().iloc[0, 1] / j.iloc[:, 1].var()), 2)


def stock_row(sym: str, df: pd.DataFrame | None = None) -> dict | None:
    df = load(sym) if df is None else df
    if df is None:
        return None
    c, v = df["close"].to_numpy(float), df["volume"].to_numpy(float)
    avg = float(np.mean(v[-31:-1])) if len(v) > 31 else None
    h, l = df["high"].to_numpy(float), df["low"].to_numpy(float)
    tr = np.maximum(h[1:] - l[1:], np.maximum(abs(h[1:] - c[:-1]), abs(l[1:] - c[:-1])))
    atr = float(np.mean(tr[-14:])) if len(tr) >= 14 else None          # 14-day ATR in ₹, for optional stops
    return {"sym": sym, "day": df.index[-1].date().isoformat(), "close": _f(c[-1]), "atr": _f(atr), "beta": beta_1y(df),
            "chg": _f(100 * (c[-1] / c[-2] - 1)), "vol": _f(v[-1] / avg) if avg else None,
            "hi52": _f(100 * (c[-1] / df["high"].iloc[-252:].max() - 1), 1), "bars": len(df),
            "swing": {str(k): swing_status(df, k) for k in PIVOTS}, "ema": ema_status(df), "golden": golden_status(df),
            "rsima": rsi_ma_status(df), "gfs": gfs_status(df), "rsidiv": rsidiv_status(df)}


# --------------------------------------------------------------------------- board + simulator pages
CACHE = Path("runs/signals.json")
SIMDIR = Path("runs/sim")


def data_key() -> str:
    """Changes whenever a stock file is re-downloaded (or the list changes)."""
    files = list(STOCKS.glob("*.csv"))
    return f"v18-{len(files)}-{max((f.stat().st_mtime_ns for f in files), default=0)}"     # bump vN when rows change shape


def scan_all(workers: int | None = None) -> dict:
    """Every stock's state for both rules (about a minute for 475 stocks on 6 cores; ``AITRADER_WORKERS``)."""
    u = universe()
    syms = [s for s in u.index if (STOCKS / f"{s}.csv").exists()]
    key = data_key()
    from .parallel import pmap
    rows = [r for r in pmap(stock_row, syms, workers) if r]
    last = max(r["day"] for r in rows)
    fixes = json.loads(FIXES.read_text()) if FIXES.exists() else {}
    try:
        from .scanner import fno_lots
        lots = fno_lots()                                # F&O lot sizes: only these stocks can be shorted overnight
    except Exception:
        lots = {}
    for r in rows:
        r["name"], r["industry"] = str(u.at[r["sym"], "name"]), str(u.at[r["sym"], "industry"])
        r["stale"] = r["day"] < last
        if r["sym"] in fixes:
            r["fix"] = fixes[r["sym"]]
        if lots.get(r["sym"]):
            r["lot"] = lots[r["sym"]]
    return {"key": key, "asof": last, "built": datetime.now().strftime("%d %b %Y %H:%M"), "rows": rows,
            "universe": len(u), "missing": len(u) - len(rows), "pivots": [str(k) for k in PIVOTS],
            "swing_cfg": {k: v for k, v in SwingConfig().__dict__.items() if not isinstance(v, tuple)},
            "cost": COST_PCT}


def cached_scan(workers: int | None = None, force: bool = False) -> dict:
    """The last scan if no stock file changed since, else a new one (saved to runs/signals.json)."""
    if not force and CACHE.exists():
        try:
            d = json.loads(CACHE.read_text())
            if d.get("key") == data_key():
                return d
        except (OSError, ValueError):
            pass
    d = scan_all(workers)
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(d, separators=(",", ":")))
    return d


def board_page(data: dict, page: str = "signals.html") -> str:
    """``page``: signals.html (swing + EMA board) or golden.html (golden cross board); both use the same scan."""
    return render(page).replace("/*__DATA__*/null", json.dumps(data, separators=(",", ":")))


def sim_page(sym: str) -> Path:
    """runs/sim/<SYM>.html, rebuilt when the stock's data is newer than the page (about 3 s)."""
    from .swing_ui import build_swing_sim
    src, out = STOCKS / f"{sym}.csv", SIMDIR / f"{sym}.html"
    code = Path(__file__).parent
    newest = max(src.stat().st_mtime, *(f.stat().st_mtime for f in (code / "signal_board.py", code / "swing_ui.py",
                                                                      code / "ema_cross.py", code / "rsi_ma.py", code / "gfs.py", code / "rsi_div.py", code / "web" / "swing_sim.html")))
    if out.exists() and out.stat().st_mtime >= newest:
        return out
    u = universe()
    name = str(u.at[sym, "name"]) if sym in u.index else sym
    return build_swing_sim(load(sym), None, out, SwingConfig(strike_step=1), name=sym, title=name)


def summary(data: dict) -> dict:
    rows, out = data["rows"], {"stocks": len(data["rows"]), "as_of": data["asof"]}
    for k in PIVOTS:
        for s in ("signal", "armed", "holding"):
            out[f"swing{k}_{s}"] = sum(r["swing"][str(k)]["state"] == s for r in rows)
    for s in ("buy", "exit", "holding"):
        out[f"ema_{s}"] = sum(r["ema"]["state"] == s for r in rows)
    for s in ("buy", "sell", "holding"):
        out[f"rsima_{s}"] = sum(r["rsima"]["state"] == s for r in rows)
    return out


class Board:
    """Background scan / download for the web server, so a page request never waits a whole minute."""

    def __init__(self, workers: int | None = None):
        self.workers, self.data, self.status, self.error = workers, None, "idle", None
        self.lock = threading.Lock()

    def get(self) -> dict | None:
        """Current data, or None while a scan is running (starts one if the data changed)."""
        with self.lock:
            if self.status != "idle":
                return None
            if self.data and self.data["key"] == data_key():
                return self.data
            if CACHE.exists():
                try:
                    d = json.loads(CACHE.read_text())
                    if d.get("key") == data_key():
                        self.data = d
                        return d
                except (OSError, ValueError):
                    pass
            self._start(False)
            return None

    def refresh(self) -> bool:
        """Download fresh daily candles for every stock, then rescan. False if a job is already running."""
        with self.lock:
            if self.status != "idle":
                return False
            self._start(True)
            return True

    def _start(self, download_first: bool) -> None:
        self.status, self.error = ("downloading" if download_first else "scanning"), None
        threading.Thread(target=self._run, args=(download_first,), daemon=True).start()

    def _run(self, download_first: bool) -> None:
        try:
            if download_first:
                download(list(universe().index))
                self.status = "scanning"
            self.data = cached_scan(self.workers, force=True)
        except Exception as exc:                       # shown on the page
            log.exception("signal board failed")
            self.error = f"{type(exc).__name__}: {exc}"
        finally:
            self.status = "idle"


# --------------------------------------------------------------------------- daily top picks (analyze page)
# Fresh "act at the next open" signals from every strategy on the board. Weights follow how each did in its
# NIFTY 500 backtest (none has a proven edge: these rank today's candidates, they are not predictions).
BUY_SIGNALS = (  # (weight, label, test)
    (3.0, "RSI-Divergence weekly buy (swing 5, trailing exit)", lambda r: _rd(r, "w5ot").get("state") == "signal"),
    (2.0, "GFS buy (monthly + weekly RSI > 60, daily 35–45)", lambda r: _gl(r, "swing") == "entry"),
    (1.0, "GFS buy zone (signal a few days old)", lambda r: _gl(r, "swing") == "zone"),
    (2.0, "Golden cross today (SMA 50 above 200)", lambda r: (r.get("golden") or {}).get("state") == "golden"),
    (1.5, "Double bottom + RSI 60 breakout (swing 5 days)", lambda r: ((r.get("swing") or {}).get("5") or {}).get("state") == "signal"),
    (1.0, "EMA 9/21 + RSI 50 buy", lambda r: (r.get("ema") or {}).get("state") == "buy"),
    (0.5, "RSI above its average, RSI > 40", lambda r: (r.get("rsima") or {}).get("state") == "buy"),
)
SELL_SIGNALS = (
    (2.0, "RSI-Divergence trade below its sell level", lambda r: _rd_sell(r)),
    (2.0, "Death cross today (SMA 50 below 200)", lambda r: (r.get("golden") or {}).get("state") == "death"),
    (2.0, "GFS short (futures; monthly + weekly RSI < 40)", lambda r: _gs(r) == "entry"),
    (1.5, "GFS exit (daily RSI above 60 after a GFS buy)", lambda r: _gl(r, "rule") == "exit"),
    (1.0, "EMA 9/21 cross down", lambda r: (r.get("ema") or {}).get("state") == "exit"),
    (0.5, "RSI below its average, RSI < 60", lambda r: (r.get("rsima") or {}).get("state") == "sell"),
)


def _rd(r: dict, k: str) -> dict:
    return (r.get("rsidiv") or {}).get(k) or {}


def _gl(r: dict, kind: str):
    return (((r.get("gfs") or {}).get("long") or {}).get(kind) or {}).get("state")


def _gs(r: dict):
    return (((r.get("gfs") or {}).get("short") or {}).get("swing") or {}).get("state")


def _rd_sell(r: dict) -> bool:
    s = _rd(r, "w5ot")
    return s.get("state") == "holding" and (s.get("bars") or 0) >= 3 and s.get("sell_below") is not None and s["close"] < s["sell_below"]


def _trend(r: dict) -> str:
    g = r.get("gfs") or {}
    m, w = g.get("m"), g.get("w")
    if m is None or w is None:
        return "unknown"
    return "up" if m > 60 and w > 60 else "down" if m < 40 and w < 40 else "mixed"


def top_picks(data: dict, n: int = 5) -> dict:
    """Today's top ``n`` buy and sell candidates from the board scan, each with its reasons and a simple plan:
    stop 2 ATR away, target 2 × that risk (4 ATR). Sell = exit if you hold it; F&O stocks can also be shorted (futures)."""
    def pick(r, signals, side):
        hits = [(w, lab) for w, lab, test in signals if _safe(test, r)]
        if not hits:
            return None
        tr = _trend(r)
        score = sum(w for w, _ in hits) + (0.5 if (tr == "up") == (side == "buy") and tr in ("up", "down") else 0)
        score -= 0.5 * sum(w for w, _, test in (SELL_SIGNALS if side == "buy" else BUY_SIGNALS) if _safe(test, r))
        atr, c = r.get("atr") or 0.02 * r["close"], r["close"]
        sgn = 1 if side == "buy" else -1
        rd = _rd(r, "w5ot")
        return {"sym": r["sym"], "name": r.get("name", ""), "industry": r.get("industry", ""), "close": c, "chg": r.get("chg"),
                "score": round(score, 2), "signals": [lab for _, lab in sorted(hits, reverse=True)], "trend": tr,
                "beta": r.get("beta"), "fno": bool(r.get("lot")), "lot": r.get("lot"),
                "stop": round(c - sgn * 2 * atr, 2), "target": round(c + sgn * 4 * atr, 2), "atr": round(atr, 2),
                "weekly_provisional": bool(rd.get("state") == "signal" and rd.get("partial")),
                "sell_below": rd.get("sell_below") if side == "sell" else None}

    rows = [r for r in data.get("rows", []) if not r.get("stale") and r.get("close")]
    out = {}
    for side, sig in (("buy", BUY_SIGNALS), ("sell", SELL_SIGNALS)):
        ps = [p for p in (pick(r, sig, side) for r in rows) if p and p["score"] > 0]
        ps.sort(key=lambda p: (-p["score"], -len(p["signals"]), -(p["beta"] or 0) if side == "sell" else (p["beta"] or 9), p["sym"]))
        out[side] = ps[:n]
        out[side + "_total"] = len(ps)
    try:                                               # scanned before 15:30 on the last candle's day: still forming
        b = datetime.strptime(data.get("built", ""), "%d %b %Y %H:%M")
        forming = b.date().isoformat() == data.get("asof") and (b.hour, b.minute) < (15, 30)
    except ValueError:
        forming = False
    return {"asof": data.get("asof"), "built": data.get("built"), "stocks": len(rows), "forming": forming, **out}


def _safe(test, r) -> bool:
    try:
        return bool(test(r))
    except Exception:
        return False
