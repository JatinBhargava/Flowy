"""Backtest of the intraday scanner + opening-range breakout (ORB), on 5-minute candles. Paper only.

Every test day, at the end of the opening range (09:30 for 15 minutes), the scanner picks stocks exactly as
it would live: RVOL up to that minute vs the same window on the previous ``lookback`` sessions, ATR% from
daily candles before the day, price, and optional gap. Then each pick trades the ORB:

  entry   a stop order just beyond the OR (both sides, first one hit wins; or only the OR candle's direction)
  stop    the other side of the OR, never further than ``stop_atr`` × ATR
  target  ``target_r`` × risk (0 = none), else exit at the 15:15 close
  fills   stop orders fill at the trigger or at the bar's open if it gapped through; stop before target in a bar
  size    1% of capital at risk, position value capped at capital × leverage
  costs   intraday equity charges (₹20/order cap, STT 0.025% on the sell side, exchange, SEBI, stamp, GST)
          plus ``slippage`` on every fill

Historical F&O ban lists are not available, so bans are ignored here.
"""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import date, time

import numpy as np
import pandas as pd

from .scanner import ScanConfig, atr_pct

OR_END = {5: time(9, 20), 15: time(9, 30), 30: time(9, 45)}
LAST_BAR = time(15, 10)                      # its close is the 15:15 square-off


@dataclass
class BTConfig:
    sides: str = "both"                      # both | candle (only the direction of the opening-range candle)
    selection: str = "in_play"               # in_play | quiet (control group: RVOL < 1, same other filters)
    slippage: float = 0.0005                 # 0.05% per fill
    seed: int = 7


def charges(buy_value: float, sell_value: float) -> float:
    """Indian intraday equity charges for one round trip (discount-broker pricing)."""
    brokerage = min(20.0, 0.0003 * buy_value) + min(20.0, 0.0003 * sell_value)
    txn = 0.0000297 * (buy_value + sell_value)
    sebi = 10e-7 * (buy_value + sell_value)
    stt = 0.00025 * sell_value
    stamp = 0.00003 * buy_value
    gst = 0.18 * (brokerage + txn + sebi)
    return brokerage + txn + sebi + stt + stamp + gst


def _prep(df: pd.DataFrame) -> dict:
    d = df.copy()
    d["date"] = np.asarray(d.index.date)
    d["t"] = np.asarray(d.index.time)
    return {k: g.drop(columns=["date"]) for k, g in d.groupby("date")}


def simulate(bars: pd.DataFrame, side: str, entry: float, stop: float, target: float | None) -> tuple | None:
    """Walk the bars after the opening range. Returns (entry_fill, exit_fill, reason) or None if never triggered."""
    long = side == "LONG"
    filled = None
    for o, h, l, c, t in zip(bars.open, bars.high, bars.low, bars.close, bars.t):
        if filled is None:
            if (h >= entry) if long else (l <= entry):
                filled = max(o, entry) if long else min(o, entry)        # gap through the trigger fills at the open
            else:
                if t >= LAST_BAR:
                    return None
                continue
        if (l <= stop) if long else (h >= stop):
            return filled, (min(o, stop) if long else max(o, stop)), "stop"
        if target is not None and ((h >= target) if long else (l <= target)):
            return filled, (max(o, target) if long else min(o, target)), "target"
        if t >= LAST_BAR:
            return filled, c, "eod"
    return (filled, float(bars.close.iloc[-1]), "eod") if filled is not None else None


