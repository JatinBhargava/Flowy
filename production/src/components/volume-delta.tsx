import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react"

import { dataOf, usePoll } from "@/lib/api"
import { tt } from "@/lib/i18n"
import { type DeltaBar, type DeltaRow, type IndexDelta, running } from "@/lib/index-delta"
import { dm, istDay, tone } from "@/lib/index-signal"
import { cn } from "@/lib/utils"

/*
 * Volume and delta of the index futures on the Levels page (user, 31 Dec 2026: "yes build it and show me first"). Price, volume, each
 * candle's delta and the day's running delta share one time axis; each has its own scale and its own panel.
 */
const whole = (x: number) => Math.round(x).toLocaleString("en-IN")
const signed = (x: number) => (x > 0 ? "+" : x < 0 ? "−" : "") + whole(Math.abs(x))
const START = 9 * 60 + 15
const SLOTS = 75
const at = (t: string) => (Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) - START) / 5
const READ = {
  up_up: tt("Price and delta both rose: usually read as buyers behind the rise."),
  up_down: tt("Price rose but delta fell: usually read as a weak rise."),
  down_up: tt("Price fell but delta rose: usually read as buyers absorbing the fall."),
  down_down: tt("Price and delta both fell: usually read as sellers behind the fall."),
  flat: tt("No clear direction in price or delta."),
} as const

const H = { price: 84, vol: 48, delta: 60, sum: 60 }
const GAP = 24
const RIGHT = 56

