import { CalendarClock, CircleDot, Eye, NotebookPen, Sprout, X } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { Stagger } from "@/components/dash/motion"
import { Hero } from "@/components/layout"
import { RuleDiagram, type Rule } from "@/components/rule-diagram"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"
/*
 * The app explained in plain words: what it is, every strategy step by step with its best tested result, when the data
 * updates. Numbers come from STRATEGIES.md and the backtest notes (real Groww / Yahoo candles, after charges where an
 * account was simulated). Keep them in step when a backtest is re-run.
 */

type Verdict = "paper" | "thin" | "track" | "journal" | "filter" | "watch"
const VERDICT: Record<Verdict, { label: string; icon: typeof Sprout; cls: string }> = {
  paper: { label: tt("The one real edge · paper-trading it"), icon: Sprout, cls: "bg-gain/15 text-gain" },
  thin: { label: tt("Small edge, with caveats"), icon: Sprout, cls: "bg-mustard/25 text-foreground" },
  track: { label: tt("Track only · no edge per trade"), icon: Eye, cls: "bg-muted text-foreground" },
  journal: { label: tt("Being paper-tested now"), icon: NotebookPen, cls: "bg-muted text-foreground" },
  filter: { label: tt("Used as a warning light only"), icon: CircleDot, cls: "bg-muted text-foreground" },
  watch: { label: tt("Watch only · no edge after charges"), icon: Eye, cls: "bg-loss/10 text-foreground" },
}

interface Strategy {
  id: string
  name: string
  page?: { to: string; label: string }
  verdict: Verdict
  idea: string
  steps: string[]
  result: { became: string; period: string; perYear?: string; worst?: string; nifty: string }
  honest: string
}

// each strategy card's annotated "how the rule reads a chart" picture
const RULE_OF: Record<string, Rule> = { orb: "orb", gfs15: "gfs15", rsidiv: "rsidiv", emascan: "ema", srsi: "srsi", golden: "golden" }

