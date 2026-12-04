# AITrader

A NIFTY 5-minute options-buying strategy with three modes that all run on **one engine**:

| Mode | Data | Orders | Status |
|---|---|---|---|
| `backtest` | synthetic / Yahoo history / CSV | virtual | ✅ |
| `simulate` | same, replayed bar by bar like a live session | virtual | ✅ |
| `paper` | **live** NIFTY 5m candles (Yahoo) | virtual | ✅ |
| live | broker feed | real | 🔜 implement `broker/live.py` |

**Plans:** [STRATEGIES.md](STRATEGIES.md) / STRATEGIES.pdf (every strategy, its rules and formulas, and what ₹2L became) · [ROADMAP.md](ROADMAP.md) (what's next, strategy scorecard, gates before any live trading) · [SYLLABUS.md](SYLLABUS.md) (14-module learning path through this code).

## Quick start

```bash
uv sync --extra dev                                   # install
uv run pytest                                         # 19 tests

uv run aitrader fetch --days 59                       # save real NIFTY 5m history → data/nifty_5m.csv
uv run aitrader backtest --source csv --file data/nifty_5m.csv
uv run aitrader simulate --source csv --file data/nifty_5m.csv --days 3 --speed 0.1
uv run aitrader backtest --source synthetic --days 60 --seed 7   # offline, no internet

# Real data from Groww (needs the paid Trading API; keys in .env, see .env.example)
uv run aitrader groww-check                           # test the key + data access
uv run aitrader backtest --source groww --interval 15 --start 2023-01-01   # REAL option premiums
uv run aitrader --config config.v2.toml backtest --source groww --interval 30 --tag v2

uv run aitrader paper                                 # live paper trading (Ctrl+C to stop; resumes on restart)
uv run aitrader report runs/paper                     # P&L, drawdown, win rate for all paper trades
uv run aitrader ui                                    # results dashboard in your browser (all runs)

uv run aitrader --config config.toml backtest ...     # your own settings
```

## The strategy (defaults; all of them are in `config.toml`)

On every **closed** 5-minute bar, the engine computes EMA 5, EMA 15, RSI 14 (Wilder), session VWAP and ADX 14 (+DI/−DI).

| | BUY CE | BUY PE |
|---|---|---|
| Trend | EMA5 > EMA15 | EMA5 < EMA15 |
| Price vs VWAP | close > VWAP | close < VWAP |
| Momentum | 55 ≤ RSI ≤ 75 | 25 ≤ RSI ≤ 45 |
| Strength | ADX ≥ 20 and +DI > −DI | ADX ≥ 20 and −DI > +DI |

* A signal fires only on the bar where all four conditions **become** true, so the engine doesn't re-enter again and again in the same move.
* **Contract:** ATM strike (rounded to 50) on the nearest weekly expiry (Tuesday), rolling to next week's contract on expiry day. `strike_offset` picks an OTM or ITM strike instead. The output uses NSE symbols, e.g. `NIFTY26D0126000CE`.
* **Exits:** premium −20% stop-loss, +40% target, stop moved to breakeven at +20%, EMA cross-back, or square-off at 15:15. If a bar touches both the stop and the target, the stop is assumed (conservative).
* **Risk:** 1 lot, entries only 09:30–14:45, at most 4 trades a day, no new entries after a ₹6,000 daily loss.
* **Costs:** 0.5% slippage on every fill, plus brokerage, STT, exchange charges, stamp duty, SEBI fees and GST.

## Outputs

Each run writes a folder under `runs/` with `trades.csv` (every virtual entry and exit), `equity.csv`, `events.log` and `summary.json` (metrics plus the exact config used). Reported metrics: net/gross P&L, charges, win rate, average win/loss, profit factor, expectancy, max drawdown (₹ and %), losing streak, CE vs PE split and exit-reason counts.

## Dashboard

`uv run aitrader ui` builds `runs/dashboard.html` from every run folder and opens it. It is a single offline file with no server. It shows:

- key numbers: net P&L, win rate, profit factor, drawdown
- equity and drawdown curves
- exit reasons and a CE vs PE comparison
- daily P&L (click a day to open its chart)
- an intraday chart of NIFTY candles with EMA 5/15, VWAP, RSI and ADX, plus every entry and exit marked
- a sortable table of trades

Re-run `ui` after new backtests, or during paper trading, to refresh it.

## Layout

```
aitrader/
  config.py        all settings (dataclasses, TOML overrides)
  indicators.py    streaming indicators (used for trading) + pandas versions (research); tests show they match
  strategy.py      CE/PE entry rules, EMA-reversal exit
  options.py       strike/expiry selection, NSE symbols, Black-Scholes premium model
  engine.py        bar → indicators → signal → virtual orders → SL/target/EOD → equity curve
  broker/          Broker interface · PaperBroker (virtual fills + charges) · LiveBroker (stub)
  feeds.py         ReplayFeed (backtest/simulate) · YahooLiveFeed (paper)
  data/            Yahoo, CSV, synthetic candle sources
  metrics.py       P&L, drawdown, win rate …
  journal.py       run files + paper state (positions survive restarts)
  dashboard.py     builds the HTML results dashboard (dashboard_template.html)
  cli.py           commands
```

## Live board

```bash
uv run aitrader paper            # terminal 1: paper trading (09:15–15:30 IST)
uv run aitrader live-ui          # terminal 2: opens http://127.0.0.1:8765
```

The board refreshes every 2 seconds. It shows:
- today's P&L, realized and open
- NIFTY and its change since the open
- the open virtual position: live premium, stop-loss and target, and how far it is from each
- a **signal checklist**: each CE/PE condition, met or not, with its live value
- today's candles with EMA/VWAP/RSI/ADX and trade markers
- the intraday P&L curve, an activity log, and today's trades

To try it when the market is closed, replay a day: `uv run aitrader simulate --source csv --file data/nifty_5m.csv --start 2026-11-20 --speed 1`.

The trader writes `live.json` into its run folder and the board only reads it, so you can open, close or restart the board at any time without touching trading. The server listens on 127.0.0.1 only, so other machines can't reach it.

## Real option prices (Groww)

With `--source groww`, NIFTY candles and **every traded option's premium come from real Groww history** (2020 onward). The bot uses:
- the real expiry calendar, which handles the 2025 move from Thursday to Tuesday expiries and holiday shifts
- the real 5-minute candles of the exact strike and expiry chosen, cached under `data/groww/` so later runs are fast

`--interval 15` and `--interval 30` build 15- and 30-minute candles from the 5-minute ones, aligned to the 09:15 open. Fills are still paper only, with slippage and charges added. The Groww connection only reads data and never places an order. One limitation: quantity stays fixed at 65 per lot across all years for comparability, although NSE's lot size changed over the period.

## Important limitations: read before trusting any number

1. **Option premiums are modelled, not real, for Yahoo, CSV and synthetic runs** (use `--source groww` for real ones). Free sources have no historical NIFTY option prices, so premiums come from Black-Scholes using spot, time to expiry and a fixed 13% IV (`use_india_vix = true` uses live VIX in paper mode). Real premiums have IV smile, IV crush/spikes and wider spreads, so real results will differ. Paper mode on real broker quotes is the next step for realistic numbers.
2. **VWAP has no real volume.** Yahoo's `^NSEI` index has zero volume, so VWAP falls back to a session time-weighted average of the typical price. For a true VWAP, use NIFTY futures volume from your broker.
3. **Synthetic data is only for testing the plumbing.** It has trends built in, so profits on it mean nothing.
4. **Yahoo limits:** 5-minute history only covers about the last 60 days, live quotes may lag slightly, and exchange holidays are not modelled for expiry dates.
5. **Check the lot size (65) and expiry weekday** in `config.toml` against current NSE circulars.

## Going live later

Implement `LiveBroker` in `aitrader/broker/live.py` (`quote` → option LTP, `buy`/`sell` → place the order and return the actual fill) with Kite Connect, Upstox, SmartAPI or Dhan, and add a broker-data feed next to `YahooLiveFeed`. The engine, strategy, risk rules and journaling don't change. The same structure can later be ported to Java as one class per module.

## Daily swing strategy (double bottom + RSI divergence)

A second, separate strategy on **daily** NIFTY candles (`aitrader/swing.py`):

1. **Setup:** two swing lows (pivot = 3, 5 or 7 days each side) within 3% of each other, 5–60 days apart,
   with RSI at the second low ≥ 2 points higher than at the first (bullish divergence), and RSI ≤ 45 at the first low.
2. **Trigger** (within 20 days, before price closes below the second low): RSI(14) > 60 **and**
   volume above the previous 30-day average.
3. **Trade:** enter at the next day's open; stop 0.5% below the second low; target 2R; exit after 20 days.
   `--side pe` runs the mirror (double top, bearish divergence, RSI < 40).

```bash
uv run aitrader swing-backtest --pivot 5          # 2013 → today (index daily volume starts Jan 2013)
uv run aitrader swing-scan                        # run after 15:30: today's checklist + virtual position
uv run aitrader swing-ui                          # replay simulator: swing lows, double-bottom + divergence lines, entry/stop/target
```

Option P&L is a **Black-Scholes estimate** (ATM CE, 45 days to expiry, India VIX as IV),
not real premiums. Expect about one signal a year, so the sample is small. Paper only.

The simulator also has a **Strategy** switch for **EMA 9/21 + RSI 50** (`aitrader/ema_cross.py`): buy when EMA 9 >
EMA 21 and RSI > 50 (fresh signal, next open), exit on the opposite EMA cross (optionally also on RSI 50), long
only or long + short. It draws both EMAs, the crosses, entries/exits, the RSI 50 zone, and ₹30,000 in the strategy
vs just holding NIFTY. Open it directly with `runs/swing_sim.html?strategy=ema`. Backtest 2008–2026 (long only):
5.8%/yr vs 8.0% holding NIFTY, worst fall −26% vs −60%. Intraday (5/15/30-min, NIFTY or stocks) it loses after costs.

## Intraday scanner: stocks in play + opening-range plan

`aitrader/scanner.py` finds the few liquid stocks that are unusually active today and prints an
opening-range-breakout (ORB) plan for each. It is paper only and never places orders.

| Filter (default) | Meaning |
|---|---|
| Universe `fno` | NSE F&O stocks (list downloaded from NSE daily, with lot sizes) |
| RVOL ≥ 2 | Volume so far today vs the average up to the **same clock time** over the last 20 sessions |
| ATR 1.5–4% | Moves enough to beat costs, but isn't wild |
| Price ≥ ₹100 | No penny-stock behaviour |
| Not in F&O ban | NSE ban list, downloaded daily |
| `--min-gap` (off) | Optionally require a gap of at least N% |

The plan for each stock:
- Enter just beyond the first 15 minutes' range.
- Stop at the other side of the range, never further than 0.5 × ATR.
- Target 2R.
- Exit everything by 15:15.
- Size the trade so a stop-out loses 1% of capital.
- If the stock has already reached the target, or moved more than 1R past the entry, the plan says **don't chase**.

```bash
uv run aitrader scan                         # scan now (run from 09:30, after the 15-min range forms)
uv run aitrader scan --watch 60              # rescan every minute until 15:15 (only today's candles re-download)
uv run aitrader scan --min-gap 1 --top 3     # only gappers, top 3
uv run aitrader scan --at "2026-11-20 09:45" # replay a past moment (Yahoo keeps ~60 days of 5-min data)
uv run aitrader scan --universe nifty200 --capital 500000 --risk 0.5
```

**Web app:** `uv run aitrader scan-ui` opens http://127.0.0.1:8766 with every setting in a side panel, remembered between visits:
universe, filters, opening range, stop cap, target, top N, capital, risk %, leverage, replay time and auto-refresh.
Each pick gets a card with today's candles, the opening-range band and the entry/stop/target lines, and a sortable
table lists every stock with the reason it was filtered out.

Each scan is saved to `runs/scans/scan-YYYYMMDD-HHMM.csv`, with every stock's numbers in `…-all.csv`.
Data comes from Yahoo 5-minute candles, which can lag by a few minutes; Yahoo's 09:15 candle often shows
0 volume, consistently, so RVOL is unaffected. **The ORB rules themselves are not yet backtested on Indian stocks.**

**EMA 9/21 + RSI 50 in the scanner.** Every stock gets a state on 5-min, 15-min or daily candles (finished candles
only): *bullish* = EMA 9 > EMA 21 and RSI > 50, *bearish* = the opposite, otherwise *mixed*, plus how many candles ago
the EMAs last crossed. Use it as a filter in the UI (section "EMA 9/21 + RSI 50") or the CLI:
`--ema-filter off|match|bull|bear` (`match` = a LONG plan needs bullish, a SHORT plan bearish), `--ema-tf 5m|15m|1d`,
`--ema-fresh N` (cross within N candles). Cards draw the EMA lines on the chart. Backtested alone, this rule loses
intraday after costs: treat it as a confirmation, not an edge.

### Daily signal board (`aitrader scan dashboard`)

`uv run aitrader scan dashboard` starts the local web app (http://127.0.0.1:8766/signals) and lists every NIFTY 500 stock
that passes the simulator's conditions at the latest daily close:

- **Double bottom + RSI 60** (swing size 3 / 5 / 7): *signal today* (buy at the next open), *setup armed* (days left,
  what is still missing, where it is cancelled), *in a trade* (day N of 20, stop, 2R target).
- **EMA 9/21 + RSI 50** (long only): *buy signal today*, *exit signal today*, *in a trade*, or just trend up / down.
- Each row also shows the stock's own history for both rules (trades, win rate, average after 0.25% costs; the EMA
  rule's yearly growth vs holding), and **Swing ▸ / EMA ▸** links that open that stock in the step-by-step simulator
  (built the first time you open it, about 3 s, then cached in `runs/sim/`).
- **Act at the next open** cards (like the intraday scanner's) give each new signal a plan: entry ≈ today's close,
  stop (just under the second low), target (2R), quantity and ₹ risk, sized from the **Capital** and **Risk per trade**
  boxes (a stop-out loses that % of capital; position never above the capital). EMA signals have no stop or target
  (the rule exits on the EMA cross), so their quantity is capital ÷ price; exit signals show the open P&L. The table has
  the same Entry / Stop / Target / Qty / Risk columns for every row (*Plan for* switches between the two rules).
- Click a count tile or use the filter to show one condition; *Setup + EMA trend up* shows stocks where both agree.
- **Update prices** (or `--refresh`) re-downloads the daily candles from Yahoo (~2 min) and rescans (~1 min). The scan
  is cached in `runs/signals.json` until a stock file changes.

Backtests found no proven edge for either rule on stocks (the EMA rule's apparent gain comes from today's index
members, so it is affected by survivorship bias). Use the board as a watchlist for paper trading only.

### Golden cross board (`aitrader scan golden`)

`uv run aitrader scan golden` opens http://127.0.0.1:8766/golden (same server and scan as the signal board).
Rule: buy at the next open after the 50-day SMA closes above the 200-day SMA (golden cross); sell at the next open
after it closes back below (death cross). Long only, no stop or target (`ema_cross.GOLDEN`).

- **Act at the next open** cards for today's golden crosses (BUY: entry ≈ close, quantity, SMA 200 level) and death
  crosses (SELL: bought at, now, P&L). Sizing uses Capital; an optional *protective stop %* (not part of the tested
  rule) sizes by Risk per trade instead.
- Tiles / filter: golden or death cross today, golden cross in the last 20 days, in a trade, approaching a golden or
  death cross (SMA 50 within 2% of SMA 200 and closing in over 10 days), waiting in cash.
- Each row: SMA 50 vs 200 gap, price vs SMA 200, entry / stop / qty, and the stock's own history (trades, win rate,
  yearly growth and worst fall vs holding). **Golden ▸** opens the simulator in golden cross mode (also on the NIFTY
  simulator: strategy "Golden cross").

Backtest (0.25% costs): NIFTY 2008–2026 made 4.6%/yr vs 7.8% holding (worst fall −43% vs −60%); on 432 NIFTY 500
stocks the rule beat holding in only 97 (median 10.1%/yr vs 17.1%). It cuts the worst falls but gives up much of the
trend: a risk filter at best, not an edge. Paper only.

### RSI + smoothed MA (`aitrader/rsi_ma.py`)

RSI 14 with a smoothed moving average on it (14-period Wilder / RMA, the "smoothing line"). Long only, daily:
**buy** at the next open on the first close where RSI is above its MA *and* above 40; **sell** at the next open when
RSI closes below its MA *and* below 60. A second reading of the rule (`mode="levels"`) buys when RSI crosses up through
40 and sells when it crosses down through 60.

- **Simulator:** strategy "RSI + smoothed MA" draws the MA and the 40 / 60 levels on the RSI panel, with buy / sell
  markers, the checklist and a ₹30k strategy-vs-hold line (switch between the two readings).
- **Signal board:** RSI + MA tiles (buy today, sell today, in a trade, RSI buy + EMA trend up), a column, filter
  options, *Plan for: RSI + MA*, **RSI ▸** replay links, and plan cards. "Act at the next open" has a *Plans for*
  selector and shows 24 cards at a time, because this rule fires on dozens of stocks a day.

Backtest (0.25% costs): NIFTY 2008–2026 4.7%/yr vs 7.8% holding (since 2021 1.8% vs 10.7%), 30% winners, trades
last about 9 days; NIFTY 500 stocks about 112k trades, +0.02% per trade vs a random hold of the same length
(95% CI −0.03 to +0.07): no edge. The 40/60 level-cross reading is worse (−1.7% per trade vs holding). Paper only.

**Updating the scanner's stock list.** The scanner's **Update stock list** button (or `{"refresh_list": true}` in
`POST /api/scan`) re-downloads the NSE F&O list with lot sizes (or the NIFTY 100/200/500 list) and the F&O ban list
right away, loads candles only for stocks that were added, drops removed ones and rescans. The note under the button
lists what changed. Without it, the lists refresh on their own (F&O list daily, ban list every 6 hours, index lists
weekly), but a running server only re-reads the list when you press the button or restart it.

**Price check.** After each daily download (*Update prices* / `--refresh`), every stock's last daily close is compared
with Yahoo's 5-minute close for the same day. When they differ by more than 10% (Yahoo sometimes mis-adjusts a daily
series: TECHM was ×0.5 for its whole history in Nov 2026), the file is rescaled to the traded price, listed in
`data/daily/stocks/_fixes.json`, and marked "Yahoo daily prices fixed" on the boards. Smaller gaps are normal dividend
adjustments and are left alone.

**Stop and target for EMA / RSI plans.** The EMA 9/21 and RSI + MA rules exit only on their own sell signal. The
signal board can add protection to their plans: stop = entry − N × ATR(14) (default 3), target = entry + R × risk
(default 2R), quantity sized by *Risk per trade*. Tick **Rule exit only** to see the plans as tested (full capital, no
stop or target). Backtest on NIFTY 500 stocks since 2008: adding a stop + target lowered the average trade in every
combination tried (EMA +3.78% → +0.5% to +1.5%; RSI + MA +0.69% → +0.28% to +0.53%), because it cuts the few big
winners these trend rules rely on.

**Scanner data source.** *Data* in the scanner sidebar (or `--source`): **Groww** reads 5-minute cash-market candles
from your Groww account (needs `GROWW_API_KEY` + `GROWW_TOTP_SECRET` in `.env`; about 2 calls a second, so ~220 stocks
take 1.5–2 minutes per refresh, and the server refreshes Groww data at most every 90 s); **Yahoo** is faster but can
lag; **Auto** (default) uses Groww when the login is set up. If Groww fails, the scan falls back to Yahoo and says so.
Intraday history before a split / bonus is put on the daily (adjusted) basis, so a stock like TECHM on its ex-date
(30 Nov 2026, ×0.5) doesn't show a fake −50% gap.

**Top longs and shorts separately.** *Sides*: **Mixed** (one list by RVOL), **Separately** (the top N longs and the
top N shorts in two sections, ranked L1… and S1…, with *Show: Top N* applied to each side), **Longs only**,
**Shorts only** (`--sides mixed|split|long|short`). A stock's side is the side of its opening range that broke first,
else its gap direction. Settings can also come from the URL, e.g. http://127.0.0.1:8766/?sides=split&top=5

**Status filters.** Chips above the scanner cards: **All · In progress · Waiting · Range forming · Done / too late ·
Stopped out · Skip**, each with today's count. Turn on one or several (e.g. In progress + Waiting) to see only those
plans; the filter runs on the server **before** *Top N*, so "Top 5 longs" means the top 5 among the chosen statuses.
Clicking a chip re-filters the candles already loaded (no new Groww download). URL / CLI: `?states=active,wait`,
`--states active,wait` (codes: active, wait, forming, late, stopped, skip).

### GFS board (`aitrader scan gfs`, `aitrader/gfs.py`)

GFS = grandfather (monthly RSI 14 > 60), father (weekly RSI 14 > 60), son (daily RSI 14 between 35 and 45). Long only:
**buy** at the next open on the first close where all three are true; **sell** at the next open when daily RSI
closes above 60. The monthly / weekly RSI on a day use that month / week so far with the day's close (no look-ahead;
at period ends they equal a plain RSI of month-end / week-end closes). Other exits for research: `GfsConfig(exit=
"d70" | "w60" | "h20")` and `stop_atr`.

