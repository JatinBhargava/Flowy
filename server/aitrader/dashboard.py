"""Builds a self-contained HTML dashboard (no server, no internet) from run folders.

    uv run aitrader ui            # all runs under runs/ → runs/dashboard.html, opened in the browser
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any

import pandas as pd

from .config import Config
from .journal import BAR_COLUMNS, Journal
from .metrics import compute_metrics
from .web import render



def _t(x: Any) -> str:
    """'2026-08-31T11:35:00+05:30' → '2026-08-31 11:35' (times are already IST)."""
    return str(x)[:16].replace("T", " ")


def _clean(v: Any) -> Any:
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    if isinstance(v, dict):
        return {k: _clean(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_clean(x) for x in v]
    return v


def _col(series: pd.Series) -> list:
    return [None if pd.isna(x) else round(float(x), 2) for x in series]


def _describe(name: str, mtime: float) -> tuple[str, str, str]:
    parts = name.split("-")
    mode = parts[0] if parts[0] in ("backtest", "simulate", "paper") else "run"
    source = parts[1] if mode in ("backtest", "simulate") and len(parts) > 1 else ("live" if mode == "paper" else "")
    try:
        created = datetime.strptime("-".join(parts[-2:]), "%Y%m%d-%H%M%S")
    except ValueError:
        created = datetime.fromtimestamp(mtime)
    return mode, source, created.strftime("%Y-%m-%d %H:%M")


def load_run(path: Path, default_cfg: Config) -> dict | None:
    files = {n: path / n for n in ("trades.csv", "equity.csv", "bars.csv", "summary.json")}
    if not (files["trades.csv"].exists() or files["equity.csv"].exists()):
        return None
    if not files["summary.json"].exists() and not path.name.startswith("paper"):
        return None                       # backtest still running — summary.json is written at the end
    summary = json.loads(files["summary.json"].read_text()) if files["summary.json"].exists() else {}
    cfg = summary.get("config") or default_cfg.to_dict()
    cap = float(cfg["risk"]["initial_capital"])
    trades = Journal(path, echo=False).load_trades()

    if files["equity.csv"].exists():
        eq = pd.read_csv(files["equity.csv"])
        eq_t, eq_v = [_t(x) for x in eq.iloc[:, 0]], _col(eq["equity"])
    elif trades:
        eq_t = [_t(trades[0].entry_time.isoformat())] + [_t(t.exit_time.isoformat()) for t in trades]
        eq_v = [cap] + list(pd.Series([t.net_pnl for t in trades]).cumsum().add(cap).round(2))
    else:
        eq_t, eq_v = [], []

    metrics = compute_metrics(trades, pd.Series(eq_v, dtype=float), cap)   # full-resolution drawdown
    if len(eq_v) > 5000:                     # multi-year run: keep each day's low + close for the chart
        e = pd.DataFrame({"t": eq_t, "v": eq_v})
        day = e["t"].str[:10]
        keep = sorted(set(e.groupby(day)["v"].idxmin()) | set(e.groupby(day).tail(1).index))
        eq_t, eq_v = [eq_t[i] for i in keep], [eq_v[i] for i in keep]

    bars, bar_count = None, 0
    if files["bars.csv"].exists():
        b = pd.read_csv(files["bars.csv"])
        bar_count = len(b)
        if len(b) > 20000 and trades:        # multi-year run: candles only for days that had trades
            traded = {t.entry_time.date().isoformat() for t in trades}
            b = b[b.iloc[:, 0].astype(str).str[:10].isin(traded)]
        bars = {"t": [_t(x) for x in b.iloc[:, 0]], **{c: _col(b[c]) for c in BAR_COLUMNS if c in b}}

    daily: dict[str, list[float]] = defaultdict(lambda: [0.0, 0])
    for d in sorted({t[:10] for t in eq_t}):
        daily[d]
    for tr in trades:
        row = daily[tr.exit_time.date().isoformat()]
        row[0] += tr.net_pnl
        row[1] += 1

    mode, source, created = _describe(path.name, path.stat().st_mtime)
    return {
        "id": path.name, "mode": mode, "source": source, "created": created,
        "mtime": path.stat().st_mtime, "initial_capital": cap, "bar_count": bar_count,
        "interval": cfg.get("data", {}).get("interval_minutes", 5),
        "config": cfg, "metrics": metrics,
        "equity": {"t": eq_t, "v": eq_v},
        "bars": bars,
        "daily": [{"d": d, "pnl": round(v[0], 2), "n": v[1]} for d, v in sorted(daily.items())],
        "trades": [{
            "id": t.trade_id, "side": t.opt_type, "symbol": t.symbol, "strike": t.strike,
            "expiry": t.expiry.isoformat(), "qty": t.qty,
            "et": _t(t.entry_time.isoformat()), "xt": _t(t.exit_time.isoformat()),
            "es": t.entry_spot, "xs": t.exit_spot, "ep": t.entry_price, "xp": t.exit_price,
            "gross": t.gross_pnl, "charges": t.charges, "net": t.net_pnl,
            "reason": t.exit_reason, "why": t.entry_reason,
        } for t in trades],
    }


def build_dashboard(runs_root: str | Path = "runs", out: str | Path | None = None,
                    cfg: Config | None = None) -> tuple[Path, int]:
    root = Path(runs_root)
    cfg = cfg or Config()
    runs = [r for p in sorted(root.iterdir()) if p.is_dir() and (r := load_run(p, cfg))] if root.exists() else []
    # newest first, but real-data runs before synthetic ones so the default view is meaningful
    runs.sort(key=lambda r: (r["source"] == "synthetic", -r["mtime"]))
    payload = json.dumps(_clean({"generated": datetime.now().strftime("%Y-%m-%d %H:%M"), "runs": runs}),
                         separators=(",", ":"), default=str).replace("</", "<\\/")
    out_path = Path(out) if out else root / "dashboard.html"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(render("dashboard.html").replace("/*__DATA__*/null", payload))
    return out_path, len(runs)
