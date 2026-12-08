"""Command line: backtest | simulate | paper | fetch | report.

  aitrader backtest --source synthetic --days 60       fast run on synthetic candles
  aitrader backtest --source yahoo --days 59           fast run on real NIFTY history
  aitrader simulate --source yahoo --days 5            replay bar by bar like a live session
  aitrader paper                                       live NIFTY, virtual orders
  aitrader fetch --days 59 --out data/nifty_5m.csv     save Yahoo history for repeatable tests
  aitrader report runs/paper                           metrics for any run folder
  aitrader ui                                          results dashboard in the browser
  aitrader live-ui                                     live board for a running paper/simulate session
  aitrader swing-backtest --pivot 5                    daily double bottom + RSI divergence strategy
  aitrader swing-scan                                  after the close: today's swing checklist
  aitrader swing-ui                                    replay the swing strategy day by day with pattern lines
  aitrader scan                                        intraday stocks-in-play scanner + opening-range plan
  aitrader scan-ui                                     the same scanner as a web app with every setting
"""
from __future__ import annotations

import argparse
import logging
import signal
import sys
from datetime import datetime
from pathlib import Path

from datetime import date, timedelta

import pandas as pd

from .broker import PaperBroker
from .config import IST, Config, load_config
from .data import fetch_yahoo, generate_synthetic, load_csv, resample_ohlcv
from .engine import Engine
from .indicators import compute_indicators
from .journal import BAR_COLUMNS
from .live_state import LiveWriter
from .feeds import FeedEvent, ReplayFeed, YahooLiveFeed
from .journal import Journal
from .metrics import compute_metrics, format_report
from .models import Snapshot

log = logging.getLogger("aitrader")


def _load_data(args, cfg: Config) -> pd.DataFrame:
    if args.source == "groww":
        from .data.groww import load_groww_history
        start = date.fromisoformat(args.start or "2023-01-01")
        end = date.fromisoformat(args.end) if args.end else date.today() - timedelta(days=1)
        log.info("Loading Groww NIFTY history %s → %s …", start, end)
        df, args._expiries = load_groww_history(start, end)
        return df
    if args.source == "synthetic":
        return generate_synthetic(days=args.days, seed=args.seed, interval_minutes=cfg.data.interval_minutes)
    if args.source == "yahoo":
        log.info("Downloading %d days of %s %dm candles from Yahoo…",
                 args.days, cfg.data.yahoo_symbol, cfg.data.interval_minutes)
        return fetch_yahoo(cfg.data.yahoo_symbol, args.days, cfg.data.interval_minutes)
    if not args.file:
        sys.exit("--source csv needs --file PATH")
    return load_csv(args.file)


def _status(engine: Engine, snap: Snapshot) -> str:
    bar_end = snap.bar.ts + engine.bar_len
    p = engine.position
    pos = (f"{p.contract.symbol} {p.entry_price:.2f}→{p.last_price:.2f} ({engine.unrealized:+,.0f})"
           if p else "flat")
    return f"{bar_end:%Y-%m-%d %H:%M} | {snap.brief()} | {pos} | day {engine.day_pnl:+,.0f}"


