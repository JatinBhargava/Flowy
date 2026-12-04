"""Writes every run to disk: trades.csv, events.log, equity.csv, summary.json, state.json."""
from __future__ import annotations

import csv
import json
import logging
from pathlib import Path

from .engine import Engine
from .metrics import compute_metrics, equity_series, format_report
from .models import Event, Snapshot, Trade

log = logging.getLogger("aitrader")

TRADE_FIELDS = list(Trade.__dataclass_fields__)
BAR_COLUMNS = ["open", "high", "low", "close", "ema_fast", "ema_slow", "vwap", "rsi", "adx"]


class Journal:
    def __init__(self, run_dir: str | Path, echo: bool = True):
        self.dir = Path(run_dir)
        self.dir.mkdir(parents=True, exist_ok=True)
        self.echo = echo
        self.trades_path = self.dir / "trades.csv"
        self.events_path = self.dir / "events.log"
        self.state_path = self.dir / "state.json"

    def on_event(self, e: Event) -> None:
        line = f"{e.ts:%Y-%m-%d %H:%M:%S} {e.kind:<5} {e.message}"
        with self.events_path.open("a") as fh:
            fh.write(line + "\n")
        if self.echo:
            log.info(line)
        if e.kind == "EXIT":
            self._append_trade(e.data["trade"])

    def _append_trade(self, t: Trade) -> None:
        new = not self.trades_path.exists()
        with self.trades_path.open("a", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=TRADE_FIELDS)
            if new:
                w.writeheader()
            w.writerow(t.to_row())

    def append_bar(self, snap: Snapshot, equity: float, bar_len) -> None:
        """Paper mode: keep candles + indicators + equity so the dashboard can chart them."""
        b = snap.bar
        bars_path, eq_path = self.dir / "bars.csv", self.dir / "equity.csv"
        vals = [b.open, b.high, b.low, b.close, snap.ema_fast, snap.ema_slow, snap.vwap, snap.rsi, snap.adx]
        with bars_path.open("a", newline="") as fh:
            w = csv.writer(fh)
            if fh.tell() == 0:
                w.writerow(["timestamp", *BAR_COLUMNS])
            w.writerow([b.ts.isoformat(), *("" if v is None else round(v, 2) for v in vals)])
        with eq_path.open("a", newline="") as fh:
            w = csv.writer(fh)
            if fh.tell() == 0:
                w.writerow(["timestamp", "equity"])
            w.writerow([(b.ts + bar_len).isoformat(), round(equity, 2)])

    def save_state(self, engine: Engine) -> None:
        tmp = self.state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(engine.export_state(), indent=2))
        tmp.replace(self.state_path)

    def load_state(self) -> dict | None:
        return json.loads(self.state_path.read_text()) if self.state_path.exists() else None

    def load_trades(self) -> list[Trade]:
        """Read every trade recorded in this run folder (used for paper-trading totals)."""
        from datetime import date, datetime
        if not self.trades_path.exists():
            return []
        out = []
        with self.trades_path.open() as fh:
            for r in csv.DictReader(fh):
                out.append(Trade(
                    trade_id=int(r["trade_id"]), symbol=r["symbol"], opt_type=r["opt_type"],
                    strike=int(r["strike"]), expiry=date.fromisoformat(r["expiry"]), qty=int(r["qty"]),
                    entry_time=datetime.fromisoformat(r["entry_time"]),
                    exit_time=datetime.fromisoformat(r["exit_time"]),
                    entry_spot=float(r["entry_spot"]), exit_spot=float(r["exit_spot"]),
                    entry_price=float(r["entry_price"]), exit_price=float(r["exit_price"]),
                    gross_pnl=float(r["gross_pnl"]), charges=float(r["charges"]),
                    net_pnl=float(r["net_pnl"]), exit_reason=r["exit_reason"],
                    entry_reason=r.get("entry_reason", "")))
        return out

    def finalize(self, engine: Engine, title: str) -> dict:
        eq = equity_series(engine.equity_curve)
        if not eq.empty:
            eq.to_csv(self.dir / "equity.csv", header=True)
        m = compute_metrics(engine.trades, eq, engine.cfg.risk.initial_capital)
        (self.dir / "summary.json").write_text(json.dumps(
            {"metrics": m, "config": engine.cfg.to_dict()}, indent=2, default=str))
        print(format_report(m, title))
        print(f"  Files: {self.dir}/ (trades.csv, equity.csv, events.log, summary.json)\n")
        return m
