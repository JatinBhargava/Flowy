import { ArrowRight, BellRing, Clock3, ListChecks } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { tt } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/*
 * The home page's light sections, one system for all of them (YC-style fintech landing page): white ground, near-black
 * ink, grey supporting text, hairline borders, serif display headings over a sans body, black pill buttons, and
 * green / orange only for gains and losses.
 */

export const INK = "text-[#0b0b0c] dark:text-foreground"
export const MUTED = "text-[#6b6b6b] dark:text-muted-foreground"
const LINE = "border-black/[0.08] dark:border-white/10"

export function SectionHead({ meta, title, sub, link }: { meta?: string; title: string; sub?: string; link?: { to: string; label: string } }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 sm:mb-10">
      <div className="max-w-2xl">
        <h2 className={cn("font-display text-[clamp(2rem,4.4vw,3.4rem)] leading-[1.02] tracking-[-0.015em] [text-wrap:balance]", INK)}>{title}</h2>
        {sub && <p className={cn("mt-2.5 text-[0.92rem] leading-relaxed sm:mt-3 sm:text-[0.95rem]", MUTED)}>{sub}</p>}
        {meta && <p className={cn("mt-2 text-xs tabular-nums", MUTED)}>{meta}</p>}
      </div>
      {link && (
        <Link to={link.to} className={cn("inline-flex items-center gap-1.5 text-sm font-medium hover:underline", INK)}>
          {link.label} <ArrowRight className="size-4" />
        </Link>
      )}
    </div>
  )
}

export function HowItWorks() {
  const steps: [ReactNode, string, string][] = [
    [
      <Clock3 key="c" className="size-5" />,
      tt("A clock wakes every 15 minutes"),
      tt("From 09:15 to 15:15 on trading days, then once after the close. Weekends and NSE holidays are skipped."),
    ],
    [
      <ListChecks key="l" className="size-5" />,
      tt("Every stock meets the tested rules"),
      tt("Candles from Groww, the same code as the backtests, results saved for the website. Nothing is computed on your phone."),
    ],
    [
      <BellRing key="b" className="size-5" />,
      tt("You get a plan, not an order"),
      tt("Entry, stop and target, ranked by how well each rule tested. Whether to act is always yours."),
    ],
  ]
  return (
    <section>
      <SectionHead title={tt("Measured, then suggested.")} link={{ to: "/guide", label: tt("Read the full guide") }} />
      <ol className="relative grid gap-6 md:grid-cols-3 md:gap-8">
        {/* the line joining the steps: down the left on phones, across on wider screens */}
        <span aria-hidden className="absolute top-5 bottom-5 left-5 w-px bg-gradient-to-b from-black/15 via-black/15 to-transparent md:top-5 md:right-[16%] md:bottom-auto md:left-5 md:h-px md:w-auto md:bg-gradient-to-r dark:from-white/15 dark:via-white/15" />
        {steps.map(([icon, t, d], i) => (
          <li key={t} className="relative grid grid-cols-[2.5rem_1fr] gap-x-4 md:block">
            <span
              className={cn(
                "relative z-10 grid size-10 place-items-center rounded-full border bg-white shadow-[0_1px_2px_rgba(16,24,40,0.06),0_4px_12px_-6px_rgba(16,24,40,0.18)] dark:bg-card",
                LINE,
                i === 2 ? "border-[#16a34a]/40 text-[#15803d] dark:text-[#4ade80]" : INK,
              )}
            >
              {icon}
            </span>
            <div className="md:mt-6 md:pr-6">
              <p className={cn("text-xs tabular-nums", MUTED)}>{i + 1} / 3</p>
              <p className={cn("mt-1 text-[1.05rem] font-medium", INK)}>{t}</p>
              <p className={cn("mt-2 max-w-sm text-sm leading-relaxed", MUTED)}>{d}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function Closing() {
  return (
    <section className="relative overflow-hidden rounded-[1.75rem] bg-[#0b0b0c] px-5 py-12 text-center text-white sm:px-6 sm:py-20">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-[radial-gradient(60%_100%_at_50%_100%,rgba(127,211,90,0.14),transparent)]"
      />
      <h2 className="font-display relative mx-auto max-w-2xl text-[clamp(2.2rem,5vw,3.6rem)] leading-[1.05] [text-wrap:balance]">
        {tt("Paper-trade the one rule that held.")}
      </h2>
      <p className="relative mx-auto mt-4 max-w-xl text-[0.95rem] leading-relaxed text-white/70">
        {tt("The ORB breakout turned ₹2 lakh into ₹5,17,940 from 2020 and was positive in all 7 years. Watch it live before risking a rupee.")}
      </p>
      <div className="relative mt-8 flex flex-wrap justify-center gap-3">
        <Link
          to="/scanner"
          className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-[#0b0b0c] hover:-translate-y-0.5"
        >
          {tt("Open the ORB scanner")} <ArrowRight className="size-4" />
        </Link>
        <Link
          to="/guide"
          className="inline-flex items-center gap-2 rounded-full border border-white/25 px-5 py-2.5 text-sm text-white/90 hover:bg-white/5"
        >
          {tt("How it works")}
        </Link>
      </div>
    </section>
  )
}
