"""Writes live.json — a snapshot of the running paper/simulated session — for the live board."""
from __future__ import annotations

import json
import time
from collections import deque
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from .engine import Engine
from .models import Event, Snapshot, Trade


def _t(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d %H:%M")


def _trade_row(t: Trade) -> dict:
    return {"id": t.trade_id, "side": t.opt_type, "symbol": t.symbol, "et": _t(t.entry_time), "xt": _t(t.exit_time),
            "es": t.entry_spot, "xs": t.exit_spot, "ep": t.entry_price, "xp": t.exit_price, "net": t.net_pnl,
            "gross": t.gross_pnl, "charges": t.charges, "reason": t.exit_reason, "why": t.entry_reason}


class LiveWriter:
    def __init__(self, path: str | Path, engine: Engine, mode: str, source: str,
                 past_trades: list[Trade] | None = None, min_interval: float = 1.0):
        self.path = Path(path)
        self.engine, self.mode, self.source = engine, mode, source
        self.past = list(past_trades or [])          # trades from earlier sessions (paper restarts)
        self.min_interval = min_interval
        self.day = None
        self.bars: list[dict] = []
        self.equity: list[list] = []
        self.events: deque = deque(maxlen=40)
        self.spot = None
        self.spot_ts: datetime | None = None
        self.status = "starting"
        self.started = datetime.now().astimezone().isoformat(timespec="seconds")
        self._last_write = 0.0

    # ---- inputs
    def on_event(self, e: Event) -> None:
        self.events.appendleft({"ts": e.ts.strftime("%Y-%m-%d %H:%M:%S"), "kind": e.kind, "msg": e.message})
        self.write(force=True)

    def on_bar(self, snap: Snapshot, write: bool = True) -> None:
        b = snap.bar
        if b.ts.date() != self.day:
            self.day, self.bars, self.equity = b.ts.date(), [], []
        r = lambda v: None if v is None else round(v, 2)
        self.bars.append({"t": _t(b.ts), "open": b.open, "high": b.high, "low": b.low, "close": b.close,
                          "ema_fast": r(snap.ema_fast), "ema_slow": r(snap.ema_slow), "vwap": r(snap.vwap),
                          "rsi": r(snap.rsi), "adx": r(snap.adx)})
        self.spot, self.spot_ts = b.close, b.ts + self.engine.bar_len
        if write:
            self.equity.append([_t(self.spot_ts), round(self._today_pnl(), 2)])
            self.write(force=True)

    def on_tick(self, ts: datetime, spot: float) -> None:
        self.spot, self.spot_ts = spot, ts
        self.write()

    def set_status(self, status: str) -> None:
        self.status = status
        self.write(force=True)

    # ---- output
    def _today_trades(self) -> list[Trade]:
        return [t for t in self.past + self.engine.trades if self.day and t.exit_time.date() == self.day]

    def _today_pnl(self) -> float:
        return sum(t.net_pnl for t in self._today_trades()) + self.engine.unrealized

    def payload(self) -> dict:
        e, cfg = self.engine, self.engine.cfg
        snap = e.last_snapshot
        today = self._today_trades()
        all_trades = self.past + e.trades
        p = e.position
        pos = None
        if p:
            pos = {"symbol": p.contract.symbol, "side": p.contract.opt_type, "qty": p.qty,
                   "strike": p.contract.strike, "expiry": p.contract.expiry.isoformat(),
                   "et": _t(p.entry_time), "es": p.entry_spot, "ep": p.entry_price, "ltp": p.last_price,
                   "sl": p.stop_loss, "target": p.target, "breakeven_moved": p.breakeven_moved,
                   "unrealized": round(e.unrealized, 2), "why": p.entry_reason}
        ts = self.spot_ts or (snap.bar.ts if snap else None)
        wins = sum(1 for t in today if t.net_pnl > 0)
        return {
            "mode": self.mode, "source": self.source, "status": self.status, "started": self.started,
            "updated": datetime.now().astimezone().isoformat(timespec="seconds"),
            "market_time": ts.strftime("%Y-%m-%d %H:%M:%S") if ts else None,
            "interval": cfg.data.interval_minutes,
            "config": {"strategy": vars(cfg.strategy), "risk": vars(cfg.risk),
                       "options": {k: getattr(cfg.options, k) for k in ("lot_size", "strike_offset", "iv")}},
            "spot": self.spot,
            "day_open": self.bars[0]["open"] if self.bars else None,
            "indicators": {k: (None if v is None else round(v, 2)) for k, v in
                           (("ema_fast", snap.ema_fast), ("ema_slow", snap.ema_slow), ("vwap", snap.vwap),
                            ("rsi", snap.rsi), ("adx", snap.adx), ("plus_di", snap.plus_di),
                            ("minus_di", snap.minus_di))} if snap else {},
            "checklist": e.strategy.checklist(snap) if snap else {"CE": [], "PE": []},
            "entry_block": e.entry_block_reason(ts) if ts else None,
            "position": pos,
            "today": {"date": self.day.isoformat() if self.day else None,
                      "realized": round(sum(t.net_pnl for t in today), 2),
                      "total": round(self._today_pnl(), 2), "trades": len(today), "wins": wins,
                      "opened": e.day_trades if e.day == self.day else len(today),
                      "max_trades": cfg.strategy.max_trades_per_day, "loss_limit": cfg.risk.max_daily_loss},
            "overall": {"trades": len(all_trades), "net": round(sum(t.net_pnl for t in all_trades), 2),
                        "wins": sum(1 for t in all_trades if t.net_pnl > 0)},
            "bars": self.bars, "equity": self.equity,
            "trades": [_trade_row(t) for t in today],
            "events": list(self.events),
        }

    def write(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and now - self._last_write < self.min_interval:
            return
        self._last_write = now
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.payload(), default=str))
        tmp.replace(self.path)