`uv run aitrader scan gfs` opens http://127.0.0.1:8766/gfs: today's buy and sell plan cards (the three RSIs, entry,
stop / target from N × ATR and R or "Rule exit only", quantity), tiles and filters (buy today, in the buy zone,
watch = trend strong and daily RSI < 55, in a trade, sell today, monthly + weekly > 60), a table with all three RSIs
and each stock's own GFS history.

Backtest (0.25% costs): NIFTY since 2008 14 trades, 93% winners, +2.5% a trade. NIFTY 500 stocks 3,097 trades, 77%
winners, +3.9% a trade, but only +0.13% better than holding the same stock for the same number of days (95% CI −0.36 to
+0.61): no proven edge. Exits: weekly RSI < 60 +0.93% (CI +0.24 to +1.61), hold 20 days +0.48%, daily RSI > 70 −3.4%,
RSI > 60 with a 2×ATR stop −0.37% (best of five, survivorship bias: not proven). Paper only.

**GFS long + short with stop-loss and target (30 Nov 2026).** The GFS board now has both sides:
- **Long:** monthly and weekly RSI > 60, daily RSI 35–45. **Short** (F&O stocks only, via futures): monthly and
  weekly RSI < 40, daily RSI 55–65; covers when daily RSI < 40.
- **Stop-loss (swing):** just beyond the 10-day low (long) / high (short), kept 0.5–3 × ATR from the entry;
  **target** 2R. Exit method for longs: *Swing stop-loss + 2R target* or *RSI exit only*; shorts always use the stop.