const STRATEGIES: Strategy[] = [
  {
    id: "orb",
    name: "ORB Breakout (opening range)",
    page: { to: "/scanner", label: tt("ORB page") },
    verdict: "paper",
    idea: "Some stocks wake up unusually busy in the morning. When such a stock breaks out of its first 15 minutes of trading, it often keeps going that way for the day.",
    steps: [
      "At 09:30, note each stock's highest and lowest price between 09:15 and 09:30. That band is the “opening range”.",
      "Keep only stocks that are unusually busy: at least 5 times their normal volume for that time of day.",
      "Keep only stocks that move a normal amount: an average daily swing of 2.5% to 6%, a price of at least ₹100, and not banned from F&O trading that day.",
      "Plan a buy just above the range, and a sell (short) just below it. Whichever side breaks first is the trade; the other is cancelled.",
      "The stop-loss goes on the other side of the range (never more than half a normal day's move away). That distance is the risk, called 1R.",
      "The target is twice the risk (2R). Anything still open is closed at 15:15.",
      "At most 3 trades a day, one per stock. New plans only until about 11:30; after that the edge fades away.",
    ],
    result: { became: "₹5,17,940", period: "Jan 2020 – Nov 2026", perYear: "+14.9% a year", worst: "−23%", nifty: "₹4,25,021" },
    honest:
      "The only rule that made money in every one of 7 years (about +0.09R a trade). Most of the gain came in 2020; since then it grew about 7% a year. It needs ₹2 lakh or more: on a ₹30,000 account the ₹20 brokerage per order eats all the profit.",
  },
  {
    id: "gfs15",
    name: "MTF Pullback (strong stock, short dip)",
    page: { to: "/gfs15", label: tt("MTF Pullback page") },
    verdict: "thin",
    idea: "Buy a stock that is strong over months and weeks, but has just dipped for a few days, at the moment the dip starts to turn up.",
    steps: [
      "The stock must be strong long-term: RSI above 60 on monthly candles and on weekly candles. (RSI is a 0–100 strength score; above 60 is strong.)",
      "It must have dipped short-term: RSI on daily candles between 35 and 45.",
      "Watch 15-minute candles: buy on the next candle after the 15-minute RSI crosses above its own smoothed average, the first sign of the bounce.",
      "Sell after a day closes with the daily RSI above 60 again. The page also shows a 20% stop-loss as a safety guide.",
    ],
    result: { became: "₹8,26,000", period: "2020 – 2026, 222 F&O stocks", perYear: "+22.9% a year", worst: "−15%", nifty: "₹4,32,000" },
    honest:
      "8 of 10 trades won, but the average loss (−11%) is bigger than the average win (+7.7%). Against random buys with the same exit it was about +2.3% better per trade. The exact 15-minute timing adds nothing; the daily setup does the work. The test used today's stock list in a mostly rising market, so real results will likely be lower. Every stop-loss tried reduced the profit.",
  },
  {
    id: "rsidiv",
    name: "Bullish Divergence (weekly)",
    page: { to: "/rsidiv", label: tt("Divergence page") },
    verdict: "track",
    idea: "When a stock makes a second low near its first one, but the selling behind it is clearly weaker, the fall may be ending.",
    steps: [
      "Use weekly candles. Find two lows 3 to 7 weeks apart, at prices within 5% of each other.",
      "At the first low the RSI must be 40 or below (oversold). At the second low the RSI must be at least 3 points higher: the price is as low, but the selling is weaker.",
      "Wait for confirmation: within 10 weeks, a week must close with the RSI above 40.",
      "Buy at the next opening price.",
      "Exit with a trailing rule: a 10% stop-loss at first, then from the 3rd week sell when a week closes below its 10-week average. Never hold more than 26 weeks.",
    ],
    result: {
      became: "₹9,06,753",
      period: "2008 – 2026, NIFTY 500 stocks",
      perYear: "+8.3% a year",
      worst: "−29%",
      nifty: "₹8,51,206 (worst fall −60%)",
    },
    honest:
      "It ended a little above simply holding NIFTY, with much smaller falls. But each trade did about as well as buying at a random time: the gain comes mostly from the trailing exit riding the market. So it is watched, not trusted.",
  },
  {
    id: "emascan",
    name: "EMA Crossover (1-hour swing)",
    page: { to: "/emascan", label: tt("EMA Crossover page") },
    verdict: "journal",
    idea: "When a stock's short-term average price crosses above its slightly longer average, a new up-move may be starting. Hold it for a few days.",
    steps: [
      "Use 1-hour candles. The 5-candle average (EMA 5) crosses above the 15-candle average (EMA 15).",
      "Confirm with momentum: either the RSI also crosses above its own 9-candle average, or the RSI is above 55 with volume above normal.",
      "Only when the whole market agrees: NIFTY's own 1-hour EMA 5 is above its EMA 15.",
      "Stop-loss at the lowest price of the last 5 candles, and only if that is at least 1.5% away (tighter stops get hit by noise).",
      "Sell when the two averages cross back down. Trades last about 3–4 days.",
    ],
    result: { became: "₹5,89,000", period: "2020 – 2026, F&O stocks, 5 at a time", perYear: "+17% a year", worst: "−25%", nifty: "₹4,23,000" },
    honest:
      "The edge is fading: from 2025 it made ₹2.27L from ₹2L against ₹2.18L for NIFTY. The same idea on 5- or 15-minute candles lost money after charges in every year, so those are only shown as a forward test. A paper journal has tracked every signal since 3 Dec 2026.",
  },
  {
    id: "srsi",
    name: "RSI Reversal (5-minute, then 15-minute)",
    page: { to: "/srsi", label: tt("RSI Reversal page") },
    verdict: "watch",
    idea: "A dip that starts turning up on the 5-minute chart, and then on the 15-minute chart too, may be the start of a bounce. The mirror image may be the end of a rise.",
    steps: [
      "Buy side: the 5-minute RSI is between 30 and 40 and crosses above its smoothed average (RMA 14). Wait for that candle to close.",
      "Then the 15-minute RSI, also between 30 and 40, crosses above its own smoothed average.",
      "The buy signal is when that 15-minute candle closes (the board can also allow the 5-minute cross up to an hour earlier).",
      "Sell side, the mirror: RSI between 60 and 70 crossing below its smoothed average, first on 5 minutes, then on 15 minutes.",
      "No exit was set, so three were tested: hold until the sell signal, close the same day by 15:15, or short on the sell signal.",
    ],
    result: { became: "₹5,10,746", period: "2020 – 2026, 222 F&O stocks (hold to the sell signal)", worst: "−36%", nifty: "₹4,25,021" },
    honest:
      "The money came from a rising market: buying the same stocks at random times and holding as long did better (−0.46% a trade). Same-day buys do have real timing (+0.12% a trade better than random), but charges of about 0.10% take it all, so ₹2L became ₹1.26L. The short side lost in every year.",
  },
  {
    id: "golden",
    name: "Golden cross (50 / 200-day)",
    verdict: "filter",
    idea: "When the 50-day average price is above the 200-day average, the long-term trend is up.",
    steps: [
      "Compare NIFTY's average price of the last 50 days with that of the last 200 days.",
      "Above means up-trend (stay in); below means down-trend (step aside).",
    ],
    result: { became: "₹4,67,928", period: "2008 – 2026, NIFTY", perYear: "+4.6% a year", worst: "−43%", nifty: "₹8,51,206" },
    honest: "It earned far less than simply holding, and only made the falls a bit smaller. The app uses it only as a warning light next to picks.",
  },
]

