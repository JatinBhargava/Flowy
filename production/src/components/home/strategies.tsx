import { ArrowRight } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"

import { tt } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/*
 * The strategies as a fan of tilted cards (after the reference's photo carousel): the chosen one stands upright in the
 * middle, the others lean away. Each card draws its idea as a small picture and carries its tested numbers as chips.
 * Numbers: STRATEGIES.md and the backtest notes (same as the guide page).
 */
type Pic = "orb" | "gfs" | "div" | "ema" | "srsi"
const CARDS: { to: string; name: string; verdict: string; tone: string; pic: Pic; chips: string[] }[] = [
  {
    to: "/gfs15",
    name: "MTF Pullback",
    verdict: "Small edge, with caveats",
    tone: "#d4e8c2",
    pic: "gfs",
    chips: ["₹2L → ₹8.26L", "2020–26", "+2.3% vs random"],
  },
  {
    to: "/rsidiv",
    name: "Bullish Divergence",
    verdict: "Track only",
    tone: "#e4dcf5",
    pic: "div",
    chips: ["₹2L → ₹9.07L", "2008–26", "≈ random per trade"],
  },
  {
    to: "/scanner",
    name: "ORB Breakout",
    verdict: "The one real edge",
    tone: "#f6e2b8",
    pic: "orb",
    chips: ["₹2L → ₹5.18L", "+0.089R a trade", "7 of 7 years"],
  },
  {
    to: "/emascan",
    name: "EMA Crossover · 1 hour",
    verdict: "Paper-tested now",
    tone: "#cfe3f3",
    pic: "ema",
    chips: ["₹2L → ₹5.89L", "fading since 2025", "journal since 3 Dec"],
  },
  {
    to: "/srsi",
    name: "RSI Reversal",
    verdict: "Watch only",
    tone: "#f3d3cc",
    pic: "srsi",
    chips: ["intraday ₹2L → ₹1.26L", "+0.12% vs random", "charges eat it"],
  },
]

/** Each idea as a picture: price in ink, the rule's lines in colour. */
function Picture({ pic }: { pic: Pic }) {
  const ink = "#1d1a16"
  const P = {
    orb: (
      <>
        <rect x="18" y="58" width="70" height="34" fill="#e3a92f" opacity="0.35" />
        <path d="M10 82 L24 70 L36 78 L48 64 L60 74 L74 66 L88 72 L100 50 L114 40 L130 30 L150 22" fill="none" stroke={ink} strokeWidth="2.4" />
        <line x1="18" x2="160" y1="58" y2="58" stroke="#00869e" strokeWidth="1.6" strokeDasharray="5 4" />
        <circle cx="100" cy="50" r="5" fill="#00869e" />
      </>
    ),
    gfs: (
      <>
        <path d="M10 40 L40 30 L70 22 L95 52 L110 66 L125 46 L150 26" fill="none" stroke={ink} strokeWidth="2.4" />
        <rect x="88" y="44" width="40" height="30" rx="4" fill="#7d8b3a" opacity="0.3" />
        <circle cx="125" cy="46" r="5" fill="#7d8b3a" />
      </>
    ),
    div: (
      <>
        <path d="M10 30 L35 62 L55 44 L80 70 L105 40 L150 24" fill="none" stroke={ink} strokeWidth="2.4" />
        <line x1="35" x2="80" y1="62" y2="70" stroke="#c14a12" strokeWidth="2" />
        <path d="M10 108 L35 92 L55 98 L80 86 L105 96 L150 90" fill="none" stroke="#7048c4" strokeWidth="2" />
        <line x1="35" x2="80" y1="92" y2="86" stroke="#00869e" strokeWidth="2" />
      </>
    ),
    ema: (
      <>
        <path d="M10 70 C40 72 60 74 80 56 S120 30 150 26" fill="none" stroke="#e3a92f" strokeWidth="2.2" />
        <path d="M10 60 C40 62 60 66 80 60 S120 44 150 38" fill="none" stroke="#2f6fb3" strokeWidth="2.2" />
        <circle cx="80" cy="58" r="5" fill={ink} />
      </>
    ),
    srsi: (
      <>
        <rect x="10" y="64" width="140" height="14" fill="#00869e" opacity="0.15" />
        <path d="M10 50 L30 72 L50 76 L70 60 L90 46 L110 52 L130 40 L150 44" fill="none" stroke="#7048c4" strokeWidth="2.2" />
        <path d="M10 58 L30 64 L50 68 L70 66 L90 58 L110 54 L130 50 L150 48" fill="none" stroke="#e3a92f" strokeWidth="2" strokeDasharray="4 3" />
        <path d="M66 70 l4 -7 l4 7 z" fill="#00869e" />
      </>
    ),
  }[pic]
  return (
    <svg viewBox="0 0 160 120" className="h-full w-full" aria-hidden>
      {P}
    </svg>
  )
}

