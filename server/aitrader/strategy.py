"""CE/PE signal rules.

BUY CE when, on a closed 5-minute bar:
    EMA5 > EMA15, close > VWAP, RSI in [55, 75], ADX >= 20 (and +DI > -DI)
BUY PE when:
    EMA5 < EMA15, close < VWAP, RSI in [25, 45], ADX >= 20 (and -DI > +DI)

A signal fires only on the bar where the full set of conditions *becomes* true
(it was false on the previous bar). This avoids re-entering again and again
while one trend continues, for example right after a stop-loss.
"""
from __future__ import annotations

from enum import Enum

from .config import StrategyConfig
from .models import OptionType, Snapshot


class Signal(Enum):
    NONE = "NONE"
    BUY_CE = "CE"
    BUY_PE = "PE"


class EmaVwapRsiAdxStrategy:
    name = "EMA5/15 + VWAP + RSI14 + ADX14"

    def __init__(self, cfg: StrategyConfig):
        self.cfg = cfg
        self._prev_ce = False
        self._prev_pe = False

    def conditions(self, s: Snapshot) -> tuple[bool, bool]:
        if not s.ready:
            return False, False
        c, close = self.cfg, s.bar.close
        trend_ok = s.adx >= c.adx_min
        ce = (s.ema_fast > s.ema_slow and close > s.vwap
              and c.rsi_ce_min <= s.rsi <= c.rsi_ce_max and trend_ok
              and (not c.use_di_filter or s.plus_di > s.minus_di))
        pe = (s.ema_fast < s.ema_slow and close < s.vwap
              and c.rsi_pe_min <= s.rsi <= c.rsi_pe_max and trend_ok
              and (not c.use_di_filter or s.minus_di > s.plus_di))
        return ce, pe

    def on_snapshot(self, s: Snapshot) -> Signal:
        """Call on EVERY closed bar (also while in a position) to keep the state correct."""
        ce, pe = self.conditions(s)
        fresh_ce, fresh_pe = ce and not self._prev_ce, pe and not self._prev_pe
        self._prev_ce, self._prev_pe = ce, pe
        if fresh_ce:
            return Signal.BUY_CE
        if fresh_pe:
            return Signal.BUY_PE
        return Signal.NONE

    def trend_reversed(self, opt_type: OptionType, s: Snapshot) -> bool:
        if not self.cfg.exit_on_ema_cross or s.ema_fast is None or s.ema_slow is None:
            return False
        close = s.bar.close
        if opt_type == "CE":
            return s.ema_fast < s.ema_slow and (not self.cfg.reversal_needs_vwap or close < s.vwap)
        return s.ema_fast > s.ema_slow and (not self.cfg.reversal_needs_vwap or close > s.vwap)

    def checklist(self, s: Snapshot) -> dict[str, list[dict]]:
        """Each entry condition, whether it is met right now, and the live value (for the live board)."""
        if not s.ready:
            return {"CE": [], "PE": []}
        c, close = self.cfg, s.bar.close

        def item(rule: str, ok: bool, value: str) -> dict:
            return {"rule": rule, "ok": bool(ok), "value": value}
        ema = f"{s.ema_fast:,.1f} vs {s.ema_slow:,.1f}"
        vw = f"{close:,.1f} vs {s.vwap:,.1f}"
        ce = [item("EMA 5 above EMA 15", s.ema_fast > s.ema_slow, ema),
              item("Close above VWAP", close > s.vwap, vw),
              item(f"RSI {c.rsi_ce_min:g}–{c.rsi_ce_max:g}", c.rsi_ce_min <= s.rsi <= c.rsi_ce_max, f"{s.rsi:.1f}"),
              item(f"ADX ≥ {c.adx_min:g}", s.adx >= c.adx_min, f"{s.adx:.1f}")]
        pe = [item("EMA 5 below EMA 15", s.ema_fast < s.ema_slow, ema),
              item("Close below VWAP", close < s.vwap, vw),
              item(f"RSI {c.rsi_pe_min:g}–{c.rsi_pe_max:g}", c.rsi_pe_min <= s.rsi <= c.rsi_pe_max, f"{s.rsi:.1f}"),
              item(f"ADX ≥ {c.adx_min:g}", s.adx >= c.adx_min, f"{s.adx:.1f}")]
        if c.use_di_filter:
            di = f"+DI {s.plus_di:.1f} / −DI {s.minus_di:.1f}"
            ce.append(item("+DI above −DI", s.plus_di > s.minus_di, di))
            pe.append(item("−DI above +DI", s.minus_di > s.plus_di, di))
        return {"CE": ce, "PE": pe}

    @staticmethod
    def describe(s: Snapshot) -> str:
        return (f"EMA5 {s.ema_fast:.1f} / EMA15 {s.ema_slow:.1f}, VWAP {s.vwap:.1f}, "
                f"RSI {s.rsi:.1f}, ADX {s.adx:.1f} (+DI {s.plus_di:.1f} / -DI {s.minus_di:.1f})")