def run(intra: dict[str, pd.DataFrame], daily: dict[str, pd.DataFrame], cfg: ScanConfig, bt: BTConfig,
        last_day: date | None = None) -> pd.DataFrame:
    """One row per trade."""
    or_end = OR_END[cfg.or_minutes]
    per = {s: _prep(df) for s, df in intra.items()}
    days = sorted({d for p in per.values() for d in p})
    if last_day:
        days = [d for d in days if d < last_day]
    rng = np.random.default_rng(bt.seed)
    trades = []
    for k, day in enumerate(days):
        if k < cfg.lookback:
            continue
        prev = days[k - cfg.lookback:k]
        rows = []
        for s, p in per.items():
            today = p.get(day)
            if today is None or len(today) < 20:
                continue
            win = today[today.t < or_end]
            past = [p[d] for d in prev if d in p]
            if len(win) == 0 or len(past) < cfg.lookback * 0.8:
                continue
            base = np.mean([float(x[x.t < or_end].volume.sum()) for x in past])
            if base <= 0:
                continue
            a = atr_pct(daily[s], day) if s in daily else None
            if a is None:
                continue
            prev_close = float(past[-1].close.iloc[-1])
            rows.append({"symbol": s, "rvol": float(win.volume.sum()) / base, "atr_pct": a[1], "atr_rs": a[0],
                         "price": float(win.close.iloc[-1]), "gap_pct": 100 * (float(today.open.iloc[0]) / prev_close - 1),
                         "or_high": float(win.high.max()), "or_low": float(win.low.min()),
                         "or_up": float(win.close.iloc[-1]) >= float(win.open.iloc[0])})
        if not rows:
            continue
        r = pd.DataFrame(rows)
        base_ok = (r.price >= cfg.min_price) & r.atr_pct.between(cfg.atr_min, cfg.atr_max) & (r.gap_pct.abs() >= cfg.min_gap)
        if bt.selection == "in_play":
            picks = r[base_ok & (r.rvol >= cfg.min_rvol)].sort_values("rvol", ascending=False)
            picks = picks.head(cfg.top) if cfg.top > 0 else picks
        else:                                       # control: quiet stocks, same count as in-play would give
            n_play = int((base_ok & (r.rvol >= cfg.min_rvol)).sum())
            n = min(cfg.top, n_play) if cfg.top > 0 else n_play
            pool = r[base_ok & (r.rvol < 1.0)]
            picks = pool.iloc[rng.permutation(len(pool))[:n]] if n and len(pool) else pool.head(0)
        for q in picks.to_dict("records"):
            after = per[q["symbol"]][day]
            after = after[(after.t >= or_end) & (after.t <= LAST_BAR)]
            cands = []
            for side in ("LONG", "SHORT"):
                if bt.sides == "candle" and (side == "LONG") != q["or_up"]:
                    continue
                if side == "LONG":
                    entry = q["or_high"] + 0.05
                    stop = max(q["or_low"], entry - cfg.stop_atr * q["atr_rs"])
                    risk = entry - stop
                    target = entry + cfg.target_r * risk if cfg.target_r > 0 else None
                else:
                    entry = q["or_low"] - 0.05
                    stop = min(q["or_high"], entry + cfg.stop_atr * q["atr_rs"])
                    risk = stop - entry
                    target = entry - cfg.target_r * risk if cfg.target_r > 0 else None
                if risk <= 0:
                    continue
                # which side triggers first?
                hit = None
                for j, (h, l) in enumerate(zip(after.high, after.low)):
                    if (h >= entry) if side == "LONG" else (l <= entry):
                        hit = j
                        break
                if hit is not None:
                    cands.append((hit, side, entry, stop, target, risk))
            if not cands:
                continue
            hit, side, entry, stop, target, risk = min(cands, key=lambda x: x[0])   # first break wins (OCO)
            res = simulate(after, side, entry, stop, target)
            if res is None:
                continue
            fill_in, fill_out, reason = res
            sgn = 1 if side == "LONG" else -1
            fill_in *= 1 + sgn * bt.slippage
            fill_out *= 1 - sgn * bt.slippage
            qty = int(min(cfg.capital * cfg.risk_pct / 100 / risk, cfg.capital * cfg.max_leverage / entry))
            if qty <= 0:
                continue
            gross = sgn * (fill_out - fill_in) * qty
            buy_v, sell_v = (fill_in * qty, fill_out * qty) if side == "LONG" else (fill_out * qty, fill_in * qty)
            cost = charges(buy_v, sell_v)
            trades.append({"day": day, "symbol": q["symbol"], "side": side, "rvol": round(q["rvol"], 2),
                           "gap_pct": round(q["gap_pct"], 2), "atr_pct": round(q["atr_pct"], 2), "qty": qty,
                           "entry": round(fill_in, 2), "exit": round(fill_out, 2), "reason": reason,
                           "r": round(sgn * (fill_out - fill_in) / risk, 3), "gross": round(gross, 2),
                           "charges": round(cost, 2), "net": round(gross - cost, 2),
                           "risk_rs": round(qty * risk, 2)})
    return pd.DataFrame(trades)


