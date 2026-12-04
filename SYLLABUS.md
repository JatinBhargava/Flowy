# AITrader syllabus: learning quant trading and ML with this project

*Created 1 Dec 2026. 14 modules, about one a week at 5–6 hours. Each module uses the real code in this repo and a
real result from our own backtests (see [ROADMAP.md](ROADMAP.md)). Paper trading only throughout.*

How every module works: **read** (the concept), **trace** (the file that implements it), **do** (an exercise you
run here), **check** (questions you should be able to answer before moving on).

---

## Part A: foundations

### 1. Indian markets and what a trade really costs
- **Read:** NSE cash vs F&O, lot sizes, MIS vs delivery, the F&O ban list; brokerage, STT, exchange, SEBI, stamp,
  GST; why futures are the only overnight short.
- **Trace:** `scan_backtest.charges_groww()`, `signal_board.fno_lots()`.
- **Do:** compute the charges on a ₹1.5L intraday round trip; then on the same trade sized for a ₹30k account.
- **Check:** why did the ₹30k scanner account lose in every variant while ₹2L made money with the same signals?

### 2. Market data with pandas
- **Read:** OHLCV, timezones (IST), resampling daily → weekly (W-FRI), partial candles, adjusted vs unadjusted
  prices, splits / bonuses.
- **Trace:** `data/sources.py`, `data/groww.py`, `swing.to_weekly`, `signal_board.download` and `fix_scale`.
- **Do:** load `data/groww/stocks5m/TECHM.pkl.gz`, find its ex-date jump, and compare with the Yahoo daily file.
- **Check:** why is this week's weekly candle "provisional" until Friday's close?

### 3. Indicators from scratch
- **Read:** SMA, EMA, Wilder smoothing, RSI 14, ATR, VWAP, ADX; seeding and warm-up periods.
- **Trace:** `indicators.py`, `tests/test_indicators.py`.
- **Do:** write RSI yourself in 15 lines and match `compute_indicators` to 0.01.
- **Check:** why does VWAP on `^NSEI` need a fallback (index volume is zero)?

---

## Part B: turning ideas into rules

### 4. Rules as state machines
- **Read:** pivots (swing highs / lows), confirmation delay, setups that arm, trigger and cancel; one trade at a time.
- **Trace:** `swing.SwingDetector`, `rsi_div.run_styles`, the board states (none / armed / signal / holding / closed).
- **Do:** run `rsi_div.detail()` for DABUR and draw the two lows, the divergence and the trade by hand.
- **Check:** why can swing size 7 never qualify with lows 3–7 weeks apart (full confirmation)?

### 5. Exits matter as much as entries
- **Read:** fixed stop / target, R multiples, trailing exits, time limits, "stop before target" in the same candle.
- **Trace:** `rsi_div.simulate` (fixed vs trail), `rsi_div.sell_level` (why "close < its 10-week average" reduces to
  "close < the average of the previous 9 closes").
- **Do:** re-run the weekly backtest with fixed and trailing exits and explain the ₹51k vs ₹1.36L gap.
- **Check:** why did a −3% stop get hit 80% of the time on weekly candles?

### 6. Intraday: opening-range breakouts and stocks in play
- **Read:** opening range, relative volume (RVOL) at a fixed minute, gaps, ATR filters, 15:15 square-off.
- **Trace:** `scanner.py` (`plan`, `plan_state`), `scan_backtest.build_features` / `run_account`, `scanner_history.py`.
- **Do:** reproduce the 2-year panel numbers (12.2% target hits) from the API, then try RVOL ≥ 5.
- **Check:** why did a zero-width opening range produce a −741R "trade", and how is it guarded now?

---

## Part C: backtesting honestly (the most important part)

### 7. Backtest mechanics and look-ahead bias
- **Read:** event loops, fills at the next open, gaps through stops, slippage, decision time vs data time.
- **Trace:** `engine.py`, `broker/historical.py`, `scan_backtest._sim_arrays`.
- **Do:** find the look-ahead in the old "signal + RVOL ≥ 2, buy at 9:15" test (+0.43R) and fix it (→ +0.00R).
- **Check:** list three ways a backtest can see the future by accident.

