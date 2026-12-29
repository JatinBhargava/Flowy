import { GripHorizontal } from "lucide-react"
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react"

import { pct } from "@/lib/format"
import { tt } from "@/lib/i18n"
import { pts } from "@/lib/index-signal"
import { clampSl, clampTarget, STEP, step } from "@/lib/option-plan"
import { cn } from "@/lib/utils"

/*
 * The option's price from zero up, with the entry fixed and the SL and the target as lines to drag. A scale, not a
 * chart: the premium's past prices are not kept. Drag, or focus a line and use the arrow keys.
 */
const H = 420
const PAD = 48 // room for a label above the top line and under the bottom one

/** A round top a little over what is shown, so the scale is easy to read. */
function roundTop(v: number) {
  const unit = 10 ** Math.floor(Math.log10(v))
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * unit >= v - 1e-9) ?? 10) * unit
}

type Which = "sl" | "target"

export function PriceLadder({ entry, sl, target, now, onSl, onTarget, slNote, targetNote }: {
  entry: number
  sl: number
  target: number
  /** the live premium, once the entry is fixed: a dashed line */
  now?: number
  onSl: (v: number) => void
  onTarget: (v: number) => void
  /** what the line means in ₹, under its price */
  slNote: string
  targetNote: string
}) {
  const box = useRef<HTMLDivElement>(null)
  // the scale stands still under the finger: it only grows once the line is let go
  const [drag, setDrag] = useState<{ which: Which; top: number; off: number } | null>(null)
  const top = drag?.top ?? roundTop(Math.max(entry * 2, target * 1.15, now ?? 0))
  const y = (v: number) => PAD + (1 - v / top) * (H - 2 * PAD)
  const priceAt = (clientY: number, off: number) => {
    const at = clientY - box.current!.getBoundingClientRect().top - off
    return Math.min(top, (1 - (at - PAD) / (H - 2 * PAD)) * top)
  }
  const set = (which: Which, v: number) => (which === "sl" ? onSl(clampSl(v, entry)) : onTarget(clampTarget(v, entry)))

  const down = (which: Which) => (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    // the line keeps its distance from the finger, so it never jumps on the first touch
    setDrag({ which, top, off: e.clientY - box.current!.getBoundingClientRect().top - y(which === "sl" ? sl : target) })
  }
  const move = (e: PointerEvent<HTMLDivElement>) => drag && set(drag.which, priceAt(e.clientY, drag.off))
  const end = () => setDrag(null)
  const key = (which: Which) => (e: KeyboardEvent) => {
    const now = which === "sl" ? sl : target
    const one = Math.max(STEP, step(entry * 0.01))
    const by: Record<string, number> = { ArrowUp: one, ArrowRight: one, ArrowDown: -one, ArrowLeft: -one, PageUp: 10 * one, PageDown: -10 * one }
    if (!(e.key in by)) return
    e.preventDefault()
    set(which, now + by[e.key])
  }

  const line = (which: Which) => {
    const v = which === "sl" ? sl : target
    const up = which === "target"
    const name = up ? tt("Target") : tt("SL")
    const change = pct(100 * (v / entry - 1), 0)
    const note = up ? targetNote : slNote
    return (
      <div
        key={which}
        role="slider"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={name}
        aria-valuemin={up ? step(entry + STEP) : STEP}
        aria-valuemax={up ? Math.max(top, target) : step(entry - STEP)}
        aria-valuenow={v}
        aria-valuetext={`₹${pts(v)}, ${change}${note ? `, ${note}` : ""}`}
        onPointerDown={down(which)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onKeyDown={key(which)}
        style={{ top: y(v) - (up ? 44 : 4) }}
        className={cn(
          "group absolute right-0 left-12 h-12 touch-none outline-none select-none",
          drag?.which === which ? "z-20 cursor-grabbing" : "z-10 cursor-grab",
          up ? "text-gain" : "text-loss",
        )}
      >
        <span aria-hidden className={cn("absolute inset-x-0 h-0.5 rounded-full bg-current group-hover:h-[3px]", up ? "bottom-[3px]" : "top-[3px]")} />
        <span
          className={cn(
            "absolute right-2 flex h-9 items-center gap-2 rounded-lg border border-current bg-card pr-3 pl-2 whitespace-nowrap tabular-nums shadow-[0_1px_2px_rgba(16,24,40,0.08)] group-focus-visible:ring-2 group-focus-visible:ring-ring",
            up ? "bottom-2" : "top-2",
            drag?.which === which && "shadow-[0_6px_16px_-6px_rgba(16,24,40,0.35)]",
          )}
        >
          <GripHorizontal aria-hidden className="size-4 shrink-0" />
          <span className="text-xs leading-tight">
            <span className="font-semibold">{name} {pts(v)}</span>
            <span className="block text-[0.7rem] text-muted-foreground">{change}{note && ` · ${note}`}</span>
          </span>
        </span>
      </div>
    )
  }

  return (
    <div ref={box} className="relative" style={{ height: H }}>
      {[0, 0.25, 0.5, 0.75, 1].map((k) => (
        <div key={k} aria-hidden className="absolute inset-x-0 flex -translate-y-1/2 items-center gap-2 text-[0.7rem] text-muted-foreground tabular-nums" style={{ top: y(k * top) }}>
          <span className="w-10 shrink-0 text-right">{Number((k * top).toFixed(2)).toLocaleString("en-IN")}</span>
          <span className="h-px flex-1 bg-border" />
        </div>
      ))}
      <div aria-hidden className="absolute right-0 left-12 bg-gain/10" style={{ top: y(target), height: y(entry) - y(target) }} />
      <div aria-hidden className="absolute right-0 left-12 bg-loss/10" style={{ top: y(entry), height: y(sl) - y(entry) }} />
      <div aria-hidden className="absolute right-0 left-12 h-px bg-foreground" style={{ top: y(entry) }} />
      {/* over the lines, so a close SL never strikes it out; the lines under it can still be taken */}
      <div className="pointer-events-none absolute left-12 z-30 -translate-y-1/2" style={{ top: y(entry) }}>
        <span className="ml-2 inline-block rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background tabular-nums">{tt("Entry")} {pts(entry)}</span>
      </div>
      {now != null && <div aria-hidden className="absolute right-0 left-12 border-t-2 border-dashed border-[var(--line-blue)]" style={{ top: y(Math.min(now, top)) - 1 }} />}
      {line("target")}
      {line("sl")}
    </div>
  )
}