def summarize(t: pd.DataFrame, capital: float, seed: int = 1) -> dict:
    if t.empty:
        return {"trades": 0}
    daily = t.groupby("day").net.sum()
    eq = daily.cumsum()
    dd = float((eq.cummax().clip(lower=0) - eq).max())
    w, l = t.net[t.net > 0].sum(), -t.net[t.net <= 0].sum()
    rng = np.random.default_rng(seed)
    boot = [rng.choice(daily.to_numpy(), len(daily)).sum() for _ in range(4000)]
    return {"trades": len(t), "days": int(daily.size), "win_pct": round(100 * (t.net > 0).mean(), 1),
            "avg_r_gross": round(float(t.r.mean()), 3), "net": round(float(t.net.sum())), "charges": round(float(t.charges.sum())),
            "net_per_trade": round(float(t.net.mean())), "pf": round(w / l, 2) if l else None,
            "pos_days_pct": round(100 * (daily > 0).mean(), 1), "worst_day": round(float(daily.min())),
            "max_dd": round(dd), "return_pct": round(100 * float(t.net.sum()) / capital, 2),
            "net_ci95": [round(float(np.percentile(boot, 2.5))), round(float(np.percentile(boot, 97.5)))],
            "exits": t.reason.value_counts().to_dict()}


# --------------------------------------------------------------------------- multi-year, small-account version
@dataclass
class Account:
    capital: float = 30_000.0
    risk_pct: float = 1.0            # ₹ at risk per trade = capital × this %
    leverage: float = 5.0            # intraday (MIS) margin: total position value ≤ capital × leverage
    max_positions: int = 3           # trade the top N in-play stocks a day; each gets an equal share of the margin
    brokerage_pct: float = 0.0005    # Groww: ₹20 or 0.05% per executed order, whichever is lower
    brokerage_cap: float = 20.0
    slippage: float = 0.0005


def charges_groww(buy_value: float, sell_value: float, acc: Account) -> float:
    brokerage = sum(min(acc.brokerage_cap, acc.brokerage_pct * v) for v in (buy_value, sell_value))
    txn = 0.0000297 * (buy_value + sell_value)
    sebi = 10e-7 * (buy_value + sell_value)
    stt = 0.00025 * sell_value
    stamp = 0.00003 * buy_value
    gst = 0.18 * (brokerage + txn + sebi)
    return brokerage + txn + sebi + stt + stamp + gst


