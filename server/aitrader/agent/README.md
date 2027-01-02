# The trading agent: trade by rules, learn from every trade

The plan from 23 Dec 2026 (user: "learn from last trade and improve on that"; 24 Dec: "trade and learn using rules and
modify after learning"; "take use of rsi60 rules also and during keep updating rules and if need add other indicators or
rules if it is increasing profitability"). The simulator of it: https://claude.ai/artifact/5jzvF2tcPPAi3TUo3nochc (a made-up market).

**Dr. Kungfu Panda** runs it **during market hours, as it would run live** (`panda_live.py`, in the publisher, on the
event bus): the moment one of the ORB · RVOL ≥ 5 book's picks breaks its range (`breakout.started`) or an RSI 60 signal
comes (`signal.on`), it decides through the stages; the manager then follows every signal on the live price (every 5 s)
to its stop, its 2R target or 15:14, then the journal and the coach. After 16:20 the day is closed (the weekly exam on
Fridays, the live switch). A day the live run missed is replayed from its last saved scan (`breakouts.py` replay, `panda.py` catch_up). Every signal
keeps a trace, one line a stage. Two modes:
**paper** (₹2,00,000) from day one, and **live**, which switches on by itself once paper makes money (30 trades, up
overall and over the last 20 days) and is **shadow only**: sized on the owner's Groww cash, the order it would send is
written in the trace, and nothing is ever sent (no broker call is imported). Owner routes (order service, read only but the switch): GET
/orders/agent, POST /orders/agent/live {mode: auto|off}, which writes runs/agent/settings.json; only the publisher writes
the book. The app's screen: android/src/app/agent.tsx (Home and Account, owner only).
Not wired yet: the News step's results days, and the candidate indicators (they need each stock's candles).

## The index agent