- Cards say exactly what to do: BUY n shares / SELL SHORT n lots at the next open with stop and target, EXIT (sell
  if held) / COVER (buy back if short), or "stop-loss / target hit today". Shorts are sized in whole lots with the
  contract value and a rough 20% margin; with a small account most futures shorts come out as "skip".
- Engine: `GfsConfig(side="short", stop="swing", target_r=2.0)`.

Backtest since 2008: long RSI-exit +3.9% a trade (+0.12% vs a random hold); long swing stop + 2R −0.03% (stop hit in
62% of trades); short swing stop + 2R on 209 F&O stocks −0.95% a trade; short without a stop −22% a trade. No variant
has a proven edge; never short without a stop. Paper only.

### Analyze a stock (`aitrader scan analyze`, http://127.0.0.1:8766/analyze)

Type an NSE symbol (any stock, not only the NIFTY 500; others are fetched from Yahoo on demand) and press
**Analyze**. Optionally tick **I hold this stock** and enter long / short, average price and quantity.

- **Verdict:** one clear action with the reasons. Without a position: BUY / SHORT (GFS signal, with stop-loss and
  target), BUY (late), WATCH, WAIT, AVOID or NO TRADE, plus the intraday ORB option when the stock is in play.
  With a position: HOLD, HOLD / ADD (pullback in the trend), BOOK PARTIAL PROFIT (daily RSI stretched), HOLD WITH
  TIGHT STOP (no clear trend) or EXIT (trend against you), with P&L, a stop-loss (the GFS swing stop beyond the 10-day
  low / high; raised to break-even once you are more than 2 ATR in profit) and a target.
