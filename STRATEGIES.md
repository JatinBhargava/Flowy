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
| 13 | ORB on the indices (NIFTY, BANK, FIN futures), 15-min → 60-min range | Groww 5-min 2020–2026 | not simulated | — | — | No (best −0.07..+0.01R after costs, negative since 2023) | Index card uses 60 min, reference only |
| 14 | Stock ORB sell (short) side: 37 exit / filter changes | Groww 5-min 2020–2026 | — | — | — | Shorts already +0.07 / +0.10R net; red-range filter better per trade but less total | Sell rules unchanged; opt-in 'Range colour: must match' + card tag |
| 15 | Smoothed RSI: 5-min then 15-min RSI crosses its RMA 14 inside 30–40 (buy) / 60–70 (sell), intraday buy | 222 F&O stocks, Groww 5-min 2020–2026 | ₹1,29,106 (sim) | — | −40% | Timing yes (+0.11% vs random), not after charges | Board |
| 15 | same, held to the sell signal | same | ₹5,32,077 (sim) | — | −36% | No (−0.59% vs random) | Board |
| 16 | Smoothed RSI + weekly and monthly RSI > 50 (sell: < 50), intraday buy | same (`runs/srsi_htf.py`) | ₹1,82,036 (sim) | — | −21% | No: safer, still below charges | **Board default filter** |
| 16 | Smoothed RSI + weekly and monthly RSI > 60, held to the sell signal | same | ₹6,92,743 (sim) | — | −29% | No (+0.01% vs random: the trend does the work) | Board setting |
| 17 | ORB exits: ½ at 1R, stop to breakeven, rest trailed ATR × 2 (5-min) to 2R, 15:15 (user's plan) | ORB F&O RVOL ≥ 5, 5 a day, 3,379 trades 2020–26 (`runs/orb_partial_study.py`) | ₹2,99,021 (sim) | — | −34% | Weaker: +0.065R vs +0.091R live, 4/7 years | Not used |
| 17 | ORB exits: breakeven at 1R on the whole position, 2R, 15:15 | same | ₹5,14,763 (sim) | — | −25% | Same as live (+0.092R), 5/7 years | Option, not adopted |
| 18 | NIFTY ORB from a video (Trading with Groww): 60-min range, 1-min close beyond it, stop at the other side, out 15:29; all 12 range × entry versions | NIFTY spot, Groww 1-min 2020–2026, futures costs (`runs/nifty_orb_video.py`) | — | — | — | No: +0 to +10 pts a trade before costs, −1.5 to −8 after | — |
| 18 | same, 60-min breakout, range > 0.5 % of the open, entry before 12:00 (the video's filters) | same, 665 trades | +₹1.67L on 1 lot (sim) | — | −₹1.87L | Thin: +3.3 pts a trade after costs, 95 % −5.7..+12.8; 2024–26 +1.0; 5/7 years; **half the profit from 12–13 Mar 2020** (+₹83k), +1.7 pts a trade without them | **Lab paper portfolio** |
| 15 | ORB · RVOL ≥ 2 + colour, no entry from 12:00 | Groww 5-min 2020–2026 (`runs/orb2_cutoff_study.py`) | ₹6,18,207 (sim) | — | −15.8% | Yes: +0.093R; late trades −0.009R | **Live book from 11 Dec 2026** |
| 15 | Dynamic rotation engine (score every 5 min, swaps 09:45–11:30, confirmed-close entries) | same (`runs/rotation_engine_study.py`) | lost the ₹2L | — | — | No: −0.013R before charges, rotated-in −0.042R | Not used |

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

**Fair re-run with the live filters** (`runs/scanner_checktime2.py`, RVOL ≥ 5, ATR 2.5–6 %, 09:30 = the opening-range
rule, R after slippage): 09:30 +0.093R (7/7 years, total 333R), 09:45 +0.114 (7/7, 348R), 10:00 +0.104 (7/7, 277R),
10:30 +0.117 (7/7, 252R), 11:00 +0.097 (7/7, 178R), 11:25 +0.071, 12:00 +0.052, 13:00 +0.045, 14:00 −0.016 (3/7).
09:30–11:00 are equal within the noise (±0.04R). Later times trade less, so the total falls quickly. **Use a fixed time,
09:30–10:30, not "whenever the page is opened".**

## 10. Second trade after a stop-out

**Rules**: after the ORB stop is hit, either take the opposite break (reverse) or the same break again (re-enter).

**Result** (2020–26): reverse −0.069R (95% −0.098..−0.040, every year negative); re-enter −0.004R. **Not used.**

## 13. ORB on the indices (`runs/index_orb_study.py`, `runs/index_orb_combos.py`)

**Rules tested**: the live index card's rule (15-min range, first break, stop at the other side capped at 0.5 ATR,
2R target, out at 15:15), traded as futures. Cost 0.04 % of price a round trip (0.07 % from Apr 2026, STT 0.05 %).
37 one-at-a-time changes, then 16 combinations of the best. Chosen on NIFTY 2020–23, judged on NIFTY 2024–26,
NIFTY BANK 2020–26 and NIFTY FIN SERVICE 2025–26 (Groww has FIN only from 2025).

**Result**: the 15-min rule makes +0.02 to +0.05R before costs and −0.08 to −0.12R after, on every index, and nearly
every year is negative. Only a longer range held up out of sample: a 60-min range makes +0.05 to +0.10R before costs on
all four sets, but −0.065R (NIFTY 24–26), −0.009R (BANK) and −0.024R (FIN) after costs. Every year since 2023 is
negative. The edge was there in 2020–21 and has faded since.
No change helped: other targets, stops, trailing stops, break-even stops, entry on a 5-min close, earlier exits,
long or short only, narrow or wide ranges, gap or 20-day-trend filters, NR4/NR7 days, or NIFTY futures RVOL (2023+).
"Against the gap" + 60 min + no target was the best on training (+0.048R) and then −0.015R on test.
**The index card now uses the 60-min range as a less-bad reference. No edge, so don't trade it.**
Follow-up (`runs/index_orb_more.py`): the stock findings don't carry over. Requiring the range colour to match helps NIFTY
a little (60 min: +0.030R on training, −0.047R on test) but hurts BANK NIFTY. There, trading *against* the colour
does better, so the colour has no consistent effect. Plan times 09:45–10:30 (30–75 min ranges) after costs: NIFTY
2024–26 −0.04 to −0.07R, BANK −0.01 to −0.02R, FIN −0.02 to −0.10R. Still no edge.
Volume stand-ins (`runs/download_index_vol.py` → `data/groww/{nifty,banknifty}_futvol_5m.csv`, `indiavix_5m.csv`;
test `runs/index_orb_vol.py`). Inputs: futures RVOL (all monthly contracts, 2020+), member-stock turnover RVOL, India VIX
level and change. **Quiet days are clearly bad.** With futures RVOL < 0.8 at 09:30, the 15-min rule makes −0.12R
(NIFTY 2020–23), −0.12R (2024–26) and −0.15R (BANK), and 0 of 14 index-years are positive. **Busy days are only
break-even.** A 60-min range with futures RVOL ≥ 1.3 makes +0.043R / +0.008R / +0.026R after costs, about 20 trades a
year per index, with CIs well across 0. Stock-RVOL and VIX filters flip sign between the training and test years. A
volume stand-in helps the index ORB only a little, and still not enough to trade.

## 14. Stock ORB: the sell (short) side (`runs/stock_short_study.py`, `stock_short_account*.py`)

**Tested**: in-play F&O stocks (RVOL ≥ 5, ATR 2.5–6 %), 2020–26, cost 0.16 % a round trip (charges + 0.05 % slippage
per fill). Changes to shorts only, chosen on 2020–23, judged on 2024–26.

**Result**: shorts are the stronger half. They make +0.07R (2020–23) and +0.10R (2024–26) a trade after costs, against
+0.01R and +0.04R for longs. With shorts switched off the strategy is about break-even. **No exit change beat the
current one in both periods**: other stop caps (0.25 ATR −0.11R), a mid-range stop, 1 / 1.5 / 3R or no target,
break-even at 1R, earlier exits, entry on a 5-min close.
The clearest pattern was the colour of the 15-min range. Red-range shorts make +0.11R / +0.14R and green-range shorts
make +0.01R / +0.02R. Gap up, above the 20-day SMA and up over the last 5 days point the same way: shorting a failed
rally works best. Red range + gap up gave +0.17R in both periods, and adding RVOL ≥ 8 gave +0.18R / +0.29R on fewer trades.
**But at top 3 a day, dropping green-range shorts lowers the total** (growth ×4.3 vs ×5.8). They are still slightly
positive, and on most days there are 3 or fewer candidates, so nothing better takes their place. Ranking them first
changes nothing for the same reason. Requiring the range colour to agree on **both** sides (longs only after a green
range too) gives +0.097R vs +0.067R a trade, 7/7 years and a smaller worst fall. It earns more in 2020–23 but about the
same total in 2024–26 (+95R vs +97R) with 22 % fewer trades. **Sell rules left as they are.**
**On the scanner (4 Dec 2026)**: every card shows its range colour ("red range" / "green range", struck through when
it is against the trade). *More settings → Range colour → Must match* (`ScanConfig.range_color = "match"`) keeps only
red-range sells and green-range buys. If the other side breaks first, the stock is skipped for the day, and before a
break the plan shows only the colour's side. Off by default.

## 15. ORB · RVOL ≥ 2 book: range colour and slot refills (`runs/orb2_introspect.py`, `orb2_filters.py`, `orb2_refill_study.py`)

**Tested**: the Watchlist / automatic book (RVOL ≥ 2, ATR 1.5–6 %, the 5 loudest a day, lock exit: no target, stop to
2R at 2R then each 0.5R), ₹2L fixed sizing, Groww charges + 0.05 % slippage a fill, 2020–26. Rules as real books
(filter first, then the 5 loudest), chosen on 2020–23, judged on 2024–26.

**Result**: the live book makes +0.065R a trade before charges but only +0.015R after (charges are 77 % of the gross;
2024–26 after charges −0.003R). Trades with the 15-minute range's colour make +0.088R (7/7 years), against it +0.005R
(0/7). **Range colour must match**: +0.087R (95 % +0.056..+0.12), 2024–26 +0.021R after charges, ₹2L → ₹5.83L vs
₹4.10L, worst fall −17.7 % vs −30.5 %, 7/7 years up vs 4/7, ₹1.9L less in charges. A higher ATR floor (2.5 %) did not
hold once slots refill (−₹1.23L in 2025). **Refilling a freed slot** with the next valid stock by RVOL (rechecked
every 5 minutes to 15:05) lost in every version: the refill trades make 0.00–0.03R before charges (lower RVOL, late
breaks), so after charges they cost ₹44k–₹2.2L, and the worst fall deepens to −44…−80 %. **From 10 Dec 2026 the
book and its automatic trading use the colour rule; freed slots stay empty** (the next 5 are only shown).

**Entry cut-off** (`runs/orb2_cutoff_study.py`, the colour book): the 311 trades that filled at or after 12:00 made
−0.009R before charges (−₹4.9k) and −₹34.8k after. No entry from 12:00: +0.093R a trade, ₹2L → ₹6.18L vs ₹5.83L,
worst fall −15.8 % vs −17.7 %, 2024–26 +0.077R, but 6/7 years (2022 −₹0.4k vs +₹2.2k). Before 13:00 is about the
same (₹6.18L, 7/7); before 11:00 or 10:30 cut good trades (₹5.34L, ₹4.70L). The gain is the charges of late trades
that make nothing. **From 11 Dec 2026 the book, its Lab copy and its automatic trading take no entry from 12:00.**

**Refills with the 12:00 cut-off** (`runs/orb2_refill_noon_study.py`, user, 10 Dec 2026; the order server's opt-in
refill): a slot freed before 12:00 goes to the next stock by RVOL (ranks ≤ 25) whose range is still untouched, at most
N a day. No refill: ₹2L → ₹6.18L, worst fall −15.8 %. Up to 1 a day: ₹5.50L, −18.4 % (458 refills, −0.030R before
charges, −₹68.5k after); 2: ₹5.36L, −20.4 % (715, −0.012R, −₹82.7k); 3: ₹5.18L, −21.9 % (831, −0.014R, −₹1.00L);
5: ₹5.48L, −20.1 % (904, +0.008R, −₹70.0k). Every cap ends lower with a deeper fall; refill trades are near 0R
before charges (2024–26 +0.02–0.04R, still below their charges). **Refill stays opt-in and off by default.**

**Refills re-ranked by RVOL up to now** (`runs/orb2_rerank_study.py`, `orb2_rerank_sweep.py`, user, 10 Dec 2026): when a
slot frees at time T, rank the waiting stocks by cumulative volume to T over the 20-day mean to the same candle, and
take the best one with that RVOL ≥ a threshold. Same book as above (before the strong-red rule), no refill ₹6.18L.
RVOL-now ≥ 2: ₹5.67–5.87L (refills +0.01–0.02R, −₹31k to −₹51k); 2.5: ₹6.13–6.28L (−₹6k to +₹10k; 2020–23 negative);
3: ₹6.31–6.38L (+₹13k to +₹20k; 2020–23 negative); **3.5: ₹6.75–6.96L, −13.6–14.1 %, 7/7, +0.16–0.17R, both halves
positive**; 4: ₹6.11–6.25L (−₹8k to +₹6k); 5: ₹6.31–6.43L (+₹13k to +₹24k). Re-ranking cuts the loss of a 09:30-rank
refill, but the gain is a lone peak at 3.5 between two near-flat neighbours, and 2025 loses at every threshold:
the mean over all 15 cells is about +₹21k in 7 years (+₹9k without 3.5). Too close to noise for real
orders; **from 11 Dec 2026 a shadow-only test** (user): in shadow, next in line is rebuilt at each 5-minute close
until 12:00 from a Yahoo rescan by RVOL to now (≥ 3.5, ATR 1.5–6 %, colour and strong-red rules, range untouched),
and the opt-in refill takes from it; real orders never refill.

**Refills from the whole F&O list** (`runs/orb2_refill_wide.py`, user, 16 Dec 2026; same book as above, ≤ 3 a day):
searching every stock for one still inside its range instead of the top 25 by RVOL to now adds few refills (bar 0.1:
1,073 vs 1,005; bar 3.5: 312 vs 311) and changes little: bar 0.1 ₹5.66L vs ₹5.62L (refills −₹52k vs −₹56k), bar 3.5
₹6.90L vs ₹6.93L (+₹72k vs +₹74k); no refill ₹6.18L. The bar decides, not the list's length. The order server's
shadow refill searches the whole list from 16 Dec 2026 (15 Dec: all 20 of its top 25 had left their range by 09:44).

**Dynamic rotation engine** (`runs/rotation_engine_study.py`, user's design, 10 Dec 2026): a 100-point score every
5-minute close (RVOL, RVOL persistence, VWAP side, confirmed close beyond the range, retest, NIFTY direction, volume
expansion), entries only after a confirmed close (filled at the next open), swaps of stocks without an open trade from
09:45 to 11:30 (score < 65 → a stock ≥ 75; else one ≥ 15 more, confirmed, VWAP-aligned, RVOL > 2; 5-minute cooldown;
11:00–11:30 only ≥ 90). **Loses before charges**: −0.013R a trade, 9,143 trades, 5,836 swaps; the 5,182 rotated-in
trades −0.042R. The confirmed-close entry alone (09:30 five, no rotation) is weaker than the stop entry (+0.043R vs
+0.065R, ₹1.48L vs ₹4.10L after charges). 15-minute checks, no reuse of finished slots, entries to 14:00 and stricter
swaps all stay at or below 0R; 0.10 % slippage gives −0.086R. **Not used**; the Watchlist's Rotation book is a forward
test of a simpler version.

**Shorts: why they stop out, and the strong-red rule** (`runs/orb2_short_study.py`, `orb2_short_rules.py`, user,
10 Dec 2026). Over 2020–26 the shorts are not the weak side: 2,282 shorts +0.089R (stopped 33 %) vs 2,973 longs
+0.085R (40 %); 2024–26 shorts +0.111R vs longs +0.041R. They lost in Jun and Aug 2026 (−0.30R, −0.22R), then won
Sep–Nov. Stops are real misses, not noise: 69 % of stopped shorts never reached 0.5R in favour, 16 % stopped within
10 minutes. As whole books (longs unchanged; a dropped short leaves its slot empty): stop 0.75 / 1.0 / 0.35 ATR
₹4.88L / ₹4.07L / ₹5.28L vs ₹5.90L; entry 0.1 / 0.2 ATR below the low ₹4.40L / ₹4.15L; lock from 1.5R / 1R ₹5.62L /
₹5.01L; shorts only when NIFTY's 09:15–09:30 is red ₹4.63L, only when NIFTY is below yesterday's close ₹4.43L; no
shorts ₹4.09L. Breakeven at 1R for shorts ₹6.29L (small, not used). **A red range that closed off its low** (above its
lowest 30 % at 09:30: buyers already in) gives shorts of about 0R before charges, negative in 4 of 7 years; sells only
after a strong red range: shorts +0.118R (2020–23 +0.091, 2024–26 +0.150), 20–40 % cut-offs all better. With the
colour rule and the 12:00 cut-off: +0.104R a trade vs +0.093R, ₹2L → ₹6.79L vs ₹6.18L, worst fall −12.5 % vs
−15.8 %, 7/7 years vs 6/7 (2026 to 26 Nov ₹23k vs ₹45k). The same rule for longs (a green range closed in its top
30 %) is worse (₹4.39L), and the cut-off was found on the same data, so expect less. **From 11 Dec 2026 the book, its
automatic trading and next in line sell only after a strong red range.** **Removed from 19 Dec 2026 (user, 18 Dec): every red
range's sell is taken again, against the backtest above (₹6.18L vs ₹6.79L, worst fall −15.8 % vs −12.5 %).**

**Colour rule removed from 22 Dec 2026 (user, 21 Dec)**: ORB · RVOL ≥ 2 (the paper book, its real orders, next in line
and the orb2 forward tests) trades the side the range breaks first again, whatever its colour; days up to 21 Dec keep
it (`colour_until`). Against the 7-year backtest that brought it in (`runs/orb2_filters.py`): with it +0.087R a trade,
₹2L → ₹5.83L, worst fall −17.7 %, 7/7 years up; without it +0.065R, ₹4.10L, −30.5 %, 4/7. The shadow `master` keeps it.

**Ranking (10 Dec 2026)**: the Watchlist's ORB books ranked on today's volume *so far* (`scanner` RVOL), so a stock
that got loud after its breakout joined a book later in the day (JSWENERGY on 10 Dec: #1 at 13:00, never in the 09:31
real-order list). That is the look-ahead that turns the 7-year RVOL ≥ 2 result from ₹1.63L into ₹66L. The books now
rank on the opening range's volume (`rvol_window: "or"`), as the backtests and the real-order plan do, so the 5 are
fixed at 09:30; each day keeps its 09:31 list, and stocks loud only later are shown as late movers, never traded.
Paper days before 11 Dec were booked with the old ranking: read them as inflated.

**10-minute range, picked at 09:25** (`runs/orb2_or10_study.py`, 11 Dec 2026; live rules, entries to 12:00): RVOL,
colour and strong-red from 09:15–09:25, entries from 09:25: ₹2L → ₹4.94L, worst fall −30.1 %, 4/7 years, +0.159R
(test +0.122R) vs the 15-minute range's ₹6.84L, −12.4 %, 7/7. From 16 Dec 2026 a shadow-only forward test on the
order server (strategy `orb2_10`, "ORB · RVOL ≥ 2 · 10-min range", planned at 09:26; Live refused).

**Both ways** (`runs/orb2_both_ways_study.py`, user, 16 Dec 2026: "whichever way it breaks first, trade it; if it
later breaks the other way, trade that too"). Live book (entries before 15:00), ₹2L after charges: colour + strong-red
rules ₹6.52L, −15.3 %, 7/7; the first break any way ₹4.18L, −28.8 %, 4/7; **both ways ₹3.04L, −52.8 %, 4/7** (1,071
second trades −0.013R, −₹1.15L); the live book plus the other way after its trade ₹5.97L, −16.7 % (653 second
trades 0.0R, −₹56k, 2024–26 −0.045R). As §10 (reverse −0.069R). **Not used.**

**1-minute range, 09:15–09:16** (user, 16 Dec 2026; `aitrader/first_minute.py`): RVOL is the first minute's volume
vs the same minute's 20-session average, the colour and strong-red rules from that candle, the plan at ~09:16.
**Not backtested**: the history is 5-minute candles (the shortest range tested, 5 minutes, made ₹3.61L vs ₹6.84L for
15). A shadow-only forward test from 16 Dec 2026 (strategy `orb2_1m`, run beside the others; Live refused).

**Win rate vs profit, and the master strategy** (`runs/master_study.py`, user, 17 Dec 2026: "a bot with the best
rules, always profitable, high win ratio"). Live book (entries before 15:00), ₹2L, after charges, 2020–26, 4,679
trades: lock exit ₹6.52L, 46.2 % winners, PF 1.10, worst fall −15.2 %, Sharpe 1.09, 7/7 years, 52/83 months up.
**Higher win rates cost money**: half off at 1R 53.8 % winners but ₹2.38L, −49.3 %, 3/7; a 1R target 54.3 %, ₹2.42L,
−43.7 % (2023–24 lose); 1.5R 48.5 %, ₹5.15L; 2R ₹6.29L; 3R 44.5 %, ₹6.99L, −13.8 % (≈ the lock). Small wins don't
pay the ₹4.5L of charges. **Day breakers lose**: no entry after 1 / 2 / 3 stop-outs ₹5.01L / ₹5.97L / ₹6.47L; after
−1R / −2R closed ₹5.10L / ₹6.18L (a bad morning doesn't predict the afternoon's trades). **VIX** (at 09:25): every band
is positive (VIX ≥ 20 best a trade: +0.097R net, 48 % winners), no band alone beats trading every day. **Breakeven at
1R, then the lock: ₹6.83L, worst fall −12.3 %, Sharpe 1.22, 7/7, 53/83 months**, 40.9 % winners (breakeven exits lose
their charges); better in 4 of 7 years (2021, 2023–25 lower), so a small gain. From 17 Dec 2026 a shadow-only forward
test on the order server: strategy `master` ("Master · ORB · RVOL ≥ 2 + breakeven"), orb2's picks and rules with the
stop moved to the fill at 1R.

**NIFTY 500 instead of the F&O list** (`runs/download_n500.py`, `runs/n500_study.py`, user, 17 Dec 2026). The 283
NIFTY 500 stocks outside F&O downloaded from Groww (5-min, 2020 → 16 Dec 2026) and the live book (entries before 15:00)
run on each list, ₹2L after charges: F&O ₹6.25L, −15.6 %, 7/7 years, +0.046R net; **NIFTY 500 ₹2.10L, worst fall
−62.8 %, 2/7 years** (2020 +₹1.88L, 2021 +₹62k, then every year down: 2026 −₹1.21L), ~0R net; 61 % of its trades are
outside F&O (their RVOLs are far higher: results and news on quiet stocks, so they take most slots). The stocks
outside F&O alone lose: −0.040R net, below zero by 2023. At 0.10 / 0.15 % slippage (wider spreads on smaller stocks)
NIFTY 500 loses everything; with the master's breakeven ₹3.42L, −35 %. **The F&O list stays.** (Today's lists over
the whole period: survivorship bias in both.)

**Enter after a 5-minute close beyond the range** (`runs/orb2_close_entry_study.py`, user, 15 Dec 2026: "don't trade
at 09:30, trade after the 5-minute candle close"). Live rules, entries before 15:00, ₹2L, after charges and slippage:
stop order from 09:30 (paper book) ₹6.52L, −15.3 %, 7/7, +0.099R; re-arm (real orders) ₹5.34L, −16.5 %, 5/7; **every
entry after a close beyond, at the next open: ₹1.14L, worst fall −71.3 %, 2/7, +0.032R** (the entry is a median 0.17R
past the trigger and the 09:30-candle trades turn to −0.007R); only the 09:30 candle waiting for its close: ₹4.91L,
−20.5 %, 6/7. Waiting for the close gives up the move that pays the book. **Not used for real orders**; from 16 Dec 2026 a shadow-only forward test on the order server (strategy `orb2c`, "ORB · RVOL ≥ 2 · close entry": orb2's picks and rules, entry at the open after a 5-minute close beyond the range; Live refused).

## 16. Judge at the close, trade the next open (`runs/eod_next_open_study.py`; book `aitrader/gapsell5.py`)

**Tested** (user, 10 Dec 2026): signals known after day D's close (F&O, ATR 1.5–6 %, day volume ≥ 2× its 20-day
average), entry at D+1's 09:15 open, stop 0.5 ATR, the lock exit or square-off at 15:14, the 5 loudest a day, ₹2L
fixed sizing, Groww charges + 0.05 % slippage, Groww 5-min 2020–26 (16 glitch rows dropped).

**Result**: buying at the open loses in every version (closed at the high −0.11R, closed strong then gapped down
+0.02R, buy every stock −0.145R); trend and fade on the close, big days and the last hour all lose (−0.02 to −0.10R,
0/7 years). Selling every stock at the open +0.02R (below charges). **One pattern holds: sell at the open a stock
that closed in the lowest 30 % of its day on heavy volume and then gapped up more than 0.3 %**: 2,965 trades, +0.163R
(2020–23 +0.184, 2024–26 +0.131), ₹2L → ₹8.8L, worst fall −8.3 %, about 2.5 a day. It holds at every cut-off
(volume ≥ 1.5× +0.18R, ≥ 3× +0.20R, ≥ 5× +0.27R; gaps 0.3–1 %, 1–2 %, > 2 % all positive). But **2026 lost**
(−0.03R, −₹53k, 8 of 11 months), it needs the opening price (0.10 % slippage a fill halves it, 0.15 % erases it), and
the mirror (buy after a strong close and a gap down) does not work. **From 11 Dec 2026 a paper-only book on the
Watchlist ("Gap-up sell"): the watch list is built after each close, sold at the next 09:15 open on a gap up.**

## 17. EMA 9/21 + RSI 50 + above EMA 20 + bullish candle, 15 min (`runs/ema921_study.py 15`)

User's setup (15 Dec 2026), their VWAP condition left out. Buy on a closed 15-minute candle where EMA 9 > EMA 21,
RSI 14 > 50, close > EMA 20 and close > open all hold (and did not on the candle before); entry at the next open, stop
at the 5-candle swing low, square-off 15:15, no signal from 15:00. 221 F&O stocks, 2020–26, 0.10 % round trip.

| Exit | Trades | Win % | Net % a trade | vs random | Years up | 2025–26 | ₹2L, 5 slots |
|---|---|---|---|---|---|---|---|
| EMA 9/21 cross back + swing stop | 291,938 | 34.7 | −0.103 | −0.006 | 0/7 | −0.082 | ₹5k |
| + 1:2 target | 321,039 | 36.5 | −0.108 | +0.003 | 0/7 | −0.088 | ₹5k |
| close back under EMA 20 + swing stop | 393,569 | 27.8 | −0.099 | −0.002 | 0/7 | −0.085 | ₹5k |
| Sell mirror, cross back + stop | 285,483 | 39.4 | −0.057 | −0.001 | 0/7 | −0.068 | ₹15k |

Before charges every exit makes about 0 % a trade (−0.003 to −0.008 %), the same as entering at random through the
same exits: the four conditions together pick nothing. The setup fires about 15 times a stock a month, so charges
take the whole account. Every year loses. **No edge; not built.** (Like §3, EMA 9/21 + RSI 50 on NIFTY daily, and
the EMA 5/15 + RSI intraday rules.)

**Filters** (`runs/ema921_filters.py`, chosen on 2020–24, checked on 2025–26): RVOL to the signal ≥ 1.5 / 2 / 3 / 5,
1-hour trend, daily trend, NIFTY 15-minute trend, before 11:00 / from 13:00, stop ≥ 0.5 / 1 %, stretch above EMA 20,
RSI ≥ 60 and combinations. None is net positive in either half (best test −0.03 % after charges). Volume flips sign:
RVOL ≥ 3 is −0.095 % gross in 2020–24 and +0.061 % in 2025–26, so it is not a stable selector here.
**1-hour candles, held overnight** (`runs/ema921_study.py 60`, delivery 0.25 %): the cross-back exit makes +0.31 % a
trade after charges, +0.27 % vs random, 6/7 years, but it fades every year (2020 +0.77, 2023 +0.56, 2024 +0.37, 2025
+0.07, 2026 −0.11; test half −0.02 %) and the ₹2L, 5-slot account ends at ₹1.36L, worst fall −57.5 %. The sell mirror
loses every year. **Neither version is built.**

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
