import { AnimatePresence, motion } from "motion/react"
import { ChevronDown, Flame, RefreshCw, Search, SlidersHorizontal } from "lucide-react"
import { useState, type ReactNode } from "react"

import { Segmented } from "@/components/mc"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { CLOUD } from "@/lib/cloud"
import { CANDIDATE, NO_FILTERS, OLD_DEFAULTS, PLAN_TIMES, nextScanAt, type Filters, type PlanState, type Settings } from "@/lib/scanner"
import { cn } from "@/lib/utils"
import { STATE } from "./plan-card"

import { tt } from "@/lib/i18n"
const same = (a: Settings, b: Settings) => (Object.keys(a) as (keyof Settings)[]).every((k) => a[k] === b[k])

const LBL = "block text-xs leading-tight font-medium text-muted-foreground"
const FIELD = "h-8 rounded-lg border border-[var(--outline)] bg-card text-xs shadow-none"

const UNIVERSES: Record<string, string> = { fno: "F&O stocks", nifty100: "NIFTY 100", nifty200: "NIFTY 200", nifty500: "NIFTY 500" }

// in the order a trade's day runs
const STATE_ORDER: PlanState[] = ["forming", "wait", "active", "target", "stopped", "closed", "late"]

/**
 * The ORB page's settings in one card: search, side and refresh always on view; the rule numbers and the
 * extra filters behind "More settings", in plain words.
 */
