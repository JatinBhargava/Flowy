import { AnimatePresence, motion } from "motion/react"
import {
  Activity,
  AlarmClockOff,
  ArrowDown,
  ArrowUp,
  Ban,
  ChartCandlestick,
  ChevronDown,
  Clock,
  Hourglass,
  Loader,
  OctagonX,
  TriangleAlert,
  Trophy,
  type LucideIcon,
} from "lucide-react"
import { useState } from "react"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Signed } from "@/components/dash/motion"
import { pct, price } from "@/lib/format"
import { planMoney, type Plan, type PlanState } from "@/lib/scanner"
import { cn } from "@/lib/utils"
import { Candles } from "./candles"

// aitrader/scanner.py STATES. Icon + words always; the dot colour is ornament, never the only cue.
export const STATE: Record<PlanState, { label: string; icon: LucideIcon; dot: string }> = {
  forming: { label: "Range forming", icon: Loader, dot: "bg-tan" },
  wait: { label: "Waiting", icon: Hourglass, dot: "bg-mustard" },
  active: { label: "In trade", icon: Activity, dot: "bg-gain" },
  target: { label: "Target hit", icon: Trophy, dot: "bg-gain" },
  stopped: { label: "Stopped out", icon: OctagonX, dot: "bg-loss" },
  closed: { label: "Closed 15:15", icon: Clock, dot: "bg-muted-foreground" },
  late: { label: "Too late", icon: AlarmClockOff, dot: "bg-muted-foreground" },
  skip: { label: "Skip", icon: Ban, dot: "bg-muted-foreground" },
}

/** The plan's target as a multiple of its risk: "2R", "2.5R". */
export function rMultiple(p: { entry: number; stop: number; target: number }) {
  const risk = Math.abs(p.entry - p.stop)
  return risk > 0 ? `${+(Math.abs(p.target - p.entry) / risk).toFixed(1)}R` : "—"
}

const rs = (v: number) => `${v < -0.5 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`

