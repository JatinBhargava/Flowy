import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react"

import type { Block, LevelRow } from "@/lib/day-levels"
import { tt } from "@/lib/i18n"
import { dm } from "@/lib/index-signal"
import { cn } from "@/lib/utils"

/*
 * 15-minute candles with the demand and supply zones on them (user, 1 Jan 2027: "can you create chart with demand and supply zones?").
 * Each zone starts at the candle that made it and runs to the right edge, or to the candle that broke it.
 */
const whole = (x: number) => Math.round(x).toLocaleString("en-IN")
const H = 340
const TOP = 10
const RIGHT = 92
const DAYS = [5, 15] as const
const day = (t: string) => t.slice(0, 10)

function Switch<T extends string | number>({ label, all, now, set, show }: { label: string; all: readonly T[]; now: T; set: (x: T) => void; show: (x: T) => string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-full border p-0.5">
      {all.map((x) => (
        <button key={x} type="button" aria-pressed={x === now} onClick={() => set(x)} className={cn("min-h-9 rounded-full px-3 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring", x === now ? "bg-foreground font-medium text-background" : "text-muted-foreground hover:text-foreground")}>{show(x)}</button>
      ))}
    </div>
  )
}

function Chart({ r, days }: { r: LevelRow; days: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  const [pick, setPick] = useState<number | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const first = [...new Set(r.candles!.map((c) => day(c[0])))].slice(-days)[0]
  const cs = r.candles!.filter((c) => day(c[0]) >= first)
  const i = pick == null ? cs.length - 1 : Math.min(pick, cs.length - 1)
  const b = cs[i]
  const last = cs[cs.length - 1]
  const step = Math.max(0.5, (w - RIGHT) / cs.length)
  const x = (k: number) => (k + 0.5) * step
  const px = last[4]
  // the candles and the nearest zone on each side always fit; a zone further away only if it lies in the same range
  const zones = r.blocks ?? []
  const away = (z: Block) => Math.max(z.low - px, px - z.high, 0)
  const nearest = (["supply", "demand"] as const).map((k) => zones.filter((z) => z.kind === k && !z.broke).sort((a, c) => away(a) - away(c))[0]).filter(Boolean)
  const lo0 = Math.min(...cs.map((c) => c[3]), ...nearest.map((z) => z.low))
  const hi0 = Math.max(...cs.map((c) => c[2]), ...nearest.map((z) => z.high))
  const [lo, hi] = [lo0 - 0.03 * (hi0 - lo0), hi0 + 0.03 * (hi0 - lo0)]
  const y = (v: number) => TOP + ((hi - v) / (hi - lo)) * H
  const seen = zones.filter((z) => z.high > lo && z.low < hi)
  const start = (z: Block) => Math.max(0, cs.findIndex((c) => c[0] >= (z.from ?? z.formed)))
  const end = (z: Block) => {
    const k = z.broke ? cs.findLastIndex((c) => c[0] <= `${day(last[0])} ${z.broke}`) : -1
    return k < 0 ? w - RIGHT : (k + 1) * step
  }
  // the names at the right edge: each at its zone, moved apart where they would touch
  const tags = [...seen.filter((z) => !z.broke).map((z) => ({ at: y((z.low + z.high) / 2), text: `${whole(z.low)}–${whole(z.high)}`, now: false })), { at: y(px), text: whole(px), now: true }].sort((a, c) => a.at - c.at)
  for (let k = 1; k < tags.length; k++) tags[k].at = Math.max(tags[k].at, tags[k - 1].at + 17)
  const starts = cs.flatMap((c, k) => (!k || day(c[0]) !== day(cs[k - 1][0]) ? [k] : []))
  const every = Math.max(1, Math.ceil(52 / (((w - RIGHT) / starts.length) || 1)))
  const body = Math.max(1, Math.min(9, step - 1))
  const move = (e: PointerEvent<SVGSVGElement>) => setPick(Math.max(0, Math.min(cs.length - 1, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / step))))
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
    if (!d) return
    e.preventDefault()
    setPick(Math.max(0, Math.min(cs.length - 1, i + d)))
  }
  const hidden = zones.length - seen.length
  return (
    <div className="px-4 pb-4 sm:px-5">
      <p className="flex flex-wrap gap-x-4 gap-y-0.5 pb-3 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{dm(day(b[0]))}, {b[0].slice(11)}</span>
        {[tt("Open"), tt("High"), tt("Low"), tt("Close")].map((n, k) => <span key={n}>{n} <b className="font-medium text-foreground">{whole(b[(k + 1) as 1 | 2 | 3 | 4])}</b></span>)}
      </p>
      <div ref={box} style={{ minHeight: H + TOP + 24 }}>
        {w > 0 && (
          <svg
            width={w} height={H + TOP + 24} role="img" tabIndex={0} onKeyDown={key} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setPick(null)}
            aria-label={tt("{0}: 15-minute candles with the demand and supply zones. The list above has the prices.", { 0: r.name })}
            className="block touch-pan-y rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {starts.map((k, n) => (
              <g key={k}>
                {k > 0 && <line x1={k * step} x2={k * step} y1={TOP} y2={TOP + H} className="stroke-border" />}
                {n % every === 0 && <text x={k * step + 2} y={TOP + H + 17} className="fill-muted-foreground text-[11px]">{dm(day(cs[k][0]))}</text>}
              </g>
            ))}
            {seen.map((z) => {
              const [x1, t, q] = [start(z) * step, Math.max(TOP, y(z.high)), Math.min(TOP + H, y(z.low))]
              return <rect key={`${z.kind}${z.low}${z.high}`} x={x1} y={t} width={Math.max(2, end(z) - x1)} height={Math.max(3, q - t)} strokeDasharray={z.broke ? "4 3" : undefined} strokeWidth={1} className={cn(z.kind === "supply" ? "fill-loss/20 stroke-loss/70" : "fill-gain/20 stroke-gain/70", z.broke && "fill-transparent")} />
            })}
            {step < 1.8 ? (
              <path d={cs.map((c, k) => `${k ? "L" : "M"}${x(k).toFixed(1)} ${y(c[4]).toFixed(1)}`).join("")} fill="none" strokeWidth={1.5} strokeLinejoin="round" className="stroke-foreground" />
            ) : cs.map((c, k) => (
              <g key={c[0]} className={c[4] >= c[1] ? "fill-gain stroke-gain" : "fill-loss stroke-loss"}>
                <line x1={x(k)} x2={x(k)} y1={y(c[2])} y2={y(c[3])} strokeWidth={1} />
                <rect x={x(k) - body / 2} y={y(Math.max(c[1], c[4]))} width={body} height={Math.max(1, Math.abs(y(c[1]) - y(c[4])))} stroke="none" />
              </g>
            ))}
            <line x1={0} x2={w - RIGHT} y1={y(px)} y2={y(px)} strokeDasharray="2 3" className="stroke-foreground/60" />
            {pick != null && <line x1={x(i)} x2={x(i)} y1={TOP} y2={TOP + H} className="stroke-foreground/30" />}
            {tags.map((g) => (
              <g key={g.text}>
                {g.now && <rect x={w - RIGHT + 2} y={g.at - 9} width={RIGHT - 2} height={18} rx={4} className="fill-foreground" />}
                <text x={w - 4} y={g.at + 4} textAnchor="end" className={cn("text-[11px] tabular-nums", g.now ? "fill-background font-semibold" : "fill-foreground")}>{g.text}</text>
              </g>
            ))}
          </svg>
        )}
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
        <span><span aria-hidden className="mr-1.5 inline-block h-2.5 w-4 border border-loss/70 bg-loss/20 align-[-1px]" />{tt("Supply zone")}</span>
        <span><span aria-hidden className="mr-1.5 inline-block h-2.5 w-4 border border-gain/70 bg-gain/20 align-[-1px]" />{tt("Demand zone")}</span>
        {w > 0 && step < 1.8 && <span>{tt("line: closing prices, too many candles to draw at this width")}</span>}
        {seen.some((z) => z.broke) && <span>{tt("dashed: broken")}</span>}
        {hidden > 0 && <span>{tt("Too far to show here: {0}", { 0: hidden })}</span>}
      </p>
    </div>
  )
}