def _run_replay(args, mode: str) -> dict:
    cfg = load_config(args.config)
    if args.interval:
        cfg.data.interval_minutes = args.interval
    iv = cfg.data.interval_minutes
    df = _load_data(args, cfg)
    if args.source != "groww":
        if args.start:
            df = df[df.index.date >= date.fromisoformat(args.start)]
        if args.end:
            df = df[df.index.date <= date.fromisoformat(args.end)]
    df = resample_ohlcv(df, iv)
    if df.empty:
        sys.exit("No candles to run on.")
    tag = f"-{args.tag}" if getattr(args, "tag", None) else ""
    run_dir = Path(args.out) / f"{mode}-{args.source}-{iv}m{tag}-{datetime.now():%Y%m%d-%H%M%S}"
    journal = Journal(run_dir, echo=(mode == "simulate" or args.verbose))
    handlers = [journal.on_event]
    if args.source == "groww":
        from .broker.historical import HistoricalOptionBroker
        broker = HistoricalOptionBroker(cfg.options, cfg.execution, iv, args._expiries)
        log.info("Option prices: REAL Groww candles for each traded contract (paper fills only)")
    else:
        broker = PaperBroker(cfg.options, cfg.execution)
    engine = Engine(cfg, broker, on_event=lambda e: [f(e) for f in handlers])
    live = None
    if mode == "simulate":
        live = LiveWriter(run_dir / "live.json", engine, "simulate", args.source)
        handlers.append(live.on_event)
        live.set_status("simulating")
        log.info("Watch it on the live board:  uv run aitrader live-ui")
    log.info("%s on %d bars (%s → %s), %s", mode.title(), len(df),
             f"{df.index[0]:%Y-%m-%d}", f"{df.index[-1]:%Y-%m-%d}", engine.strategy.name)

    show_bars = mode == "simulate" and not args.quiet
    for ev in ReplayFeed(df, delay_seconds=getattr(args, "speed", 0.0)).events():
        snap = engine.on_bar(ev.bar)
        if live:
            live.on_bar(snap)
        if show_bars:
            log.info(_status(engine, snap))
    if live:
        live.set_status("finished")
    if args.source == "groww":
        log.info("Option candles downloaded this run: %d (cached for next time)", broker.store.downloads)
    bars = compute_indicators(df, cfg.indicators)[BAR_COLUMNS].round(2)
    bars.to_csv(run_dir / "bars.csv")
    return journal.finalize(engine, f"{mode.title()} — {args.source} — {len(df)} bars")


def cmd_backtest(args) -> None:
    _run_replay(args, "backtest")


def cmd_simulate(args) -> None:
    _run_replay(args, "simulate")


def cmd_paper(args) -> None:
    cfg = load_config(args.config)
    journal = Journal(args.out, echo=True)
    handlers = [journal.on_event]
    engine = Engine(cfg, PaperBroker(cfg.options, cfg.execution), on_event=lambda e: [f(e) for f in handlers])
    live = LiveWriter(Path(args.out) / "live.json", engine, "paper", "yahoo", past_trades=journal.load_trades())
    handlers.append(live.on_event)
    feed = YahooLiveFeed(cfg.data)

    log.info("PAPER TRADING — %s on live %s %dm candles. No real orders are placed.",
             engine.strategy.name, cfg.data.yahoo_symbol, cfg.data.interval_minutes)
    history = feed.history(cfg.data.warmup_days)
    for bar in history:                      # prime indicators; today's candles also go to the live board
        live.on_bar(engine.on_bar(bar, allow_trading=False), write=False)
    log.info("Warmed up indicators on %d bars. Last: %s", len(history),
             engine.last_snapshot.brief() if engine.last_snapshot else "—")
    if state := journal.load_state():
        engine.import_state(state)
        if engine.position:
            log.info("Resumed open position %s @ %.2f", engine.position.contract.symbol,
                     engine.position.entry_price)

    def _stop(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, _stop)  # `kill` / service stop → same clean shutdown as Ctrl+C

    try:
        live.set_status("starting")
        log.info("Live board:  uv run aitrader live-ui   (in another terminal)")
        for ev in feed.events():
            _handle_live(engine, ev, journal, live)
            journal.save_state(engine)
    except KeyboardInterrupt:
        log.info("Stopped. Open position (if any) is saved and resumes on the next start.")
    finally:
        journal.save_state(engine)
        live.set_status("stopped")
        _print_folder_report(journal, cfg, "Paper trading — all trades so far")


def _handle_live(engine: Engine, ev: FeedEvent, journal: Journal, live: "LiveWriter") -> None:
    if ev.kind == "bar":
        snap = engine.on_bar(ev.bar)
        journal.append_bar(snap, engine.equity, engine.bar_len)
        live.on_bar(snap)
        log.info(_status(engine, snap))
    elif ev.kind == "tick":
        engine.on_tick(ev.ts, ev.price)
        live.on_tick(ev.ts, ev.price)
    elif ev.kind == "iv":
        engine.set_iv(ev.price)
    elif ev.kind == "status" and ev.note != live.status:
        live.set_status(ev.note)


def _print_folder_report(journal: Journal, cfg: Config, title: str) -> None:
    trades = journal.load_trades()
    eq = pd.Series(dtype=float)
    if trades:
        start = min(t.entry_time for t in trades)
        cum = cfg.risk.initial_capital + pd.Series([t.net_pnl for t in trades]).cumsum()
        eq = pd.concat([pd.Series([cfg.risk.initial_capital], index=[start]),
                        pd.Series(cum.values, index=pd.DatetimeIndex([t.exit_time for t in trades]))])
    print(format_report(compute_metrics(trades, eq, cfg.risk.initial_capital), title))