const DROPPED: { name: string; what: string; result: string }[] = [
  {
    name: "NIFTY options with EMA + RSI + VWAP + ADX",
    what: "intraday option buying on signal",
    result: "₹2L → ₹91,000 (30-min); wiped out on 5-min",
  },
  { name: "VERV checklist", what: "VWAP, EMA 20, RSI, volume and price-level checks", result: "₹2L → ₹125; lost all 7 years" },
  { name: "Double bottom + RSI swing on stocks", what: "daily pattern trade", result: "no better than a random entry" },
  { name: "EMA 9/21 + RSI 50 on NIFTY", what: "daily trend following", result: "₹2L → ₹5.8L vs ₹8.5L just holding" },
  { name: "ORB with looser rules (volume ≥ 2×)", what: "the scanner's old defaults", result: "≈ zero per trade" },
  { name: "ORB on NIFTY / BANK NIFTY / FIN NIFTY", what: "the same breakout on indices", result: "negative after costs since 2023" },
  { name: "A second trade after a stop-out", what: "reverse or re-enter", result: "lost money every year" },
]

const SCHEDULE: { when: string; what: string }[] = [
  {
    when: "09:15 – 11:30, every 15 min",
    what: "New morning ideas: the ORB scan, index plans, MTF Pullback, the EMA crossover scans, the paper journal and today's picks.",
  },
  { when: "12:00 – 15:15, every 30 min", what: "The same job, mostly to follow open paper trades. ORB stops making new plans after 11:30." },
  {
    when: "16:30, once",
    what: "After the close: download the day's prices for about 500 stocks and rebuild the daily board (Bullish Divergence, MTF Pullback, golden cross) and the picks.",
  },
  {
    when: "Saturday, Sunday, NSE holidays",
    what: "Nothing runs. If a holiday was missed by the list, the first job after 09:45 notices there are no prices for today and stops the rest of the day.",
  },
]

const WORDS: { word: string; means: string }[] = [
  { word: tt("Paper trade"), means: "a pretend trade written down, with no real money. This app never places a real order." },
  { word: tt("₹2L became"), means: "what ₹2,00,000 would have grown to over the test period, after charges." },
  { word: "NIFTY", means: "India's main index of 50 big companies. Simply holding it is the bar every strategy must beat." },
  { word: "RSI", means: "a 0–100 score of recent strength. Below 30–40 is weak or oversold, above 60 is strong." },
  { word: tt("EMA / average"), means: "the average price over the last few candles, weighted to recent prices." },
  { word: tt("Volume ×  usual (RVOL)"), means: "how much a stock is trading now compared with a normal day at the same time." },
  { word: tt("Daily swing (ATR)"), means: "how much the price usually moves in a day, as a % of the price." },
  { word: tt("Stop-loss"), means: "the price where the trade is admitted wrong and closed." },
  { word: "R", means: "the money at risk in one trade. +2R = won twice what was risked." },
  {
    word: tt("vs random"),
    means: "the result minus buying the same stock at a random time. Near zero means no real skill, however good the win rate looks.",
  },
  { word: tt("F&O stock"), means: "one of about 220 stocks with futures and options; the only ones that can be sold short for the day." },
]

