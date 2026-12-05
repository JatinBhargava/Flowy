import { Fragment } from "react"
import { CircleDot, Eye, Sprout } from "lucide-react"

import { Panel } from "./panel"

import { tt } from "@/lib/i18n"
type Verdict = "candidate" | "track" | "filter"

// From ROADMAP.md "Strategy scorecard" (backtests on real data, 1 Dec 2026).
const KEPT: { name: string; result: string; verdict: Verdict }[] = [
  { name: "Scanner ORB · RVOL ≥ 5, ATR 2.5–6%", result: "+0.089R a trade, CI +0.05 to +0.13, positive all 7 years", verdict: "candidate" },
  { name: "RSI-Divergence weekly · trailing exit", result: "+8.3%/yr, worst −29%; per trade ≈ random entry", verdict: "track" },
  { name: "Golden cross 50/200", result: "Below buy-and-hold, smaller falls only", verdict: "filter" },
]
const DROPPED: { name: string; result: string }[] = [
  { name: "ORB · RVOL ≥ 2", result: "+0.005R, CI includes 0" },
  { name: "GFS daily RSI", result: "77% winners, +0.13% vs random, not significant" },
  { name: "VERV checklist", result: "−0.42R a trade, all 7 years negative" },
  { name: "NIFTY options", result: "lost every year at 5/15/30 min" },
  { name: "EMA 9/21 + RSI 50", result: "intraday loses after costs" },
]

const VERDICT: Record<Verdict, { label: string; icon: typeof Sprout; cls: string }> = {
  candidate: { label: tt("Paper-trade"), icon: Sprout, cls: "text-gain" },
  track: { label: tt("Track only"), icon: Eye, cls: "text-mustard-ink" },
  filter: { label: tt("Risk filter"), icon: CircleDot, cls: "text-muted-foreground" },
}

/** What the backtests said: the three worth keeping, and one line for the rest. */
export function Scorecard() {
  return (
    <Panel eyebrow={tt("What the data said · after charges, against a random entry")} title={tt("What to trust")} dot="olive">
      <ul className="grid gap-x-8 gap-y-4 md:grid-cols-3">
        {KEPT.map((r) => {
          const v = VERDICT[r.verdict]
          return (
            <li key={r.name} className="flex flex-col gap-1">
              <span className="flex items-center gap-1.5 text-[0.7rem] font-semibold tracking-wide uppercase">
                <v.icon aria-hidden className={`size-3.5 ${v.cls}`} />
                {v.label}
              </span>
              <span className="font-heading text-[0.95rem] font-semibold">{r.name}</span>
              <span className="text-xs leading-relaxed text-muted-foreground">{r.result}</span>
            </li>
          )
        })}
      </ul>
      <p className="border-t border-border/60 pt-3 text-xs text-muted-foreground">
        <span className="font-heading font-semibold text-foreground">{tt("Dropped:")} </span>
        {DROPPED.map((d, i) => (
          <Fragment key={d.name}>
            {i > 0 && " · "}
            <span title={d.result} className="cursor-help underline decoration-dotted underline-offset-2">
              {d.name}
            </span>
          </Fragment>
        ))}
      </p>
    </Panel>
  )
}
