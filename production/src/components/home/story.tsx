import { ArrowRight, Plus } from "lucide-react"
import { motion } from "motion/react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { tt } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { INK, MUTED, SectionHead } from "./sections"
import { PAPER_BOOKS } from "@/lib/features"

/*
 * The home page's story sections, told without live numbers: the testing funnel (15 ideas → 5 → 1), what the product
 * does (a bento of drawn tiles), what it will never do, and the questions people ask first.
 */

const EASE = [0.16, 1, 0.3, 1] as const
const LINE = "border-black/[0.08] dark:border-white/10"

/** Fifteen dots become five become one: the research in one picture. */
export function Funnel() {
  const stages: [number, string, string][] = [
    [15, tt("ideas tested"), tt("on up to 18 years of real prices, after charges and slippage")],
    [5, tt("still on the board"), tt("each with its caveat, tracked live on paper")],
    [1, tt("real edge"), tt("the ORB breakout beat a random entry in all 7 years tested")],
  ]
  return (
    <div className="mx-auto max-w-5xl">
      <h2 className={cn("font-display text-center text-[clamp(2.4rem,5.4vw,4.2rem)] leading-[0.98] tracking-[-0.02em] [text-wrap:balance]", INK)}>
        {tt("Fifteen ideas in.")} <span className="italic text-[#15803d] dark:text-[#4ade80]">{tt("One edge out.")}</span>
      </h2>
      <p className={cn("mx-auto mt-3 max-w-xl text-center text-[0.92rem] leading-relaxed sm:mt-4 sm:text-[0.98rem]", MUTED)}>
        {tt("Most trading ideas look good until you add charges and compare them with buying at random. We did both, for every idea.")}
      </p>
      <ol className="mt-8 grid grid-cols-3 sm:mt-14">
        {stages.map(([n, label, note], s) => (
          <li key={label} className={cn("relative flex flex-col items-center px-2 text-center sm:px-4", s > 0 && "border-l", LINE)}>
            <div className="flex h-12 flex-wrap content-center items-center justify-center gap-1 sm:h-16 sm:gap-1.5" aria-hidden>
              {Array.from({ length: n }, (_, i) => (
                <motion.span
                  key={i}
                  initial={{ opacity: 0, scale: 0.4 }}
                  whileInView={{ opacity: 1, scale: 1 }}
                  viewport={{ once: true, margin: "-60px" }}
                  transition={{ delay: s * 0.35 + i * 0.03, duration: 0.5, ease: EASE }}
                  className={cn(
                    "rounded-full",
                    n === 1
                      ? "size-4 bg-[#16a34a] shadow-[0_0_0_6px_rgba(22,163,74,0.15),0_0_24px_rgba(22,163,74,0.5)] sm:size-5"
                      : n === 5
                        ? "size-2.5 bg-[#0b0b0c]/70 sm:size-3.5 dark:bg-white/70"
                        : "size-1.5 bg-[#0b0b0c]/25 sm:size-2.5 dark:bg-white/25",
                  )}
                />
              ))}
            </div>
            <p className={cn("font-display mt-3 text-4xl leading-none sm:mt-4 sm:text-5xl", INK)}>{n}</p>
            <p className={cn("mt-1.5 text-sm font-medium sm:mt-2 sm:text-base", INK)}>{label}</p>
            <p className={cn("mt-1 hidden max-w-[16rem] text-sm leading-relaxed sm:block", MUTED)}>{note}</p>
          </li>
        ))}
      </ol>
    </div>
  )
}

function Tile({ to, title, text, art, className }: { to: string; title: string; text: string; art: ReactNode; className?: string }) {
  return (
    <Link
      to={to}
      className={cn(
        // phones: a compact row, the drawing as a thumbnail on the left; wider: a tile with the drawing on top
        "group relative flex items-center gap-4 overflow-hidden rounded-2xl border bg-white p-3.5 transition-[transform,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-[0_24px_48px_-28px_rgba(16,24,40,0.35)] md:flex-col md:items-stretch md:gap-0 md:rounded-3xl md:p-6 dark:bg-card",
        LINE,
        className,
      )}
    >
      <div className="relative h-[4.5rem] w-24 shrink-0 overflow-hidden rounded-xl bg-[#f6f8fa] md:mb-6 md:h-auto md:min-h-36 md:w-auto md:flex-1 md:overflow-visible md:rounded-none md:bg-transparent dark:bg-white/[0.04] md:dark:bg-transparent">
        {/* drawn at full size, shown at half size in the phone thumbnail */}
        <div className="h-[200%] w-[200%] origin-top-left scale-50 p-2 md:h-full md:w-full md:scale-100 md:p-0">{art}</div>
      </div>
      <div className="min-w-0">
        <p className={cn("flex items-center gap-1.5 text-[0.95rem] font-medium md:text-[1.05rem]", INK)}>
          {title}
          <ArrowRight aria-hidden className="size-4 -translate-x-1 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" />
        </p>
        <p className={cn("mt-1 max-w-md text-[0.82rem] leading-snug md:mt-1.5 md:text-sm md:leading-relaxed", MUTED)}>{text}</p>
      </div>
    </Link>
  )
}