/** One stock's ORB plan, compact: the ticket and the money up front, the chart on request. */
export function PlanCard({
  plan,
  rank,
  orMinutes,
  selected = false,
  onSelect,
}: {
  plan: Plan
  rank: number
  orMinutes: number
  selected?: boolean
  onSelect?: () => void
}) {
  const [open, setOpen] = useState(false)
  const st = STATE[plan.state] ?? STATE.skip
  const m = planMoney(plan)
  const long = plan.side !== "SHORT"
  // ROADMAP phase 1: warn when the target barely covers the charges.
  const thin = m.costShare >= 0.25
  const ix = !!plan.is_index
  // index levels are points, not rupees
  const px = (v: number | null | undefined) => (v == null ? "—" : ix ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : price(v))

  return (
    <article
      className={cn("mc-card flex flex-col gap-2.5 p-3.5 transition-shadow", onSelect && "cursor-pointer", selected && "ring-4 ring-mustard")}
      aria-current={selected || undefined}
      tabIndex={onSelect ? 0 : undefined}
      title={onSelect ? "Click to show this trade's chart below" : undefined}
      onClick={(e) => {
        // buttons, links and tooltips inside the card keep their own clicks
        if (!onSelect || (e.target as HTMLElement).closest("button, a, [data-slot=tooltip-trigger]")) return
        onSelect()
      }}
      onKeyDown={(e) => {
        if (onSelect && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
          e.preventDefault()
          onSelect()
        }
      }}
    >
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-heading grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-[0.6rem] font-semibold text-background">
            {ix ? "IX" : rank}
          </span>
          <h3 className="font-heading truncate text-lg leading-none font-bold tracking-tight">{plan.symbol}</h3>
          <span className="flex shrink-0 items-center gap-0.5 rounded-full border-2 border-[var(--outline)] bg-mustard px-1.5 py-px text-[0.58rem] font-semibold tracking-[0.12em] text-[#2e2419]">
            {long ? <ArrowUp aria-hidden className="size-2.5" strokeWidth={3} /> : <ArrowDown aria-hidden className="size-2.5" strokeWidth={3} />}
            {long ? "LONG" : "SHORT"}
          </span>
        </div>
        <span className="flex shrink-0 items-center gap-1 rounded-full border-2 border-[var(--outline)] px-2 py-0.5 text-[0.68rem] font-medium whitespace-nowrap">
          <span className={cn("size-1.5 rounded-full", st.dot)} />
          <st.icon aria-hidden className={cn("size-3", plan.state === "forming" && "animate-spin [animation-duration:3s]")} />
          {st.label}
        </span>
      </header>

      <p className="truncate text-xs text-muted-foreground" title={plan.status}>
        <span className="text-foreground tabular-nums">{px(plan.price)}</span> <Signed value={plan.chg_pct}>{pct(plan.chg_pct, 1)}</Signed> ·{" "}
        {plan.status}
      </p>

      {/* the ticket: entry / stop / target in one strip */}
      <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border-2 border-[var(--outline)] bg-[var(--outline)] text-center">
        {[
          { k: long ? "Buy above" : "Sell below", v: px(plan.entry) },
          { k: "Stop", v: px(plan.stop) },
          { k: `Target ${rMultiple(plan)}`, v: px(plan.target) },
        ].map((x) => (
          <div key={x.k} className="bg-card px-1 py-1">
            <dt className="eyebrow !text-[0.55rem] !tracking-[0.1em]">{x.k}</dt>
            <dd className="font-heading text-sm font-semibold tabular-nums">{x.v}</dd>
          </div>
        ))}
      </dl>

      {ix ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <p tabIndex={0} className="rounded-md border border-dashed border-[var(--outline)] px-2 py-1 text-[0.7rem] leading-snug outline-none">
              <b>Index, for reference.</b> No volume, so no RVOL: this is the scanner's plan on the index's opening range, not the tested ORB rule.
              Trade it through futures or options. ATR {plan.atr_pct.toFixed(2)}% · OR {px(plan.or_low)} – {px(plan.or_high)}
            </p>
          </TooltipTrigger>
          <TooltipContent className="max-w-72 text-xs">
            The tested ORB edge needs RVOL ≥ 5 and ATR 2.5–6%; an index has neither its own volume nor that much daily range, so none of the backtest
            applies here. Levels are index points.
          </TooltipContent>
        </Tooltip>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
            <span className="text-muted-foreground">
              {plan.qty.toLocaleString("en-IN")} sh · {rs(m.value)} · risk {rs(plan.max_loss)}
            </span>
            <span className="flex items-center gap-1.5 font-medium" title="Net at target / net at stop, after charges">
              <Signed value={m.win.net}>{rs(m.win.net)}</Signed>
              <span className="text-muted-foreground">/</span>
              <Signed value={m.loss.net}>{rs(m.loss.net)}</Signed>
            </span>
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <p
                tabIndex={0}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-2 py-1 text-[0.7rem] outline-none",
                  thin ? "border border-dashed border-loss/70 bg-loss/10" : "bg-muted/50 text-muted-foreground",
                )}
              >
                {thin && <TriangleAlert aria-hidden className="size-3 shrink-0 text-loss" />}
                Charges ~{rs(m.win.cost)}, {Math.round(m.costShare * 100)}% of target gain{thin ? ": barely covered" : ""}
                <span className="ml-auto whitespace-nowrap">
                  RVOL {plan.rvol?.toFixed(1) ?? "—"}× · ATR {plan.atr_pct.toFixed(1)}%
                </span>
              </p>
            </TooltipTrigger>
            <TooltipContent className="max-w-72 text-xs">
              <p>
                ₹ above: net at target / net at stop, after charges (₹20 an order cap, STT 0.025% on the sell, exchange, SEBI, stamp, GST: the
                backtest's formula).
              </p>
              <p className="mt-1">
                OR {price(plan.or_low)} – {price(plan.or_high)} · gap {pct(plan.gap_pct, 1)} · EMA {plan.ema_state}
                {plan.ema_rsi != null && `, RSI ${Math.round(plan.ema_rsi)}`}
                {plan.lot ? ` · F&O lot ${plan.lot}` : ""}
              </p>
            </TooltipContent>
          </Tooltip>
        </>
      )}

      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="font-heading -mx-1 flex items-center justify-center gap-1.5 rounded-md py-0.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <ChartCandlestick aria-hidden className="size-3.5" />
        {open ? "Hide chart" : "Show chart"}
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={{ type: "spring", stiffness: 300, damping: 20 }}>
          <ChevronDown aria-hidden className="size-3.5" />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="chart"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 160, damping: 22 }}
            className="-mt-1 overflow-hidden"
          >
            <Candles plan={plan} orMinutes={orMinutes} />
          </motion.div>
        )}
      </AnimatePresence>
    </article>
  )
}
