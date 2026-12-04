"""RSI-Divergence backtest for the board: NIFTY 500 weekly and daily since 2008 with the current rules and exits.

    trades      every closed trade (all swing sizes), with the return vs a random entry in the same stock held as long
    summary     win rate, average win / loss, profit factor, exits, vs random (overall, per swing size, per strength,
                per year, and for stocks whose beta at the signal was 1.5–3)
    account     a ₹30,000 account per swing size: every signal in date order, 1% risk with the 3% stop (⇒ a third of
                equity per position, never more than the cash), vs simply holding NIFTY

Cached in runs/rsidiv_backtest.json until the price files or the rules change. Paper research only.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd

from . import rsi_div
from .swing import backtest

log = logging.getLogger("aitrader.rsidiv_bt")
CACHE = Path("runs/rsidiv_backtest.json")
START = "2008-01-01"
CAPITAL = 30_000.0


def rules_key() -> str:
    """Changes when the rules or exits in rsi_div.py change (so the cache is rebuilt)."""
    cfg = rsi_div.config("weekly", 5)
    s = json.dumps([cfg.bottom_tol, cfg.min_gap, cfg.max_gap, cfg.rsi_trigger, cfg.volume_days, cfg.use_volume, cfg.rsi_bottom_max, cfg.both_oversold,
                    cfg.min_divergence, cfg.setup_valid_days, rsi_div.STOP_PCT, rsi_div.T1_PCT, rsi_div.T2_PCT,
                    rsi_div.MAX_WEEKS, rsi_div.WEIGHTS, rsi_div.STRONG, rsi_div.MEDIUM, rsi_div.PIVOTS, rsi_div.RIGHTS,
                    rsi_div.STYLES, rsi_div.TRAIL_STOP_PCT, rsi_div.TRAIL_MA, rsi_div.TRAIL_MAX, rsi_div.TIMEFRAMES,
                    rsi_div.DAILY_PIVOTS, rsi_div._TF, rsi_div.OVERSOLD])
    return hashlib.sha1(s.encode()).hexdigest()[:10]


def _stock(path: Path) -> list[dict]:
    df = pd.read_csv(path, index_col=0, parse_dates=True)
    df = df[(df.volume > 0) & (df.close > 0)].dropna()
    if len(df) < 400:
        return []
    out = []
    for tf, pivots in (("weekly", rsi_div.PIVOTS), ("daily", rsi_div.DAILY_PIVOTS)):
        out += _stock_tf(path.stem, df, tf, pivots)
    return out


def _stock_tf(sym: str, df: pd.DataFrame, tf: str, pivots: tuple) -> list[dict]:
    nifty = pd.read_csv("data/daily/nsei_1d.csv", index_col=0, parse_dates=True)["close"].dropna().pct_change()
    b, _ = rsi_div.bars(df, tf)
    o = b.open.to_numpy(float)
    r = df.close.pct_change()
    j = pd.concat([r, nifty.reindex(r.index)], axis=1).dropna()
    beta = j.iloc[:, 0].rolling(252, min_periods=120).cov(j.iloc[:, 1]) / j.iloc[:, 1].rolling(252, min_periods=120).var()
    out = []
    for k, r, ob in {(k, r if r and r < k else 0, ob) for k in pivots for r in rsi_div.RIGHTS for ob in rsi_div.OVERSOLD}:
        _, sigs = backtest(b, rsi_div.config(tf, k, r, ob))
        g = {s.i: rsi_div.strength(s) for s in sigs}
        for t in [x for sty in rsi_div.STYLES for x in rsi_div.simulate(b, sigs, style=sty, tf=tf)]:
            if t["reason"] == "open" or pd.Timestamp(t["signal_day"]) < pd.Timestamp(START):
                continue
            L = max(1, t["days"])
            base = float(np.mean(o[L + 1:] / o[1:-L] - 1) * 100) if L < len(o) - 2 else float("nan")
            bt = beta.asof(pd.Timestamp(t["signal_day"])) if beta.notna().any() else np.nan
            ret = t["ret"] - rsi_div.COST_PCT
            sfx = "t" if t["style"] == "trail" else ""
            out.append({"sym": sym, "k": k, "tf": tf, "v": ("d" if tf == "daily" else "") + rsi_div.variant_key(k, r, ob) + sfx, "both": ob,
                        "style": t["style"], "sig": str(t["signal_day"]), "in": str(t["entry_day"]), "out": str(t["exit_day"]),
                        "ret": round(ret, 3), "ex": round(ret - base, 3), "why": t["reason"], "weeks": t["days"],
                        "grade": g[t["sig"]]["grade"], "score": g[t["sig"]]["score"], "beta": None if pd.isna(bt) else round(float(bt), 2)})
    return out


def _stats(d: pd.DataFrame) -> dict:
    if not len(d):
        return {"trades": 0}
    w, l = d.ret[d.ret > 0], d.ret[d.ret <= 0]
    se = d.ex.std() / np.sqrt(len(d)) if len(d) > 1 else float("nan")
    return {"trades": int(len(d)), "win": round(100 * len(w) / len(d)), "avg": round(float(d.ret.mean()), 2),
            "median": round(float(d.ret.median()), 2), "avg_win": round(float(w.mean()), 2) if len(w) else None,
            "avg_loss": round(float(l.mean()), 2) if len(l) else None,
            "pf": round(float(w.sum() / -l.sum()), 2) if l.sum() < 0 else None, "vs_random": round(float(d.ex.mean()), 2),
            "ci": [round(float(d.ex.mean() - 1.96 * se), 2), round(float(d.ex.mean() + 1.96 * se), 2)],
            "weeks": round(float(d.weeks.mean()), 1),
            "exits": {k: int(v) for k, v in d.why.value_counts().items()}}


def account(d: pd.DataFrame, cap0: float = CAPITAL) -> dict:
    """Every trade in entry order while cash allows; each uses a third of current equity (1% risk / 3% stop).
    A trade that enters and exits in the same week is opened first, then closed."""
    d = d.sort_values("in").reset_index(drop=True)
    events = sorted([(r["in"], 0, i) for i, r in d.iterrows()] + [(r["out"], 1, i) for i, r in d.iterrows()], key=lambda x: (x[0], x[1]))
    cash, alloc, pts, taken = cap0, {}, [], 0
    for day, kind, i in events:
        if kind == 1:
            if i in alloc:
                cash += alloc.pop(i) * (1 + d.at[i, "ret"] / 100)
        else:
            equity = cash + sum(alloc.values())
            size = min(equity / 3, cash)
            if size >= 1000:
                alloc[i] = size
                cash -= size
                taken += 1
        pts.append((day, cash + sum(alloc.values())))
    if not pts:
        return {"final": cap0, "cagr": 0.0, "max_dd": 0.0, "taken": 0, "year": {}}
    eq = pd.Series(dict(pts)).sort_index()
    eq.index = pd.to_datetime(eq.index)
    yrs = max((pd.Timestamp(datetime.now().date()) - pd.Timestamp(START)).days / 365.25, 1)
    return {"final": round(float(eq.iloc[-1])), "cagr": round(100 * ((eq.iloc[-1] / cap0) ** (1 / yrs) - 1), 2),
            "max_dd": round(float((eq / eq.cummax() - 1).min() * 100), 1), "taken": taken,
            "year": {str(y): round(float(v)) for y, v in eq.groupby(eq.index.year).last().items()}}


def run(workers: int | None = None) -> dict:
    files = sorted(Path("data/daily/stocks").glob("*.csv"))
    from .parallel import pmap
    rows = [r for x in pmap(_stock, files, workers) for r in x]
    d = pd.DataFrame(rows)
    d["year"] = d.sig.str[:4].astype(int)
    nifty = pd.read_csv("data/daily/nsei_1d.csv", index_col=0, parse_dates=True)["close"].dropna()
    nb = nifty[nifty.index >= START]
    nyrs = (nb.index[-1] - nb.index[0]).days / 365.25

    def view(full: pd.DataFrame) -> dict:
        hb = (full.beta >= 1.5) & (full.beta <= 3)
        return {"overall": _stats(full),
                "by_grade": {g: _stats(full[full.grade == g]) for g in ("strong", "medium", "weak")},
                "by_year": {str(y): {"trades": int(len(g)), "win": round(100 * float((g.ret > 0).mean())), "avg": round(float(g.ret.mean()), 2)}
                            for y, g in full.groupby("year")},
                "beta": {"in": _stats(full[hb]), "out": _stats(full[~hb])},
                "best": full.nlargest(5, "ret")[["sym", "k", "sig", "ret", "why"]].to_dict("records"),
                "worst": full.nsmallest(5, "ret")[["sym", "k", "sig", "ret", "why"]].to_dict("records")}
    def full(tf: str, sty: str, ob: bool) -> pd.DataFrame:        # full confirmation rows of one candle / exit / oversold choice
        return d[d.v == ("d" if tf == "daily" else "") + d.k.astype(str) + ("" if ob else "o") + ("t" if sty == "trail" else "")]
    return {
        "built": datetime.now().strftime("%d %b %Y %H:%M"), "since": START, "stocks": len(files), "capital": CAPITAL,
        "rules": {"stop": rsi_div.STOP_PCT, "t1": rsi_div.T1_PCT, "t2": rsi_div.T2_PCT, "weeks": rsi_div.MAX_WEEKS, "cost": rsi_div.COST_PCT,
                  "trail_stop": rsi_div.TRAIL_STOP_PCT, "trail_ma": rsi_div.TRAIL_MA, "trail_weeks": rsi_div.TRAIL_MAX},
        # views["w|both|fixed"] … ["d|first|trail"]: candles | oversold check | exit style, full confirmation
        "views": {f"{tf[0]}|{'both' if ob else 'first'}|{sty}": view(full(tf, sty, ob))
                  for tf in rsi_div.TIMEFRAMES for ob in rsi_div.OVERSOLD for sty in rsi_div.STYLES},
        "by_k": {v: _stats(g) for v, g in d.groupby("v")},
        "account": {v: account(g) for v, g in d.groupby("v")},
        "nifty": {"final": round(CAPITAL * float(nb.iloc[-1] / nb.iloc[0])), "cagr": round(100 * ((nb.iloc[-1] / nb.iloc[0]) ** (1 / nyrs) - 1), 2),
                  "max_dd": round(float((nb / nb.cummax() - 1).min() * 100), 1),
                  "year": {str(y): round(CAPITAL * float(v / nb.iloc[0])) for y, v in nb.groupby(nb.index.year).last().items()}},
    }


class Backtest:
    """Cached backtest for the web server, rebuilt in the background when the prices or the rules change.

    ``rebuild=False`` never recalculates: ``get`` serves the last saved result as it is (even if prices moved since),
    or ``status: "off"`` when there is none. The web server uses this; run ``run()`` by hand to refresh the file."""

    def __init__(self, workers: int | None = None, rebuild: bool = True):
        self.workers, self.rebuild, self.status, self.error = workers, rebuild, "idle", None
        self.lock = threading.Lock()

    def key(self) -> str:
        from .signal_board import data_key
        return f"{data_key()}|{rules_key()}"

    def get(self) -> dict:
        if not self.rebuild:
            try:
                return {"status": "ready", "stale": True, **json.loads(CACHE.read_text())}
            except (OSError, ValueError):
                return {"status": "off", "error": "the RSI-Div backtest is not recalculated by the server"}
        key = self.key()
        if CACHE.exists():
            try:
                d = json.loads(CACHE.read_text())
                if d.get("key") == key:
                    return {"status": "ready", **d}
            except (OSError, ValueError):
                pass
        with self.lock:
            if self.status == "idle":
                self.status, self.error = "running", None
                threading.Thread(target=self._run, args=(key,), daemon=True).start()
        return {"status": self.status, "error": self.error}

    def _run(self, key: str) -> None:
        try:
            d = run(self.workers)
            CACHE.parent.mkdir(parents=True, exist_ok=True)
            CACHE.write_text(json.dumps({"key": key, **d}, default=str))
        except Exception as exc:
            log.exception("rsidiv backtest failed")
            self.error = f"{type(exc).__name__}: {exc}"
        finally:
            self.status = "idle"