### 8. Statistics: is it an edge or luck?
- **Read:** expectancy, win rate vs average win / loss, profit factor, standard error, 95% CI, bootstrap,
  "vs a random entry in the same stock held as long", year-by-year consistency.
- **Trace:** `rsi_div_backtest._stats` (vs_random, ci), `scan_backtest.summarize` (bootstrap).
- **Do:** compute the CI for the scanner at RVOL 2 / 3 / 5 / 8 and plot the steady rise with RVOL.
- **Check:** GFS had 77% winners: why is it still "no edge"?

### 9. Overfitting, multiple testing and survivorship
- **Read:** in-sample vs held-out data, walk-forward, best-of-N bias, today's index list in the past.
- **Trace:** the 18-variant NIFTY options study (tuned on 2023–24, judged on 2025–26), `runs/scanner_ideas_7y.py`.
- **Do:** split the 7 scanner years into 2020–23 and 2024–26; pick the best variant on the first part only and
  measure it on the second.
- **Check:** why is a result chosen as the best of 25 variants biased upward, and what makes the RVOL finding more
  believable than a single good number?

### 10. Position sizing, risk and account size
- **Read:** fixed-fractional risk (1%), R, drawdown, compounding, cash drag, leverage caps, fixed costs vs account size.
- **Trace:** `rsi_div_backtest.account`, `scan_backtest.Account`, the board's capital / risk settings.
- **Do:** run the scanner account at ₹30k, ₹1L, ₹2L and ₹5L; find where charges stop eating the edge.
- **Check:** why did "RSI ≤ 40 at both lows" give better trades but less money?

---

## Part D: options, products and engineering

### 11. Options pricing
- **Read:** Black-Scholes, implied volatility, theta, IV crush, weekly expiries, why modelled premiums mislead.
- **Trace:** `options.black_scholes`, the Groww real-premium backtests (`runs/backtest-groww-*`).
- **Do:** price a NIFTY ATM call over its last 5 days with fixed IV, then compare with the real Groww premiums.
- **Check:** why can a direction signal with no edge lose faster as an option buyer?

### 12. Dashboards and APIs
- **Read:** `http.server`, JSON endpoints, background jobs and caches keyed on data + rules, vanilla JS and SVG
  charts, auto-refresh.
- **Trace:** `scanner_server.py` (`/api/top`, `/api/scanner/targets`), `signal_board.Board`, `web/*.html`, `charts.js`.
- **Do:** add a small endpoint and a card that shows it.
- **Check:** why is the backtest cache keyed on `data_key()|rules_key()`?

### 13. Live data, paper trading and safety
- **Read:** broker APIs, TOTP logins, rate limits and backoff, secrets hygiene (`.env`, never printed or
  committed), paper vs live interfaces, kill switches.
- **Trace:** `data/groww.py` (`connect`, `_call`), `broker/paper.py`, `broker/live.py` (still a stub on purpose).
- **Do:** design the paper log for Phase 1 of the roadmap (fields, file format, the monthly review).
- **Check:** what has to be true before any real order is placed?

---

## Part E: capstone

### 14. Machine learning on the scanner
- **Read:** labels and features known at the decision time, leakage, class imbalance, logistic regression and
  gradient boosting, walk-forward validation, comparing with a simple rule after costs.
- **Do:** build a dataset of every in-play stock-day since 2020 (features at 09:30, label = result in R), train on
  2020–2023, test on 2024–2026, and compare with "RVOL ≥ 5 + ATR 2.5–6%" in R per trade after charges.
- **Deliverable:** a short report: the model's result, the rule's result, and whether the model earns its
  complexity. If it does not beat the rule, the rule stays.

---

## Reading list

- *Evidence-Based Technical Analysis*, David Aronson (testing rules, data mining bias).
- *Advances in Financial Machine Learning*, Marcos López de Prado (labels, leakage, walk-forward).
- *Trading and Exchanges*, Larry Harris (market microstructure, costs).
- *Options, Futures, and Other Derivatives*, John Hull (chapters on Black-Scholes and the Greeks).
- NSE circulars on F&O lot sizes, ban lists and charges (check the current ones).
