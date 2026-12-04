# AITrader strategy book

*Every strategy tested so far, its exact rules and formulas, and what ₹2,00,000 would have become.
Compiled 3 Dec 2026 from the backtests in this project. Paper research only: no real orders have ever been placed.*

## How to read the numbers

- **₹2L became**: the end value of a ₹2,00,000 account over the period shown, after charges where the account was
  simulated with charges. Three ways the figure was obtained, marked in the table:
    - **sim**: simulated directly with ₹2,00,000;
    - **scaled**: simulated with ₹30,000 and scaled ×(2,00,000 ÷ 30,000). Exact for these accounts, because every trade
      uses a fixed share of the account;
    - **CAGR**: only the yearly growth rate was measured, so ₹2L × (1 + CAGR)^years.
- **R**: the result of a trade in units of its risk. 1R = the money lost if the stop is hit.
- **vs random**: the trade's result minus the result of buying the same stock at a random time and holding it as long.
  A strategy without an edge scores about 0 here, however good its win rate looks.
- **Benchmark**: simply holding NIFTY over the same period.

| Period | NIFTY: ₹2L became | Per year | Worst fall |
|---|---|---|---|
| Jan 2008 – Nov 2026 | ₹8,51,206 | +8.0% | −60% |
| Jan 2020 – Nov 2026 | ₹4,25,021 | +11.6% | −38% |
| Jan 2022 – Nov 2026 | ₹2,93,713 | +8.2% | −17% |
| Jan 2023 – Nov 2026 | ₹2,84,485 | +9.5% | — |

## Scorecard