function Chart({ r }: { r: DeltaRow }) {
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
  const bars = r.bars
  const sums = running(bars)
  const i = pick == null ? bars.length - 1 : Math.min(pick, bars.length - 1)
  const b = bars[i]
  const step = Math.max(1, (w - RIGHT) / SLOTS)
  const x = (t: string) => (at(t) + 0.5) * step
  const bw = Math.min(24, Math.max(1.5, step - 2))
  const top = { price: 18, vol: 18 + H.price + GAP, delta: 18 + H.price + H.vol + 2 * GAP, sum: 18 + H.price + H.vol + H.delta + 3 * GAP }
  const height = top.sum + H.sum + 20
  const px = bars.map((q) => q[1])
  const [lo, hi] = [Math.min(...px), Math.max(...px)]
  const yp = (v: number) => top.price + H.price - ((v - lo) / (hi - lo || 1)) * H.price
  const vmax = Math.max(...bars.map((q) => q[2]), 1)
  const dmax = Math.max(...bars.map((q) => Math.abs(q[3] ?? 0)), 1)
  const yd = (v: number) => top.delta + H.delta / 2 - (v / dmax) * (H.delta / 2)
  const known = sums.filter((q): q is number => q != null)
  const [slo, shi] = [Math.min(0, ...known), Math.max(0, ...known)]
  const ys = (v: number) => top.sum + H.sum - ((v - slo) / (shi - slo || 1)) * H.sum
  // a candle without a delta breaks the line
  const path = (vs: (number | null)[], y: (v: number) => number) => vs.map((v, k) => (v == null ? "" : `${k && vs[k - 1] != null ? "L" : "M"}${x(bars[k][0]).toFixed(1)} ${y(v).toFixed(1)}`)).join("")
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const s = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / step)
    let best = 0
    bars.forEach((q, k) => Math.abs(at(q[0]) - s) < Math.abs(at(bars[best][0]) - s) && (best = k))
    setPick(best)
  }
  const key = (e: KeyboardEvent) => {
    const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
    if (!d) return
    e.preventDefault()
    setPick(Math.max(0, Math.min(bars.length - 1, i + d)))
  }
  const name = "fill-muted-foreground text-[11px]"
  const end = "fill-muted-foreground text-[11px] tabular-nums"
  return (
    <div className="px-4 pb-3 sm:px-5">
      <p aria-live="off" className="flex flex-wrap gap-x-4 gap-y-0.5 pb-2 text-xs text-muted-foreground tabular-nums">
        <span className="font-medium text-foreground">{b[0]}</span>
        <span>{tt("Price")} <b className="font-medium text-foreground">{whole(b[1])}</b></span>
        <span>{tt("Volume")} <b className="font-medium text-foreground">{whole(b[2])}</b></span>
        <span>{tt("Delta")} <b className="font-medium text-foreground">{b[3] == null ? "–" : signed(b[3])}</b></span>
        <span>{tt("Running delta")} <b className="font-medium text-foreground">{sums[i] == null ? "–" : signed(sums[i]!)}</b></span>
      </p>
      <div ref={box}>
        {w > 0 && (
          <svg
            width={w} height={height} role="img" tabIndex={0} onKeyDown={key} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setPick(null)}
            aria-label={tt("{0} futures: price, volume and delta every 5 minutes. The table below has the numbers.", { 0: r.name })}
            className="block touch-pan-y overflow-visible rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <text x={0} y={top.price - 7} className={name}>{tt("Price")}</text>
            <text x={0} y={top.vol - 7} className={name}>{tt("Volume every 5 minutes, lots")}</text>
            <text x={0} y={top.delta - 7} className={name}>{tt("Delta every 5 minutes: bought above the line, sold below")}</text>
            <text x={0} y={top.sum - 7} className={name}>{tt("Running delta")}</text>
            {[top.vol + H.vol, yd(0), ys(0)].map((y, k) => <line key={k} x1={0} x2={w - RIGHT} y1={y} y2={y} className="stroke-border" />)}
            <line x1={x(b[0])} x2={x(b[0])} y1={top.price} y2={top.sum + H.sum} className="stroke-foreground/25" strokeWidth={1} />
            <path d={path(px, yp)} fill="none" strokeWidth={2} strokeLinejoin="round" className="stroke-foreground" />
            {bars.map((q, k) => {
              const h = (q[2] / vmax) * H.vol
              return <rect key={q[0]} x={x(q[0]) - bw / 2} y={top.vol + H.vol - h} width={bw} height={h} className={cn("fill-muted-foreground", k === i ? "opacity-90" : "opacity-45")} />
            })}
            {bars.map((q) => q[3] != null && <rect key={q[0]} x={x(q[0]) - bw / 2} y={Math.min(yd(q[3]), yd(0))} width={bw} height={Math.max(1, Math.abs(yd(q[3]) - yd(0)))} className={q[3] >= 0 ? "fill-gain" : "fill-loss"} />)}
            <path d={path(sums, ys)} fill="none" strokeWidth={2} strokeLinejoin="round" className="stroke-foreground" />
            <circle cx={x(b[0])} cy={yp(b[1])} r={4} strokeWidth={2} className="fill-foreground stroke-card" />
            {sums[i] != null && <circle cx={x(b[0])} cy={ys(sums[i]!)} r={4} strokeWidth={2} className="fill-foreground stroke-card" />}
            <text x={w} y={yp(hi) + 4} textAnchor="end" className={end}>{whole(hi)}</text>
            <text x={w} y={yp(lo) + 4} textAnchor="end" className={end}>{whole(lo)}</text>
            <text x={w} y={top.vol + 8} textAnchor="end" className={end}>{whole(vmax)}</text>
            {known.length > 0 && <text x={w} y={ys(0) + 4} textAnchor="end" className={end}>0</text>}
            {known.length > 0 && Math.abs(ys(sums.findLast((q) => q != null)!) - ys(0)) > 12 && <text x={w} y={ys(sums.findLast((q) => q != null)!) + 4} textAnchor="end" className={end}>{signed(sums.findLast((q) => q != null)!)}</text>}
            {["09:15", "11:15", "13:15", "15:15"].map((t, k) => <text key={t} x={k ? x(t) : 0} y={height - 4} textAnchor={k ? "middle" : "start"} className={end}>{t}</text>)}
          </svg>
        )}
      </div>
    </div>
  )
}

