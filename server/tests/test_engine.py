from datetime import datetime, timedelta

import pandas as pd
import pytest

from aitrader.broker import PaperBroker
from aitrader.config import IST, Config
from aitrader.data import df_to_bars, generate_synthetic
from aitrader.engine import Engine
from aitrader.metrics import compute_metrics, equity_series, max_drawdown
from aitrader.models import Bar, Position
from aitrader.options import select_contract


def make_engine(**risk):
    cfg = Config()
    for k, v in risk.items():
        setattr(cfg.risk, k, v)
    events = []
    return Engine(cfg, PaperBroker(cfg.options, cfg.execution), on_event=events.append), events


def run(engine, df):
    for b in df_to_bars(df):
        engine.on_bar(b)


def test_backtest_accounting_is_consistent():
    eng, events = make_engine()
    run(eng, generate_synthetic(days=40, seed=7))
    assert eng.trades, "expected some trades on 40 synthetic days"
    assert eng.position is None                         # always flat after squareoff
    assert eng.equity == pytest.approx(eng.cfg.risk.initial_capital + sum(t.net_pnl for t in eng.trades))
    for t in eng.trades:
        assert t.net_pnl == pytest.approx(t.gross_pnl - t.charges, abs=0.02)
        assert t.exit_time.time() <= datetime.strptime("15:15", "%H:%M").time()
        assert t.entry_time.date() == t.exit_time.date()
    per_day = pd.Series([t.entry_time.date() for t in eng.trades]).value_counts()
    assert per_day.max() <= eng.cfg.strategy.max_trades_per_day
    assert sum(e.kind == "ENTRY" for e in events) == len(eng.trades)


def test_no_entries_outside_window():
    eng, _ = make_engine()
    run(eng, generate_synthetic(days=20, seed=11))
    for t in eng.trades:
        assert "09:30" <= t.entry_time.strftime("%H:%M") <= "14:45"


def _open_position(eng, spot, ts, opt_type="CE"):
    c = select_contract(spot, opt_type, ts, eng.cfg.options)
    px = eng.broker.quote(c, spot, ts)
    eng.position = Position(c, 65, ts, px, spot, 0.0, round(px * 0.8, 2), round(px * 1.4, 2), "test",
                            last_price=px)
    eng.day = ts.date()
    return px


def test_stop_loss_and_target_fill_at_level():
    t0 = datetime(2026, 11, 26, 10, 0, tzinfo=IST)
    eng, _ = make_engine(breakeven_at_pct=0)
    eng.cfg.strategy.exit_on_ema_cross = False
    px = _open_position(eng, 26000, t0)
    # bar whose low drags the CE premium through the stop, then recovers
    eng.on_bar(Bar(t0, 26000, 26010, 25850, 26000))
    tr = eng.trades[-1]
    assert tr.exit_reason == "SL"
    assert tr.exit_price == pytest.approx(round(px * 0.8, 2) * (1 - 0.005), abs=0.05)

    px = _open_position(eng, 26000, t0)
    eng.on_bar(Bar(t0 + timedelta(minutes=5), 26000, 26200, 25990, 26100))
    assert eng.trades[-1].exit_reason == "TARGET"


def test_squareoff_closes_position():
    t = datetime(2026, 11, 26, 15, 10, tzinfo=IST)
    eng, _ = make_engine()
    eng.cfg.strategy.exit_on_ema_cross = False
    _open_position(eng, 26000, t - timedelta(hours=1))
    eng.on_bar(Bar(t, 26000, 26005, 25995, 26001))
    assert eng.position is None and eng.trades[-1].exit_reason == "EOD"


def test_state_round_trip():
    t = datetime(2026, 11, 26, 11, 0, tzinfo=IST)
    eng, _ = make_engine()
    _open_position(eng, 26000, t, "PE")
    st = eng.export_state()
    eng2, _ = make_engine()
    eng2.import_state(st)
    assert eng2.position == eng.position


def test_drawdown():
    eq = pd.Series([100, 120, 90, 130, 117])
    dd, pct = max_drawdown(eq)
    assert dd == -30 and pct == pytest.approx(-25.0)


def test_metrics_win_rate():
    eng, _ = make_engine()
    run(eng, generate_synthetic(days=30, seed=5))
    m = compute_metrics(eng.trades, equity_series(eng.equity_curve), eng.cfg.risk.initial_capital)
    assert m["trades"] == m["wins"] + m["losses"]
    assert m["win_rate_pct"] == pytest.approx(100 * m["wins"] / m["trades"], abs=0.01)
    assert m["max_drawdown"] <= 0
