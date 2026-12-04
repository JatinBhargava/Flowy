# AITrader roadmap

*Updated 1 Dec 2026. Paper trading only: no real orders until a strategy passes every gate below **and** you ask for
live trading explicitly.*

## Where we are

Everything runs locally on one server (`aitrader scan …`, http://127.0.0.1:8766): the NIFTY options engine
(backtest / simulate / paper), the intraday scanner, the signal, golden cross, GFS and RSI-Divergence boards, the
Analyze page with today's top 5, and the stock simulator. Daily prices refresh by themselves after 16:15 IST.

### Strategy scorecard (what the backtests on real data say)

| Strategy | Data tested | Result | Status |
|---|---|---|---|
| **Scanner ORB, RVOL ≥ 5 + ATR 2.5–6%** | Groww 5-min, 222 F&O stocks, 2020–2026, 3,644 trades | **+0.089R a trade, 95% CI +0.05 to +0.13, positive all 7 years**; ₹2L, up to 3 a day: +₹3.18L net, worst fall −22.6% | **Paper-trade candidate (the only one)** |
| Scanner ORB, current defaults (RVOL ≥ 2) | same, 21,250 trades | +0.005R (CI −0.01 to +0.02): no edge; ₹30k accounts lose to charges | Change defaults |
| RSI-Divergence weekly, first low, trailing exit | NIFTY 500 weekly 2008–2026, 194 trades | ₹30k → ₹1.36L (+8.3%/yr, worst −29%) vs NIFTY ₹1.28L (worst −60%); per trade ≈ random entry | Keep on board, track only |
| RSI-Divergence, both lows ≤ 40 / fixed exits / daily | same | fewer or worse trades; daily trails random | Settings only |
| NIFTY options (EMA/RSI/VWAP/ADX) | real Groww premiums 2023–26 | lost every year at 5/15/30 min | Dropped |
| Daily swing (double bottom + RSI 60) | NIFTY 500 2008–26 | ≈ random entry; NIFTY index result small-sample luck | Dropped |
| EMA 9/21 + RSI 50 | NIFTY, F&O stocks | intraday loses after costs; daily below buy-and-hold | Dropped |
| Golden cross 50/200 | NIFTY 500 2008–26 | below buy-and-hold, smaller falls only | Risk filter only |
| RSI + smoothed MA | NIFTY 500 | +0.02% vs random (CI includes 0) | Dropped |
| GFS (monthly / weekly / daily RSI) | NIFTY 500 | 77% winners but +0.13% vs random (not significant) | Dropped |
| VERV checklist (VWAP, EMA 20, RSI, volume, CPR, PDH / PDL, OR) | Groww 5-min NIFTY 50, 2020–2026, 20,125 signals | −0.42R a trade, all 7 years negative; stops ~0.24% of price so costs dominate; worse than random before costs; every account → ₹0 | Dropped |
| ORB on NIFTY 100, ₹30k | Groww 5-min 2022–26 | every variant lost every year | Superseded by the 7-year F&O test |

Lessons that apply to everything: high win rate ≠ edge; always compare with a random entry in the same stock;
check what is known at the decision time (the RVOL look-ahead mistake); charges decide small accounts; the best of
many variants is biased upward; today's index lists carry survivorship bias.

## Phase 1: paper-trade the scanner (Dec 2026 – Mar 2027)

1. Set the scanner defaults to RVOL ≥ 5, ATR 2.5–6%, up to 3 trades a day; show the expected charges on every plan
   card and warn when the 2R target barely covers them.
2. Log every paper trade (signal time, planned entry / stop / target, the fill you would have got, exit, charges)
   in `runs/paper/` and add a "paper vs backtest" panel to the scanner.
3. Review monthly against the backtest.

**Gate to Phase 3:** at least 3 months and 150 paper trades, average ≥ +0.05R before charges and inside the
backtest's range, slippage ≤ 0.05% a fill, no month worse than −6R.

## Phase 2: data you can trust (in parallel)

- Survivorship-free universe: the historical F&O list for each date, and 2020–21 data for the 34 renamed or newer
  stocks (ZOMATO → ETERNAL, SRTRANSFIN → SHRIRAMFIN, …).
- Corporate actions for the unadjusted Groww 5-minute data (splits, bonuses, demergers) instead of skipping
  > 15% gaps; keep the "opening range < 0.1 ATR" glitch guard.
- Historical F&O ban lists; measured slippage from the paper log; daily download of new Groww 5-minute candles so
  the 2-year panel stays current (the data now ends 26 Nov 2026).
- Re-run the 7-year test on the cleaned data; the result must hold.

## Phase 3: broker-quality paper trading (after the Phase 1 gate)

- Paper fills from live broker quotes (bid / ask, depth) instead of candle prices.
- Implement `broker/live.py` behind the same interface, **disabled by default**, with hard limits (max loss a
  day, max trades, kill switch). Real orders only after you ask for them, with ₹2L+ capital (₹30k loses to charges).

## Phase 4: machine learning (the "learn" part)

- Label every in-play stock-day since 2020 (target / stop / 15:15 result in R) and build features known at 09:30:
  RVOL, gap, ATR, range width, sector and NIFTY move, day of week, recent volatility.
- Walk-forward models (logistic regression → gradient boosting), judged on later years only, against the simple
  "RVOL ≥ 5 + ATR 2.5–6%" rule. A model that can't beat the rule after charges is not used.

## Phase 5: later

- RSI-Divergence weekly: watch only; revisit after a year of live signals (no more tuning on the same history).
- Java port of the engine (one class per module), only once a strategy is worth running every day.

## Parked

Index option buying, VERV, daily swing, EMA 9/21, RSI + MA, GFS and golden cross as entry signals, daily RSI-Divergence,
seasonality as a signal. Re-open only with a new idea, tested on held-out data, with real costs.
