import { ArrowRight, BookOpen, Check } from "lucide-react"
import { motion } from "motion/react"
import { Link } from "react-router"

import { tt } from "@/lib/i18n"
import { PAPER_BOOKS } from "@/lib/features"

/*
 * Home hero: near-black panel, serif headline, two actions, and the product shown by what it does rather than by live
 * numbers: a drawn ORB breakout (an example, not market data) that plays once on load. The opening range forms, the
 * price breaks out on heavy volume, the plan card appears, and the target line is reached.
 */

const EASE = [0.16, 1, 0.3, 1] as const

// a made-up morning: three candles set the range, a quiet drift, the breakout, the run to target
const BARS: [number, number, number, number][] = [
  // open, high, low, close (the chart's own units: 0 bottom, 100 top)
  [46, 52, 40, 49],
  [49, 54, 43, 44],
  [44, 50, 41, 48],
  [48, 51, 44, 46],
  [46, 50, 43, 49],
  [49, 53, 46, 47],
  [47, 52, 45, 51],
  [51, 63, 50, 61],
  [61, 66, 58, 64],
  [64, 70, 62, 68],
  [68, 72, 65, 66],
  [66, 75, 65, 73],
  [73, 80, 71, 78],
  [78, 84, 76, 82],
  [82, 86, 79, 85],
]
const VOL = [70, 52, 46, 22, 18, 20, 24, 96, 60, 48, 30, 44, 40, 34, 28]
const OR_HI = 54
const OR_LO = 40
const TARGET = 82 // twice the risk above the entry, in the drawing's units

function BreakoutChart() {
  const W = 640,
    H = 300,
    top = 16,
    plot = 206, // price area height; volume sits under it
    lo = 36,
    hi = 88
  const y = (v: number) => top + plot - ((v - lo) / (hi - lo)) * plot
  const step = (W - 78) / (BARS.length + 0.4) // the right margin holds the line labels
  const x = (i: number) => step * (i + 0.9)
  const delay = (i: number) => 0.35 + i * 0.07
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" role="img" aria-label={tt("A drawn example of an opening range breakout")}>
      {/* the opening range */}
      <motion.rect
        x={x(0) - step / 2}
        width={step * 3}
        y={y(OR_HI)}
        height={y(OR_LO) - y(OR_HI)}
        rx={4}
        fill="rgba(155,227,111,0.09)"
        stroke="rgba(155,227,111,0.35)"
        strokeDasharray="3 4"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.3, duration: 0.6 }}
      />
      {/* entry (top of the range), stop (bottom) and target lines */}
      {(
        [
          [OR_HI, "rgba(255,255,255,0.45)", tt("Buy above")],
          [OR_LO, "rgba(255,155,115,0.7)", tt("Stop")],
          [TARGET, "rgba(155,227,111,0.85)", tt("Target 2R")],
        ] as const
      ).map(([v, c, label], k) => (
        <g key={label}>
          <motion.line
            x1={x(2) + step / 2}
            x2={W - 74}
            y1={y(v)}
            y2={y(v)}
            stroke={c}
            strokeWidth={1.2}
            strokeDasharray="5 5"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ delay: 1.0 + k * 0.15, duration: 0.9, ease: EASE }}
          />
          <motion.text
            x={W - 68}
            y={y(v) + 4}
            textAnchor="start"
            fontSize="11"
            fill={c}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 1.4 + k * 0.15 }}
          >
            {label}
          </motion.text>
        </g>
      ))}
      {/* candles and their volume */}
      {BARS.map(([o, h, l, c], i) => {
        const up = c >= o
        const brk = i === 7
        const col = brk ? "#c7f59a" : up ? "#7fd35a" : "#ff9b73"
        return (
          <motion.g
            key={i}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: delay(i), duration: 0.5, ease: EASE }}
          >
            <line x1={x(i)} x2={x(i)} y1={y(h)} y2={y(l)} stroke={col} strokeWidth={1.4} />
            <rect
              x={x(i) - step * 0.28}
              width={step * 0.56}
              y={y(Math.max(o, c))}
              height={Math.max(2, Math.abs(y(o) - y(c)))}
              rx={1.5}
              fill={up ? col : "transparent"}
              stroke={col}
              strokeWidth={1.4}
            />
            <rect
              x={x(i) - step * 0.28}
              width={step * 0.56}
              y={H - 4 - VOL[i] * 0.55}
              height={VOL[i] * 0.55}
              rx={1.5}
              fill={brk ? "rgba(199,245,154,0.75)" : i < 3 ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.12)"}
            />
          </motion.g>
        )
      })}
      {/* the target reached */}
      <motion.circle
        cx={x(13)}
        cy={y(TARGET)}
        r={5}
        fill="#c7f59a"
        initial={{ scale: 0, opacity: 0 }}
        animate={{ scale: [0, 1.6, 1], opacity: 1 }}
        transition={{ delay: delay(13) + 0.3, duration: 0.6 }}
        style={{ transformOrigin: `${x(13)}px ${y(TARGET)}px`, filter: "drop-shadow(0 0 8px rgba(199,245,154,0.8))" }}
      />
    </svg>
  )
}