function Table({ bars }: { bars: DeltaBar[] }) {
  const sums = running(bars)
  const rows = bars.map((b, i) => [...b, sums[i]] as const).reverse()
  return (
    <details className="border-t">
      <summary className="cursor-pointer px-4 py-3 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">{tt("Every candle as a table")}</summary>
      <div role="region" tabIndex={0} aria-label={tt("Every candle as a table")} className="max-h-80 overflow-auto border-t">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
            <tr>{[tt("Time"), tt("Price"), tt("Volume"), tt("Delta"), tt("Running delta")].map((h, i) => <th key={h} scope="col" className={cn("px-2 py-2 font-medium first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5", i ? "text-right" : "text-left")}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(([t, p, v, d, s]) => (
              <tr key={t}>
                <th scope="row" className="py-1.5 pr-2 pl-4 text-left font-normal sm:pl-5">{t}</th>
                <td className="px-2 py-1.5 text-right">{whole(p)}</td>
                <td className="px-2 py-1.5 text-right">{whole(v)}</td>
                <td className={cn("px-2 py-1.5 text-right", d != null && tone(d))}>{d == null ? "–" : signed(d)}</td>
                <td className="py-1.5 pr-4 pl-2 text-right sm:pr-5">{s == null ? "–" : signed(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

function One({ r }: { r: DeltaRow }) {
  const facts: [string, string, string?, string?][] = [
    [tt("Volume, lots"), whole(r.volume), r.usual != null ? tt("{0}× the usual by now", { 0: r.usual.toFixed(2) }) : undefined],
    [tt("Delta, lots"), r.delta == null ? "–" : signed(r.delta), r.since ? tt("estimate since {0}", { 0: r.since }) : tt("no estimate yet"), r.delta == null ? undefined : tone(r.delta)],
    [tt("Open interest"), r.oi ? `${r.oi.chg > 0 ? "+" : r.oi.chg < 0 ? "−" : ""}${Math.abs(r.oi.chg).toFixed(2)}%` : "–", r.oi ? tt("{0} lots now", { 0: whole(r.oi.now) }) : undefined],
  ]
  return (
    <div className="min-w-0">
      <h3 className="px-4 pt-4 font-medium sm:px-5">{r.name} <span className="font-normal text-muted-foreground">· {tt("{0} future", { 0: dm(r.expiry) })} · {whole(r.px)}</span></h3>
      <dl className="grid grid-cols-3 gap-x-3 px-4 py-3 sm:px-5">
        {facts.map(([k, v, note, c]) => (
          <div key={k}>
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className={cn("text-lg font-semibold", c)}>{v}</dd>
            {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
          </div>
        ))}
      </dl>
      <p className="min-h-10 px-4 pb-3 text-sm sm:px-5">{r.read ? <><span className="text-muted-foreground">{tt("Last 30 minutes:")}</span> {READ[r.read]}</> : <span className="text-muted-foreground">{tt("The reading needs 30 minutes of delta.")}</span>}</p>
      <Chart r={r} />
      <Table bars={r.bars} />
    </div>
  )
}

export function VolumeDelta() {
  const got = usePoll<IndexDelta>("/api/index/delta", 15_000)
  const d = dataOf(got)
  if (got.state === "loading" && !d) return null
  return (
    <section data-nav="" aria-label={tt("Volume and delta")} className="mc-card overflow-hidden">
      <header className="space-y-1 border-b p-4 sm:p-5">
        <h2 className="font-heading text-lg font-semibold">
          {tt("Volume and delta")}{" "}
          {d?.rows?.length ? <span className="font-normal text-muted-foreground">· {d.day === istDay() ? tt("today, {0}", { 0: d.at.slice(0, 5) }) : dm(d.day)}</span> : null}
        </h2>
        <p className="max-w-[80ch] text-sm leading-relaxed">{tt("From the current month's futures, because an index itself does not trade. Delta is what was bought at the seller's price less what was sold at the buyer's: our estimate from Groww's live prices.")}</p>
      </header>
      {d?.rows?.length ? (
        <>
          <div className="grid divide-y lg:grid-cols-2 lg:divide-x lg:divide-y-0">{d.rows.map((r) => <One key={r.name} r={r} />)}</div>
          <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">{tt("Not tested: we have no past delta. Each day is now saved, so it can be tested later. Until then, don't take a trade because of it. A candle shows no delta when our count does not match Groww's volume.")}</p>
        </>
      ) : (
        <p role="status" className="p-4 text-sm text-muted-foreground sm:px-5">{tt("Starts on the next market day, from about 09:16.")}</p>
      )}
    </section>
  )
}