- **GFS card:** monthly / weekly / daily RSI with the long and short conditions ticked, states and swing levels.
- **Intraday scanner card:** in play today or why not, RVOL, gap, ATR, opening range, ORB side and plan, and a chart of
  today's candles with the levels (Groww or Yahoo data).
- **Other strategies:** double bottom, EMA 9/21, RSI + MA and golden cross states with replay links.
- API: `GET /api/analyze?sym=HAL&avg=4800&qty=10&side=long`; the page URL keeps the same parameters (bookmarkable).

A rules-based summary of strategies that backtests found have no proven edge; not investment advice. Paper only.

**Key points to check** (analyze page): a checklist under the verdict, each point flagged ✓ (supports a long) /
⚠ (caution) / ✕ (red flag) / • (information):
- **Trend:** price vs the 20 / 50 / 200-day averages, 50 vs 200 (golden / death), the 200-day slope.
- **Returns and relative strength:** 1 week to 1 year, each against NIFTY.
- **Key levels:** 52-week high / low, 20 and 60-day ranges, next-day floor pivots (P, R1, S1), where today closed in its range.
- **Risk:** ATR (typical daily move), beta vs NIFTY, worst fall in the last year, big overnight gaps in 60 days.
- **Liquidity:** average daily turnover, today's volume vs average, F&O lot and ban status.
- **Market mood:** NIFTY vs its 200-day average, NIFTY daily RSI, India VIX (NIFTY / VIX refreshed once a day).
- **Upcoming events:** next results date and ex-dividend date from Yahoo (red flag within 7 days).
- **Your position** (when given) and a "Before you place a trade" list. Red flags and market / event / liquidity
  cautions are repeated in a **Watch out** box next to the verdict.

### RSI-Divergence board (`aitrader scan rsidiv`, http://127.0.0.1:8766/rsidiv, `aitrader/rsi_div.py`)

Double bottom with bullish RSI divergence, on **weekly** (default) or **daily** candles, swing size **3 / 5 / 7**:
two swing lows within 3% (the second may be lower), RSI 14 at least 3 points higher at the second low, first low's RSI
≤ 40; **buy trigger** within 10 weeks / 20 days: RSI > 50 with volume above its 10-candle average; buy at the next
open, **stop** 0.5% under the double-bottom low, **target** 2R, time exit 26 weeks / 20 days. Weekly candles are built
from the daily ones (weeks end Friday; the current week is marked as still forming).

