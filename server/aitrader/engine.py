"""The trading engine: one closed bar in → indicators → signals → virtual orders.

Every mode uses this same engine. Only the bar source (feed) and the broker
change:

    backtest / simulate : ReplayFeed (synthetic, CSV or Yahoo history) + PaperBroker
    paper               : YahooLiveFeed (live NIFTY)                   + PaperBroker
    live (later)        : broker data feed                             + LiveBroker
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Callable

from .broker.base import Broker, NoQuote
from .config import Config, parse_hhmm
from .indicators import IndicatorEngine
from .models import Bar, Event, OptionType, Position, Snapshot, Trade
from .options import select_contract
from .strategy import EmaVwapRsiAdxStrategy, Signal


class Engine:
    def __init__(self, cfg: Config, broker: Broker, on_event: Callable[[Event], None] | None = None):
        self.cfg = cfg
        self.broker = broker
        self.indicators = IndicatorEngine(cfg.indicators)
        self.strategy = EmaVwapRsiAdxStrategy(cfg.strategy)
        self.on_event = on_event or (lambda e: None)
        self.bar_len = timedelta(minutes=cfg.data.interval_minutes)
        self._entry_start = parse_hhmm(cfg.strategy.entry_start)
        self._entry_end = parse_hhmm(cfg.strategy.entry_end)
        self._squareoff = parse_hhmm(cfg.strategy.squareoff)

        self.position: Position | None = None
        self.trades: list[Trade] = []
        self.equity_curve: list[tuple[datetime, float]] = []
        self.realized = 0.0
        self.next_trade_id = 1
        self.day: date | None = None
        self.day_trades = 0
        self.day_pnl = 0.0
        self.last_snapshot: Snapshot | None = None

    # ------------------------------------------------------------------ public API
    @property
    def equity(self) -> float:
        return self.cfg.risk.initial_capital + self.realized + self.unrealized

    @property
    def unrealized(self) -> float:
        p = self.position
        if p is None:
            return 0.0
        return (p.last_price - p.entry_price) * p.qty - p.entry_charges

    def warmup(self, bars: list[Bar]) -> None:
        """Feed history to prime indicators and signal state without trading."""
        for bar in bars:
            self.on_bar(bar, allow_trading=False)

    def on_bar(self, bar: Bar, allow_trading: bool = True) -> Snapshot:
        snap = self.indicators.update(bar)
        signal = self.strategy.on_snapshot(snap)
        self.last_snapshot = snap
        if not allow_trading:
            return snap

        bar_end = bar.ts + self.bar_len
        self._roll_day(bar)

        if self.position:
            self._check_stops(bar, bar_end)
        if self.position and bar_end.time() >= self._squareoff:
            self._exit_at(bar.close, bar_end, "EOD")
        if self.position:
            self.position.bars_held += 1
        if (self.position and self.position.bars_held > self.cfg.strategy.min_bars_before_reversal
                and self.strategy.trend_reversed(self.position.contract.opt_type, snap)):
            self._exit_at(bar.close, bar_end, "EMA_REVERSAL")
        if self.position:
            self._mark(bar.close, bar_end)
            self._maybe_breakeven(bar_end)
            self._maybe_trail()

        if signal is not Signal.NONE and self.position is None:
            self._try_enter(signal, snap, bar_end)

        self.equity_curve.append((bar_end, self.equity))
        return snap

    def on_tick(self, ts: datetime, spot: float) -> None:
        """Mid-bar update (live mode) so stop-loss/target fire before the bar closes."""
        p = self.position
        if p is None:
            return
        price = self._mark(spot, ts)
        if price <= p.stop_loss:
            self._exit(price, ts, spot, "SL")
        elif price >= p.target:
            self._exit(price, ts, spot, "TARGET")
        elif ts.time() >= self._squareoff:
            self._exit(price, ts, spot, "EOD")

    def set_iv(self, iv: float) -> None:
        self.broker.set_iv(iv)

    def entry_block_reason(self, ts: datetime) -> str | None:
        """Why a new entry would be refused right now (None = entries allowed)."""
        if self.position is not None:
            return "already in a position"
        return self._can_enter(ts)

    # ------------------------------------------------------------------ state (paper restarts)
    def export_state(self) -> dict:
        return {
            "position": self.position.to_dict() if self.position else None,
            "realized": self.realized,
            "next_trade_id": self.next_trade_id,
            "day": self.day.isoformat() if self.day else None,
            "day_trades": self.day_trades,
            "day_pnl": self.day_pnl,
        }

    def import_state(self, st: dict) -> None:
        self.position = Position.from_dict(st["position"]) if st.get("position") else None
        self.realized = float(st.get("realized", 0.0))
        self.next_trade_id = int(st.get("next_trade_id", 1))
        self.day = date.fromisoformat(st["day"]) if st.get("day") else None
        self.day_trades = int(st.get("day_trades", 0))
        self.day_pnl = float(st.get("day_pnl", 0.0))

    # ------------------------------------------------------------------ internals
    def _emit(self, kind, ts, msg, **data) -> None:
        self.on_event(Event(kind, ts, msg, data))

    def _roll_day(self, bar: Bar) -> None:
        d = bar.ts.date()
        if d == self.day:
            return
        if self.position is not None:  # data gap left a position open overnight
            self._exit_at(bar.open, bar.ts, "STALE_OVERNIGHT")
        self.day, self.day_trades, self.day_pnl = d, 0, 0.0

    def _quote(self, spot: float, ts: datetime) -> float:
        try:
            return self.broker.quote(self.position.contract, spot, ts)
        except NoQuote:
            return self.position.last_price      # no trade yet in this contract → last known price

    def _mark(self, spot: float, ts: datetime) -> float:
        price = self._quote(spot, ts)
        self.position.last_price = price
        return price

    def _check_stops(self, bar: Bar, bar_end: datetime) -> None:
        """Did the premium touch SL or target inside this bar? If both, assume SL first."""
        p = self.position
        real = self.broker.option_bar(p.contract, bar.ts)
        if real is not None:                               # real option candle: use its own range
            o, h, l, _ = real
            if o <= p.stop_loss:
                return self._exit(o, bar.ts, bar.open, "SL")
            if o >= p.target:
                return self._exit(o, bar.ts, bar.open, "TARGET")
            if l <= p.stop_loss:
                return self._exit(p.stop_loss, bar_end, bar.close, "SL")
            if h >= p.target:
                return self._exit(p.target, bar_end, bar.close, "TARGET")
            return
        if p.contract.opt_type == "CE":
            spot_adverse, spot_favour = bar.low, bar.high
        else:
            spot_adverse, spot_favour = bar.high, bar.low
        at_open = self._quote(bar.open, bar.ts)
        if at_open <= p.stop_loss:                         # gapped through the stop
            return self._exit(at_open, bar.ts, bar.open, "SL")
        if at_open >= p.target:
            return self._exit(at_open, bar.ts, bar.open, "TARGET")
        if self._quote(spot_adverse, bar_end) <= p.stop_loss:
            return self._exit(p.stop_loss, bar_end, spot_adverse, "SL")
        if self._quote(spot_favour, bar_end) >= p.target:
            return self._exit(p.target, bar_end, spot_favour, "TARGET")

    def _maybe_breakeven(self, ts: datetime) -> None:
        p, pct = self.position, self.cfg.risk.breakeven_at_pct
        if pct > 0 and not p.breakeven_moved and p.last_price >= p.entry_price * (1 + pct):
            p.stop_loss, p.breakeven_moved = p.entry_price, True
            self._emit("INFO", ts, f"SL moved to breakeven {p.entry_price:.2f} on {p.contract.symbol}")

    def _maybe_trail(self) -> None:
        p, pct = self.position, self.cfg.risk.trail_pct
        p.peak_price = max(p.peak_price, p.last_price)
        if pct > 0:
            p.stop_loss = max(p.stop_loss, round(p.peak_price * (1 - pct), 2))

    def _can_enter(self, bar_end: datetime) -> str | None:
        t, r = bar_end.time(), self.cfg.risk
        if not (self._entry_start <= t <= self._entry_end):
            return f"outside entry window {self.cfg.strategy.entry_start}-{self.cfg.strategy.entry_end}"
        if self.day_trades >= self.cfg.strategy.max_trades_per_day:
            return "max trades for the day reached"
        if r.max_daily_loss > 0 and self.day_pnl <= -r.max_daily_loss:
            return "daily loss limit hit"
        return None

    def _try_enter(self, signal: Signal, snap: Snapshot, bar_end: datetime) -> None:
        opt_type: OptionType = "CE" if signal is Signal.BUY_CE else "PE"
        spot = snap.bar.close
        blocked = self._can_enter(bar_end)
        if blocked:
            return self._emit("SKIP", bar_end, f"{opt_type} signal ignored: {blocked}")
        try:
            contract = select_contract(spot, opt_type, bar_end, self.cfg.options, self.broker.expiries)
            ref = self.broker.quote(contract, spot, bar_end)
        except (NoQuote, ValueError) as exc:
            return self._emit("SKIP", bar_end, f"{opt_type} signal ignored: {exc}")
        if ref < self.cfg.risk.min_premium:
            return self._emit("SKIP", bar_end, f"{contract.symbol} premium {ref:.2f} below minimum")
        qty = self.cfg.risk.lots * self.cfg.options.lot_size
        if ref * qty > self.equity:
            return self._emit("SKIP", bar_end, f"insufficient capital for {contract.symbol}")

        fill = self.broker.buy(contract, qty, bar_end, ref)
        r = self.cfg.risk
        reason = self.strategy.describe(snap)
        self.position = Position(
            contract=contract, qty=qty, entry_time=bar_end, entry_price=fill.price,
            entry_spot=spot, entry_charges=fill.charges,
            stop_loss=round(fill.price * (1 - r.stop_loss_pct), 2),
            target=round(fill.price * (1 + r.target_pct), 2),
            entry_reason=reason, last_price=fill.price, peak_price=fill.price,
        )
        self.day_trades += 1
        self._emit("ENTRY", bar_end,
                   f"BUY {qty} {contract.symbol} @ {fill.price:.2f} (spot {spot:.2f}) "
                   f"SL {self.position.stop_loss:.2f} TGT {self.position.target:.2f} | {reason}",
                   symbol=contract.symbol, price=fill.price, qty=qty)

    def _exit_at(self, spot: float, ts: datetime, reason: str) -> None:
        self._exit(self._quote(spot, ts), ts, spot, reason)

    def _exit(self, ref_price: float, ts: datetime, spot: float, reason: str) -> None:
        p = self.position
        fill = self.broker.sell(p.contract, p.qty, ts, ref_price)
        gross = round((fill.price - p.entry_price) * p.qty, 2)
        charges = round(p.entry_charges + fill.charges, 2)
        net = round(gross - charges, 2)
        trade = Trade(
            trade_id=self.next_trade_id, symbol=p.contract.symbol, opt_type=p.contract.opt_type,
            strike=p.contract.strike, expiry=p.contract.expiry, qty=p.qty,
            entry_time=p.entry_time, exit_time=ts, entry_spot=p.entry_spot, exit_spot=spot,
            entry_price=p.entry_price, exit_price=fill.price, gross_pnl=gross,
            charges=charges, net_pnl=net, exit_reason=reason, entry_reason=p.entry_reason,
        )
        self.next_trade_id += 1
        self.trades.append(trade)
        self.realized += net
        self.day_pnl += net
        self.position = None
        self._emit("EXIT", ts,
                   f"SELL {trade.qty} {trade.symbol} @ {fill.price:.2f} [{reason}] "
                   f"net P&L {net:+,.2f} (gross {gross:+,.2f}, charges {charges:.2f})",
                   trade=trade)
