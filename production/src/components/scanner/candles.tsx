import { motion } from "motion/react"
import { useState } from "react"

import type { Plan } from "@/lib/scanner"
import { price } from "@/lib/format"
import { rsiWords } from "@/lib/rsi"

import { tt } from "@/lib/i18n"
const PAD = { l: 6, r: 92, t: 10, b: 20 }

/**
 * Today's 5-minute candles with the plan drawn on them: the opening range as a mustard band,
 * entry (ink, dashed), target (gain) and stop (loss) as labelled lines. Hover shows the candle.
 * Optional: the scanner's EMA 9 / 21 (from the candles) and an RSI pane underneath (values aligned with the candles).
 */
export function Candles({
  plan,
  orMinutes = 15,
  width: W = 560,
  height: H = 200,
  showEma = false,
  rsi,
}: {
  plan: Plan
  orMinutes?: number
  showEma?: boolean
  rsi?: { values: (number | null)[]; ma?: (number | null)[] }
  /** viewBox size: a wider, taller box for the big chart keeps the text small and the candles readable */
  width?: number
  height?: number
}) {
  const c = plan.candles ?? []
  const [hover, setHover] = useState<number | null>(null)
  if (c.length === 0) return <div className="grid h-40 place-items-center text-xs text-muted-foreground">{tt("No candles yet today.")}</div>

  const emaVals = showEma ? c.flatMap((k) => [k.e9, k.e21]).filter((v): v is number => v != null) : []
  const levels = [plan.entry, plan.stop, plan.target, plan.or_low, plan.or_high, ...emaVals]
  const lo = Math.min(...c.map((k) => k.l), ...levels)
  const hi = Math.max(...c.map((k) => k.h), ...levels)
  const span = hi - lo || 1
  const priceH = rsi ? H * 0.68 : H
  const priceBottom = rsi ? priceH - 4 : H - PAD.b
  const y = (v: number) => PAD.t + (1 - (v - lo) / span) * (priceBottom - PAD.t)
  const rsiTop = priceH + 8
  const yr = (v: number) => rsiTop + (1 - v / 100) * (H - PAD.b - rsiTop)
  const step = (W - PAD.l - PAD.r) / Math.max(c.length, 1)
  const x = (i: number) => PAD.l + i * step + step / 2
  const body = Math.max(1.5, Math.min(8, step * 0.62))
  const orBars = c.filter((k) => k.t < orEnd(c[0].t, orMinutes)).length

  const lines = [
    { v: plan.target, label: "target", stroke: "var(--gain)", dash: undefined },
    { v: plan.entry, label: "entry", stroke: "var(--foreground)", dash: "4 4" },
    { v: plan.stop, label: "stop", stroke: "var(--loss)", dash: undefined },
  ]
  const k = hover != null ? c[hover] : null
  const path = (vs: (number | null | undefined)[], f: (v: number) => number) =>
    vs.reduce<string>((acc, v, i) => (v == null ? acc : acc + `${acc && vs[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${f(v).toFixed(1)}`), "")

  return (
    <div className="relative">
      {showEma && (
        <ul className="mb-1 flex flex-wrap gap-x-3 text-[0.65rem] text-muted-foreground">
          <li className="flex items-center gap-1">
            <svg width="16" height="6" aria-hidden>
              <line x1="0" x2="16" y1="3" y2="3" stroke="var(--line-red)" strokeWidth="2" />
            </svg>
            {tt("EMA 9")}
          </li>
          <li className="flex items-center gap-1">
            <svg width="16" height="6" aria-hidden>
              <line x1="0" x2="16" y1="3" y2="3" stroke="var(--line-blue)" strokeWidth="2" strokeDasharray="5 3" />
            </svg>
            {tt("EMA 21 (both on 15-minute candles, as the scanner checks them)")}
          </li>
        </ul>
      )}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none select-none"
        role="img"
        aria-label={tt("{0} 5-minute candles today with entry {1}, stop {2}, target {3}", { 0: plan.symbol, 1: plan.entry, 2: plan.stop, 3: plan.target })}
        onPointerMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
          const px = ((e.clientX - r.left) / r.width) * W
          const i = Math.floor((px - PAD.l) / step)
          setHover(i >= 0 && i < c.length ? i : null)
        }}
        onPointerLeave={() => setHover(null)}
      >
        {/* opening range: shaded band across the day, solid over the range minutes */}
        <rect x={PAD.l} width={W - PAD.l - PAD.r} y={y(plan.or_high)} height={Math.max(1, y(plan.or_low) - y(plan.or_high))} fill="var(--mustard)" opacity={0.13} />
        <rect x={PAD.l} width={orBars * step} y={y(plan.or_high)} height={Math.max(1, y(plan.or_low) - y(plan.or_high))} fill="var(--mustard)" opacity={0.3} rx={3} />

        {lines.map((l) => (
          <g key={l.label}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(l.v)} y2={y(l.v)} stroke={l.stroke} strokeWidth={1.5} strokeDasharray={l.dash} />
            <text x={W - PAD.r + 6} y={y(l.v)} dy="0.35em" fontSize={10} fill="var(--foreground)" className="tabular-nums">
              {l.label} {fmt(l.v)}
            </text>
          </g>
        ))}

        {c.map((k, i) => {
          const up = k.c >= k.o
          const col = up ? "var(--gain)" : "var(--loss)"
          return (
            <motion.g
              key={k.t}
              initial={{ opacity: 0, scaleY: 0.2 }}
              animate={{ opacity: hover == null || hover === i ? 1 : 0.45, scaleY: 1 }}
              transition={{ type: "spring", stiffness: 200, damping: 20, delay: Math.min(i * 0.01, 0.6) }}
              style={{ originY: `${y((k.o + k.c) / 2)}px` }}
            >
              <line x1={x(i)} x2={x(i)} y1={y(k.h)} y2={y(k.l)} stroke={col} strokeWidth={1} />
              <rect x={x(i) - body / 2} width={body} y={y(Math.max(k.o, k.c))} height={Math.max(1, Math.abs(y(k.o) - y(k.c)))} fill={col} rx={1} />
            </motion.g>
          )
        })}

        {showEma && (
          <g>
            <path d={path(c.map((k) => k.e9), y)} fill="none" stroke="var(--line-red)" strokeWidth={1.6} />
            <path d={path(c.map((k) => k.e21), y)} fill="none" stroke="var(--line-blue)" strokeWidth={1.6} strokeDasharray="5 3" />
          </g>
        )}

        {rsi && (
          <g>
            <rect x={PAD.l} y={rsiTop} width={W - PAD.l - PAD.r} height={H - PAD.b - rsiTop} fill="var(--muted)" opacity={0.5} rx={3} />
            {[30, 50, 70].map((g) => (
              <g key={g}>
                <line x1={PAD.l} x2={W - PAD.r} y1={yr(g)} y2={yr(g)} stroke="var(--muted-foreground)" strokeWidth={0.75} strokeDasharray="2 3" />
                <text x={W - PAD.r + 6} y={yr(g)} dy="0.35em" fontSize={9.5} fill="var(--muted-foreground)">
                  {g}
                </text>
              </g>
            ))}
            {rsi.ma && <path d={path(rsi.ma, yr)} fill="none" stroke="var(--line-red)" strokeWidth={1.25} strokeDasharray="3 2" />}
            <path d={path(rsi.values, yr)} fill="none" stroke="var(--line-blue)" strokeWidth={1.6} />
            <text x={PAD.l + 5} y={rsiTop + 11} fontSize={9.5} fill="var(--muted-foreground)">
              {tt("RSI 14 (5-minute, blue)")}{rsi.ma ? tt(" · its average (red, dashed)") : ""}
            </text>
          </g>
        )}

        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="var(--muted-foreground)" strokeDasharray="2 3" />}

        {[0, Math.floor(c.length / 2), c.length - 1].map((i, j) => (
          <text key={i} x={j === 0 ? PAD.l : x(i)} y={H - 4} fontSize={10} textAnchor={j === 0 ? "start" : j === 2 ? "end" : "middle"} fill="var(--muted-foreground)">
            {c[i].t}
          </text>
        ))}
      </svg>
      {k && hover != null && (
        <div
          className="mc-card-sm pointer-events-none absolute top-1 z-10 w-60 px-3 py-2 text-[0.7rem] leading-snug"
          style={x(hover) / W > 0.5 ? { right: `calc(${100 - (x(hover) / W) * 100}% + 12px)` } : { left: `calc(${(x(hover) / W) * 100}% + 12px)` }}
        >
          <p className="font-heading text-xs font-bold">{k.t} {tt("(5-minute candle)")}</p>
          <p>
            {k.c >= k.o ? tt("Up") : tt("Down")}{tt(": opened")} {fmt(k.o)}{tt(", closed")} {fmt(k.c)}{tt("; low")} {fmt(k.l)}{tt(", high")} {fmt(k.h)}.
          </p>
          <p className="mt-1">
            {k.t < orEnd(c[0].t, orMinutes)
              ? tt("Inside the opening range (first {0} minutes, mustard block): its high and low set the breakout levels.", { 0: orMinutes })
              : plan.side !== "SHORT"
                ? k.h >= plan.entry
                  ? tt("The high {0} reached the buy level {1}.", { 0: fmt(k.h), 1: fmt(plan.entry) })
                  : tt("Still {0}% below the buy level {1}.", { 0: (((plan.entry - k.c) / k.c) * 100).toFixed(2), 1: fmt(plan.entry) })
                : k.l <= plan.entry
                  ? tt("The low {0} reached the sell level {1}.", { 0: fmt(k.l), 1: fmt(plan.entry) })
                  : tt("Still {0}% above the sell level {1}.", { 0: (((k.c - plan.entry) / k.c) * 100).toFixed(2), 1: fmt(plan.entry) })}
          </p>
          <p className="text-muted-foreground">
            {tt("Target")} {fmt(plan.target)} ({(((plan.target - k.c) / k.c) * 100).toFixed(2)}{tt("% away) · stop")} {fmt(plan.stop)} ({(((plan.stop - k.c) / k.c) * 100).toFixed(2)}{tt("% away)")}
          </p>
          {showEma && k.e9 != null && k.e21 != null && (
            <p className="mt-1 border-t border-border pt-1">
              {tt("EMA 9")} {fmt(k.e9)} {tt("is")} <b>{k.e9 > k.e21 ? "above" : "below"}</b> {tt("EMA 21")} {fmt(k.e21)}{tt(": short-term trend")} {k.e9 > k.e21 ? "up" : "down"}{tt("; price is")}{" "}
              {k.c >= k.e9 ? "above" : "below"} {tt("EMA 9.")}
            </p>
          )}
          {rsi && rsi.values[hover] != null && (
            <p className={showEma && k.e9 != null ? "" : "mt-1 border-t border-border pt-1"}>
              <b>{tt("RSI")} {rsi.values[hover]!.toFixed(1)}</b>: {rsiWords(rsi.values[hover]!)}
              {rsi.ma?.[hover] != null && tt("; {0} its average {1}", { 0: rsi.values[hover]! >= rsi.ma[hover]! ? "above" : "below", 1: rsi.ma[hover]!.toFixed(1) })}.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

const fmt = (v: number) => price(v).replace("₹", "")

/** "09:15" + 15 minutes → "09:30" */
function orEnd(start: string, minutes: number) {
  const [h, m] = start.split(":").map(Number)
  const t = h * 60 + m + minutes
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`
}