**Divergence strength 0–100:** RSI gain between the lows (40), lower second low (20), how oversold the first low was
(20), volume surge on the trigger (20); strong ≥ 70, medium 50–69, weak < 50. The board shows plan cards (what to do,
entry, stop, target, quantity, why, the four score parts), tiles, a strength filter and a table; settings work from
the URL too (`/rsidiv?tf=d&p=5&grade=strong`).

Backtest (NIFTY 500 since 2008, 0.25% costs): weekly +6.8% to +8.2% a trade but 1.8–2.3% worse than a random entry
held as long; daily +0.9% a trade, 0.65–0.78% worse than random. Strong divergences did worst (weekly −5.2% vs random):
very oversold lower lows are often falling knives. No edge; paper only.

**Seasonality** (analyze page): for any stock with 3+ years of history, each calendar month since 2008: average
return, % of years up, return vs NIFTY, % of years it beat NIFTY, the part explained by **all NIFTY 500 stocks** that
month (the market-wide calendar effect, e.g. mid / small caps beating NIFTY in April), the **stock-specific** part, the
two halves of the history and a verdict: **persistent** (|t| ≥ 3.5 on the stock-specific part and the same direction,
≥ 1%, in both halves), **possible** (|t| ≥ 2, both halves agree; could be luck) or **no pattern**. A bar chart marks
persistent months ★. This and next month also appear in the key points (a persistent weak month is a "watch out").
The all-stock monthly table is built once a day (~15 s, warmed when the server starts) in
`data/daily/extra/season_market.csv`.

Study (30 Nov 2026, NIFTY 500 2008–2026): of 3,980 stock-months only 3–4 survive a multiple-testing correction
(TORNTPHARM strong in July; EIDPARRY, TRIDENT, JKTYRE weak in February), and they held in both halves. "Best months"
picked in 2008–2017 added only +0.16% a month in 2018–2026 beyond the market-wide month effect. The robust calendar
effect is market-wide: NIFTY 500 stocks beat NIFTY in April in 89% of years (+3.5%).

**Divergence chart view** (RSI-Divergence board): click a stock name in the table, or *Show the divergence on the
chart* on a card, to open two charts for the board's current settings (weekly / daily, swing size):
- **Now**: the setup armed now, today's signal, the open trade, or else the latest divergence;
- **Previous**: the divergence before it, with its result (target / stop / time exit and %).
Each shows the candles with **Low 1 and Low 2** joined (purple), the neckline, the trigger candle ▲, the entry,
stop-loss and target lines with the trade zone, and an **RSI panel with the rising RSI line between the two lows**
(the divergence), the 50 trigger and the 40 limit, plus a plain-text summary. Deep link: `/rsidiv?tf=d&p=5&sym=SYRMA`;
data: `GET /api/rsidiv/detail?sym=…&tf=w|d&p=3|5|7`.

**RSI-Divergence is weekly only (30 Nov 2026).** The daily option was removed; swing sizes are now **3, 4, 5, 6 or 7
weekly candles** (`rsi_div.PIVOTS`). Weekly backtest (NIFTY 500 since 2008): 315–542 trades per swing size, 52–55%
winners, +6.8% to +8.5% a trade, but 1.3–2.3% worse than a random entry held as long; strong divergences −4.6% vs
random. The chart view and `GET /api/rsidiv/detail?sym=…&p=3..7` are weekly too.

**RSI-Divergence rules updated (30 Nov 2026, set by the user):** double bottom = two weekly swing lows **up to 5% apart
in price** (the second may be lower) and **3–7 weeks apart**; **trigger** within 10 weeks = a week closing with
**RSI > 40** and **volume above its 5-week average**; buy at the next week's open (stop 0.5% under the low, 2R, 26-week
time exit unchanged). **Strength** weights: RSI gain 40, lower second low 30, oversold first low 30, volume surge 30
(130 points scaled to 0–100); **strong ≥ 60**, medium 40–59. Note: two swing lows of size N are at least N + 1 weeks
apart, so swing size 6 needs exactly 7 weeks and size 7 never qualifies.
Backtest: swing 3 / 4 / 5 → 600 / 364 / 181 trades, +4.2% / +5.1% / +6.1% a trade, 2.1–3.0% worse than a random entry;
swing 6 → 55 trades (too few); swing 7 → none; strong (≥ 60) −6.2% vs random, weak +0.4%. No edge.

**Hover help.** On every page, hovering (or tabbing to) an icon or badge shows what it means: signal badges
▲ ▼ ◆ ◇ ● ■ ✕ ✓, the key-point flags ✓ ⚠ ✕ •, verdicts (BUY, HOLD, EXIT…), strength grades and their four parts,
scanner badges (RVOL, Gap, ATR, Lot) and status dots, the GFS monthly / weekly / daily RSI chips, seasonality verdicts
and ★ / ? marks, and the markers on the RSI-Divergence charts (Low 1 / Low 2, divergence line, neckline, trigger
week, entry and exit). Rules live in `aitrader/web/charts.js` (`TIP_RULES`, or a `data-tip` attribute on any element).

**RSI-Divergence exits changed (30 Nov 2026, set by the user):** stop-loss **3% below the entry**, sell **half at +12%**
and **the rest at +15%**, sell anything left at the close of the **15th week** (`rsi_div.simulate`, `STOP_PCT`,
`T1_PCT`, `T2_PCT`, `MAX_WEEKS`). Cards, open trades, the chart view (stop / T1 / T2 lines) and history use these exits.
Backtest (weekly, swing 3–6, NIFTY 500 since 2008): 1,239 trades, 22% winners, +0.1% a trade, 1.2% worse than a random
entry; 81% of trades hit the 3% stop, mostly in week 1 (normal weekly moves are 5–8%). Same targets with a 5 / 8 / 10%
stop: 32 / 48 / 51% winners, +0.3 / +1.3 / +1.2% a trade, still 1.5–2% worse than random. No edge.

**RSI-Divergence on the analyze page:** a card under the GFS / scanner cards shows, for the chosen swing size (3–7
weeks, remembered with the board's setting): the state now (buy signal, setup armed with what is still missing, trade
open with stop and targets, or none), the stock's own record since its first weekly candle (triggers, closed trades,
win rate, average after costs, best / worst, how they ended) and the **last 5 triggers** (trigger week, Low 1 → Low 2,
RSI at the lows, strength, volume, entry, exit, result, how it ended), with a link to the board's chart view.
`rsi_div.history(df, pivot)`.

**Beta filter (RSI-Divergence board):** every stock now carries its **beta vs NIFTY** (last year of daily returns,
`signal_board.beta_1y`). The board's *Settings* have a **Beta 1.5 to 3 only** toggle (limits editable, remembered,
or `?beta=1` in the URL) that applies to the plan cards, tiles and table, plus a sortable **Beta** column. On
30 Nov 2026 only 23 of 495 stocks had a beta of 1.5–3 (median stock 0.95, none above 3), e.g. ASHOKLEY 1.83,
SHRIRAMFIN 1.82, FORCEMOT 1.74.