export function Controls({
  value,
  onChange,
  filters,
  onFilters,
  counts,
  onRun,
  busy,
  auto,
  onAuto,
  scanAt,
  day,
}: {
  value: Settings
  onChange: (s: Settings) => void
  filters: Filters
  onFilters: (f: Filters) => void
  counts: Partial<Record<PlanState, number>>
  onRun: () => void
  busy: boolean
  auto: boolean
  onAuto: (v: boolean) => void
  /** the day picker: today or a past scan */
  day?: ReactNode
  scanAt?: string // the shown scan's time (info.as_of): the website says when the droplet saves the next one
}) {
  const next = nextScanAt(scanAt)
  const [more, setMore] = useState(false)
  const [tools, setTools] = useState(false) // a phone keeps the trend, the plan time and the day behind a button
  const preset = same(value, CANDIDATE) ? "candidate" : same(value, OLD_DEFAULTS) ? "old" : "custom"
  const setF = <K extends keyof Filters>(k: K, v: Filters[K]) => onFilters({ ...filters, [k]: v })
  // how many hidden settings differ from the tested rules, so a change behind the fold is never invisible
  const hidden =
    (preset === "candidate" ? 0 : 1) +
    (filters.states.length ? 1 : 0) +
    (filters.ema_filter !== "off" ? 1 : 0) +
    (filters.range_color !== "off" ? 1 : 0) +
    (filters.min_gap !== NO_FILTERS.min_gap ? 1 : 0) +
    (filters.min_price !== NO_FILTERS.min_price ? 1 : 0) +
    (filters.sides === "split" ? 1 : 0)

  const num = (id: string, v: number, set: (n: number) => void, step: number, unit?: string) => (
    <div className="flex items-center gap-1">
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        step={step}
        min={0}
        value={v}
        onChange={(e) => {
          const n = Number(e.target.value)
          if (Number.isFinite(n) && n >= 0) set(n)
        }}
        className={cn(FIELD, "w-full min-w-0 px-2 text-right font-medium tabular-nums")}
      />
      {unit && <span className="text-[0.7rem] text-muted-foreground">{unit}</span>}
    </div>
  )

  return (
    <section aria-label={tt("Filters")} className="mc-card flex min-w-0 flex-col gap-3 px-4 py-3">
      {/* always on view: search, side, more, auto, refresh */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="relative w-40 max-md:min-w-0 max-md:flex-1 max-md:basis-[calc(100%-4rem)]">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="f-q" className="sr-only">
            {tt("Search a stock")}
          </label>
          <Input
            id="f-q"
            value={filters.q}
            onChange={(e) => setF("q", e.target.value.toUpperCase())}
            placeholder={tt("Search a stock")}
            className={cn(FIELD, "pl-7")}
          />
        </div>
        <Segmented
          id="f-side"
          value={filters.sides === "split" ? "mixed" : filters.sides}
          onChange={(v) => setF("sides", v)}
          options={
            [
              ["mixed", tt("Buy & sell")],
              ["long", tt("Buy only")],
              ["short", tt("Sell only")],
            ] as const
          }
        />
        <button
          type="button"
          onClick={() => setTools(!tools)}
          aria-expanded={tools}
          aria-label={tt("Filters and sort")}
          className="relative order-first grid size-8 shrink-0 place-items-center rounded-full border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        >
          <SlidersHorizontal className="size-4" />
          {hidden > 0 && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-gain" />}
        </button>
        <div className={cn("contents", !tools && "max-md:hidden")}>
        {/* the 15-minute trend in one click; with Buy only / Sell only it narrows further (Buy only + Bull: long and bull) */}
        <Segmented
          id="f-trend"
          value={filters.ema_filter === "bull" || filters.ema_filter === "bear" || filters.ema_filter === "mixed" ? filters.ema_filter : "off"}
          onChange={(v) => setF("ema_filter", v)}
          options={
            [
              ["off", tt("Any trend")],
              ["bull", tt("▲ Bull")],
              ["bear", tt("▼ Bear")],
              ["mixed", tt("◆ Mixed")],
            ] as const
          }
        />
        <div className="flex items-center gap-1.5">
          <span className={LBL} title={tt("Entry, stop and target come from the high and low of the 15-minute candle that ends at this time")}>
            {tt("Plan from")}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <div>
                <Segmented
                  id="f-plan-from"
                  value={filters.plan_from}
                  onChange={(v) => setF("plan_from", v)}
                  options={PLAN_TIMES.map(
                    (x) =>
                      [
                        x.t,
                        x.recommended ? (
                          <span className="flex items-center gap-1">
                            {x.t}
                            <span className="flex items-center gap-0.5 rounded-full bg-foreground px-1.5 py-px text-[0.55rem] font-bold tracking-wide text-background uppercase">
                              <Flame aria-hidden className="size-2.5" />
                              {tt("Best")}
                            </span>
                          </span>
                        ) : (
                          x.t
                        ),
                      ] as const,
                  )}
                />
              </div>
            </TooltipTrigger>
            <TooltipContent className="max-w-80 px-3 py-2 text-xs leading-snug">
              <p className="font-semibold">{tt("The range is one 15-minute candle: 09:15–09:30 or 09:30–09:45. Pick one and keep it.")}</p>
              <table className="w-full tabular-nums">
                <thead className="opacity-70">
                  <tr>
                    <th className="text-left font-normal">{tt("Range")}</th>
                    <th className="text-right font-normal">{tt("R a trade")}</th>
                    <th className="text-right font-normal">{tt("Total, 7 yrs")}</th>
                  </tr>
                </thead>
                <tbody>
                  {PLAN_TIMES.map((x) => (
                    <tr key={x.t} className={x.recommended ? "font-semibold" : ""}>
                      <td>
                        {x.from}–{x.t}
                        {x.recommended && " ★"}
                      </td>
                      <td className="text-right">+{x.r.toFixed(3)}R</td>
                      <td className="text-right">{x.total}R</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="opacity-80">
                {tt("Backtest 2020–26, RVOL ≥ 5, ATR 2.5–6%, after slippage, before charges: both ranges were positive in all 7 years, and the difference between them is within the noise. 09:30 stays the recommended one: it is the most tested, and your paper books and real-order plan use it.")}
              </p>
            </TooltipContent>
          </Tooltip>
        </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-3">
          {day && <div className={cn("md:mr-auto", !tools && "max-md:hidden")}>{day}</div>}
          <button
            onClick={() => setMore(!more)}
            aria-expanded={more}
            className="font-heading flex items-center gap-1 text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2"
          >
            {more ? tt("Fewer settings") : tt("More settings")}
            {hidden > 0 && !more && (
              <span className="grid size-4.5 place-items-center rounded-full bg-mustard text-[0.6rem] font-bold text-[var(--on-mustard)] no-underline">
                {hidden}
              </span>
            )}
            <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", more && "rotate-180")} />
          </button>
          {CLOUD && scanAt && (
            <span className="text-[0.7rem] text-muted-foreground tabular-nums" title={tt("The droplet saves a new scan every 15 minutes while the market is open; live prices move every 20 seconds in between")}>
              {next ? tt("scan {0} · next ≈ {1}", { 0: scanAt, 1: next }) : tt("scan {0} · next: 09:16, next trading day", { 0: scanAt })}
            </span>
          )}
          <label
            className={cn("flex items-center gap-1.5 text-[0.7rem] text-muted-foreground", !tools && "max-md:hidden")}
            title={
              CLOUD
                ? tt("Reloads each new scan as the droplet saves it, every 15 minutes while the market is open")
                : tt("New candles every 15 minutes while the market is open; a reload shows the last scan without downloading")
            }
          >
            <Switch checked={auto} onCheckedChange={onAuto} /> {CLOUD ? tt("Auto reload") : tt("Auto every 15 min")}
          </label>
          <motion.button
            onClick={onRun}
            disabled={busy}
            whileTap={{ x: 2, y: 2, boxShadow: "0 0 0 0 var(--outline)" }}
            className="font-heading flex items-center gap-1.5 rounded-full border border-[var(--outline)] bg-foreground max-md:ml-auto px-3.5 py-1.5 text-xs font-bold tracking-wide whitespace-nowrap text-background shadow-sm disabled:opacity-70"
          >
            <RefreshCw aria-hidden className={cn("size-3.5", busy && "animate-spin")} />
            {busy ? (CLOUD ? tt("Reloading…") : tt("Scanning…")) : CLOUD ? tt("Reload") : tt("Refresh")}
          </motion.button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {more && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-3 border-t border-border pt-3">
              {/* the rules */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-heading text-xs font-semibold">{tt("The rules")}</span>
                {[
                  { id: "candidate", label: tt("Tested rules"), sub: tt("volume ≥ 5× usual · daily range 2.5–6% · best 3 a day"), set: CANDIDATE },
                  { id: "old", label: tt("Old loose rules"), sub: tt("volume ≥ 2× usual: no edge in the backtest"), set: OLD_DEFAULTS },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => onChange(p.set)}
                    aria-pressed={preset === p.id}
                    title={p.sub}
                    className={cn(
                      "font-heading rounded-full border border-[var(--outline)] px-3 py-1 text-xs font-semibold",
                      preset === p.id ? "bg-mustard text-[var(--on-mustard)] shadow-sm" : "bg-card hover:bg-accent",
                    )}
                  >
                    {p.label}
                  </button>
                ))}
                {preset === "custom" && (
                  <span className="font-heading rounded-full border-2 border-dashed border-[var(--outline)] px-3 py-1 text-xs font-semibold">
                    {tt("Custom")}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 sm:grid-cols-4 lg:grid-cols-8">
                <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                  <span className={LBL}>{tt("Stocks to scan")}</span>
                  <Select value={value.universe} onValueChange={(v) => onChange({ ...value, universe: v })}>
                    <SelectTrigger size="sm" className={cn(FIELD, "w-full")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(UNIVERSES).map(([k, v]) => (
                        <SelectItem key={k} value={k}>
                          {v}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {(
                  [
                    ["min_rvol", tt("Volume (× usual) at least"), 0.5, "×", tt("RVOL: today's volume so far vs the usual volume by this time of day")],
                    ["atr_min", tt("Daily range from"), 0.5, "%", tt("ATR: how much the stock usually moves in a day, as % of price")],
                    ["atr_max", tt("Daily range to"), 0.5, "%", tt("ATR: how much the stock usually moves in a day, as % of price")],
                    ["target_r", tt("Target × risk"), 0.5, "R", tt("the target, as a multiple of the risk (entry to stop): 2 = twice the risk")],
                    ["top", tt("Trades a day"), 1, undefined, tt("the loudest-volume stocks first; 0 = no limit")],
                    ["capital", tt("Capital"), 10000, "₹", tt("the paper account the share counts are sized for")],
                    ["risk_pct", tt("Risk a trade"), 0.25, "%", tt("a stop-out loses this share of the capital")],
                  ] as const
                ).map(([k, label, step, unit, tip]) => (
                  <div key={k} className="min-w-0 space-y-1" title={tip}>
                    <label htmlFor={k} className={LBL}>
                      {label}
                    </label>
                    {num(k, value[k], (n) => onChange({ ...value, [k]: n }), step, unit)}
                  </div>
                ))}
              </div>

              {/* the extra filters */}
              <div className="flex flex-wrap items-end gap-x-3 gap-y-2.5 border-t border-border/70 pt-3">
                <span className="font-heading self-center text-xs font-semibold">{tt("Extra filters")}</span>
                <div className="space-y-1">
                  <span className={LBL}>{tt("Trend (EMA 9/21 + RSI)")}</span>
                  <div className="flex gap-1">
                    <Select value={filters.ema_filter} onValueChange={(v) => setF("ema_filter", v as Filters["ema_filter"])}>
                      <SelectTrigger size="sm" className={cn(FIELD, "w-44")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">{tt("Any trend")}</SelectItem>
                        <SelectItem value="match">{tt("Trend agrees with the trade")}</SelectItem>
                        <SelectItem value="bull">{tt("Up-trend only")}</SelectItem>
                        <SelectItem value="bear">{tt("Down-trend only")}</SelectItem>
                        <SelectItem value="mixed">{tt("Mixed only")}</SelectItem>
                        <SelectItem value="nobuy_bear">{tt("No buy in a down-trend (tested)")}</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={filters.ema_tf}
                      onValueChange={(v) => setF("ema_tf", v as Filters["ema_tf"])}
                      disabled={filters.ema_filter === "off"}
                    >
                      <SelectTrigger size="sm" className={cn(FIELD, "w-[4.5rem]")} aria-label={tt("Trend candles")}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="5m">5m</SelectItem>
                        <SelectItem value="15m">15m</SelectItem>
                        <SelectItem value="1d">1d</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div
                  className="space-y-1"
                  title={tt("Colour of the first 15 minutes (close vs open). Backtest 2020–26, RVOL ≥ 5: trades where it matches the side make +0.097R vs +0.067R overall, positive 7 of 7 years, with 22% fewer trades; total profit in 2024–26 about the same. Red-range shorts +0.11 to +0.14R, green-range shorts about 0.")}
                >
                  <span className={LBL}>{tt("Range colour")}</span>
                  <Select value={filters.range_color} onValueChange={(v) => setF("range_color", v as Filters["range_color"])}>
                    <SelectTrigger size="sm" className={cn(FIELD, "w-52")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="off">{tt("Any colour")}</SelectItem>
                      <SelectItem value="match">{tt("Must match (sell red, buy green)")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="w-32 space-y-1" title={tt("how far today opened from yesterday's close, either way")}>
                  <label htmlFor="f-gap" className={LBL}>
                    {tt("Gap at least")}
                  </label>
                  {num("f-gap", filters.min_gap, (n) => setF("min_gap", n), 0.5, "%")}
                </div>
                <div className="w-32 space-y-1">
                  <label htmlFor="f-price" className={LBL}>
                    {tt("Price at least")}
                  </label>
                  {num("f-price", filters.min_price, (n) => setF("min_price", n), 50, "₹")}
                </div>
                <label
                  className="mb-1.5 flex items-center gap-1.5 text-xs"
                  title={tt("Every stock that broke its opening range today, at any volume and any daily range, earliest breakout first, with how loud it was as it broke. A view of the market, not the tested rules.")}
                >
                  <Switch checked={filters.breakouts} onCheckedChange={(on) => setF("breakouts", on)} /> {tt("All breakouts (any volume)")}
                </label>
                <label
                  className="mb-1.5 flex items-center gap-1.5 text-xs"
                  title={tt("the best N buys and the best N sells, instead of the best N overall")}
                >
                  <Switch checked={filters.sides === "split"} onCheckedChange={(on) => setF("sides", on ? "split" : "mixed")} /> {tt("Best buys and best sells separately")}
                </label>
              </div>
              <div className="space-y-1">
                <span className={LBL}>{tt("Show only trades that are…")} {filters.states.length ? "" : tt("(all)")}</span>
                <div className="flex flex-wrap gap-1">
                  {STATE_ORDER.map((s) => {
                    const st = STATE[s]
                    const on = filters.states.includes(s)
                    return (
                      <button
                        key={s}
                        aria-pressed={on}
                        onClick={() => setF("states", on ? filters.states.filter((x) => x !== s) : [...filters.states, s])}
                        className={cn(
                          "flex h-7 items-center gap-1 rounded-full border border-[var(--outline)] px-2 text-[0.68rem] font-medium whitespace-nowrap",
                          on ? "bg-mustard text-[var(--on-mustard)] shadow-sm" : "bg-card hover:bg-accent",
                        )}
                      >
                        <st.icon aria-hidden className="size-3" />
                        {st.label}
                        {counts[s] != null && <span className={cn("tabular-nums", on ? "opacity-80" : "text-muted-foreground")}>{counts[s]}</span>}
                      </button>
                    )
                  })}
                </div>
              </div>
              {hidden > 0 && (
                <button
                  onClick={() => {
                    onChange(CANDIDATE)
                    onFilters({ ...NO_FILTERS, q: filters.q, sides: filters.sides === "split" ? "mixed" : filters.sides })
                  }}
                  className="font-heading self-start text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2"
                >
                  {tt("Back to the tested rules, no extra filters")}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
