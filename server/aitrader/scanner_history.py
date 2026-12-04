"""How often the scanner's own trade plan reached its target, over the last 2 years. Paper research only.

Every session, every F&O stock the scanner would have shown as "in play" at the end of the opening range (RVOL ≥ the
scanner's minimum, ATR, price and gap filters, exactly as live) trades the scanner's plan on 5-minute Groww candles:

  entry   a stop order just beyond the opening range, both sides, the first one hit wins
  stop    the other side of the range, never further than ``stop_atr`` × ATR
  target  ``target_r`` × risk; otherwise sold at the 15:15 close

Unlike the account backtest (top 3 a day) this counts every in-play stock, so it answers "how many hit the target".
Saved in runs/scanner_targets/ (one file per rule set) and never rebuilt by itself, not even when new 5-minute data
arrives; only ``get(..., rebuild=True)`` (the Rebuild button) redoes it.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading
from dataclasses import asdict
from datetime import datetime, timedelta
from pathlib import Path

import pandas as pd

from .scan_backtest import Account, build_features, run_account
from .scanner import ScanConfig

log = logging.getLogger("aitrader.scanner_history")
INTRA = Path("data/groww/stocks5m")
CACHE = Path("runs/scanner_targets")
YEARS = 2
RULES = ("min_price", "min_rvol", "min_gap", "atr_min", "atr_max", "or_minutes", "lookback", "stop_atr", "target_r")


def _feats(args):
    path, cfg = args
    try:
        df = pd.read_pickle(path)
        if df.index.tz is not None:
            df.index = df.index.tz_localize(None)
        return path.name.removesuffix(".pkl.gz"), build_features(df, cfg)
    except Exception as exc:                                   # a broken file must not stop the rest
        log.debug("%s: %s", path.name, exc)
        return path.name.removesuffix(".pkl.gz"), None


def key(cfg: ScanConfig) -> str:
    """The rule set only: new data on disk does not change it, so nothing is rebuilt until asked."""
    rules = {k: asdict(cfg)[k] for k in RULES}
    return hashlib.sha1(json.dumps([2, rules, YEARS], sort_keys=True).encode()).hexdigest()[:12]


def _share(n: int, d: int) -> float | None:
    return round(100 * n / d, 1) if d else None


def compute(cfg: ScanConfig | None = None, workers: int | None = None) -> dict:
    cfg = cfg or ScanConfig()
    files = sorted(INTRA.glob("*.pkl.gz"))
    from .parallel import pmap
    out = dict(pmap(_feats, [(f, cfg) for f in files], workers, chunksize=4))
    feats = {s: v[0] for s, v in out.items() if v}
    bars = {s: v[1] for s, v in out.items() if v}
    last = max(max(f.index) for f in feats.values() if len(f))
    start = last - timedelta(days=round(365.25 * YEARS))
    feats = {s: f[f.index >= start] for s, f in feats.items()}
    in_play = sum(int((f.rvol >= cfg.min_rvol).sum()) for f in feats.values())
    # every in-play stock trades (no top-N cut); a huge notional account so share counts never block a trade
    acc = Account(capital=1e9, max_positions=100_000)
    t = run_account(feats, bars, cfg, acc)
    t["day"] = pd.to_datetime(t["day"])
    n = len(t)
    cnt = t.reason.value_counts()
    tgt, stp, eod = int(cnt.get("target", 0)), int(cnt.get("stop", 0)), int(cnt.get("eod", 0))
    eod_win = int(((t.reason == "eod") & (t.r > 0)).sum())

    by_stock = t.groupby("symbol").agg(trades=("r", "size"), targets=("reason", lambda x: int((x == "target").sum())),
                                       stops=("reason", lambda x: int((x == "stop").sum())), avg_r=("r", "mean"))
    by_stock["rate"] = 100 * by_stock.targets / by_stock.trades
    hit = by_stock[by_stock.targets > 0]
    best = by_stock[by_stock.trades >= 10].sort_values(["rate", "trades"], ascending=[False, False]).head(10)
    most = by_stock.sort_values(["targets", "rate"], ascending=[False, False]).head(10)
    rec = lambda df: [{"sym": s, "trades": int(r.trades), "targets": int(r.targets), "stops": int(r.stops),  # noqa: E731
                       "rate": round(float(r.rate), 1), "avg_r": round(float(r.avg_r), 2)} for s, r in df.iterrows()]
    by_side = {sd: {"trades": int(len(g)), "targets": int((g.reason == "target").sum()),
                    "rate": _share(int((g.reason == "target").sum()), len(g)), "avg_r": round(float(g.r.mean()), 3)}
               for sd, g in t.groupby("side")}
    t["month"] = t.day.dt.strftime("%Y-%m")
    by_month = [{"month": m, "trades": int(len(g)), "targets": int((g.reason == "target").sum()),
                 "rate": _share(int((g.reason == "target").sum()), len(g))} for m, g in t.groupby("month")]
    return {
        "built": datetime.now().strftime("%d %b %Y %H:%M"), "from": start.isoformat(), "to": last.isoformat(),
        "stocks": len(feats), "rules": {k: asdict(cfg)[k] for k in RULES},
        "in_play": in_play, "trades": n, "no_breakout": in_play - n,
        "targets": tgt, "stops": stp, "eod": eod, "eod_win": eod_win,
        "target_rate": _share(tgt, n), "stop_rate": _share(stp, n), "eod_rate": _share(eod, n),
        "avg_r": round(float(t.r.mean()), 3) if n else None,
        "stocks_traded": int(len(by_stock)), "stocks_hit": int(len(hit)), "best_rate": rec(best), "most_targets": rec(most),
        "by_side": by_side, "by_month": by_month,
    }


class TargetStats:
    """Cached per rule set (runs/scanner_targets/<key>.json) for the web server; built in the background (~30 s)."""

    def __init__(self, workers: int | None = None):
        self.workers, self.running, self.errors = workers, set(), {}
        self.lock = threading.Lock()

    def get(self, cfg: ScanConfig | None = None, rebuild: bool = False) -> dict:
        cfg = cfg or ScanConfig()
        k = key(cfg)
        f = CACHE / f"{k}.json"
        if k in self.running:                             # being rebuilt: say so, rather than serve the old file
            return {"status": "running"}
        if f.exists() and not rebuild:
            try:
                return {"status": "ready", **json.loads(f.read_text())}
            except (OSError, ValueError):
                pass
        with self.lock:
            if k not in self.running:
                if k in self.errors:
                    return {"status": "error", "error": self.errors.pop(k)}
                self.running.add(k)
                threading.Thread(target=self._run, args=(cfg, k), daemon=True).start()
        return {"status": "running"}

    def _run(self, cfg: ScanConfig, k: str) -> None:
        try:
            d = compute(cfg, self.workers)
            CACHE.mkdir(parents=True, exist_ok=True)
            tmp = CACHE / f"{k}.tmp"                          # the old result stays readable until the new one is complete
            tmp.write_text(json.dumps({"key": k, **d}, default=str))
            tmp.replace(CACHE / f"{k}.json")
        except Exception as exc:
            log.exception("scanner target stats failed")
            self.errors[k] = f"{type(exc).__name__}: {exc}"
        finally:
            self.running.discard(k)