**Backtest results on the RSI-Divergence board.** A *Backtest results* section runs the current rules over all
NIFTY 500 stocks since 2008 (`aitrader/rsi_div_backtest.py`, `GET /api/rsidiv/backtest`) and shows, for the board's
swing size: ₹30,000 → today vs holding NIFTY, return per year, worst fall, win rate, average trade (win / loss), vs a
random entry with its 95% CI, a year-end account chart vs NIFTY, tables by swing size, strength, beta at the signal and
year, how trades ended, and the best / worst 5 trades. It is cached in `runs/rsidiv_backtest.json` and rebuilt in the
background (about a minute) only when the price files or the rules in `rsi_div.py` change.

**RSI-Divergence: volume condition removed (30 Nov 2026, user).** The trigger is now only a completed week closing with
RSI > 40 (within 10 weeks of the setup); entry at the open of the first trading day after that week. Volume still adds
to the strength score but is not required. Backtest (NIFTY 500 since 2008): 1,377 trades (was 1,251), 23% winners,
+0.14% a trade (was +0.07%), 1.16% worse than a random entry; ₹30k → swing 3 ₹26,352 · swing 4 ₹18,233 ·
swing 5 ₹51,131 (+2.9%/yr, worst fall −13.7%) · swing 6 ₹30,989; holding NIFTY ₹1,27,681.

**Why the RSI-Divergence entry comes weeks after Low 2, and the "Confirm Low 2 after" setting.** A swing low of size N
is only known once N later weeks stayed above it, so the earliest entry is Low 2 + N weeks + the trigger week + the
next open (≈ 6–7 weeks after Low 2 for swing 5; by then price is typically +15–17% off the low). The board's
**Confirm Low 2 after** setting (full swing size = default, 2 weeks, 1 week; `?c=1|2`; `SwingConfig.pivot_right`,
`rsi_div.config(..., right=)`) accepts Low 2 sooner: entries 2–3 weeks after the low (price still ≈ +10–13% off it).
Backtest (NIFTY 500 since 2008): it brings 2–3× more trades but not better ones, e.g. swing 5: full 195 trades, 29%
winners, +0.95%, ₹30k → ₹51,131; 2 weeks 544 trades, 23%, +0.09%, ₹26,577; 1 week 660 trades, 23%, +0.26%, ₹39,802.
The board scan, chart view and Backtest results section all follow the setting.

**RSI-Divergence exit style (30 Nov 2026).** *Exit style* in the board's Settings (`?x=fixed|trail`, shared with the
analyze card): **fixed** = stop −3%, half at +12%, rest at +15%, 15 weeks (the default); **trailing** = stop −10%,
then sell at the close of the first week (from week 3) that closes below its 10-week average, 26-week limit
(`rsi_div.simulate(style="trail")`, `run_styles`, board keys `w5` / `w5t`). Cards show the stop and the current
10-week average to sell below; the chart view draws the 10-week average during the trade; the Backtest results
section compares both (`views[style]`). Backtest swing 5 (full confirmation): fixed 195 trades, 29% winners, +0.95%,
₹30k → ₹51,131 (+2.9%/yr, worst −14%); trailing 194 trades, 44% winners, +4.03%, ₹30k → ₹1,36,013 (+8.3%/yr,
worst −29%), about level with holding NIFTY (₹1,27,681, +8.0%/yr, worst −60%). The trailing style was the best of
seven tested fixes, so part of its lead may be luck.

**RSI-Divergence daily candles (30 Nov 2026).** *Candles* in the board's Settings (`?t=w|d`): **daily** uses swing
sizes 3 / 5 / 7 days (`rsi_div.DAILY_PIVOTS`), lows 5–35 trading days apart, a trigger day with RSI > 40 within
20 days, entry at the next day's open. The exits keep the weekly calendar length: fixed 75 days (15 weeks); trailing
−10% stop and a close below the 50-day average, from day 10, 130-day limit. Board keys `d3`, `d5`, `d5t`, … (daily
state uses the last ~5 years; the board scan now takes ~8 min); chart `?t=d`; backtest keys `d5`, `d5t`, views in
`views_daily`. Backtest since 2008 (NIFTY 500): daily fires about 50× as often as weekly (d5: 10,848 trades) and
every daily variant trails a random entry in the same stock (−0.4% to −0.7% a trade). Trailing d5: 40% winners,
+2.1% a trade, ₹30k → ₹2,64,585 (+12.2%/yr) but worst fall −60% and the account takes only a few of the many
signals, so that figure depends on which ones came first; fixed d5: +0.5% a trade, ₹50,133.

**RSI-Divergence: RSI ≤ 40 at both lows (30 Nov 2026).** The oversold check now applies to the latest low as well as
the previous one (`SwingConfig.both_oversold`, on in `rsi_div.config`); double bottom and divergence were already both
required. Backtest since 2008 vs the one-low rule: weekly swing 5 fixed 195 → 92 trades, +0.95% → +1.38% a trade,
₹30k → ₹42,354 (was ₹51,131); trailing 194 → 92 trades, +4.03% → +4.81% a trade (vs random +0.29%, 95% range −3.0 to
+3.6: not significant), ₹30k → ₹88,631 (+5.9%/yr, was ₹1,36,013). Daily got worse (d5 trailing −0.77% vs random,
₹49,626; d3 trailing ₹2,933). Better trades on average, but far fewer of them, so less money overall.

**RSI-Divergence oversold check setting (30 Nov 2026).** *Oversold check* in the board's Settings (`?o=both|first`):
RSI ≤ 40 at both lows (default) or at the first low only (`rsi_div.config(..., both=False)`, keys with an `o`, e.g.
`w5o`, `w5ot`, `d5ot`; backtest `views["w|first|trail"]`). Weekly swing 5 trailing: both lows 92 trades → ₹88,631;
first low only 194 trades → ₹1,36,013.

**RSI-Divergence expected target for the trailing exit (1 Dec 2026).** Trailing-style plan cards and open trades show
"Target ≈ +X%": entry × (1 + the average winning trade of the selected settings in the backtest, `by_k[key].avg_win`),
e.g. +17.7% for weekly swing 5, first low only. A guide, not a sell order (the trailing exit still decides); it is
recalculated from the latest close and backtest on every page load or settings change, with the time shown.

