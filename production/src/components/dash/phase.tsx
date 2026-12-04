import { Check, Circle } from "lucide-react"

import { Dial } from "./dial"
import { Panel } from "./panel"

// ROADMAP.md, Phase 1: paper-trade the scanner, Dec 2026 – Mar 2027.
const START = new Date(2026, 11, 1)
const END = new Date(2027, 2, 31)

const GATE = [
  "At least 3 months of paper trading",
  "At least 150 paper trades",
  "Average ≥ +0.05R before charges, inside the backtest's range",
  "Slippage ≤ 0.05% a fill",
  "No month worse than −6R",
]

/** Time through Phase 1, drawn as a sunburst dial, with the gate to Phase 3 underneath. */
export function Phase() {
  const now = new Date()
  const days = Math.round((END.getTime() - START.getTime()) / 864e5)
  const done = Math.max(0, Math.min(days, Math.round((now.getTime() - START.getTime()) / 864e5)))
  const progress = done / days

  return (
    <Panel eyebrow="Roadmap · phase 1" title="Paper-trade the scanner">
      <div className="flex items-center gap-4">
        <div className="relative shrink-0">
          <Dial progress={progress} size={116} label={`Phase 1: day ${done} of ${days} days`} />
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-heading text-2xl font-semibold tabular-nums">{done}</span>
            <span className="font-heading text-[0.55rem] font-medium tracking-wider text-muted-foreground uppercase">of {days}</span>
          </div>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Scanner ORB with RVOL ≥ 5 and ATR 2.5–6%, up to 3 trades a day. It is the only strategy that kept an edge on 7 years
          of real data, so it gets the slow test.
        </p>
      </div>
      <div className="mc-stripe" />
      <div>
        <p className="eyebrow mb-3">Gate to broker-quality paper trading</p>
        <ul className="space-y-1 text-xs">
          {GATE.map((g, i) => {
            const met = i === 0 && done >= 90
            return (
              <li key={g} className="flex items-start gap-2.5">
                {met ? (
                  <Check aria-label="met" className="mt-0.5 size-4 shrink-0 text-olive" strokeWidth={3} />
                ) : (
                  <Circle aria-label="not yet" className="mt-0.5 size-4 shrink-0 text-muted-foreground/60" strokeWidth={1.5} />
                )}
                <span className={met ? "" : "text-muted-foreground"}>{g}</span>
              </li>
            )
          })}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">Only the time condition is checked here; the rest come from the ORB paper log once it exists.</p>
      </div>
    </Panel>
  )
}