export function ZoneChart({ rows }: { rows: LevelRow[] }) {
  const some = rows.filter((r) => r.candles?.length)
  const [name, setName] = useState("")
  const [days, setDays] = useState<(typeof DAYS)[number]>(() => (window.innerWidth < 640 ? 5 : 15))
  const r = some.find((x) => x.name === name) ?? some[0]
  if (!r) return null
  return (
    <section data-nav="" aria-label={tt("Demand and supply on the chart")} className="mc-card overflow-hidden">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 p-4 sm:p-5">
        <div className="space-y-1">
          <h2 className="font-heading text-lg font-semibold">{tt("Demand and supply on the chart")}</h2>
          <p className="max-w-[70ch] text-sm leading-relaxed">{tt("15-minute candles. Each zone starts where price paused before it left fast.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Switch label={tt("Index")} all={some.map((x) => x.name)} now={r.name} set={setName} show={(x) => x} />
          <Switch label={tt("Days shown")} all={DAYS} now={days} set={setDays} show={(x) => tt("{0} days", { 0: x })} />
        </div>
      </header>
      <Chart key={r.name} r={r} days={days} />
      <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">{tt("In our test price turned at a zone about as often as at a random place. Use it to see where you are, not as a reason to trade.")}</p>
    </section>
  )
}