**ORB scanner vs RSI-Divergence (1 Dec 2026, `runs/compare_scanner_rsidiv.py`, results in `runs/compare_scanner_rsidiv.json`).**
Same 222 F&O stocks, 3 Jan 2022 – 26 Nov 2026, ₹30,000 each. ORB scanner (top in-play stocks, Groww 5-min, Groww
charges): default top 3 → 3,029 trades, gross +₹34k but charges ₹1.06L, net −₹71,834 (account below zero, every year
negative); top 1 gap ≥ 1% → ₹18,555 (−9.3%/yr); top 3 gap ≥ 1% → −₹21,476. RSI-Divergence weekly 5: first low +
trailing 40 trades → ₹36,940 (+4.3%/yr, worst fall −6.8%); both lows + trailing 14 trades → ₹31,393; fixed exits
≈ ₹31k. NIFTY buy & hold ₹44,057 (+8.2%/yr, −16.5%). Neither beat NIFTY; the scanner loses mainly to charges.

**RSI-Divergence sell level and daily refresh (1 Dec 2026).** The trailing rule "sell when a week closes below its
10-week average" includes that week's own close, so it reduces to one price: sell if the week closes below the
average of the previous 9 weekly closes (daily: previous 49 closes). `rsi_div.sell_level()` adds `sell_below`,
`sell_for` ("this week" while the week is forming, else "next week" / "next day") and `close` to every board state.
Plan cards show "10-wk avg now" and "Sell if this week closes <"; a new **Open trades: when to sell** section shows
each open trade's stop, 10-week average, sell level, distance to it and expected target. The server downloads new
daily candles by itself each trading day after 16:15 IST and rescans; an open board page reloads when that finishes.

**Today's top 5 on the Analyze page (1 Dec 2026).** A card at the top of `/analyze` lists the top 5 buy and top 5
sell / exit candidates of the day (`signal_board.top_picks`, `GET /api/top`), from the board scan of the NIFTY 500.
Score = sum of the fresh "act at the next open" signals, weighted by backtest: RSI-Divergence weekly buy (swing 5,
first low, trailing) 3; GFS buy, golden cross, death cross, GFS short, RSI-Divergence sell level hit 2; double bottom
1.5, GFS exit 1.5; EMA 9/21 buy / cross down 1; RSI vs its average 0.5; +0.5 when the GFS trend agrees, minus half of
any opposite signals. Each pick shows its signals, close, stop (2 ATR), target (4 ATR), F&O flag (only F&O stocks
can be shorted) and an Analyze button. It follows the daily refresh after 16:15 and says when the scan was taken
during market hours. Candidates, not predictions: none of the strategies has a proven edge.

**Scanner: last 2 years target hit rate (1 Dec 2026).** A collapsible panel at the top of the scanner (`/`,
`GET /api/scanner/targets`, `aitrader/scanner_history.py`) tests the scanner's own plan with the current settings on
every in-play F&O stock of the last 2 years (Groww 5-minute data; not only the top 3): entry beyond the opening
range, stop at the other side (≤ stop_atr × ATR), target_r × risk, else out at 15:15. Defaults, 26 Nov 2024 – 26 Nov
2026, 222 stocks: 7,567 trades, target hit 923 (12.2%), stopped 36%, closed at 15:15 51.8% (2,440 of those in
profit), average −0.05R before charges; 205 of 213 stocks hit the target at least once. Also by side, by month and
the stocks with the highest hit rate / most targets. Cached per rule set in `runs/scanner_targets/` (~30 s to build).

**Scanner improvement tests (1 Dec 2026, `runs/scanner_ideas.py`, `runs/scanner_ideas2.py`).** Every in-play F&O stock,
26 Nov 2024 – 26 Nov 2026, each year judged separately (gross R per trade). Current plan −0.05R (year 1 −0.10, year 2
−0.01). No help: targets 1–3R or none, stop 0.3 ATR (worse, −0.13R), wider stops (−0.04R), gap ≥ 1–2%, trading only with
or against the gap, longs or shorts only, 5- or 30-min range. **Only stronger volume helped in both years:** RVOL ≥ 3
−0.00R, RVOL ≥ 5 +0.04R (+0.03 / +0.05), RVOL ≥ 8 +0.10R (771 trades). Realistic accounts (Groww charges): ₹30k top 1
a day RVOL ≥ 5 −₹2.8k (charges ₹14.1k > gross ₹11.3k); ₹2L top 1 a day RVOL ≥ 5 +₹31k in 2 years, worst fall −15.5%
(vs RVOL ≥ 2 +₹8k). Charges (the ₹20-per-order minimum) dominate small accounts. Best of ~25 variants: unproven.

**Scanner on all 5 years (1 Dec 2026, `runs/scanner_ideas_full.py`).** Every in-play F&O stock, Jan 2022 – Nov 2026,
gross R per trade by year. Fixed a data bug first: an opening range narrower than 0.1 ATR (a zero-width range, e.g.
PAGEIND 26 May 2023: −741R) is now skipped in the backtest and marked "too narrow … skip" in the live scanner.
RVOL ≥ 2 (now) −0.01R, positive in 2 of 5 years; RVOL ≥ 3 +0.01R (3/5); **RVOL ≥ 5 +0.04R, positive in all 5 years**
(+0.01 / +0.02 / +0.07 / +0.04 / +0.06); RVOL ≥ 8 +0.08R (4/5); RVOL ≥ 5 with no target +0.06R (5/5); RVOL ≥ 5 + ATR
2.5–6% +0.08R (5/5). Target 1R −0.03R (0/5). Accounts, top 1 a day: ₹30k loses at every RVOL (charges ₹32k vs gross
₹19k at RVOL ≥ 5); ₹2L RVOL ≥ 5 +₹41k in 5 years (worst fall −26%; 2022 −₹45k, then +₹35k, +₹3k, +₹22k, +₹26k).
Jan 2020 – Dec 2021 is downloading from Groww into `data/groww/stocks5m_old/` (`runs/download_2020.py`).

**Scanner on 7 years (1 Dec 2026, `runs/scanner_ideas_7y.py`).** Jan 2020 – Dec 2021 downloaded from Groww
(`runs/download_2020.py` → `data/groww/stocks5m_old/`, 188 of 222 stocks; 34 were not listed or had another name),
joined to 2022–2026: 21,250 in-play trades. Gross R per trade, with 95% CI: RVOL ≥ 2 +0.005 (−0.010..+0.019), ≥ 3
+0.024 (+0.003..+0.045), **≥ 5 +0.049 (+0.016..+0.083), positive in all 7 years**, ≥ 8 +0.089 (+0.038..+0.139, 7/7),
RVOL ≥ 5 + ATR 2.5–6% +0.089 (+0.052..+0.125, 7/7). The edge rises steadily with RVOL. Target 1R −0.02 (2/7). ₹2L
account, up to 3 a day, RVOL ≥ 5 + ATR 2.5–6%: +₹3,17,940 net (charges ₹2.53L of ₹5.70L gross), worst fall −22.6%,
one losing year (2022 −₹27.9k); 2020 alone +₹1.46L. ₹30k accounts lose to charges in every variant. Caveats:
today's F&O list (survivorship), 0.05% slippage per fill assumed, chosen among ~25 variants.