/** The plan Flowy hands you, as it looks in the app: an example with round numbers. */
function PlanCard() {
  const rows: [string, string, string][] = [
    [tt("Buy above"), "₹1,000.00", "text-white"],
    [tt("Stop"), "₹985.00", "text-[#ff9b73]"],
    [tt("Target 2R"), "₹1,030.00", "text-[#9be36f]"],
  ]
  return (
    <motion.div
      initial={{ opacity: 0, y: 16, filter: "blur(6px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ delay: 1.35, duration: 0.8, ease: EASE }}
      className="w-60 rounded-xl border border-white/15 bg-[#141416]/90 p-4 text-left shadow-[0_30px_60px_-24px_rgba(0,0,0,0.9)] backdrop-blur-md"
    >
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold tracking-wide text-white">{tt("EXAMPLE")}</span>
        <span className="rounded-full bg-[#7fd35a]/15 px-2 py-0.5 text-[0.68rem] font-medium text-[#c7f59a]">{tt("Target hit")}</span>
      </div>
      <p className="mt-1 text-[0.72rem] text-white/50">{tt("ORB Breakout · volume 7× usual")}</p>
      <dl className="mt-3 grid gap-1.5 text-sm">
        {rows.map(([k, v, c]) => (
          <div key={k} className="flex items-baseline justify-between">
            <dt className="text-white/55">{k}</dt>
            <dd className={`tabular-nums ${c}`}>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 border-t border-white/10 pt-2.5 text-[0.7rem] leading-snug text-white/45">{tt("A plan, not an order. You decide.")}</p>
    </motion.div>
  )
}

export function ShowHero() {
  return (
    <section className="relative overflow-hidden rounded-[1.75rem] bg-[#0b0b0c] px-4 pt-12 pb-5 text-center text-white sm:px-10 sm:pt-24 sm:pb-10">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(55%_100%_at_50%_0%,rgba(127,211,90,0.16),transparent)]"
      />
      {/* a faint grid, like graph paper: this is a measuring tool */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 [background-image:linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] [background-size:48px_48px] [mask-image:radial-gradient(70%_60%_at_50%_30%,black,transparent)]"
      />
      <div className="relative mx-auto flex max-w-4xl flex-col items-center gap-5 sm:gap-6">
        <motion.h1
          initial={{ y: 24, opacity: 0, filter: "blur(8px)" }}
          animate={{ y: 0, opacity: 1, filter: "blur(0px)" }}
          transition={{ duration: 0.9, ease: EASE }}
          className="font-display text-[clamp(3.1rem,8.5vw,6rem)] leading-[0.96] tracking-[-0.02em] [text-wrap:balance]"
        >
          {tt("Patience,")} <span className="italic text-[#c7f59a]">{tt("measured.")}</span>
        </motion.h1>
        <motion.p
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15, duration: 0.8, ease: EASE }}
          className="max-w-xl text-[0.95rem] leading-relaxed text-white/70 sm:text-lg"
        >
          {tt("Flowy tests trading ideas on years of real NSE prices, keeps the few that held up, and runs them on every stock all day. It suggests and keeps paper accounts; it never places an order for you.")}
        </motion.p>
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.25, duration: 0.8, ease: EASE }}
          className="flex flex-wrap items-center justify-center gap-3"
        >
          <Link
            to={PAPER_BOOKS ? "/picks" : "/rsi60"}
            className="group inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm sm:px-6 sm:py-3 font-medium text-[#0b0b0c] shadow-[0_8px_30px_-8px_rgba(199,245,154,0.55)] transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-[#c7f59a] focus-visible:outline-none"
          >
            {PAPER_BOOKS ? tt("See today's watchlist") : tt("See today's signals")}
            <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
          <Link
            to="/guide"
            className="inline-flex items-center gap-2 rounded-full border border-white/20 px-5 py-2.5 text-sm sm:px-6 sm:py-3 text-white/90 hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
          >
            <BookOpen aria-hidden className="size-4" /> {tt("How it works")}
          </Link>
        </motion.div>
        <ul className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-xs text-white/55">
          {[tt("Paper accounts"), tt("Charges included"), tt("Tested against a random entry")].map((t) => (
            <li key={t} className="flex items-center gap-1.5">
              <Check aria-hidden className="size-3.5 text-[#9be36f]" strokeWidth={2.5} />
              {t}
            </li>
          ))}
        </ul>
      </div>

      {/* the product, shown working */}
      <div className="relative mx-auto mt-9 max-w-5xl sm:mt-16">
        <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.05),rgba(255,255,255,0.01))] shadow-[0_40px_120px_-40px_rgba(127,211,90,0.35)]">
          <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2.5 text-left text-xs whitespace-nowrap text-white/50">
            <span className="size-2 shrink-0 rounded-full bg-[#7fd35a] shadow-[0_0_0_3px_rgba(127,211,90,0.2)]" />
            <span className="font-medium text-white/80">ORB Breakout</span>
            <span className="truncate">· {tt("5-minute candles · drawn example")}</span>
          </div>
          <div className="grid items-center gap-4 p-3 sm:p-6 md:grid-cols-[1fr_auto]">
            <div className="aspect-[640/300] w-full">
              <BreakoutChart />
            </div>
            <div className="hidden justify-center md:flex">
              <PlanCard />
            </div>
          </div>
        </div>
      </div>

      {/* what it is built on, where a startup page puts its logo strip */}
      <ul className="relative mx-auto mt-6 flex max-w-4xl flex-wrap items-center justify-center gap-x-5 gap-y-2 border-t border-white/10 pt-5 text-xs text-white/45 sm:mt-14 sm:gap-x-8 sm:gap-y-3 sm:pt-6 sm:text-sm">
        {[tt("NSE F&O universe"), tt("Up to 18 years of prices"), tt("Scans every 15 minutes"), tt("English · हिंदी · Hinglish")].map((t) => (
          <li key={t} className="font-medium tracking-wide">
            {t}
          </li>
        ))}
      </ul>
    </section>
  )
}