export function StrategyFan() {
  const [at, setAt] = useState(2)
  return (
    <section className="relative overflow-hidden text-center text-[#0b0b0c] dark:text-foreground">
      <p className="text-sm font-medium text-[#6b6b6b] dark:text-muted-foreground">{tt("The strategies")}</p>
      <h2 className="font-display mx-auto mt-2 max-w-2xl text-[clamp(2rem,4vw,3rem)] leading-[1.05] [text-wrap:balance]">
        {tt("Fifteen ideas tested.")}
        <br />
        {tt("Five still on the board.")}
      </h2>
      <p className="mx-auto mt-3 max-w-xl text-[0.95rem] leading-relaxed text-[#6b6b6b] dark:text-muted-foreground">
        {tt("Every result is after charges and next to two fair yardsticks: holding NIFTY, and buying the same stock at a random time.")}
      </p>

      {/* the fan; on phones a flat swipeable row */}
      <div className="relative mt-12 hidden h-[430px] sm:block">
        {CARDS.map((c, i) => {
          const d = i - at
          return (
            <div
              key={c.name}
              onClick={() => setAt(i)}
              aria-current={d === 0}
              className={cn(
                "absolute top-0 left-1/2 w-60 text-left transition-[transform,opacity] duration-500 ease-[cubic-bezier(.2,.8,.2,1)]",
                d !== 0 && "cursor-pointer",
              )}
              style={{
                transform: `translateX(calc(-50% + ${d * 270}px)) translateY(${Math.abs(d) * 34}px) rotate(${d * 9}deg) scale(${d === 0 ? 1 : 0.92})`,
                zIndex: 10 - Math.abs(d),
                opacity: Math.abs(d) > 2 ? 0 : 1,
              }}
            >
              <Card c={c} active={d === 0} />
            </div>
          )
        })}
      </div>
      <div className="mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 sm:hidden">
        {CARDS.map((c) => (
          <div key={c.name} className="w-64 flex-none snap-center text-left">
            <Card c={c} active />
          </div>
        ))}
      </div>

      <div className="mt-2 hidden items-end justify-center gap-5 sm:flex" role="tablist" aria-label={tt("Strategies")}>
        {CARDS.map((c, i) => (
          <button
            key={c.name}
            role="tab"
            aria-selected={i === at}
            aria-label={c.name}
            onClick={() => setAt(i)}
            className="grid h-11 w-6 place-items-end pb-2 focus-visible:outline-none"
          >
            <span className={cn("block w-0.5 rounded-full bg-current transition-all", i === at ? "h-7 w-1" : "h-4 opacity-40")} />
          </button>
        ))}
      </div>
    </section>
  )
}

function Card({ c, active }: { c: (typeof CARDS)[number]; active: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="relative h-72 overflow-hidden rounded-md shadow-[0_24px_40px_-24px_rgba(0,0,0,0.45)]" style={{ background: c.tone }}>
        <span className="absolute top-2 left-2 rounded bg-black/55 px-2 py-0.5 text-[0.7rem] text-white">{tt(c.verdict)}</span>
        <div className="absolute inset-x-4 top-10 bottom-14">
          <Picture pic={c.pic} />
        </div>
        <p className="font-display absolute right-4 bottom-3 left-4 text-2xl leading-tight text-[#16130f]">{tt(c.name)}</p>
      </div>
      <div className={cn("flex flex-wrap gap-1.5 transition-opacity", active ? "opacity-100" : "opacity-0")}>
        {c.chips.map((ch) => (
          <span
            key={ch}
            className="rounded border border-black/10 bg-black/[0.03] px-2 py-0.5 text-[0.72rem] text-black/75 dark:border-white/10 dark:text-foreground/80"
          >
            {ch}
          </span>
        ))}
        <Link
          to={c.to}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[0.72rem] font-semibold underline-offset-2 hover:underline"
        >
          {tt("Open")} <ArrowRight className="size-3" />
        </Link>
      </div>
    </div>
  )
}