def build_features(df: pd.DataFrame, cfg: ScanConfig) -> tuple[pd.DataFrame, dict]:
    """One row per session for one stock: what the scanner knows at the end of the opening range.
    Also returns the post-range candles (as arrays) for sessions that could ever be picked."""
    or_end = OR_END[cfg.or_minutes]
    d = df[["open", "high", "low", "close", "volume"]].copy()
    d["date"] = np.asarray(d.index.date)
    d["t"] = np.asarray(d.index.time)
    d = d[(d.t >= time(9, 15)) & (d.t <= time(15, 25))]
    g = d.groupby("date")
    day = pd.DataFrame({"day_open": g.open.first(), "day_high": g.high.max(), "day_low": g.low.min(),
                        "day_close": g.close.last(), "bars": g.size()})
    w = d[d.t < or_end].groupby("date")
    day = day.join(pd.DataFrame({"or_vol": w.volume.sum(), "or_high": w.high.max(), "or_low": w.low.min(),
                                 "or_open": w.open.first(), "or_close": w.close.last()}), how="inner")
    n = cfg.lookback
    day["rvol"] = day.or_vol / day.or_vol.shift(1).rolling(n, min_periods=int(n * 0.8)).mean()
    pc = day.day_close.shift(1)
    tr = pd.concat([day.day_high - day.day_low, (day.day_high - pc).abs(), (day.day_low - pc).abs()], axis=1).max(axis=1)
    day["atr_rs"] = tr.rolling(14, min_periods=14).mean().shift(1)
    day["atr_pct"] = 100 * day.atr_rs / pc
    day["gap_pct"] = 100 * (day.day_open / pc - 1)
    day["price"] = day.or_close
    # Groww prices are not adjusted for splits/bonuses: an overnight jump > 15% is a corporate action.
    # Skip that day and the next sessions whose volume/ATR baselines it distorts.
    jump = (day.gap_pct.abs() > 15).to_numpy()
    tainted = np.zeros(len(day), bool)
    for k in np.flatnonzero(jump):
        tainted[k:k + max(n, 14) + 1] = True
    # corrupt prints (e.g. 12 May 2025: some Groww candles ×100): a day whose high / low ratio is impossible on NSE
    tainted |= (day.day_high / day.day_low > 1.5).to_numpy()
    day = day[~tainted]
    day = day.dropna(subset=["rvol", "atr_pct", "gap_pct"])
    day = day[day.bars >= 40]
    keep = (day.price >= cfg.min_price) & day.atr_pct.between(cfg.atr_min, cfg.atr_max) & (day.gap_pct.abs() >= cfg.min_gap)
    day = day[keep]
    after = d[(d.t >= or_end) & (d.t <= LAST_BAR) & d.date.isin(day.index)]
    bars = {k: (v.open.to_numpy(), v.high.to_numpy(), v.low.to_numpy(), v.close.to_numpy())
            for k, v in after.groupby("date")}
    return day, bars


def _sim_arrays(o, h, l, c, side, entry, stop, target):
    long = side == "LONG"
    filled = None
    for k in range(len(o)):
        if filled is None:
            if (h[k] >= entry) if long else (l[k] <= entry):
                filled = max(o[k], entry) if long else min(o[k], entry)
            else:
                continue
        if (l[k] <= stop) if long else (h[k] >= stop):
            return filled, (min(o[k], stop) if long else max(o[k], stop)), "stop"
        if target is not None and ((h[k] >= target) if long else (l[k] <= target)):
            return filled, (max(o[k], target) if long else min(o[k], target)), "target"
    return (filled, c[-1], "eod") if filled is not None else None