function Section({ id, eyebrow, title, intro, children }: { id: string; eyebrow: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="font-heading text-2xl font-bold tracking-tight">{title}</h2>
      {intro && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">{intro}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

function StrategyCard({ s, n }: { s: Strategy; n: number }) {
  const v = VERDICT[s.verdict]
  return (
    <article id={s.id} className="mc-card flex scroll-mt-24 flex-col gap-4 p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">
            {tt("Strategy")} {n}
          </p>
          <h3 className="font-heading text-xl font-semibold">{tt(s.name)}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.7rem] font-semibold", v.cls)}>
            <v.icon aria-hidden className="size-3.5" />
            {v.label}
          </span>
          {s.page && (
            <Link to={s.page.to} className="font-heading text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2">
              {tt("Open the")} {s.page.label}
            </Link>
          )}
        </div>
      </header>

      <p className="text-[0.95rem] leading-relaxed">{tt(s.idea)}</p>
      {RULE_OF[s.id] && <RuleDiagram rule={RULE_OF[s.id]} className="w-full max-w-[560px] rounded-xl border border-border bg-card p-3" />}

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div>
          <p className="eyebrow mb-2">{tt("The rules, step by step")}</p>
          <ol className="flex flex-col gap-2">
            {s.steps.map((step, i) => (
              <li key={i} className="flex gap-3 text-sm leading-relaxed">
                <span className="font-heading grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-[0.7rem] font-bold text-background">
                  {i + 1}
                </span>
                <span>{tt(step)}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex flex-col gap-3">
          <p className="eyebrow">{tt("Best tested result")}</p>
          <div className="rounded-2xl border border-[var(--outline)] bg-accent/50 p-4">
            <p className="text-xs text-muted-foreground">{tt("₹2,00,000 became")}</p>
            <p className="font-heading text-3xl font-bold tabular-nums">{s.result.became}</p>
            <p className="text-xs text-muted-foreground">{tt(s.result.period)}</p>
            <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
              {s.result.perYear && (
                <div>
                  <dt className="text-muted-foreground">{tt("Growth")}</dt>
                  <dd className="font-semibold tabular-nums">{tt(s.result.perYear)}</dd>
                </div>
              )}
              {s.result.worst && (
                <div>
                  <dt className="text-muted-foreground">{tt("Worst fall")}</dt>
                  <dd className="font-semibold text-loss tabular-nums">{tt(s.result.worst)}</dd>
                </div>
              )}
              <div className="col-span-2">
                <dt className="text-muted-foreground">{tt("Just holding NIFTY instead")}</dt>
                <dd className="font-semibold tabular-nums">{s.result.nifty}</dd>
              </div>
            </dl>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <span className="font-heading font-semibold text-foreground">{tt("Honestly:")} </span>
            {tt(s.honest)}
          </p>
        </div>
      </div>
    </article>
  )
}

export function Guide() {
  const toc = [
    ["what", tt("What this is")],
    ["strategies", tt("The strategies")],
    ["picks", tt("How picks are chosen")],
    ["dropped", tt("Tried and dropped")],
    ["schedule", tt("When data updates")],
    ["words", tt("Words used")],
  ]
  return (
    <>
      <Hero bold={tt("How it")} light={tt("works.")}>
        {tt("Every strategy in plain words: the rules, step by step, and what they really did on years of real prices.")}
      </Hero>

      <nav className="mb-8 flex flex-wrap gap-2" aria-label={tt("On this page")}>
        {toc.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="rounded-full border border-[var(--outline)] bg-card px-3 py-1 text-xs font-semibold hover:bg-accent">
            {label}
          </a>
        ))}
      </nav>

      <Stagger className="flex flex-col gap-12">
        <Section id="what" eyebrow={tt("In one minute")} title={tt("What this app is")}>
          <div className="grid gap-3 md:grid-cols-3">
            {[
              [tt("It studies"), tt("Indian stocks (NSE): every day it checks hundreds of them against a few tested rules.")],
              [
                tt("It suggests"),
                tt("It lists the stocks that fit, with an entry, a stop-loss and a target, and ranks them by how well each rule tested."),
              ],
              [tt("It never trades"), tt("Everything is a paper trade. No real order is ever placed. Nothing here is investment advice.")],
            ].map(([t, d]) => (
              <div key={t} className="mc-card-sm p-4">
                <p className="font-heading font-semibold">{t}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{d}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 max-w-3xl text-sm leading-relaxed">
            {tt(
              "Fifteen ideas were tested on up to 18 years of real prices, always after charges and always against two fair yardsticks: simply holding NIFTY, and buying the same stock at a random time.",
            )}{" "}
            <b>{tt("Only one idea, the ORB breakout, beat both in every year.")}</b> {tt("The rest are shown honestly below.")}
          </p>
        </Section>

        <Section
          id="strategies"
          eyebrow={tt("Used in the app")}
          title={tt("The strategies")}
          intro={tt(
            "Each card says what the idea is, the exact rules in order, and the best result it achieved in testing next to simply holding NIFTY over the same years.",
          )}
        >
          <div className="flex flex-col gap-5">
            {STRATEGIES.map((s, i) => (
              <StrategyCard key={s.id} s={s} n={i + 1} />
            ))}
          </div>
        </Section>

        <Section
          id="picks"
          eyebrow={tt("The front page")}
          title={tt("How today's picks are chosen")}
          intro={tt("The picks combine the strategies above. Each reason a stock passes adds points, and better-tested rules add more points.")}
        >
          <div className="grid gap-4 md:grid-cols-3">
            {[
              [
                tt("Today · intraday"),
                tt("The ORB rules above. Up to the 3 best buys and 3 best sells, ranked by how busy the stock is. Closed by 15:15."),
              ],
              [
                tt("Short term · days to weeks"),
                tt(
                  "The MTF Pullback setup and the RSI screen (weekly RSI 35–45, daily RSI above 60, rising daily lows). Sold when daily RSI goes above 60.",
                ),
              ],
              [
                tt("Longer term · weeks to months"),
                tt(
                  "Bullish divergence on weekly candles, plus a point for a long-term up-trend (price above its 200-day average). Sold on the trailing rule.",
                ),
              ],
            ].map(([t, d]) => (
              <div key={t} className="mc-card-sm p-4">
                <p className="font-heading font-semibold">{t}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{d}</p>
              </div>
            ))}
          </div>
          <ul className="mt-4 flex max-w-3xl flex-col gap-1.5 text-sm leading-relaxed">
            <li>
              {tt(
                "• The market counts too: +0.25 points when the stock's sector is in an up-trend, −0.25 in a down-trend, and −0.5 when NIFTY itself is falling.",
              )}
            </li>
            <li>{tt("• Every pick is saved, so the track record shows how they did afterwards against NIFTY.")}</li>
            <li>
              {tt("• The Picks page also runs paper portfolios with ₹2L each. One,")} <b>{tt("Monthly 5")}</b>
              {tt(
                ", holds the 5 strongest NIFTY 500 stocks (above their 200-day average, top 30% momentum, within 15% of their 52-week high) and swaps them once a month. Its backtest (2010–26) shows 45.8% a year, but it is flattered because it uses today's winners, so the live record is the real test.",
              )}
            </li>
          </ul>
        </Section>

        <Section
          id="dropped"
          eyebrow={tt("Honest record")}
          title={tt("Tried and dropped")}
          intro={tt("These were tested the same way and failed. They are not used for picks.")}
        >
          <div className="mc-card overflow-hidden p-0">
            <ul className="divide-y divide-border/70">
              {DROPPED.map((d) => (
                <li key={d.name} className="grid gap-1 px-5 py-3 text-sm sm:grid-cols-[1.4fr_1.2fr_1.4fr] sm:items-center sm:gap-4">
                  <span className="font-heading flex items-center gap-2 font-semibold">
                    <X aria-hidden className="size-3.5 shrink-0 text-loss" />
                    {tt(d.name)}
                  </span>
                  <span className="text-muted-foreground">{tt(d.what)}</span>
                  <span className="tabular-nums">{tt(d.result)}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">
            {tt("The big lesson: a high win rate is not an edge. One rule won 77% of its trades and still did no better than random buys.")}
          </p>
        </Section>

        <Section
          id="schedule"
          eyebrow={tt("Automatic, Monday to Friday, India time")}
          title={tt("When the data updates")}
          intro={tt(
            "A small clock on Cloudflare starts a job on GitHub, which fetches prices from Groww, runs the rules and saves the answers. This website then reads them. Each job takes a few minutes, so new data appears shortly after the times below.",
          )}
        >
          <div className="mc-card overflow-hidden p-0">
            <ul className="divide-y divide-border/70">
              {SCHEDULE.map((r) => (
                <li key={r.when} className="grid gap-1 px-5 py-3.5 text-sm sm:grid-cols-[16rem_1fr] sm:gap-6">
                  <span className="font-heading flex items-center gap-2 font-semibold">
                    <CalendarClock aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    {tt(r.when)}
                  </span>
                  <span className="leading-relaxed text-muted-foreground">{tt(r.what)}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">
            {tt("Your browser keeps a copy of what it has seen, so pages open instantly and only re-download after 15 minutes.")}
          </p>
        </Section>

        <Section id="words" eyebrow={tt("Glossary")} title={tt("Words used")}>
          <dl className="grid gap-x-8 gap-y-3 md:grid-cols-2">
            {WORDS.map((w) => (
              <div key={w.word} className="border-b border-border/60 pb-3">
                <dt className="font-heading font-semibold">{tt(w.word)}</dt>
                <dd className="text-sm leading-relaxed text-muted-foreground">{tt(w.means)}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </Stagger>
    </>
  )
}