def _swing_cfg(args):
    from dataclasses import replace
    from .swing import SwingConfig
    sides = ("CE", "PE") if args.side == "both" else (args.side.upper(),)
    return replace(SwingConfig(), pivot=args.pivot, sides=sides, need_neckline=args.neckline,
                   max_hold_days=args.hold, days_to_expiry=_dte_for(args.hold))


def _dte_for(hold_days: int) -> int:
    """Days to expiry to buy at entry: the hold in calendar days plus ~25 days so time decay stays mild."""
    return max(30, int(hold_days * 1.4) + 25)


def _swing_data(refresh: bool):
    from .swing import fetch_daily
    df = fetch_daily("^NSEI", refresh=refresh)
    try:
        vix = fetch_daily("^INDIAVIX", refresh=refresh)["close"]
    except Exception:
        vix = None
    return df[df["volume"] > 0], vix              # ^NSEI daily volume starts Jan 2013


def cmd_swing_backtest(args) -> None:
    import json
    from .swing import backtest, baseline, forward_returns, summarize, trades_frame
    cfg = _swing_cfg(args)
    df, vix = _swing_data(refresh=not args.offline)
    if args.start:
        df = df[df.index >= args.start]
    trades, signals = backtest(df, cfg, vix)
    m = summarize(trades)
    base, fwd = baseline(df), forward_returns(df, signals)
    print(f"\nSwing (daily) — pivot {cfg.pivot}, sides {'/'.join(cfg.sides)}, "
          f"{df.index[0].date()} → {df.index[-1].date()}")
    print(f"Signals: {len(signals)}   closed trades: {m['trades']}")
    for h, v in fwd.items():
        if v:
            print(f"  {h:>2}-day move after signal: {sum(v) / len(v):+.2f}%   (any day: {base[h]:+.2f}%)")
    if m["trades"]:
        print(f"Spot: win {m['spot_win_pct']}%, avg {m['spot_avg_ret_pct']:+.2f}% per trade, "
              f"avg {m['avg_r']:+.2f}R, held {m['avg_days']} days; exits {m['exits']}")
        print(f"Option estimate (Black-Scholes + India VIX, 1 lot, after charges): "
              f"₹{m['opt_net']:+,}  PF {m['opt_pf']}  max DD ₹{m['opt_max_dd']:,}")
    t = trades_frame(trades)
    if not t.empty:
        print("\n" + t[["side", "signal_day", "entry", "exit", "days", "reason", "ret_pct", "opt_net"]].to_string(index=False))
    out = Path(args.out) / f"swing-{cfg.pivot}p-{'-'.join(cfg.sides).lower()}-{datetime.now(IST):%Y%m%d-%H%M%S}"
    out.mkdir(parents=True, exist_ok=True)
    t.to_csv(out / "swing_trades.csv", index=False)
    (out / "swing_summary.json").write_text(json.dumps({"config": cfg.__dict__, "metrics": m}, indent=1, default=str))
    print(f"\nSaved to {out}/  (paper only — no orders are ever placed)")


def cmd_swing_scan(args) -> None:
    """Run after the 15:30 close: today's checklist, active setups, and the virtual position."""
    from .swing import SwingDetector, backtest
    cfg = _swing_cfg(args)
    df, vix = _swing_data(refresh=not args.offline)
    det, st = SwingDetector(cfg), None
    for d, r in df.iterrows():
        st = det.update(d.date(), r.open, r.high, r.low, r.close, r.volume)
    print(f"\nSwing scan — last daily candle {st.day}, NIFTY {st.close:,.2f}, pivot {cfg.pivot}")
    for side, items in det.checklist(st).items():
        print(f"  {side}:")
        for it in items:
            print(f"    [{'x' if it['ok'] else ' '}] {it['rule']:<40} {it['value']}")
    if st.signal:
        s = st.signal
        print(f"\n  SIGNAL {s.side}: buy at tomorrow's open (paper). Stop below {s.setup.p2.price:,.0f}.")
    else:
        print("\n  No signal today.")
    trades, _ = backtest(df, cfg, vix)
    open_t = [t for t in trades if t.reason == "open"]
    if open_t:
        t = open_t[-1]
        print(f"  Virtual position: {t.side} since {t.entry_day} at {t.entry:,.2f}, now {t.exit:,.2f} "
              f"({t.ret_pct:+.2f}%), day {t.days}/{cfg.max_hold_days}, stop {t.stop:,.2f}")
    elif trades:
        t = trades[-1]
        print(f"  Flat. Last trade: {t.side} {t.entry_day} → {t.exit_day} {t.ret_pct:+.2f}% ({t.reason})")