def run_account(feats: dict[str, pd.DataFrame], bars: dict[str, dict], cfg: ScanConfig, acc: Account,
                selection: str = "in_play", seed: int = 7) -> pd.DataFrame:
    """Trade the top ``max_positions`` stocks in play each day with a small account. One row per trade."""
    rows = []
    for s, f in feats.items():
        sel = f[f.rvol >= cfg.min_rvol] if selection == "in_play" else f[f.rvol < 1.0]
        for day, r in sel.iterrows():
            rows.append((day, s, float(r.rvol), r))
    if not rows:
        return pd.DataFrame()
    rng = np.random.default_rng(seed)
    by_day: dict = {}
    for day, s, rv, r in rows:
        by_day.setdefault(day, []).append((rv, s, r))
    risk_rs = acc.capital * acc.risk_pct / 100
    cap_each = acc.capital * acc.leverage / acc.max_positions
    trades = []
    for day in sorted(by_day):
        cands = by_day[day]
        if selection == "in_play":
            cands = sorted(cands, key=lambda x: -x[0])[:acc.max_positions]
        else:
            idx = rng.permutation(len(cands))[:acc.max_positions]
            cands = [cands[i] for i in idx]
        for rv, s, r in cands:
            arr = bars[s].get(day)
            if arr is None or len(arr[0]) == 0:
                continue
            o, h, l, c = arr
            best = None
            for side in ("LONG", "SHORT"):
                if side == "LONG":
                    entry = r.or_high + 0.05
                    stop = max(r.or_low, entry - cfg.stop_atr * r.atr_rs)
                    risk = entry - stop
                    target = entry + cfg.target_r * risk if cfg.target_r > 0 else None
                    hit = np.flatnonzero(h >= entry)
                else:
                    entry = r.or_low - 0.05
                    stop = min(r.or_high, entry + cfg.stop_atr * r.atr_rs)
                    risk = stop - entry
                    target = entry - cfg.target_r * risk if cfg.target_r > 0 else None
                    hit = np.flatnonzero(l <= entry)
                # a range narrower than 0.1 ATR is a data glitch or a stock that hardly traded: no real stop, skip
                if risk > 0.1 * r.atr_rs and hit.size and (best is None or hit[0] < best[0]):
                    best = (hit[0], side, entry, stop, target, risk)
            if best is None:
                continue
            k0, side, entry, stop, target, risk = best
            res = _sim_arrays(o[k0:], h[k0:], l[k0:], c[k0:], side, entry, stop, target)
            if res is None:
                continue
            qty = int(min(risk_rs / risk, cap_each / entry))
            if qty < 1:
                continue
            fin, fout, reason = res
            sgn = 1 if side == "LONG" else -1
            fin *= 1 + sgn * acc.slippage
            fout *= 1 - sgn * acc.slippage
            gross = sgn * (fout - fin) * qty
            bv, sv = (fin * qty, fout * qty) if side == "LONG" else (fout * qty, fin * qty)
            cost = charges_groww(bv, sv, acc)
            trades.append({"day": day, "symbol": s, "side": side, "rvol": round(rv, 2), "gap_pct": round(float(r.gap_pct), 2),
                           "qty": qty, "entry": round(fin, 2), "exit": round(fout, 2), "reason": reason,
                           "r": round(sgn * (fout - fin) / risk, 3), "gross": round(gross, 2), "charges": round(cost, 2),
                           "net": round(gross - cost, 2), "risk_rs": round(qty * risk, 2), "value": round(fin * qty)})
    return pd.DataFrame(trades)


def account_report(t: pd.DataFrame, capital: float) -> dict:
    if t.empty:
        return {"trades": 0}
    t = t.copy()
    t["day"] = pd.to_datetime(t["day"])
    daily = t.groupby("day").net.sum()
    eq = capital + daily.cumsum()
    peak = eq.cummax()
    dd = float((peak - eq).max())
    monthly = t.groupby(t.day.dt.to_period("M")).net.sum()
    yearly = t.groupby(t.day.dt.year).agg(trades=("net", "size"), net=("net", "sum"), win=("net", lambda x: 100 * (x > 0).mean()),
                                         r=("r", "mean"))
    w, l = t.net[t.net > 0].sum(), -t.net[t.net <= 0].sum()
    return {"trades": len(t), "days": int(daily.size), "win_pct": round(100 * (t.net > 0).mean(), 1),
            "avg_r_gross": round(float(t.r.mean()), 3), "net": round(float(t.net.sum())), "charges": round(float(t.charges.sum())),
            "gross": round(float(t.gross.sum())), "pf": round(w / l, 2) if l else None,
            "max_dd": round(dd), "max_dd_pct": round(100 * float(((peak - eq) / peak).max()), 1),
            "lowest_equity": round(float(eq.min())), "final_equity": round(float(eq.iloc[-1])),
            "pos_months_pct": round(100 * (monthly > 0).mean(), 1), "worst_month": round(float(monthly.min())),
            "best_month": round(float(monthly.max())),
            "years": {int(y): {"trades": int(v.trades), "net": round(float(v.net)), "win": round(float(v.win), 1),
                               "avg_r": round(float(v.r), 3)} for y, v in yearly.iterrows()}}
