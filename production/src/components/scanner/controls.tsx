import { RefreshCw, Search, SlidersHorizontal } from "lucide-react"
import { useState, type ReactNode } from "react"

import { Segmented } from "@/components/mc"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { CLOUD } from "@/lib/cloud"
import type { Show } from "@/lib/orb-second"
import { PLAN_TIMES, activeFilters, nextScanAt, type Filters } from "@/lib/scanner"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"

const FIELD = "h-8 rounded-lg border border-[var(--outline)] bg-card text-xs shadow-none"

/** A filter with its name above it. */
function Named({ name, tip, children }: { name: string; tip?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={name} title={tip} className="min-w-0 space-y-1">
      <span className="block text-xs leading-tight font-medium text-muted-foreground">{name}</span>
      {children}
    </div>
  )
}

/**
 * The ORB page's six filters in one card, nothing behind "More settings" (user, 24 Dec 2026: "remove the unnecessery ones
 * and make some sensible filters but limited"). A phone keeps all but the search and the side behind a button.
 */
export function Controls({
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
  filters: Filters
  onFilters: (f: Filters) => void
  /** how many stocks each choice of "Show" has */
  counts: Record<Show, number>
  onRun: () => void
  busy: boolean
  auto: boolean
  onAuto: (v: boolean) => void
  /** the day picker: today or a past scan */
  day?: ReactNode
  scanAt?: string // the shown scan's time (info.as_of): the website says when the droplet saves the next one
}) {
  const next = nextScanAt(scanAt)
  const [tools, setTools] = useState(false)
  const setF = <K extends keyof Filters>(k: K, v: Filters[K]) => onFilters({ ...filters, [k]: v })
  const hidden = activeFilters({ ...filters, q: "", sides: "mixed" }) > 0
  const fold = !tools && "max-md:hidden"

  return (
    <section aria-label={tt("Filters")} className="mc-card flex min-w-0 flex-col gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button
          type="button"
          onClick={() => setTools(!tools)}
          aria-expanded={tools}
          aria-label={tt("Filters")}
          className="relative grid size-8 shrink-0 place-items-center rounded-full border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        >
          <SlidersHorizontal className="size-4" />
          {hidden && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-gain" />}
        </button>
        <div className="relative w-44 max-md:min-w-0 max-md:flex-1 max-md:basis-[calc(100%-4rem)]">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="f-q" className="sr-only">
            {tt("Search a stock")}
          </label>
          <Input id="f-q" value={filters.q} onChange={(e) => setF("q", e.target.value.toUpperCase())} placeholder={tt("Search a stock")} className={cn(FIELD, "pl-7 max-sm:text-base")} />
        </div>
        <Segmented
          id="f-side"
          value={filters.sides}
          onChange={(v) => setF("sides", v)}
          options={[["mixed", tt("Buy & sell")], ["long", tt("Buy only")], ["short", tt("Sell only")]] as const}
        />
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {day && <div className={cn(fold)}>{day}</div>}
          {CLOUD && scanAt && (
            <span className="text-[0.7rem] text-muted-foreground tabular-nums" title={tt("The droplet saves a new scan every 15 minutes while the market is open; live prices move every 20 seconds in between")}>
              {next ? tt("scan {0} · next ≈ {1}", { 0: scanAt, 1: next }) : tt("scan {0} · next: 09:16, next trading day", { 0: scanAt })}
            </span>
          )}
          <label
            className={cn("flex items-center gap-1.5 text-[0.7rem] text-muted-foreground", fold)}
            title={CLOUD ? tt("Reloads each new scan as the droplet saves it, every 15 minutes while the market is open") : tt("New candles every 15 minutes while the market is open; a reload shows the last scan without downloading")}
          >
            <Switch checked={auto} onCheckedChange={onAuto} /> {CLOUD ? tt("Auto reload") : tt("Auto every 15 min")}
          </label>
          <button
            onClick={onRun}
            disabled={busy}
            className="font-heading flex items-center gap-1.5 rounded-full border border-[var(--outline)] bg-foreground px-3.5 py-1.5 text-xs font-bold tracking-wide whitespace-nowrap text-background shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
          >
            <RefreshCw aria-hidden className={cn("size-3.5", busy && "animate-spin")} />
            {busy ? (CLOUD ? tt("Reloading…") : tt("Scanning…")) : CLOUD ? tt("Reload") : tt("Refresh")}
          </button>
        </div>
      </div>

      <div className={cn("flex flex-wrap items-end gap-x-5 gap-y-3 border-t border-border pt-3", fold)}>
        <Named name={tt("Range ends")} tip={tt("The range is one 15-minute candle: 09:15–09:30 or 09:30–09:45. Pick one and keep it.")}>
          <Segmented id="f-plan-from" value={filters.plan_from} onChange={(v) => setF("plan_from", v)} options={PLAN_TIMES.map((x) => [x.t, x.t] as const)} />
        </Named>
        <Named name={tt("Volume at least")} tip={tt("RVOL: today's volume so far vs the usual volume by this time of day")}>
          <Segmented
            id="f-volume"
            value={String(filters.volume)}
            onChange={(v) => setF("volume", Number(v) as Filters["volume"])}
            options={[["2", "2×"], ["3", "3×"], ["5", "5×"], ["0", tt("Any")]] as const}
          />
        </Named>
        <Named name={tt("Show")} tip={tt("Can enter: waiting for the break, or out of its range now by at most 1%, either side, even after an earlier stop (then with the new break's levels). Past 1%: further out. No new entries from 15:00")}>
          <Segmented
            id="f-show"
            value={filters.show}
            onChange={(v) => setF("show", v)}
            options={([["all", tt("All")], ["enter", tt("Can enter")], ["past", tt("Past 1%")], ["trade", tt("In trade")], ["done", tt("Finished")]] as const).map(([k, l]) => [k, `${l} ${counts[k]}`] as const)}
          />
        </Named>
        <Named name={tt("Stop within")} tip={tt("How far the first stop is from the entry: a nearer stop loses less when it is hit")}>
          <Segmented id="f-stop" value={String(filters.max_stop)} onChange={(v) => setF("max_stop", Number(v))} options={[["0", tt("Any")], ["1", "1%"], ["2", "2%"], ["3", "3%"]] as const} />
        </Named>
        <label className="flex h-8 items-center gap-1.5 text-xs font-medium" title={tt("Buys only in an up-trend, sells only in a down-trend (15-minute EMA 9/21 and RSI)")}>
          <Switch checked={filters.trend} onCheckedChange={(on) => setF("trend", on)} /> {tt("With the trend")}
        </label>
      </div>
    </section>
  )
}
