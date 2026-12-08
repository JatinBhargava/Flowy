import { motion } from "motion/react"
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { rsiWords } from "@/lib/rsi"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"
/* Small Mid-Century building blocks shared by the pages. */

export const FIELD_LABEL = "text-xs leading-none font-medium whitespace-nowrap text-muted-foreground"
export const FIELD = "h-8 rounded-lg border border-[var(--outline)] bg-card text-xs shadow-none"

/** A stock symbol that opens its analysis page. */
export function StockLink({ sym, className }: { sym: string; className?: string }) {
  return (
    <Link
      to={`/analysis?sym=${encodeURIComponent(sym)}`}
      onClick={(e) => e.stopPropagation()}
      className={cn("font-heading font-semibold tracking-wide decoration-mustard decoration-2 underline-offset-2 hover:underline", className)}
      title={tt("Analyse {0}", { 0: sym })}
    >
      {sym}
    </Link>
  )
}

/**
 * Pill radio group with a sliding mustard marker. The marker is measured inside the group (not a shared layout id),
 * so it stays put when the page around it moves as data arrives.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  id?: string
  value: T
  /** [value, label, optional hover card shown under the option] */
  options: readonly (readonly [T, ReactNode, ReactNode?])[]
  onChange: (v: T) => void
  label?: string
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const [box, setBox] = useState<{ x: number; w: number } | null>(null)
  const idx = options.findIndex(([k]) => k === value)
  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[idx]
      if (el) setBox((b) => (b && b.x === el.offsetLeft && b.w === el.offsetWidth ? b : { x: el.offsetLeft, w: el.offsetWidth }))
    }
    measure()
    // re-measure when a button changes size: the web font arriving late, a label changing, the window resizing
    const ro = new ResizeObserver(measure)
    refs.current.forEach((el) => el && ro.observe(el))
    document.fonts?.ready.then(measure)
    return () => ro.disconnect()
  }, [idx, options.length])

  return (
    <div className="max-w-full min-w-0 space-y-1.5">
      {label && <span className={FIELD_LABEL}>{label}</span>}
      <div
        role="radiogroup"
        aria-label={label}
        className="relative flex h-8 w-fit max-w-full shrink-0 rounded-full bg-[#eceff3] p-0.5 max-sm:overflow-x-auto max-sm:overscroll-x-contain max-sm:[scrollbar-width:none] ring-1 ring-black/[0.04] ring-inset dark:bg-white/[0.06] dark:ring-white/[0.06]"
      >
        {box && (
          <motion.span
            aria-hidden
            className="absolute top-0.5 bottom-0.5 left-0 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08),0_3px_10px_-4px_rgba(0,0,0,0.14)] ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:ring-white/10"
            initial={false}
            animate={{ x: box.x, width: box.w }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
          />
        )}
        {options.map(([k, text, hint], i) => (
          <button
            key={k}
            ref={(el) => {
              refs.current[i] = el
            }}
            role="radio"
            aria-checked={value === k}
            onClick={() => onChange(k)}
            className={cn(
              "group relative rounded-full px-3 text-xs font-medium whitespace-nowrap",
              value === k ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {text}
            {hint && (
              <span
                role="tooltip"
                className={cn(
                  "pointer-events-none invisible absolute top-full z-30 mt-2 w-max rounded-lg border border-border bg-card p-2.5 text-left font-normal text-foreground opacity-0 shadow-[0_8px_24px_-8px_rgba(0,0,0,0.2)] transition-opacity duration-100 group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100",
                  i === 0 ? "left-0" : i === options.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2",
                )}
              >
                {hint}
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}

/** A compact stat: big number left, label and note right. */
export function Tile({ value, label, note }: { value: ReactNode; label: string; note?: ReactNode }) {
  return (
    <div className="mc-card flex min-w-0 flex-col items-start gap-1.5 px-3.5 py-2.5 sm:flex-row sm:items-center sm:gap-3">
      <p className="font-heading min-w-10 text-[1.7rem] leading-none font-bold tabular-nums sm:text-3xl">{value}</p>
      <div className="w-full min-w-0 sm:w-auto">
        <p className="eyebrow">{label}</p>
        {note && <p className="truncate text-xs text-muted-foreground">{note}</p>}
      </div>
    </div>
  )
}

/** A thin bar 0–100 for an RSI value, with optional shaded zone and threshold tick. Hover explains it. */
export function RsiBar({ v, zone, tick, label = "RSI" }: { v: number | null; zone?: [number, number]; tick?: number; label?: string }) {
  const bar = (
    <span tabIndex={0} className="inline-flex items-center gap-1.5 tabular-nums outline-none">
      <span className="relative h-2 w-14 rounded-full bg-muted">
        {zone && <span className="absolute inset-y-0 rounded-sm bg-mustard/35" style={{ left: `${zone[0]}%`, width: `${zone[1] - zone[0]}%` }} />}
        {v != null && (
          <span
            className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[var(--outline)] bg-card"
            style={{ left: `${Math.max(0, Math.min(100, v))}%` }}
          />
        )}
        {tick != null && <span className="absolute -inset-y-0.5 w-0.5 rounded-full bg-foreground/70" style={{ left: `${tick}%` }} />}
      </span>
      <span className="w-7 text-right">{v != null ? v.toFixed(0) : "—"}</span>
    </span>
  )
  if (v == null) return bar
  return (
    <Tooltip>
      <TooltipTrigger asChild>{bar}</TooltipTrigger>
      <TooltipContent className="max-w-64 text-xs leading-snug">
        <p>
          <b>
            {label} {v.toFixed(1)}
          </b>{" "}
          {tt("on a 0–100 scale:")} {rsiWords(v)}.
        </p>
        {zone && (
          <p>
            {v < zone[0]
              ? tt("Below the {0}–{1} zone (shaded) by {2}.", { 0: zone[0], 1: zone[1], 2: (zone[0] - v).toFixed(1) })
              : v > zone[1]
                ? tt("Above the {0}–{1} zone (shaded) by {2}.", { 0: zone[0], 1: zone[1], 2: (v - zone[1]).toFixed(1) })
                : tt("Inside the {0}–{1} zone (shaded).", { 0: zone[0], 1: zone[1] })}
          </p>
        )}
        {tick != null && (
          <p>
            {v >= tick ? tt("Above") : tt("Below")} {tt("the")} {tick} {tt("line (the tick) by")} {Math.abs(v - tick).toFixed(1)}.
          </p>
        )}
        <p className="opacity-75">{tt("The dot is today's value; RSI 14 measures how strongly price has been rising vs falling over 14 bars.")}</p>
      </TooltipContent>
    </Tooltip>
  )
}

/** Page numbers under a long list: ‹ 1 2 3 … 9 › and "11–20 of 87". Renders nothing for a single page. */
export function Pager({
  page,
  size,
  total,
  onPage,
  what = "rows",
}: {
  page: number
  size: number
  total: number
  onPage: (p: number) => void
  what?: string
}) {
  const pages = Math.ceil(total / size)
  if (pages <= 1) return null
  // first, last, and the pages around the current one; gaps become "…"
  const keep = [...new Set([0, pages - 1, page - 1, page, page + 1])].filter((p) => p >= 0 && p < pages).sort((a, b) => a - b)
  const btn = "font-heading grid h-7 min-w-7 place-items-center rounded-full border border-[var(--outline)] px-2 text-xs font-semibold tabular-nums"
  return (
    <nav aria-label={tt("{0} pages", { 0: what })} className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground tabular-nums">
        {page * size + 1}–{Math.min(total, (page + 1) * size)} {tt("of")} {total} {what}
      </p>
      <div className="flex items-center gap-1">
        <button
          onClick={() => onPage(page - 1)}
          disabled={page === 0}
          aria-label={tt("Previous page")}
          className={cn(btn, "bg-card hover:bg-accent disabled:opacity-40")}
        >
          ‹
        </button>
        {keep.map((p, i) => (
          <span key={p} className="flex items-center gap-1">
            {i > 0 && p - keep[i - 1] > 1 && <span className="px-0.5 text-xs text-muted-foreground">…</span>}
            <button
              onClick={() => onPage(p)}
              aria-current={p === page ? "page" : undefined}
              className={cn(btn, p === page ? "bg-mustard text-[var(--on-mustard)] shadow-sm" : "bg-card hover:bg-accent")}
            >
              {p + 1}
            </button>
          </span>
        ))}
        <button
          onClick={() => onPage(page + 1)}
          disabled={page >= pages - 1}
          aria-label={tt("Next page")}
          className={cn(btn, "bg-card hover:bg-accent disabled:opacity-40")}
        >
          ›
        </button>
      </div>
    </nav>
  )
}
