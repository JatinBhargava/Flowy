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

import { tt } from "@/lib/i18n"
// aitrader/scanner.py STATES. Icon + words always; the dot colour is ornament, never the only cue.
export const STATE: Record<PlanState, { label: string; icon: LucideIcon; dot: string }> = {
  forming: { label: tt("Range forming"), icon: Loader, dot: "bg-tan" },
  wait: { label: tt("Waiting"), icon: Hourglass, dot: "bg-[#f59e0b]" },
  active: { label: tt("In trade"), icon: Activity, dot: "bg-[#2563eb]" },
  target: { label: tt("Target hit"), icon: Trophy, dot: "bg-gain" },
  stopped: { label: tt("Stopped out"), icon: OctagonX, dot: "bg-loss" },
  closed: { label: tt("Squared off 15:14"), icon: Clock, dot: "bg-muted-foreground" },
  late: { label: tt("Too late"), icon: AlarmClockOff, dot: "bg-muted-foreground" },
  skip: { label: tt("Skip"), icon: Ban, dot: "bg-muted-foreground" },
}

/** What each state asks of you, as colour: a strip on top of the card and a tinted status pill. Finished or skipped
 *  plans stay fully visible, marked by a grey strip and pill; live ones carry the colour. */
const TONE: Record<PlanState, { bar: string; pill: string; dim?: boolean }> = {
  forming: {
    bar: "bg-slate-300 dark:bg-slate-600",
    pill: "bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700",
  },
  wait: { bar: "bg-amber-400", pill: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-200 dark:ring-amber-800" },
  active: { bar: "bg-blue-600", pill: "bg-blue-50 text-blue-800 ring-blue-200 dark:bg-blue-950 dark:text-blue-200 dark:ring-blue-800" },
  target: { bar: "bg-green-600", pill: "bg-green-50 text-green-800 ring-green-200 dark:bg-green-950 dark:text-green-200 dark:ring-green-800" },
  stopped: { bar: "bg-red-600", pill: "bg-red-50 text-red-700 ring-red-200 dark:bg-red-950 dark:text-red-200 dark:ring-red-800" },
  closed: { bar: "bg-slate-200 dark:bg-slate-700", pill: "bg-muted text-muted-foreground ring-border", dim: true },
  late: { bar: "bg-slate-200 dark:bg-slate-700", pill: "bg-muted text-muted-foreground ring-border", dim: true },
  skip: { bar: "bg-slate-200 dark:bg-slate-700", pill: "bg-muted text-muted-foreground ring-border", dim: true },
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
  const tone = TONE[plan.state] ?? TONE.skip
  const m = planMoney(plan)
  const long = plan.side !== "SHORT"
  // ROADMAP phase 1: warn when the target barely covers the charges.
  const thin = m.costShare >= 0.25
  const ix = !!plan.is_index
  // the opening range's colour vs the side: red range + sell, green range + buy is the better half of the backtest
  const colour =
    plan.or_color === "red" || plan.or_color === "green"
      ? {
          word: tt("{0} range", { 0: plan.or_color }),
          match: (plan.or_color === "red") === !long,
          dot: plan.or_color === "red" ? "bg-loss" : "bg-gain",
        }
      : null
  // the 15-minute trend, always on the card (the trend filter chooses by it)
  const trend =
    plan.ema_state === "bull"
      ? { word: tt("▲ Bull"), cls: "bg-gain/10 text-gain ring-gain/30" }
      : plan.ema_state === "bear"
        ? { word: tt("▼ Bear"), cls: "bg-loss/10 text-loss ring-loss/30" }
        : plan.ema_state === "mixed"
          ? { word: tt("◆ Mixed"), cls: "bg-muted text-muted-foreground ring-border" }
          : null
  // index levels are points, not rupees
  const px = (v: number | null | undefined) => (v == null ? "—" : ix ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : price(v))

  return (
    <article
      className={cn(
        "mc-card relative flex flex-col gap-2.5 overflow-hidden p-3.5 pt-4.5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_28px_-16px_rgba(16,24,40,0.35)]",
        onSelect && "cursor-pointer",
        selected && "ring-2 ring-blue-600 ring-offset-2 ring-offset-background",
      )}
      aria-current={selected || undefined}
      tabIndex={onSelect ? 0 : undefined}
      title={onSelect ? tt("Click to show this trade's chart below") : undefined}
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
      <span aria-hidden className={cn("absolute inset-x-0 top-0 h-1", tone.bar)} />
      <header className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-heading grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-[0.6rem] font-semibold text-background">
            {ix ? "IX" : rank}
          </span>
          <h3 className="font-heading truncate text-lg leading-none font-bold tracking-tight">{plan.symbol}</h3>
          <span
            className={cn(
              "flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-px text-[0.6rem] font-semibold tracking-wide ring-1",
              long ? "bg-gain/10 text-gain ring-gain/30" : "bg-loss/10 text-loss ring-loss/30",
            )}
          >
            {long ? <ArrowUp aria-hidden className="size-2.5" strokeWidth={3} /> : <ArrowDown aria-hidden className="size-2.5" strokeWidth={3} />}
            {long ? "LONG" : "SHORT"}
          </span>
          {!ix && trend && (
            <span
              title={tt("Trend on 15-minute candles: EMA 9 vs 21 and RSI 14 (bull: EMA 9 above and RSI over 50; bear: below and under 50)")}
              className={cn("flex shrink-0 items-center rounded-full px-1.5 py-px text-[0.6rem] font-semibold tracking-wide ring-1", trend.cls)}
            >
              {trend.word}
            </span>
          )}
        </div>
        <span
          className={cn("flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[0.68rem] font-medium whitespace-nowrap ring-1", tone.pill)}
        >
          <span className={cn("size-1.5 rounded-full", st.dot)} />
          <st.icon aria-hidden className={cn("size-3", plan.state === "forming" && "animate-spin [animation-duration:3s]")} />
          {st.label}
        </span>
      </header>

      <p className="truncate text-xs text-muted-foreground" title={plan.status}>
        <span className="text-foreground tabular-nums">{px(plan.price)}</span> <Signed value={plan.chg_pct}>{pct(plan.chg_pct, 1)}</Signed> ·{" "}
        {plan.status}
      </p>

      {plan.live && (plan.live.breaking || plan.live.r_now != null) && (
        <p className="-mt-1.5 flex items-center gap-1.5 text-[0.7rem] font-medium tabular-nums">
          <span className="size-1.5 animate-pulse rounded-full bg-blue-600" aria-hidden />
          {plan.live.breaking
            ? tt("Breaking out {0} now (candle not closed) · {1}", { 0: plan.live.breaking === "up" ? tt("above") : tt("below"), 1: plan.live.at })
            : plan.live.target_touched
              ? tt("Target touched · now {0}R · {1}", { 0: plan.live.r_now, 1: plan.live.at })
              : tt("Now {0}R from entry · {1}", { 0: plan.live.r_now, 1: plan.live.at })}
        </p>
      )}

      {(plan.gap_pct != null || plan.listed_at || plan.break_at) && (
        <p className="-mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[0.7rem] text-muted-foreground tabular-nums">
          <Clock aria-hidden className="size-3 shrink-0" />
          {plan.gap_pct != null && (
            <span title={tt("Today's open against yesterday's close")}>
              {tt("Gap")}{" "}
              <span className={cn("font-medium", plan.gap_pct > 0.005 ? "text-gain" : plan.gap_pct < -0.005 ? "text-loss" : "text-foreground")}>
                {pct(plan.gap_pct, 1)}
              </span>
            </span>
          )}
          {plan.gap_pct != null && ((!ix && plan.listed_at) || plan.break_at) && <span aria-hidden>·</span>}
          {!ix && plan.listed_at && (
            <span title={tt("When its RVOL first reached the scan's bar, at a 5-minute close")}>
              {tt("Listed {0}", { 0: plan.listed_at })}
            </span>
          )}
          {!ix && plan.listed_at && plan.break_at && <span aria-hidden>·</span>}
          {plan.break_at && (
            <span title={tt("The 5-minute candle that first crossed the range: when the trade started")}>
              {tt("Broke out {0}", { 0: plan.break_at })}
              {!ix && plan.break_rvol != null && <> {tt("at RVOL {0}×", { 0: plan.break_rvol.toFixed(1) })}</>}
            </span>
          )}
        </p>
      )}

      {/* the ticket: entry / stop / target in one strip */}
      <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-[var(--outline)] bg-[var(--outline)] text-center">
        {[
          { k: long ? "Buy above" : "Sell below", v: px(plan.entry) },
          { k: tt("Stop"), v: px(plan.stop) },
          { k: `Target ${rMultiple(plan)}`, v: px(plan.target) },
        ].map((x) => (
          <div key={x.k} className="bg-card px-1 py-1">
            <dt className="eyebrow !text-[0.55rem] !tracking-[0.1em]">{x.k}</dt>
            <dd className="font-heading text-sm font-semibold tabular-nums">{x.v}</dd>
          </div>
        ))}
      </dl>

      {ix ? (
        <>
          {plan.fut && <FutVolume fut={plan.fut} />}
          <Tooltip>
            <TooltipTrigger asChild>
              <p tabIndex={0} className="rounded-md border border-dashed border-[var(--outline)] px-2 py-1 text-[0.7rem] leading-snug outline-none">
                <b>{tt("Index, for reference.")}</b> {tt("No volume of its own: the scanner's plan on the index's first")} {plan.or_minutes ?? 15}{" "}
                {tt("minutes. Backtest 2020–26: no edge after costs. Trade it through futures or options. ATR")} {plan.atr_pct.toFixed(2)}
                {tt("% · OR")} {px(plan.or_low)} – {px(plan.or_high)}
              </p>
            </TooltipTrigger>
            <TooltipContent className="max-w-72 text-xs">
              {tt(
                "Tested on NIFTY / BANK 2020–26 and FIN 2025–26 as futures: the 60-minute range was the best of 53 versions (+0.05 to +0.10R a trade before costs) but −0.07 to +0.01R after costs and negative every year since 2023. The stock edge needs RVOL ≥ 5, which an index doesn't have. Levels are index points.",
              )}
            </TooltipContent>
          </Tooltip>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
            <span className="text-muted-foreground">
              {plan.qty.toLocaleString("en-IN")} {tt("sh ·")} {rs(m.value)} {tt("· risk")} {rs(plan.max_loss)}
            </span>
            <span className="flex items-center gap-1.5 font-medium" title={tt("Net at target / net at stop, after charges")}>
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
                  "flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md px-2 py-1 text-[0.7rem] outline-none",
                  thin ? "border border-dashed border-loss/70 bg-loss/10" : "bg-muted/50 text-muted-foreground",
                )}
              >
                {thin && <TriangleAlert aria-hidden className="size-3 shrink-0 text-loss" />}
                {tt("Charges ~")}
                {rs(m.win.cost)}, {Math.round(m.costShare * 100)}
                {tt("% of target gain")}
                {thin ? tt(": barely covered") : ""}
                <span className="ml-auto whitespace-nowrap">
                  {tt("RVOL")} {plan.rvol?.toFixed(1) ?? "—"}
                  {tt("× · ATR")} {plan.atr_pct.toFixed(1)}%
                  {colour && (
                    <>
                      {" · "}
                      <span className={cn("font-medium", colour.match ? "text-foreground" : "text-muted-foreground line-through")}>
                        <span className={cn("mr-0.5 inline-block size-1.5 rounded-full align-middle", colour.dot)} />
                        {colour.word}
                      </span>
                    </>
                  )}
                </span>
              </p>
            </TooltipTrigger>
            <TooltipContent className="max-w-80 px-3 py-2 text-xs leading-snug">
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums">
                <dt className="text-muted-foreground">
                  {plan.rng && plan.rng !== "OR" ? tt("Range 09:15–{0}", { 0: plan.rng.slice(0, 5) }) : tt("Opening range")}
                </dt>
                <dd>
                  {price(plan.or_low)} – {price(plan.or_high)}
                </dd>
                <dt className="text-muted-foreground">{tt("Gap")}</dt>
                <dd>{pct(plan.gap_pct, 1)}</dd>
                <dt className="text-muted-foreground">{tt("Trend (EMA)")}</dt>
                <dd>
                  {plan.ema_state ?? "—"}
                  {plan.ema_rsi != null && tt(", RSI {0}", { 0: Math.round(plan.ema_rsi) })}
                </dd>
                {colour && (
                  <>
                    <dt className="text-muted-foreground">{tt("Range colour")}</dt>
                    <dd>
                      {plan.or_color}, {colour.match ? tt("agrees with") : "against"} {tt("this")} {long ? "buy" : "sell"}
                    </dd>
                  </>
                )}
                {plan.lot ? (
                  <>
                    <dt className="text-muted-foreground">{tt("F&O lot")}</dt>
                    <dd>{plan.lot}</dd>
                  </>
                ) : null}
              </dl>
              {colour && (
                <p className="border-t border-background/20 pt-1.5">
                  {tt(
                    "Backtest 2020–26 (RVOL ≥ 5), colour of the first 15 minutes: sells after a red range +0.11 to +0.14R a trade, after a green one about 0; buys after a red range lose.",
                  )}
                  {plan.rng &&
                    plan.rng !== "OR" &&
                    tt(" Here the colour is 09:15 open vs the price at {0}: not tested that way.", { 0: plan.rng.slice(0, 5) })}
                </p>
              )}
              <p className="border-t border-background/20 pt-1.5 opacity-80">
                {tt(
                  "₹ on the card: net at target / net at stop, after charges (₹20 an order cap, STT 0.025% on the sell, exchange, SEBI, stamp, GST: the backtest's formula).",
                )}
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
        {open ? tt("Hide chart") : tt("Show chart")}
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

/** The index's futures volume over its range: busy / normal / quiet, with what the backtest says about each. */
function FutVolume({ fut }: { fut: NonNullable<Plan["fut"]> }) {
  const look = {
    busy: {
      dot: "bg-gain",
      word: tt("Busy"),
      note: tt("busy days: break-even in the backtest (+0.01 to +0.04R after costs)"),
    },
    normal: {
      dot: "bg-slate-400",
      word: tt("Normal"),
      note: tt("a normal day: no edge after costs"),
    },
    quiet: {
      dot: "bg-loss",
      word: tt("Quiet: skip"),
      note: tt("quiet days lost in every test (60-min range −0.04 to −0.09R, 15-min −0.12 to −0.15R)"),
    },
  } as const
  const l = fut.label ? look[fut.label] : null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <p
          tabIndex={0}
          className={cn(
            "flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg px-2.5 py-1.5 text-[0.7rem] ring-1 outline-none",
            fut.label === "quiet"
              ? "bg-loss/10 text-muted-foreground ring-loss/40 [border-style:dashed]"
              : fut.label === "busy"
                ? "bg-gain/10 text-muted-foreground ring-gain/30"
                : "bg-slate-50 text-muted-foreground ring-slate-200 dark:bg-slate-900 dark:ring-slate-700",
          )}
        >
          {l && <span className={cn("size-1.5 shrink-0 rounded-full", l.dot)} />}
          {fut.forming ? (
            tt("Futures volume: measured once the range ends (10:15)")
          ) : fut.pending ? (
            tt("Futures volume: fetching…")
          ) : fut.error ? (
            tt("Futures volume: not available (Groww error), will retry")
          ) : fut.rvol == null ? (
            tt("Futures volume: not enough history")
          ) : (
            <>
              {tt("Futures volume")} <b className="tabular-nums text-foreground">{fut.rvol.toFixed(2)}×</b> {tt("usual by 10:15")}
              <span
                className={cn("ml-auto font-semibold", fut.label === "quiet" ? "text-loss" : fut.label === "busy" ? "text-gain" : "text-foreground")}
              >
                {l?.word}
              </span>
              {/* where today sits: quiet < 0.8×, normal, busy ≥ 1.3× (scale 0–2×) */}
              <span aria-hidden className="relative mt-0.5 flex h-1.5 w-full overflow-hidden rounded-full">
                <span className="h-full w-[40%] bg-loss/25" />
                <span className="h-full w-[25%] bg-slate-300/70 dark:bg-slate-600" />
                <span className="h-full w-[35%] bg-gain/30" />
                <span
                  className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground shadow"
                  style={{ left: `${Math.min(98, Math.max(2, (fut.rvol / 2) * 100))}%` }}
                />
              </span>
            </>
          )}
        </p>
      </TooltipTrigger>
      <TooltipContent className="max-w-72 text-xs leading-snug">
        <p>
          {tt(
            "Volume of the index's futures (all monthly contracts) from 09:15 to 10:15, against the same window over the last 20 sessions. Fixed once the range ends, so it is fetched once a day. Busy ≥ 1.3×, quiet < 0.8×.",
          )}
        </p>
        {l && (
          <p>
            {tt("This is")} {l.note}.
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