def cmd_swing_ui(args) -> None:
    import webbrowser
    from .swing import SwingConfig
    from .swing_ui import build_swing_sim
    df, vix = _swing_data(refresh=not args.offline)
    cfg = SwingConfig(max_hold_days=args.hold, days_to_expiry=_dte_for(args.hold))
    path = build_swing_sim(df, vix, args.out, cfg)
    print(f"Swing simulator: {path.resolve()}")
    ema = build_swing_sim(df, vix, Path(args.out).with_name("ema_sim.html"), cfg, strategy="ema")
    print(f"EMA 9/21 + RSI 50 simulator: {ema.resolve()}")
    if args.ema:
        path = ema
    if not args.no_open:
        webbrowser.open(path.resolve().as_uri())


def cmd_scan(args) -> None:
    """Intraday 'stocks in play' scanner with an opening-range plan. Paper only.
    ``aitrader scan dashboard``: the daily signal board (stocks passing the simulator's conditions) in the browser."""
    if args.view in ("dashboard", "golden", "gfs", "gfs15", "rsimtf", "emarsi", "emascan", "analyze", "rsidiv"):
        from .scanner_server import serve
        page = {"golden": "/golden", "gfs": "/gfs", "gfs15": "/gfs15", "rsimtf": "/rsimtf", "emarsi": "/emarsi", "emascan": "/emascan", "analyze": "/analyze", "rsidiv": "/rsidiv"}.get(args.view, "/signals")
        return serve(args.port, not args.no_open, page=page, refresh_daily=args.refresh)
    import time as _t
    from .scanner import (ScanConfig, fetch_daily as sdaily, format_scan, load_intraday, refresh_intraday,
                          save_scan, scan, universe)
    cfg = ScanConfig(universe=args.universe, min_price=args.min_price, min_rvol=args.min_rvol, min_gap=args.min_gap,
                     atr_min=args.atr_min, atr_max=args.atr_max, or_minutes=args.or_minutes, top=args.top,
                     capital=args.capital, risk_pct=args.risk, max_leverage=args.leverage,
                     ema_tf=args.ema_tf, ema_filter=args.ema_filter, ema_fresh=args.ema_fresh, source=args.source,
                     sides=args.sides, states=args.states)
    at = datetime.strptime(args.at, "%Y-%m-%d %H:%M").replace(tzinfo=IST) if args.at else None
    syms = universe(cfg.universe)
    log.info("Downloading 5-minute and daily candles for %d stocks…", len(syms))
    daily = sdaily(syms)
    intra = load_intraday(syms, cfg.lookback, cfg.source)
    while True:
        passed, all_rows, info = scan(cfg, at, (intra, daily))
        print(format_scan(passed, info, cfg))
        path = save_scan(passed, all_rows, info)
        print(f"Saved {path}")
        now = datetime.now(IST)
        if not args.watch or at or now.time() >= datetime.strptime("15:15", "%H:%M").time():
            break
        _t.sleep(args.watch)
        intra = refresh_intraday(intra, syms, cfg.source)


def cmd_scan_ui(args) -> None:
    from .scanner_server import serve
    serve(args.port, not args.no_open)


def cmd_report(args) -> None:
    cfg = load_config(args.config)
    journal = Journal(args.run_dir, echo=False)
    if not journal.trades_path.exists():
        sys.exit(f"No trades.csv in {args.run_dir}")
    _print_folder_report(journal, cfg, f"Report — {args.run_dir}")
    print("  (drawdown here is measured on closed trades only)\n")


def cmd_ui(args) -> None:
    import webbrowser
    from .dashboard import build_dashboard

    path, n = build_dashboard(args.runs, args.out, load_config(args.config))
    print(f"Dashboard with {n} run(s): {path.resolve()}")
    if not args.no_open:
        webbrowser.open(path.resolve().as_uri())