| # | Strategy | Data and period | ₹2L became | Per year | Worst fall | Edge? | Status |
|---|---|---|---|---|---|---|---|
| 1 | NIFTY options: EMA 5/15 + RSI + VWAP + ADX, 30 min | real Groww premiums, 2023–2026 | ₹91,000 (sim) | loss | — | No (gross PF ≤ 1.0) | Dropped |
| 1 | same, 15 min | same | ₹4,000 (sim) | loss | — | No | Dropped |
| 1 | same, 5 min | same | ₹0 by mid-2024 (sim) | — | −100% | No | Dropped |
| 2 | Daily swing: double bottom + RSI divergence + RSI 60, NIFTY CE options, pivot 5 | real monthly CE premiums 2021–2025, 7 trades | ₹3,14,000 (sim, +₹1.14L) | — | — | Unproven (7 trades) | Dropped |
| 2 | same on NIFTY 500 stocks | 2008–2026, ~6,000 signals | not simulated | — | — | No (−0.2 to +0.02% vs random) | Dropped |
| 3 | EMA 9/21 + RSI 50, NIFTY daily, long only | 2008–2026 | ₹5,80,509 (CAGR) | +5.8% | −26% | No (below holding) | Dropped |
| 4 | Golden cross SMA 50/200, NIFTY | 2008–2026 | ₹4,67,928 (CAGR) | +4.6% | −43% | No (below holding) | Risk filter only |
| 5 | RSI + smoothed MA (RMA 14), NIFTY | 2008–2026 | ₹4,76,455 (CAGR) | +4.7% | — | No (+0.02% vs random) | Dropped |
| 6 | GFS: monthly + weekly RSI > 60, daily RSI 35–45 | NIFTY 2008–2026, 14 trades | ≈ ₹2,82,595 (14 × +2.5%, fully invested) | — | — | No (+0.13% vs random on NIFTY 500) | Dropped |
| 7 | RSI-Divergence weekly, swing 5, first low ≤ 40, fixed exits (−3% / +12% / +15%) | NIFTY 500 2008–2026 | ₹3,40,873 (scaled) | +2.9% | −14% | No (−0.38% vs random) | Board setting |
| 7 | RSI-Divergence weekly, swing 5, first low ≤ 40, **trailing exit** | same | **₹9,06,753** (scaled) | +8.3% | −29% | ≈ random (−0.01%) | Board, track only |
| 7 | RSI-Divergence weekly, swing 5, both lows ≤ 40, trailing | same | ₹5,90,873 (scaled) | +5.9% | −22% | Not significant (+0.29%) | Board default |
| 7 | RSI-Divergence weekly, swing 5, both lows ≤ 40, fixed | same | ₹2,82,360 (scaled) | +1.8% | −16% | No | Board setting |
| 7 | RSI-Divergence daily, swing 5, first low, trailing | same | ₹17,63,900 (scaled) | +12.2% | −60% | No (−0.43% vs random) | Board setting |
| 7 | RSI-Divergence daily, swing 5, both lows, trailing | same | ₹3,30,840 (scaled) | +2.7% | −71% | No (−0.77%) | Board setting |
| 7 | RSI-Div weekly 5 trailing, F&O stocks only | 2022–2026 | ₹2,46,267 (scaled) | +4.3% | −7% | No | — |
| 8 | ORB scanner, NIFTY 100, ₹30k, top 1, gap ≥ 1% | Groww 5-min 2022–2026 | lost every year (−₹27k on ₹30k) | — | — | No | Superseded |
| 8 | **ORB scanner, F&O, RVOL ≥ 5 + ATR 2.5–6%, up to 3 a day** | Groww 5-min 2020–2026 | **₹5,17,940** (sim) | +14.9% | −23% | **Yes: +0.089R, 95% +0.05..+0.13, 7/7 years** | **Paper-trade candidate** |
| 8 | ORB scanner, F&O, RVOL ≥ 8, up to 3 a day | same | ₹3,63,881 (sim) | — | −29% | Yes (+0.089R) | Paper candidate |
| 8 | ORB scanner, F&O, RVOL ≥ 2 (old default), top 1 a day | same | ₹3,13,587 (sim) | — | −28% | No (+0.005R) | Defaults to change |
| 8 | ORB scanner, F&O, RVOL ≥ 5, top 1 a day | same | ₹3,00,739 (sim) | — | −35% | Yes per trade (+0.049R) | — |
| 9 | Scanner plan made at a check time (day's range), RVOL ≥ 5 | 2020–2026 | not simulated | — | — | Yes before 11:30 (+0.05 to +0.085R), none after 12:00 | In scanner ("Plan from scan time") |
| 10 | Second trade after an ORB stop-out (reverse / re-enter) | 2020–2026 | not simulated | — | — | No (−0.07R / 0R) | Not used |
| 11 | Hybrid: daily signal picks the stock, intraday 5-min entry | Groww 2022–2026 | not simulated | — | — | No (−0.04 to −0.14R) | Dropped |
| 12 | VERV: VWAP + EMA 20 + RSI + volume + CPR / PDH / OR checklist | NIFTY 50, Groww 5-min 2020–2026 | **₹125** (sim) | — | −100% | No (−0.42R, 0/7 years) | Dropped |

In one line: **only the intraday ORB scanner with very high relative volume (RVOL ≥ 5) shows an edge that holds in
every year**, and it needs ₹2L or more because charges eat small accounts. Everything else matched or trailed simply
holding NIFTY.

---

## Formulas used throughout

**Moving averages**

$$\text{SMA}_n(t) = \frac{1}{n}\sum_{i=0}^{n-1} P_{t-i} \qquad \text{EMA}_n(t) = \alpha P_t + (1-\alpha)\,\text{EMA}_n(t-1),\ \ \alpha = \frac{2}{n+1}$$

**RSI 14 (Wilder)**: with gains $G_t=\max(P_t-P_{t-1},0)$ and losses $L_t=\max(P_{t-1}-P_t,0)$, smoothed with
$\alpha = 1/14$:

$$RS = \frac{\overline{G}}{\overline{L}} \qquad RSI = 100 - \frac{100}{1+RS}$$

**ATR 14**

$$TR_t = \max(H_t-L_t,\ |H_t-C_{t-1}|,\ |L_t-C_{t-1}|) \qquad ATR = \text{mean of the last 14 } TR \qquad ATR\% = 100\cdot ATR / C$$

**VWAP (per session)**: $\displaystyle VWAP_t = \frac{\sum_{s\le t} TP_s\,V_s}{\sum_{s\le t} V_s}$, with $TP = (H+L+C)/3$.

**ADX 14**: $+DM = H_t-H_{t-1}$ when larger than $L_{t-1}-L_t$ and positive (else 0), $-DM$ the mirror;
$+DI = 100\cdot\overline{+DM}/ATR$, $-DI = 100\cdot\overline{-DM}/ATR$;
$DX = 100\cdot|{+DI}-{-DI}|/({+DI}+{-DI})$; $ADX$ = Wilder average of $DX$.

**Relative volume at time t**: $\displaystyle RVOL_t = \frac{\text{volume today up to } t}{\text{mean over the last 20 sessions of volume up to } t}$

**Central pivot range (from the previous day's H, L, C)**: $P=(H+L+C)/3$, $BC=(H+L)/2$, $TC = 2P - BC$
(swap so TC ≥ BC), $R1 = 2P - L$, $S1 = 2P - H$, width $= |TC-BC|/P$.

**Trade maths**

$$R = \frac{\text{exit} - \text{entry}}{\text{entry} - \text{stop}}\ \text{(long; mirror for a short)} \qquad
\text{Qty} = \left\lfloor \frac{\text{Capital}\times \text{risk\%}}{|\text{entry}-\text{stop}|} \right\rfloor$$

$$CAGR = \left(\frac{\text{final}}{\text{start}}\right)^{1/\text{years}} - 1 \qquad
\text{Max drawdown} = \min_t\left(\frac{E_t}{\max_{s\le t}E_s} - 1\right)$$

**Edge test**: $\text{vs random} = \overline{r_{\text{trade}} - r_{\text{random, same stock, same length}}}$; 95% range
$=\bar x \pm 1.96\,s/\sqrt{n}$. An edge needs the whole range above 0 and most years positive.

**Black–Scholes (modelled option premiums)**:
$C = S\,N(d_1) - K e^{-rT} N(d_2)$, $P = K e^{-rT} N(-d_2) - S\,N(-d_1)$,
$d_1 = \dfrac{\ln(S/K) + (r+\sigma^2/2)T}{\sigma\sqrt{T}}$, $d_2 = d_1 - \sigma\sqrt T$.

**Charges (Groww, intraday equity)**: brokerage $\min(₹20,\ 0.05\%)$ per order, STT 0.025% of the sell value,
exchange 0.00297%, SEBI 0.0001%, stamp 0.003% of the buy value, GST 18% on brokerage + exchange + SEBI;
plus 0.05% slippage per fill in the backtests.

---

## 1. NIFTY options: EMA 5/15 + RSI + VWAP + ADX (`aitrader/strategy.py`)

**Rules** (every closed 5-minute candle of NIFTY):

| | Buy CE | Buy PE |
|---|---|---|
| Trend | $EMA_5 > EMA_{15}$ | $EMA_5 < EMA_{15}$ |
| Price | close > VWAP | close < VWAP |
| Momentum | $55 \le RSI_{14} \le 75$ | $25 \le RSI_{14} \le 45$ |
| Strength | $ADX \ge 20$ and $+DI > -DI$ | $ADX \ge 20$ and $-DI > +DI$ |

The signal fires on the candle where all four **become** true. ATM strike (rounded to 50), nearest weekly expiry.
Exits: premium −20% stop, +40% target, breakeven at +20%, EMA cross back, square-off 15:15. 1 lot, entries
09:30–14:45, max 4 trades and ₹6,000 loss a day.

**Result** (₹2,00,000, real Groww option premiums, Jan 2023 – Nov 2026): 30-min −₹1.09L (PF 0.86), 15-min −₹1.96L,
5-min capital gone by mid-2024. 18 variants tuned on 2023–24 all lost in 2025–26; every gross profit factor ≤ 1.0,
so the entry has no direction edge even before costs.

## 2. Daily swing: double bottom + RSI divergence (`aitrader/swing.py`)

**Rules** (daily candles): two swing lows (a low lower than the $k$ candles on each side, $k$ = 3, 5 or 7) with
$|P_2/P_1 - 1| \le 3\%$, 5–60 days apart, $RSI(P_2) \ge RSI(P_1) + 2$ and $RSI(P_1) \le 45$. Trigger within 20 days:
$RSI_{14} > 60$ and volume > its 30-day average. Entry next open; stop 0.5% below the second low; target 2R; exit
after 20 days. Traded as an ATM NIFTY call.

**Result**: NIFTY, real monthly CE premiums 2021–25, pivot 5: 7 trades, +₹1.14L on ₹2L (PF 3.6), so ₹2L → about
₹3.14L; a 15-day hold gave +₹2.0L. On NIFTY 500 stocks (2008–26, ~6,000 signals per variant) the excess over a
random entry was −0.2% to +0.02% (95% ±0.25): **no edge**; the NIFTY result is most likely small-sample luck.

## 3. EMA 9/21 + RSI 50 (`aitrader/ema_cross.py`)

**Rules**: buy when $EMA_9 > EMA_{21}$ and $RSI_{14} > 50$ (fresh signal, next open); exit on the opposite EMA cross.

**Result**: NIFTY daily, long only, 2008–26: +5.8% a year (₹2L → ≈ ₹5.81L) vs +8.0% holding (₹8.51L); worst fall
−26% vs −60%. Intraday (5/15/30 min) it loses after costs. NIFTY 500 daily: +0.85% a trade vs holding, but with
survivorship bias. **No edge.**

## 4. Golden cross (`ema_cross.GOLDEN`)

**Rules**: buy the day after $SMA_{50}$ crosses above $SMA_{200}$; sell after it crosses back below. Long only.

**Result**: NIFTY 2008–26 +4.6% a year (₹2L → ≈ ₹4.68L) vs +7.8% holding; worst fall −43% vs −60%. Beat holding in
only 97 of 432 NIFTY 500 stocks. **A risk filter, not an edge.**

## 5. RSI + smoothed MA (`aitrader/rsi_ma.py`)

**Rules**: $MA = RMA_{14}(RSI_{14})$. Buy when $RSI > MA$ and $RSI > 40$; sell when $RSI < MA$ and $RSI < 60$. Daily, long only.

**Result**: NIFTY 2008–26 +4.7% a year (₹2L → ≈ ₹4.76L), 30% winners. NIFTY 500 (~112,000 trades): +0.02% a trade
vs random (95% −0.03..+0.07). **No edge.**

## 6. GFS (`aitrader/gfs.py`)

**Rules**: buy when $RSI_{\text{monthly}} > 60$, $RSI_{\text{weekly}} > 60$ and $35 \le RSI_{\text{daily}} \le 45$;
sell when $RSI_{\text{daily}} > 60$. Short mirror (F&O only): monthly and weekly < 40, daily 55–65.

**Result**: NIFTY 2008–26: 14 trades, 93% winners, +2.5% a trade (≈ ₹2.83L if fully invested each time). NIFTY 500:
3,097 trades, 77% winners, +3.9% a trade, but only +0.13% vs random (95% −0.36..+0.61). Stops and targets made it
worse; shorts lost. **High win rate, no edge.**

## 7. RSI-Divergence (`aitrader/rsi_div.py`, board `/rsidiv`)

**Rules** (weekly candles by default): swing lows of size $k$ (3–7 weeks; daily: 3, 5, 7 days);
$|P_2/P_1-1| \le 5\%$, lows 3–7 weeks apart (daily 5–35 days); $RSI(P_1) \le 40$ (setting: also $RSI(P_2) \le 40$);
$RSI(P_2) - RSI(P_1) \ge 3$. Trigger within 10 weeks: a completed week with $RSI > 40$. Entry next open.
Exits, **fixed**: stop −3%, half at +12%, rest at +15%, 15 weeks. **Trailing**: stop −10%; from week 3 sell when a
week closes below its 10-week average, which is the same as

$$C_t < \frac{1}{9}\sum_{i=1}^{9} C_{t-i}$$

(the average of the previous 9 closes); 26-week limit. Strength score = RSI gain (40) + lower low (30) + oversold
first low (30) + volume (30), scaled to 100.

**Result** (NIFTY 500, 2008–26, swing 5, ₹2L scaled from ₹30k): first low only + trailing **₹9,06,753** (+8.3% a year,
worst −29%) vs holding NIFTY ₹8,51,206 (worst −60%); both lows + trailing ₹5,90,873; fixed exits ₹2.8–3.4L. Per trade
it is about level with a random entry (−0.01%), so the gain is mostly the trailing exit riding the market.
Daily candles trail random in every variant. **Track only.**

## 8. Intraday ORB scanner (`aitrader/scanner.py`, page `/`)

**Rules**: at 09:30 a stock is in play when $RVOL \ge$ minimum, $1.5\% \le ATR\% \le 4\%$ (setting 2.5–6%),
price ≥ ₹100, not in the F&O ban. Opening range = high / low of 09:15–09:30.
Long entry $= OR_{high} + 0.05$, stop $= \max(OR_{low},\ \text{entry} - 0.5\,ATR)$, target $= \text{entry} + 2R$;
short mirrored; first break wins; out at 15:15; one plan per stock per day; ranges < 0.1 ATR skipped.

**Result** (every in-play F&O stock, Groww 5-min, Jan 2020 – Nov 2026, R before charges): RVOL ≥ 2 +0.005R
(95% −0.010..+0.019); RVOL ≥ 3 +0.024R; **RVOL ≥ 5 +0.049R (+0.016..+0.083), positive all 7 years**; RVOL ≥ 8 +0.089R;
**RVOL ≥ 5 + ATR 2.5–6% +0.089R (+0.052..+0.125), 7/7 years**. Accounts (Groww charges):

| Setting | ₹2L became (2020–26) | Charges paid | Worst fall |
|---|---|---|---|
| RVOL ≥ 5 + ATR 2.5–6%, up to 3 a day | **₹5,17,940** | ₹2.53L | −22.6% |
| RVOL ≥ 8, up to 3 a day | ₹3,63,881 | ₹1.86L | −28.9% |
| RVOL ≥ 2, top 1 a day | ₹3,13,587 | ₹1.43L | −28.0% |
| RVOL ≥ 5, top 1 a day | ₹3,00,739 | ₹1.28L | −34.7% |
| RVOL ≥ 5, up to 3 a day | ₹2,82,531 | ₹3.09L | −42.9% |
| Holding NIFTY | ₹4,25,021 | — | −38% |

A ₹30,000 account loses in every setting (the ₹20-per-order brokerage is larger than the average gross gain).
2020 alone gave +₹1.46L of the best result; after 2020 it grew about 7% a year. **The only edge found; paper-trade it.**

## 9. Scanner plan at a check time (`range_to`, "Plan from: scan time")

**Rules**: at check time $T$: $RVOL_T$ and the day's range $[\min L, \max H]$ of candles before $T$; entry beyond the
range, stop at the other side (≤ 0.5 ATR), 2R, 15:15.

**Result** (2020–26, R per trade, RVOL ≥ 5): 10:00 +0.085, 10:30 +0.082 (7/7 years), 11:00 +0.059, 11:25 +0.046,
12:00 +0.020, 13:00 +0.015, 14:00 −0.051. **Useful until about 11:30.**

## 10. Second trade after a stop-out

**Rules**: after the ORB stop is hit, either take the opposite break (reverse) or the same break again (re-enter).

**Result** (2020–26): reverse −0.069R (95% −0.098..−0.040, every year negative); re-enter −0.004R. **Not used.**

## 11. Hybrid: daily signal + intraday entry

**Rules**: the daily double-bottom / RSI 60 / volume signal picks the stock; trade it intraday the next day
(buy 09:30, ORB long, or dip and reclaim).

**Result** (206 F&O stocks, 2022–26): −0.04R, −0.06R and −0.14R; every year negative after costs. An apparent
+0.43R came from look-ahead (RVOL known only at 09:30); fixed, it is +0.00R. **Dropped.**

## 12. VERV checklist (`aitrader/verv.py`, page `/verv`)

**Rules** (5-minute, long; short mirrored), all six on the trigger candle: close > VWAP; close > $EMA_{20}$ and
$EMA_{20}$ rising; close > TC; $50 \le RSI \le 70$; trigger = fresh close above $OR_{high}$ or PDH (09:30–11:00) or a
pullback to VWAP / EMA then a close above the rejection candle's high (10:30–14:30, none 12:00–13:30);
$V \ge 1.5 \times$ mean of the previous 20 volumes. Skip wide-CPR days (width above the 70th percentile of 60 days).
Stop = $\max(\text{trigger low},\ VWAP) - 0.05$; half at 2R, stop to breakeven, rest on a close below $EMA_{20}$;
exit early if RSI went above 75 and falls back or on a close below VWAP; out at 15:10; max 2 trades a day.

**Result** (NIFTY 50, Groww 5-min 2020–26, 20,125 signals): −0.42R a trade, every year negative. The median stop is
only 0.24% of the price, so 0.05% slippage per fill alone costs ≈ 0.4R. Before costs +0.035R, but 0.09R worse than
a random entry. ₹2L (2 trades a day) → **₹125**. **Dropped.**

---

## What all this taught

1. A high win rate is not an edge (GFS: 77% winners, ≈ random).
2. Always compare with a random entry in the same stock held as long.
3. Check what is known at the decision time: RVOL at 09:30, not at 15:30 (look-ahead turned +0.00R into +0.43R).
4. Costs decide small accounts: ₹20 per order is larger than the average gain of a ₹30k intraday trade.
5. Very tight stops turn slippage into the main loss (VERV).
6. The best of many variants is biased upward; trust effects that rise steadily (RVOL 2 → 3 → 5 → 8) and hold every year.
7. Today's index lists carry survivorship bias; data has glitches (zero-width ranges, ×100 candles on 12 May 2025).

*Sources: README.md (results by date), runs/*.py (backtest scripts), runs/*.json (saved results), and the project
notes. Next steps are in ROADMAP.md.*