/** The trading day as 25 ticks, 09:15 to 15:15, one every 15 minutes. */
function ClockArt() {
  const ticks = 25
  return (
    <svg viewBox="0 0 360 150" className="h-full w-full" aria-hidden>
      {Array.from({ length: ticks }, (_, i) => {
        const x = 16 + (i * 328) / (ticks - 1)
        const lit = i < 17
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={i % 4 === 0 ? 40 : 52} y2={100} stroke={lit ? "#16a34a" : "currentColor"} strokeOpacity={lit ? 0.85 : 0.18} strokeWidth={2.2} strokeLinecap="round" />
          </g>
        )
      })}
      <circle cx={16 + (16 * 328) / 24} cy={28} r={5} fill="#16a34a" />
      <text x={16} y={124} fontSize="11" fill="currentColor" opacity={0.5}>
        09:15
      </text>
      <text x={344} y={124} fontSize="11" textAnchor="end" fill="currentColor" opacity={0.5}>
        15:15
      </text>
    </svg>
  )
}

function PlanArt() {
  return (
    <svg viewBox="0 0 220 150" className="h-full w-full" aria-hidden>
      <line x1="10" x2="210" y1="40" y2="40" stroke="#16a34a" strokeDasharray="5 5" />
      <line x1="10" x2="210" y1="80" y2="80" stroke="currentColor" strokeOpacity="0.5" strokeDasharray="5 5" />
      <line x1="10" x2="210" y1="104" y2="104" stroke="#ea580c" strokeDasharray="5 5" />
      <path d="M10 112 L40 100 L62 106 L84 92 L110 84 L132 70 L156 58 L180 46 L200 38" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="200" cy="38" r="5" fill="#16a34a" />
      <text x="12" y="34" fontSize="10" fill="#16a34a">{tt("Target")}</text>
      <text x="12" y="74" fontSize="10" fill="currentColor" opacity="0.6">{tt("Entry")}</text>
      <text x="12" y="120" fontSize="10" fill="#ea580c">{tt("Stop")}</text>
    </svg>
  )
}

function YardstickArt() {
  // the rule's bar is an outline with a question mark: whether it clears the two yardsticks is what the test finds out
  const bars: [string, number][] = [
    [tt("rule"), 0.66],
    ["NIFTY", 0.58],
    [tt("random"), 0.52],
  ]
  return (
    <svg viewBox="0 0 220 150" className="h-full w-full" aria-hidden>
      {bars.map(([k, v], i) => (
        <g key={k}>
          {i === 0 ? (
            <>
              <rect x={20} y={130 - v * 110} width={44} height={v * 110} rx={8} fill="#16a34a" fillOpacity={0.08} stroke="#16a34a" strokeWidth={1.6} strokeDasharray="5 4" />
              <text x={42} y={130 - v * 55 + 8} fontSize="22" textAnchor="middle" fill="#16a34a" className="font-display">
                ?
              </text>
            </>
          ) : (
            <rect x={20 + i * 66} y={130 - v * 110} width={44} height={v * 110} rx={8} fill="currentColor" fillOpacity={0.14} />
          )}
          <text x={42 + i * 66} y={146} fontSize="10" textAnchor="middle" fill="currentColor" opacity={0.55}>
            {k}
          </text>
        </g>
      ))}
    </svg>
  )
}

