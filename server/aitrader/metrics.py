from __future__ import annotations

import math
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any

import pandas as pd

from .models import Trade


def equity_series(curve: list[tuple[datetime, float]]) -> pd.Series:
    if not curve:
        return pd.Series(dtype=float)
    ts, eq = zip(*curve)
    s = pd.Series(eq, index=pd.DatetimeIndex(ts), name="equity")
    return s[~s.index.duplicated(keep="last")]


def max_drawdown(equity: pd.Series) -> tuple[float, float]:
    """(largest fall from a running peak in ₹, same as % of that peak). Both ≤ 0."""
    if equity.empty:
        return 0.0, 0.0
    peak = equity.cummax()
    dd = equity - peak
    return float(dd.min()), float((dd / peak).min() * 100)


def compute_metrics(trades: list[Trade], equity: pd.Series, initial_capital: float) -> dict[str, Any]:
    n = len(trades)
    pnl = [t.net_pnl for t in trades]
    wins = [p for p in pnl if p > 0]
    losses = [p for p in pnl if p <= 0]
    gross_win, gross_loss = sum(wins), -sum(losses)

    streak = worst = 0
    for p in pnl:
        streak = streak + 1 if p <= 0 else 0
        worst = max(worst, streak)

    daily: dict[str, float] = defaultdict(float)
    for t in trades:
        daily[t.exit_time.date().isoformat()] += t.net_pnl
    by_side = {s: [t.net_pnl for t in trades if t.opt_type == s] for s in ("CE", "PE")}

    dd_abs, dd_pct = max_drawdown(equity)
    net = sum(pnl)
    return {
        "trades": n,
        "wins": len(wins),
        "losses": len(losses),
        "win_rate_pct": round(100 * len(wins) / n, 2) if n else 0.0,
        "gross_pnl": round(sum(t.gross_pnl for t in trades), 2),
        "charges": round(sum(t.charges for t in trades), 2),
        "net_pnl": round(net, 2),
        "return_pct": round(100 * net / initial_capital, 2),
        "avg_win": round(gross_win / len(wins), 2) if wins else 0.0,
        "avg_loss": round(-gross_loss / len(losses), 2) if losses else 0.0,
        "largest_win": round(max(pnl), 2) if pnl else 0.0,
        "largest_loss": round(min(pnl), 2) if pnl else 0.0,
        "profit_factor": round(gross_win / gross_loss, 2) if gross_loss > 0 else (math.inf if wins else 0.0),
        "expectancy_per_trade": round(net / n, 2) if n else 0.0,
        "max_drawdown": round(dd_abs, 2),
        "max_drawdown_pct": round(dd_pct, 2),
        "max_consecutive_losses": worst,
        "trading_days": len(daily),
        "profitable_days": sum(1 for v in daily.values() if v > 0),
        "ce": {"trades": len(by_side["CE"]), "net_pnl": round(sum(by_side["CE"]), 2),
               "wins": sum(1 for p in by_side["CE"] if p > 0)},
        "pe": {"trades": len(by_side["PE"]), "net_pnl": round(sum(by_side["PE"]), 2),
               "wins": sum(1 for p in by_side["PE"] if p > 0)},
        "exit_reasons": dict(Counter(t.exit_reason for t in trades)),
        "initial_capital": initial_capital,
        "final_equity": round(initial_capital + net, 2),
    }


def format_report(m: dict[str, Any], title: str = "Results") -> str:
    def inr(v: float) -> str:
        return f"₹{v:,.2f}"

    def side(s: dict) -> str:
        wr = 100 * s["wins"] / s["trades"] if s["trades"] else 0
        return f"{s['trades']} trades, win {wr:.0f}%, net {inr(s['net_pnl'])}"

    pf = "∞" if m["profit_factor"] == math.inf else f"{m['profit_factor']:.2f}"
    lines = [
        f"\n{'═' * 52}", f"  {title}", f"{'═' * 52}",
        f"  Trades              {m['trades']}  ({m['wins']} W / {m['losses']} L)",
        f"  Win rate            {m['win_rate_pct']:.1f}%",
        f"  Gross P&L           {inr(m['gross_pnl'])}",
        f"  Charges             {inr(m['charges'])}",
        f"  Net P&L             {inr(m['net_pnl'])}  ({m['return_pct']:+.2f}% on {inr(m['initial_capital'])})",
        f"  Avg win / loss      {inr(m['avg_win'])} / {inr(m['avg_loss'])}",
        f"  Best / worst trade  {inr(m['largest_win'])} / {inr(m['largest_loss'])}",
        f"  Profit factor       {pf}",
        f"  Expectancy / trade  {inr(m['expectancy_per_trade'])}",
        f"  Max drawdown        {inr(m['max_drawdown'])}  ({m['max_drawdown_pct']:.2f}%)",
        f"  Max losing streak   {m['max_consecutive_losses']}",
        f"  Days (profitable)   {m['trading_days']} ({m['profitable_days']})",
        f"  CE                  {side(m['ce'])}",
        f"  PE                  {side(m['pe'])}",
        f"  Exit reasons        {', '.join(f'{k}={v}' for k, v in sorted(m['exit_reasons'].items())) or '—'}",
        f"  Final equity        {inr(m['final_equity'])}",
        f"{'═' * 52}",
    ]
    return "\n".join(lines)