**VERV (VWAP, 20 EMA, RSI, Volume + PDH / PDL, opening range, CPR), 2 Dec 2026, `aitrader/verv.py`,
`runs/verv_study.py`.** The user's intraday checklist: all six conditions on the trigger candle, breakout entries
09:30–11:00 (fresh close above the OR high / PDH) and pullback entries 10:30–14:30 (low-volume touch of VWAP / EMA,
then a high-volume close above it), no new trades 12:00–13:30, wide-CPR days skipped, stop below the trigger low or
VWAP (closer), half at 2R, breakeven, EMA trail, RSI-75 fade and VWAP early exits, 15:10 square-off, 1% risk, max 2
trades a day. NIFTY 50, Groww 5-min, Jan 2020 – Nov 2026 (no news calendar; indices skipped, no volume):
- 20,125 signals, 35% winners, **−0.42R a trade** (CI −0.44..−0.40), negative in all 7 years; the median stop is only
  0.24% of the price, so 0.05% slippage a fill costs about 0.4R. Without slippage +0.035R, but 0.09R worse than a
  random entry in the same stock, day, side and window. All 222 F&O stocks: −0.35R.
- Breakout-only −0.29R, pullback-only −0.46R, longs / shorts, CPR filter off, no early exits, all out at 2R,
  volume ≥ 2×: all −0.29 to −0.46R. Stop ≥ 0.5% / 1% of the price: −0.16 / −0.08R and then worse than random.
- Accounts (max 2 trades a day, Groww charges): ₹30k, ₹2L and ₹10L all fall to about ₹0, mostly in 2020–21.
Verdict: no edge; the tight stops make costs larger than any signal. Not added to the boards.

**VERV page (`/verv`, 2 Dec 2026).** Linked from every page's header. Top: the backtest verdict and figures
(`GET /api/verv/results`, read from `runs/verv_results.json`, built by `runs/verv_results.py` in ~20 min). Then
**Today's checklist**: every NIFTY 50 stock with the six conditions for long and short on the last finished 5-minute
candle (squares, hover for the meaning), VWAP, 20 EMA and slope, RSI, volume ×, CPR width (narrow / wide-skip), OR
and PDH / PDL levels, and cards for every VERV signal that fired today with its entry, stop, target 1 and result so
far (`GET /api/verv/live`, `verv.checklist()`, using the scanner's F&O 5-minute candles; refreshes every 2 minutes
in market hours). Below: results by year, every variant, the ₹30k / ₹2L / ₹10L account curves, exits, entry type and
side, hour of day, the latest backtest signals, and the rules as tested.

**Scanner "trade over" status (2 Dec 2026).** A plan that reached its target or stop now says so with the time:
"target hit at 12:55 (+2R): trade over, don't re-enter" (new state `target`) or "stopped out at 11:10 (−1R): trade
over" (`stopped`), instead of "done / too late". "Too late" (`late`) is now only for a break that ran more than 1R
with neither level hit. New status chips "Target hit (over)" / "Stopped out (over)"; the Analyze page's scanner card
says "In play today: trade over, target hit ✓" / "…stopped out ✕" / "…too late to enter". `_replay(…, with_index=True)`
returns the closing candle; `analyse()` keeps the post-range candle times (`_t`).

**Second trade after an ORB stop-out? (2 Dec 2026, `runs/scanner_after_stop.py`).** Every in-play F&O stock 2020–2026,
R after 0.05% slippage a fill (charges ≈ 0.12R on top). RVOL ≥ 2: 35% of first trades are stopped; **reversing**
(take the opposite break) −0.069R (95% −0.098..−0.040, negative all 7 years); **re-entering the same side** on a new
break −0.004R (−0.046..+0.038). RVOL ≥ 5: reverse −0.052R (2/7 years positive), re-enter +0.001R. Neither pays its
charges, so the scanner keeps one plan per stock per day ("trade over" after a stop). Data fix: Groww candles on
12 May 2025 are ×100 for some stocks (BEL ₹31,870, HAL ₹4,47,490); days with high / low > 1.5 are now skipped in
`scan_backtest.build_features` and `verv.prepare` (first-trade results unchanged: RVOL ≥ 5 +0.049R).

**Scanner at any check time (2 Dec 2026).** *Range up to* in the scanner's Trade plan settings (`range_to`, "HH:MM",
the **Now** button fills the current 5-minute mark): the plan uses the day's high / low up to that time instead of
the opening range, and RVOL is measured at that time (volume so far vs the same hours of the last 20 sessions).
Entry beyond the range, stop at the other side (≤ 0.5 ATR), target 2R, tracked from then on; the plan stays anchored
on refresh. Backtest (`runs/scanner_checktime.py`, every F&O stock 2020–2026): RVOL ≥ 5 +0.085R at 10:00, +0.082R at
10:30 (7/7 years), +0.059R at 11:00, +0.046R at 11:25 (95% +0.004..+0.087), +0.02R at 12:00, −0.05R at 14:00; RVOL ≥ 2
+0.01–0.03R before 11:30 and negative after 13:00. New status: "closed at the 15:15 square-off (±xR): trade over"
(`closed`); a plan with no break by the close says "no break: day over".

**Scanner recalculates at each scan (2 Dec 2026).** New *Plan from* setting, default **Data up to the scan time**:
every Run scan (and the first load) sets *Range up to* to the current 5-minute mark (or the replay time), so RVOL,
the range, entry, stop and target come from the day's data up to that moment; auto-refresh keeps that time so the
plan's break / target / stop / 15:15 outcome is tracked. Before 09:20 the opening range is used. *Opening range
only* gives the old 09:15–09:30 plan. While nothing has broken yet, the status gives both sides ("buy above … (stop,
target) or short below … (stop, target), whichever breaks first").

**Scanner data fixes (3 Dec 2026).** NIFTY 500 scans showed few stocks because (1) Groww rejected an old token
("Authentication failed … expired or invalid", e.g. after another program logged in with the same key) and every
call was retried 8 times; now an auth error triggers one fresh login (at most once a minute) and a retry
(`scanner._groww(relogin=True)`, `data.groww.is_auth_error`); (2) 8 parallel calls hit Groww's rate limit: now 3 at a
time, then a slower second pass for misses, then Yahoo for anything still missing; (3) failed downloads were marked
as fetched in the day's cache (`intra-hist-*.pkl` `_requested`) and never retried: now only stocks with data are
marked. First NIFTY 500 load of the day takes ~6 min; later scans reuse it.
Groww answers about one stock every 1–2 s under its rate limit (a full NIFTY 500 refresh ≈ 15 min), so with data
source **auto** the NIFTY 500 universe now uses Yahoo (all 500 in one download: first load ~1 min, refresh ~40 s;
the status line says so). F&O, NIFTY 100 and NIFTY 200 stay on Groww; choose Groww explicitly to force it.