function LangArt() {
  return (
    <div className="flex h-full flex-col items-start justify-center gap-2.5" aria-hidden>
      {["Buy above", "इसके ऊपर ख़रीदें", "Iske upar buy karo"].map((t, i) => (
        <span
          key={t}
          className={cn(
            "rounded-full border px-3.5 py-1.5 text-sm",
            LINE,
            i === 1 ? "translate-x-6 bg-[#0b0b0c] text-white dark:bg-white dark:text-[#0b0b0c]" : i === 2 ? "translate-x-12 " + INK : INK,
          )}
        >
          {t}
        </span>
      ))}
    </div>
  )
}

function AnalysisArt() {
  const items = [tt("Trend"), tt("Key levels"), tt("Risk"), tt("Liquidity"), tt("Events")]
  return (
    <div className="flex h-full flex-wrap content-center gap-2" aria-hidden>
      {items.map((t, i) => (
        <span key={t} className={cn("rounded-lg border px-3 py-2 text-sm", LINE, i === 0 ? "border-[#16a34a]/40 bg-[#f0fdf4] text-[#15803d] dark:bg-[#10251a] dark:text-[#4ade80]" : INK)}>
          {t}
        </span>
      ))}
    </div>
  )
}

function BookArt() {
  return (
    <svg viewBox="0 0 220 150" className="h-full w-full" aria-hidden>
      <defs>
        <linearGradient id="book-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#16a34a" stopOpacity="0.25" />
          <stop offset="1" stopColor="#16a34a" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M10 110 L40 104 L60 108 L86 92 L110 96 L136 78 L160 82 L186 60 L210 52 L210 140 L10 140 Z" fill="url(#book-fill)" />
      <path d="M10 110 L40 104 L60 108 L86 92 L110 96 L136 78 L160 82 L186 60 L210 52" fill="none" stroke="#16a34a" strokeWidth="2.2" strokeLinejoin="round" />
      <line x1="10" x2="210" y1="110" y2="110" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="4 5" />
      <text x="12" y="126" fontSize="10" fill="currentColor" opacity="0.55">{tt("₹2L start")}</text>
    </svg>
  )
}

function StepsArt() {
  const steps = [tt("Find."), tt("Wait."), tt("Enter."), tt("Exit.")]
  return (
    <ol className="flex h-full flex-col justify-center gap-2" aria-hidden>
      {steps.map((t, i) => (
        <li key={t} className="flex items-center gap-3">
          <span className={cn("grid size-6 place-items-center rounded-full text-xs font-medium", i === 3 ? "bg-[#16a34a] text-white" : "bg-[#0b0b0c] text-white dark:bg-white dark:text-[#0b0b0c]")}>
            {i + 1}
          </span>
          <span className={cn("h-2 rounded-full bg-black/[0.07] dark:bg-white/10")} style={{ width: `${40 + i * 14}%` }} />
          <span className={cn("text-sm", INK)}>{t}</span>
        </li>
      ))}
    </ol>
  )
}

/** What the product does, as tiles of different weights, each drawn rather than filled with live numbers. */
export function Features() {
  return (
    <section>
      <SectionHead
        title={tt("A quant desk, minus the jargon.")}
        sub={tt("The same discipline a trading desk uses: rules written down, tested on history, measured against fair yardsticks, and watched live before anyone trusts them.")}
      />
      <div className="grid gap-2.5 md:grid-cols-6 md:gap-4">
        <Tile
          to="/scanner"
          className="md:col-span-4"
          title={tt("Every F&O stock, every 15 minutes")}
          text={tt("From the opening bell to 15:15, a clock wakes the scanner and checks every stock against the tested rules. Nothing to refresh.")}
          art={<ClockArt />}
        />
        <Tile
          to={PAPER_BOOKS ? "/picks" : "/rsi60"}
          className="md:col-span-2"
          title={tt("A plan, never an order")}
          text={tt("Entry, stop and target for each idea. Whether to act is always yours.")}
          art={<PlanArt />}
        />
        <Tile
          to="/guide"
          className="md:col-span-2"
          title={tt("Two fair yardsticks")}
          text={tt("Every result sits next to holding NIFTY and buying the same stock at a random time.")}
          art={<YardstickArt />}
        />
        <Tile
          to="/analysis"
          className="md:col-span-2"
          title={tt("One stock, every angle")}
          text={tt("Trend, key levels, risk, liquidity and upcoming events on one page.")}
          art={<AnalysisArt />}
        />
        {PAPER_BOOKS ? (
          <Tile
            to="/picks"
            className="md:col-span-2"
            title={tt("Paper portfolios keep score")}
            text={tt("Each rule runs a ₹2 lakh paper portfolio, so its live record is there for anyone to judge.")}
            art={<BookArt />}
          />
        ) : (
          <Tile
            to="/news"
            className="md:col-span-2"
            title={tt("The market's news, sorted")}
            text={tt("Headlines from finance sites every 10 minutes, and a short brief before the open and after the close.")}
            art={<StepsArt />}
          />
        )}
        <Tile
          to="/scanner"
          className="md:col-span-3"
          title={tt("Every rule, in plain words")}
          text={tt("Each strategy page says what it looks for, when it enters, where it is wrong and when it exits, with a drawn example.")}
          art={<StepsArt />}
        />
        <Tile
          to="/guide"
          className="md:col-span-3"
          title={tt("In your language")}
          text={tt("Every screen in English, हिंदी or Hinglish. Switch at the top of any page.")}
          art={<LangArt />}
        />
      </div>
    </section>
  )
}

/** Three promises, set large: what keeps the numbers honest. */
export function Promises() {
  const items: [string, string][] = [
    [tt("Place an order for you."), tt("It suggests and keeps paper accounts; your broker account is never touched. The person who runs Flowy can have it send orders to their own Groww account, and no one else's.")],
    [tt("Show a result before charges."), tt("Brokerage, taxes and slippage come out of every backtest and every paper trade.")],
    [tt("Call a rule an edge without proof."), tt("A rule has to beat buying at a random time, year after year, before it is called an edge.")],
  ]
  return (
    <section className="rounded-[1.75rem] bg-[#0b0b0c] px-5 py-10 text-white sm:px-12 sm:py-20">
      <h2 className="font-display max-w-3xl text-[clamp(2rem,4.6vw,3.6rem)] leading-[1.0] tracking-[-0.015em] [text-wrap:balance]">
        {tt("Three things Flowy will")} <span className="italic text-[#c7f59a]">{tt("never")}</span> {tt("do.")}
      </h2>
      <ol className="mt-7 grid gap-px overflow-hidden rounded-2xl bg-white/10 sm:mt-12 md:grid-cols-3">
        {items.map(([t, d], i) => (
          <li key={t} className="grid grid-cols-[2rem_1fr] gap-x-3 bg-[#0b0b0c] p-4 sm:p-8 md:block">
            <p className="font-display text-3xl leading-none text-white/30 md:text-5xl">{i + 1}</p>
            <div>
              <p className="text-base font-medium [text-wrap:balance] md:mt-6 md:text-lg">{t}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-white/60 md:mt-2">{d}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** The questions people ask first, as native disclosure widgets. */
export function Faq() {
  const qa: [string, string][] = [
    [tt("Does Flowy trade for me?"), tt("No. Flowy suggests entries, stops and targets and keeps paper accounts; it never places an order for you or touches your broker account. The person who runs Flowy can have it send orders to their own Groww account.")],
    [tt("Is this investment advice?"), tt("No. Nothing here is advice. Use it to learn how rules behave and to paper-trade before you risk money.")],
    [
      tt("How were the strategies tested?"),
      tt("On up to 18 years of real NSE prices, after charges and slippage, against holding NIFTY and against buying the same stock at a random time."),
    ],
    [tt("Where does the data come from?"), tt("NSE prices from Groww, checked every 15 minutes in market hours. The website shows results saved by scheduled jobs.")],
    [tt("Which languages does it speak?"), tt("English, Hindi and Hinglish. Switch at the top of any page.")],
  ]
  return (
    <section className="grid gap-4 sm:gap-10 lg:grid-cols-[1fr_1.4fr]">
      <SectionHead title={tt("Questions, answered.")} link={{ to: "/guide", label: tt("Read the full guide") }} />
      <div className={cn("border-t", LINE)}>
        {qa.map(([q, a]) => (
          <details key={q} className={cn("group border-b", LINE)}>
            <summary
              className={cn(
                "flex cursor-pointer list-none items-center justify-between gap-6 py-4 text-[0.98rem] font-medium sm:py-5 sm:text-[1.05rem] outline-none focus-visible:underline [&::-webkit-details-marker]:hidden",
                INK,
              )}
            >
              {q}
              <Plus aria-hidden className={cn("size-5 shrink-0 transition-transform duration-300 group-open:rotate-45", MUTED)} />
            </summary>
            <p className={cn("max-w-2xl pb-5 text-[0.92rem] leading-relaxed sm:pb-6 sm:text-[0.95rem]", MUTED)}>{a}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
