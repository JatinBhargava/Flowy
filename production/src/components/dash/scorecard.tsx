import { motion } from "motion/react"
import { CircleDot, Eye, Sprout, X } from "lucide-react"

import { Panel } from "./panel"

type Verdict = "candidate" | "track" | "filter" | "dropped"

// From ROADMAP.md "Strategy scorecard" (backtests on real data, 1 Dec 2026).
const ROWS: { name: string; result: string; verdict: Verdict }[] = [
  { name: "Scanner ORB · RVOL ≥ 5, ATR 2.5–6%", result: "+0.089R a trade, CI +0.05 to +0.13, positive all 7 years", verdict: "candidate" },
  { name: "RSI-Divergence weekly · trailing exit", result: "+8.3%/yr, worst −29%; per trade ≈ random entry", verdict: "track" },
  { name: "Golden cross 50/200", result: "below buy-and-hold, smaller falls only", verdict: "filter" },
  { name: "Scanner ORB · RVOL ≥ 2 (old defaults)", result: "+0.005R, CI includes 0", verdict: "dropped" },
  { name: "GFS monthly / weekly / daily RSI", result: "77% winners, +0.13% vs random, not significant", verdict: "dropped" },
  { name: "VERV checklist", result: "−0.42R a trade, all 7 years negative", verdict: "dropped" },
  { name: "NIFTY options · EMA/RSI/VWAP/ADX", result: "lost every year at 5/15/30 min", verdict: "dropped" },
  { name: "EMA 9/21 + RSI 50", result: "intraday loses after costs", verdict: "dropped" },
]

const VERDICT: Record<Verdict, { label: string; icon: typeof Sprout; cls: string }> = {
  candidate: { label: "Paper-trade", icon: Sprout, cls: "text-gain" },
  track: { label: "Track only", icon: Eye, cls: "text-mustard-ink" },
  filter: { label: "Risk filter", icon: CircleDot, cls: "text-muted-foreground" },
  dropped: { label: "Dropped", icon: X, cls: "text-loss" },
}

/** What the backtests said. Most things failed; the page says so plainly. */
export function Scorecard() {
  return (
    <Panel eyebrow="What the data said" title="Strategy scorecard" dot="olive">
      <ul className="flex flex-col">
        {ROWS.map((r, i) => {
          const v = VERDICT[r.verdict]
          return (
            <motion.li
              key={r.name}
              initial={{ opacity: 0, x: -16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ type: "spring", stiffness: 120, damping: 15, delay: i * 0.05 }}
              className={`border-b border-border/60 py-1.5 last:border-0 ${r.verdict === "dropped" ? "opacity-70" : ""}`}
            >
              <p className="flex items-center justify-between gap-2">
                <span className="font-heading truncate text-[0.85rem] font-medium" title={r.name}>
                  {r.name}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[0.68rem] whitespace-nowrap">
                  <v.icon aria-hidden className={`size-3 ${v.cls}`} />
                  {v.label}
                </span>
              </p>
              <p className="truncate text-[0.7rem] text-muted-foreground" title={r.result}>
                {r.result}
              </p>
            </motion.li>
          )
        })}
      </ul>
      <p className="text-xs leading-relaxed text-muted-foreground">
        A high win rate is not an edge. Every result is compared with a random entry in the same stock, after charges.
      </p>
    </Panel>
  )
}