def cmd_live_ui(args) -> None:
    from .live_server import serve
    serve(args.runs, args.run, args.port, not args.no_open)


def cmd_groww_check(args) -> None:
    """Log in to Groww and check what data we can get — especially past (expired) option premiums."""
    from datetime import date, timedelta
    from .data.groww import INDEX_SYMBOL, candles, connect

    def sym(c):
        return c if isinstance(c, str) else (c.get("groww_symbol") or c.get("trading_symbol") or str(c))

    g = connect()
    print("✓ Logged in to Groww")
    try:
        g.get_ltp(("NSE_NIFTY",), g.SEGMENT_CASH)
    except Exception as exc:
        if "forbidden" in str(exc).lower():
            print("✗ Market data is not enabled for this key (live prices, option chain, historical candles).\n"
                  "  Your login works, but data needs an active Trading API subscription on Groww Cloud.\n"
                  "  Until then AITrader keeps using Yahoo for NIFTY candles and modelled option premiums.")
            return
        raise
    now = datetime.now(IST)
    idx = candles(g, INDEX_SYMBOL, f"{now - timedelta(days=6):%Y-%m-%d} 09:15:00", f"{now:%Y-%m-%d %H:%M:%S}")
    if idx.empty:
        print("✗ No NIFTY index candles returned")
    else:
        print(f"✓ NIFTY index 5-min: {len(idx)} candles, last {idx.index[-1]:%Y-%m-%d %H:%M} close {idx['close'].iloc[-1]:,.2f}"
              f" (volume {'all zero' if (idx['volume'] == 0).all() else 'present'})")

    year = date.today().year - 1
    exps = g.get_expiries(g.EXCHANGE_NSE, "NIFTY", year=year, month=9).get("expiries", [])
    print(f"✓ NIFTY expiries in Sep {year}: {', '.join(map(str, exps)) or 'none'}")
    if not exps:
        return
    exp = str(exps[0])[:10]
    contracts = [sym(c) for c in g.get_contracts(g.EXCHANGE_NSE, "NIFTY", exp).get("contracts", [])]
    print(f"✓ {len(contracts)} contracts for expiry {exp}" + (f", e.g. {contracts[0]}" if contracts else ""))
    d = date.fromisoformat(exp)
    window = (f"{d - timedelta(days=4)} 09:15:00", f"{d} 15:30:00")
    spot_df = candles(g, INDEX_SYMBOL, *window)
    calls = [c for c in contracts if c.endswith("CE")]
    if spot_df.empty or not calls:
        print("✗ Could not pick an option contract to test")
        return
    spot = spot_df["close"].iloc[-1]
    pick = min(calls, key=lambda c: abs(float(c.split("-")[-2]) - spot))
    opt = candles(g, pick, *window)
    if opt.empty:
        print(f"✗ {pick}: NO candles — expired option premiums are NOT available; backtests stay modelled")
    else:
        print(f"✓ {pick} (expired): {len(opt)} five-minute candles, premium "
              f"{opt['close'].iloc[0]:.2f} → {opt['close'].iloc[-1]:.2f}, volume {int(opt['volume'].sum()):,}")
        print("  → Real historical option premiums ARE available. Backtests can use actual CE/PE prices.")
    futs = [c for c in contracts if c.endswith("FUT")]
    if futs:
        f = candles(g, futs[0], *window)
        print(f"✓ {futs[0]}: {len(f)} candles, volume {int(f['volume'].sum()):,} (usable for a real VWAP)")