`index_agent.py` (user, 30 Dec 2026: "add one agent for index also who use macd+rsi and only 5 and 15 min signals"): NIFTY 50
and BANK NIFTY on the Index tab's confirmed MACD + RSI signals, 5 and 15 minutes only, each a source of its own. The same
manager, journal, coach, exam and guard. Since 2 Jan 2027 each index is a book of its own ("two section one for nifty 50 and other is
bank ... both with their owon capital"): ₹2,00,000, 3 trades a day, one at a time, its own scores and rules.
Since the same day its paper money is an option's (below); R, the guard and the lessons stay the index's.

**Real trades** (user, 30 Dec 2026: "add live where it will use my groww account wallet money and place live on human confirmation
or auto (dynamic switchable)"): `../index_live.py`, in the order service. Off, Confirm (the owner taps Place within 3 minutes) or
Auto, changed at any time; one lot of the option the signal names, only when its estimated loss fits the chosen share of the
option balance. The agent itself stays paper and knows nothing of it.

The rule before any learning, 2020 to 4 Dec 2026 (`runs/index_agent_study.py`, costs 0.025 % a round trip):

| | Signals | Before costs | After costs |
|---|---|---|---|
| 5 min | 17,205 | +0.011R | −0.106R ± 0.017 |
| 15 min | 5,376 | +0.049R | −0.022R ± 0.025 |
| With the guard | 4,405 | −0.024R | −0.103R ± 0.032 |

**Trailing SL** (user, 30 Dec 2026: "in agent for index add stop loss trailing what best for it"; `runs/index_trail_study.py`, 54 ways
on 21,508 signals to 15:15): from +1R the SL follows 3 ATR (5-minute candles) behind the best price, no target. After costs:

| | 2R target, fixed SL (before) | Trailing 3 ATR, no target | Difference |
|---|---|---|---|
| 5 min | −0.107R | −0.066R | +0.041R ± 0.013, better in 6 of 7 years |
| 15 min | −0.022R | −0.020R | +0.002R ± 0.013, none |

Trailing with the 2R target kept, breakeven stops and tight trailing (0.5R to 1R, 2 ATR) made little or no difference. A fixed SL with no target did
as well as this one. Still a loss either way. Real trades follow the same SL.

**SL of 0.2 % or more, trend and zones** (user, 2 Jan 2027). As fixed rules on 2020-26, one book, R a trade after costs
(`runs/index_rules_study.py`, `runs/index_zone_trend_study.py`):

| | Trades | After costs |
|---|---|---|
| Before | 4,544 | −0.069R ± 0.036 |
| No SL closer than 0.2 % | 4,330 | −0.032R ± 0.031 |
| + one trade a day on each index | 3,362 | −0.052R ± 0.036 |
| + 1-hour and daily trend both agree | 2,274 | −0.043R ± 0.042 |
| + SL and target from the zones | 2,371 | −0.056R ± 0.035 |

Only the first is a rule (guard). "i want agent decide based on the trades it take": the trend and the zones are traits the scores and the
exam learn from, and the zone SL and target a second plan, compared every Friday. Two books, run through 2020-26 by the agent's own code
(`runs/index_learn_study.py`): no learning −0.023R ± 0.028 a trade (−122R), learning with trend and zones −0.015R ± 0.036 (−43R), with the
two plans too, as built, −0.030R ± 0.032 (−96R). No difference between them is proven, and all lose.

**Three checks** (user, 2 Jan 2027: "use which every indicator if needed"; `runs/order_block_study.py`, `order_block_pick.py`,
`index_learn_checks.py`): outside the first 30 minutes' range, ADX 14 under 25, the last 30 minutes' futures volume the trade's way. The best three of
26 on 2020-23. With all three +0.063R ± 0.060 a trade over 1,671 trades (without −0.032R), 2024-26 alone +0.053R ± 0.090; two books
learning as built +0.059R ± 0.051. Most of it is from 2020 and 2026, and costs twice as high leave nothing: promising, not proven. Order
blocks (Flux Charts' rules) turned price no more often than random bands. Signals the checks refuse are followed but teach the scores nothing.

**Options** (user, 2 Jan 2027: "but i am trading in options"; `paper_option.py`): one lot of a call or put about 1 % in the money, bought at Groww's ask and
sold at its bid when the index trade ends. The agent's trades of 2020-26 on real 5-minute premiums, today's lots and charges, ₹ a trade
(`runs/index_option_trades.py`, `index_option_pct.py`, `index_option_report.py`; no learning; 113 of 1,690 lacked a price in the first two rows):

| Strike | Trades | After charges | Total | Worst fall |
|---|---|---|---|---|
| At the money | 1,577 | +85 ± 199 | +₹1,33,000 | −₹1,35,000 |
| 250 (NIFTY) / 600 (BANK NIFTY) points in | 1,577 | +204 ± 270 | +₹3,22,000 | −₹1,42,000 |
| 1 % in, as built | 1,631 | +161 ± 249 | +₹2,62,000 | −₹1,32,000 |

Not proven: 2020 and 2026 made more than all of it. Real trades (`index_live.py`) still buy the at-the-money option the signal names.

The MACD + RSI rule itself has no edge; 5 minutes loses to its costs. Paper shows whether learning helps.

## The workflow

```
 1 Scout       two sources of signals:                (both exist)
                 orb5   breakouts at 5x volume or more   breakouts.py, from the saved scan; orb945 the same on the 09:30-09:45 candle
                 rsi60  RSI 14 above 60 on M, W, D, 5m   rsi60.py
 2 Analyst     score = expected R from past results   learning.Scores.expect()            (here)
 3 News        results day or bad news? can only say no   news.py + Claude Haiku (exists)
 4 Risk guard  3 trades a day, stop the day at -2R    learning.Guard  (fixed: learning can't change it)
 5 Trade       paper, or shadow, or you confirm       intraday5 books / autotrade.py shadow (exists)
 6 Manager     stop, target, out by 15:15             orb_steps.py / the books (exists)
 ---------------------------- learning loop ----------------------------
 7 Journal     every signal, taken or skipped, with what it made or would have made
 8 Coach       small lesson after each signal: nudge the scores, at most 0.03 each   Scores.nudge()
 9 Exam        weekly: rules from the last 40 days must beat the old ones by 1R
               on days neither was built from, or the old rules stay               propose() / exam() / adopt()
```

## v1: what it starts with

| | orb5 (breakouts) | rsi60 |
|---|---|---|
| Which | F&O, RVOL ≥ 5, daily ATR 2.5–6 % at 09:30, loudest first | RSI 14 above 60 on month, week, day and 5 min; open above ₹200 |
| Entry | 0.05 beyond the 09:15–09:30 range, the side broken first | the 5-minute candle's close when all four pass |
| Stop | the range's other side, at most 0.5 ATR | 0.05 below the lowest low of the 15 minutes up to it |
| Target, exit | 2R; else out at 15:14 | 2 × the risk; else out at 15:15 |

**rsi60 is traded on paper since 2 Jan 2027** (user: "in stock in agent only take stocks in rsi who potential is more than 30"): only signals with more
than ₹30 from the entry to the target (`panda.LEAST`), 3 a day of its own so that the breakouts keep theirs. A smaller one is followed but teaches
nothing. In its first 6 days the 220 signals over ₹30 made −0.14R each, the 379 others 0.00R: the owner's choice, not a tested edge.
The exam may still switch it off.

**Its own ₹2,00,000 for each strategy** (user, 2 Jan 2027: "give each strategy its own 2 lakh"): `purses` in the book, 1 % of a strategy's own money at risk
a trade, so one's losses never change another's size. "Paper" is the three together.

**Breakouts at 09:30 and 09:45** (user, 2 Jan 2027: "in breakout if use 9.45 window", "show their result also like traded strategy 9.45 and rsi"): `breakouts.py`
picks the 5 loudest stocks itself from the every-stock scan, each window with its own 3 trades a day. The agent read the ORB · RVOL ≥ 5 book before, which was
switched off on 24 Dec 2026: its only three "breakouts" (+₹11,930) were one dead plan of BOSCHLTD. That week was replayed with today's rules; a replayed
day is marked and doesn't count for switching live on. A break in the first 5 minutes after the window is not traded, as the scan is 3 minutes late
(`runs/orb_late_entry_study.py`, 2020-26, R a trade after charges, the day's first 3):

| | all breaks, on time | early ones entered late | early ones skipped (used) |
|---|---|---|---|
| 09:15-09:30 | +0.041 | +0.005 | +0.033 ± 0.049, worst fall 34R |
| 09:30-09:45 | +0.069 | +0.029 | +0.098 ± 0.059, worst fall 20R |

RSI 60 at the same size and charges: −0.240 ± 0.034.

**09:30 from the live feed** (user, 2 Jan 2027: "but now we are getting data with the event right at 9.30"): the 09:30 picks are made at 09:30:02 from Groww's
feed, so its early breaks are entered on time (the first column). Compared with the candles on 30, 31 Dec and 1 Jan: the same stocks, highs and lows
(the minutes before the feed opened taken from the candles; live they come from Groww's day high and low). The 09:33 scan checks them and logs the
difference. If the feed is incomplete, breaks count from 09:35. The 09:45 window stays at 09:50: its early breaks made less than the later ones.

**Trailing SL for stocks** (user, 2 Jan 2027: "use it"): `panda.TRAIL`, moved as each 5-minute candle ends, no target. Breakouts: at 2R the SL goes to 2R, then
up each 0.5R (+0.092R a trade on 3,379 of 2020-26; the 2R target +0.091R; closer trails +0.013R to +0.070R). RSI 60: from 1R, 1R behind the best price.
On 67,037 signals over ₹30 of 2020-26 (`runs/rsi60_trail_study.py`, after a flat 0.05R): the day's first 3 −0.113R each against −0.163R with the
2R target, every signal −0.053R against −0.081R. Better in both halves, and still a loss with every exit tried. A day the live run missed is replayed with
the 2R target. What follows is how rsi60 began.

**orb5 is traded from day one; rsi60 starts in watch mode** (user, 24 Dec 2026: "not necessarily need to use rsi60,
use as needed, can modify based on results"): its signals are scored and journaled with what they would have made,
but not traded. It is switched on only when its last 40 days show at least +0.05R a signal over 48 signals or more,
and it passes the exam; switched off again below −0.15R. rsi60 has shown no edge so far (−0.07R a trade on the
board's rules; an ML picker on 2020–26: none), so it may well stay watched. Any source added later starts the same way.

Both sources: no trait stopped, every signal with a score of −0.10R or more (scores start at 0, so all of them),
results days skipped by News, and the shared risk guard (3 trades a day, stop the day at −2R; across both then, each apart since 2 Jan 2027).

## How it learns, and why slowly

| When | What changes | Limit |
|---|---|---|
| After each signal | The scores of its source: the average signal and each trait move toward the result | 0.03 per signal, scores within ±0.6 |
| Every week, per source | One proposal at most, the surest kind first: switch the source off or on; stop (or start again) taking a core trait; use or retire one candidate indicator | From the last 40 days: a source 48 signals, a trait 24, an indicator 40; average below −0.15R |
| Before a proposal is used | The exam on unseen days | +1R over the old rules; a new indicator +2R and better in both halves |
| Never | The risk guard: 3 trades a day and a stop at −2R, for each source apart | Fixed in code |

## New indicators: watched first, used only with proof

Every signal records candidate indicators from day one (`traits.candidates()`): price against VWAP, 15-minute EMA 9 /
21 against the trade, gap size, 5-minute RSI stretched, ADX trending. They change nothing until one passes:
its bad side averages below −0.15R over 40 signals and 0.20R worse than the source's other signals, and the new rules
make 2R more than the old on the unseen days, in both halves. One new indicator a week at most, three in use at most,
and one that stops losing is retired the same way. More candidates can be added to `CANDIDATES` at any time: they
start in watch mode. Trying many indicators finds some that look good by luck; the stricter path is what keeps those
out.

Skipped signals are journaled with what they would have made, so a trait that was stopped can be taken again
when the market changes. One loss changes almost nothing: a good rule still loses often, and an agent that rewrites
itself after every loss mostly learns luck.

## Traits of a signal (`traits.py`)

Time (before 10:00, 10:00 to 11:00, after 11:00), volume (5 to 8x, 8x or more), with or against the market (NIFTY's
move since the open), stop size (under 0.6 %, 0.6 % or more), results day. Each signal has one of each, plus
`results` when the company reports that day (the News step skips those; the rules never need to).

## Why no LangGraph

The steps are fixed, not chosen by a model: a pipeline of rules with one narrow Claude call (News can only say
no). The event bus (`aitrader/events.py`) already queues, retries, logs and replays. LangGraph would add LangChain
and its dependencies to a 1 GB droplet, and a second way of running steps beside the bus. The learning is small pure
maths, easy to test and to replay on past days.

## Build order

1. **Backtest** (next): replay 2020-26 ORB breakouts through the scores, the weekly proposals and the exam, walking
   forward day by day, against taking every signal. Go on only if it beats that after costs.
2. **Shadow**: run it live on paper next to the books, journaling every signal (Supabase `events`, `ai.note`).
3. **You confirm**: its trades as suggestions in Telegram (Place / Skip); the order service only after your tap.

On real data the best rule so far (breakouts at 5x volume or more) made only about +0.05 to +0.09R a trade before
costs, so expect learning to be slow and its gains small.