def cmd_fetch(args) -> None:
    cfg = load_config(args.config)
    df = fetch_yahoo(cfg.data.yahoo_symbol, args.days, cfg.data.interval_minutes)
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(args.out)
    print(f"Saved {len(df)} bars ({df.index[0]} → {df.index[-1]}) to {args.out}")
    if (df["volume"] == 0).all():
        print("Note: index volume is 0 on Yahoo, so VWAP falls back to a time-weighted average.")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="aitrader", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--config", help="TOML config file (default: built-in settings)")
    sub = p.add_subparsers(dest="cmd", required=True)

    def data_args(sp, default_days: int):
        sp.add_argument("--source", choices=["synthetic", "yahoo", "csv", "groww"], default="synthetic",
                        help="groww = real NIFTY history + REAL option premiums (needs .env keys)")
        sp.add_argument("--interval", type=int, choices=[5, 15, 30], help="candle size in minutes (default 5)")
        sp.add_argument("--start", help="first day YYYY-MM-DD (groww default 2023-01-01)")
        sp.add_argument("--end", help="last day YYYY-MM-DD")
        sp.add_argument("--tag", help="label added to the run folder name, e.g. v2")
        sp.add_argument("--days", type=int, default=default_days)
        sp.add_argument("--seed", type=int, default=42, help="synthetic data seed")
        sp.add_argument("--file", help="CSV file for --source csv")
        sp.add_argument("--out", default="runs", help="folder for run outputs")
        sp.add_argument("-v", "--verbose", action="store_true", help="print every trade event")

    b = sub.add_parser("backtest", help="fast run over historical/synthetic candles")
    data_args(b, 60)
    b.set_defaults(func=cmd_backtest)

    s = sub.add_parser("simulate", help="replay candles bar by bar, printing like a live session")
    data_args(s, 3)
    s.add_argument("--speed", type=float, default=0.15, help="seconds to wait between bars (0 = no wait)")
    s.add_argument("-q", "--quiet", action="store_true", help="only print trade events")
    s.set_defaults(func=cmd_simulate)

    pp = sub.add_parser("paper", help="live NIFTY data, virtual orders")
    pp.add_argument("--out", default="runs/paper", help="persistent folder for paper trades/state")
    pp.set_defaults(func=cmd_paper)

    f = sub.add_parser("fetch", help="download Yahoo candles to CSV")
    f.add_argument("--days", type=int, default=59)
    f.add_argument("--out", default="data/nifty_5m.csv")
    f.set_defaults(func=cmd_fetch)

    u = sub.add_parser("ui", help="build the HTML results dashboard and open it in the browser")
    u.add_argument("--runs", default="runs", help="folder containing run folders")
    u.add_argument("--out", help="output HTML (default: <runs>/dashboard.html)")
    u.add_argument("--no-open", action="store_true", help="build only, don't open the browser")
    u.set_defaults(func=cmd_ui)

    lv = sub.add_parser("live-ui", help="live board for a running paper/simulate session (http://127.0.0.1:8765)")
    lv.add_argument("--runs", default="runs", help="folder to watch (newest live session is shown)")
    lv.add_argument("--run", help="watch one specific run folder, e.g. runs/paper")
    lv.add_argument("--port", type=int, default=8765)
    lv.add_argument("--no-open", action="store_true", help="don't open the browser")
    lv.set_defaults(func=cmd_live_ui)

    gc = sub.add_parser("groww-check", help="test your Groww API key and what data it gives")
    gc.set_defaults(func=cmd_groww_check)

    def swing_args(sp):
        sp.add_argument("--pivot", type=int, choices=[3, 5, 7], default=5, help="days each side of a swing low/high")
        sp.add_argument("--side", choices=["ce", "pe", "both"], default="ce", help="CE = long setups (default)")
        sp.add_argument("--neckline", action="store_true", help="also require a close above the neckline")
        sp.add_argument("--hold", type=int, default=20, help="max days in a trade")
        sp.add_argument("--offline", action="store_true", help="use cached daily data, don't download")

    sb = sub.add_parser("swing-backtest", help="daily double-bottom + RSI divergence + volume strategy")
    swing_args(sb)
    sb.add_argument("--start", help="first day YYYY-MM-DD (daily volume exists from 2013)")
    sb.add_argument("--out", default="runs")
    sb.set_defaults(func=cmd_swing_backtest)

    ss = sub.add_parser("swing-scan", help="after the close: today's swing checklist and virtual position")
    swing_args(ss)
    ss.set_defaults(func=cmd_swing_scan)

    su = sub.add_parser("swing-ui", help="step-by-step simulator of the swing strategy, with pattern lines")
    su.add_argument("--hold", type=int, default=20, help="max days in a trade")
    su.add_argument("--offline", action="store_true", help="use cached daily data, don't download")
    su.add_argument("--out", default="runs/swing_sim.html")
    su.add_argument("--no-open", action="store_true", help="build only, don't open the browser")
    su.add_argument("--ema", action="store_true", help="open the EMA 9/21 + RSI 50 page (runs/ema_sim.html)")
    su.set_defaults(func=cmd_swing_ui)

    sc = sub.add_parser("scan", help="intraday stocks-in-play scanner; 'scan dashboard' = daily signal board (paper only)")
    sc.add_argument("view", nargs="?", choices=["dashboard", "golden", "gfs", "gfs15", "rsimtf", "emarsi", "emascan", "analyze", "rsidiv"],
                    help="dashboard = NIFTY 500 stocks passing the swing / EMA conditions; golden = golden cross board (SMA 50/200)")
    sc.add_argument("--port", type=int, default=8766, help="dashboard: web server port")
    sc.add_argument("--no-open", action="store_true", help="dashboard: don't open the browser")
    sc.add_argument("--refresh", action="store_true", help="dashboard: download fresh daily candles first (~2 min)")
    sc.add_argument("--universe", default="fno", help="fno | nifty100 | nifty200 | nifty500 | CSV with a Symbol column")
    sc.add_argument("--min-rvol", type=float, default=2.0, help="relative volume vs the same time of day (default 2)")
    sc.add_argument("--min-gap", type=float, default=0.0, help="minimum |gap|%% (default 0 = off)")
    sc.add_argument("--atr-min", type=float, default=1.5)
    sc.add_argument("--atr-max", type=float, default=4.0)
    sc.add_argument("--min-price", type=float, default=100.0)
    sc.add_argument("--or-minutes", type=int, default=15, choices=[5, 15, 30], help="opening range length")
    sc.add_argument("--top", type=int, default=0, help="show only the top N by RVOL (default 0 = every stock that passes)")
    sc.add_argument("--capital", type=float, default=200000.0)
    sc.add_argument("--risk", type=float, default=1.0, help="%% of capital lost if the stop is hit")
    sc.add_argument("--leverage", type=float, default=1.0, help="cap position value at capital × this")
    sc.add_argument("--at", help='replay a past moment, e.g. "2026-11-20 09:45" (within ~60 days)')
    sc.add_argument("--watch", type=int, default=0, help="rescan every N seconds until 15:15")
    sc.add_argument("--ema-tf", default="15m", choices=["5m", "15m", "1d"], help="candles for the EMA 9/21 + RSI 50 check")
    sc.add_argument("--ema-filter", default="off", choices=["off", "match", "bull", "bear"],
                    help="off = show only; match = EMA trend must agree with the trade side; bull / bear = only that state")
    sc.add_argument("--ema-fresh", type=int, default=0, help="EMA cross within this many candles (0 = any)")
    sc.add_argument("--sides", default="mixed", choices=["mixed", "split", "long", "short"],
                    help="split = top N longs and top N shorts separately (with --top N); long / short = one side only")
    sc.add_argument("--states", default="", help="keep only these plan states, e.g. active,wait "
                    "(active = in progress, wait, forming, late = done / too late, stopped, skip)")
    sc.add_argument("--source", default="auto", choices=["auto", "groww", "yahoo"],
                    help="5-min candles from Groww (needs .env login) or Yahoo; auto = Groww when set up")
    sc.set_defaults(func=cmd_scan)

    su2 = sub.add_parser("scan-ui", help="web app for the intraday scanner with every setting (http://127.0.0.1:8766)")
    su2.add_argument("--port", type=int, default=8766)
    su2.add_argument("--no-open", action="store_true", help="don't open the browser")
    su2.set_defaults(func=cmd_scan_ui)

    cl = sub.add_parser("cloud", help="run a scheduled job once and save its answers to Supabase (Flowy cloud mode)")
    cl.add_argument("job", choices=["live", "daily", "results", "seed"],
                    help="results = publish this computer's backtest results; seed = upload its paper journals once")
    cl.add_argument("--dry", action="store_true", help="compute but don't save (no Supabase keys needed)")
    cl.set_defaults(func=cmd_cloud)

    r = sub.add_parser("report", help="metrics for a run folder")
    r.add_argument("run_dir")
    r.set_defaults(func=cmd_report)
    return p


def cmd_cloud(args) -> None:
    from .cloud import run, seed
    if args.job == "seed":
        return seed()
    failed = run(args.job, dry=args.dry)
    if failed:
        raise SystemExit(f"{failed} answer(s) not saved")


def main(argv: list[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("yfinance").setLevel(logging.CRITICAL)
    args = build_parser().parse_args(argv)
    args.func(args)


if __name__ == "__main__":
    main()
