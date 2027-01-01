import { type KeyboardEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react"

import { dataOf, usePoll } from "@/lib/api"
import { tt } from "@/lib/i18n"
import { type DeltaBar, type DeltaRow, type IndexDelta } from "@/lib/index-delta"
import { dm, istDay } from "@/lib/index-signal"
import { cn } from "@/lib/utils"

/*
 * Volume and the bid/ask ratio of the index futures on the Levels page (user, 1 Jan 2027: "can't we get ask and bid ratio or color in
 * chart?" ... "yes build it and show me first"). Price, volume and the ratio share one time axis; each has its own scale and its own panel.
 */
const whole = (x: number) => Math.round(x).toLocaleString("en-IN")
const START = 9 * 60 + 15
const SLOTS = 75
const at = (t: string) => (Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) - START) / 5
const H = { price: 84, vol: 56, ratio: 84 }
const GAP = 28
const RIGHT = 56
const way = (d: number | undefined) => (d === 1 ? "fill-gain" : d === -1 ? "fill-loss" : "fill-muted-foreground")

function Chart({ r }: { r: DeltaRow }) {
  const id = useId()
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
  const ratios = bars.map((q) => q[5] ?? null)
  const i = pick == null ? bars.length - 1 : Math.min(pick, bars.length - 1)
  const b = bars[i]
  const step = Math.max(1, (w - RIGHT) / SLOTS)
  const x = (t: string) => (at(t) + 0.5) * step
  const bw = Math.min(24, Math.max(1.5, step - 2))
  const top = { price: 18, vol: 18 + H.price + GAP, ratio: 18 + H.price + H.vol + 2 * GAP }
  const height = top.ratio + H.ratio + 20
  const px = bars.map((q) => q[1])
  const [lo, hi] = [Math.min(...px), Math.max(...px)]
  const yp = (v: number) => top.price + H.price - ((v - lo) / (hi - lo || 1)) * H.price
  const vmax = Math.max(...bars.map((q) => q[2]), 1)
  const known = ratios.filter((q): q is number => q != null)
  // a log scale: twice as many buyers and twice as many sellers are as far from 1
  const far = Math.max(Math.log(1.5), ...known.map((q) => Math.abs(Math.log(q))))
  const one = top.ratio + H.ratio / 2
  const yr = (v: number) => one - (Math.log(v) / far) * (H.ratio / 2)
  // a candle without a ratio breaks the line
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
        <span>{tt("Bid/ask ratio")} <b className="font-medium text-foreground">{ratios[i] == null ? "–" : ratios[i]!.toFixed(2)}</b></span>
      </p>
      <div ref={box}>
        {w > 0 && (
          <svg
            width={w} height={height} role="img" tabIndex={0} onKeyDown={key} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setPick(null)}
            aria-label={tt("{0} futures: price, volume and bid/ask ratio every 5 minutes. The table below has the numbers.", { 0: r.name })}
            className="block touch-pan-y overflow-visible rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <text x={0} y={top.price - 7} className={name}>{tt("Price")}</text>
            <text x={0} y={top.vol - 7} className={name}>
              {tt("Volume, lots")}
              <tspan dx={10} className="fill-gain">■</tspan> {tt("price rose")}
              <tspan dx={8} className="fill-loss">■</tspan> {tt("price fell")}
            </text>
            <text x={0} y={top.ratio - 7} className={name}>{tt("Bid/ask ratio: above 1 more to buy, below 1 more to sell")}</text>
            {[top.vol + H.vol, one].map((y, k) => <line key={k} x1={0} x2={w - RIGHT} y1={y} y2={y} className="stroke-border" />)}
            <line x1={x(b[0])} x2={x(b[0])} y1={top.price} y2={top.ratio + H.ratio} className="stroke-foreground/25" strokeWidth={1} />
            <path d={path(px, yp)} fill="none" strokeWidth={2} strokeLinejoin="round" className="stroke-foreground" />
            {bars.map((q, k) => {
              const h = (q[2] / vmax) * H.vol
              return <rect key={q[0]} x={x(q[0]) - bw / 2} y={top.vol + H.vol - h} width={bw} height={h} className={cn(way(q[4]), k === i ? "opacity-100" : "opacity-65")} />
            })}
            <clipPath id={`${id}up`}><rect x={0} y={top.ratio - 4} width={w} height={H.ratio / 2 + 4} /></clipPath>
            <clipPath id={`${id}dn`}><rect x={0} y={one} width={w} height={H.ratio / 2 + 4} /></clipPath>
            {(["up", "dn"] as const).map((k) => (
              <g key={k} clipPath={`url(#${id}${k})`}>
                {bars.map((q, j) => ratios[j] != null && <rect key={q[0]} x={x(q[0]) - step / 2} y={Math.min(yr(ratios[j]!), one)} width={step} height={Math.abs(yr(ratios[j]!) - one)} className={cn("opacity-15", k === "up" ? "fill-gain" : "fill-loss")} />)}
                <path d={path(ratios, yr)} fill="none" strokeWidth={2} strokeLinejoin="round" className={k === "up" ? "stroke-gain" : "stroke-loss"} />
              </g>
            ))}
            {!known.length && <text x={0} y={one + 18} className={name}>{tt("Starts on the next market day, from about 09:16.")}</text>}
            <circle cx={x(b[0])} cy={yp(b[1])} r={4} strokeWidth={2} className="fill-foreground stroke-card" />
            {ratios[i] != null && <circle cx={x(b[0])} cy={yr(ratios[i]!)} r={4} strokeWidth={2} className={cn("stroke-card", ratios[i]! >= 1 ? "fill-gain" : "fill-loss")} />}
            <text x={w} y={yp(hi) + 4} textAnchor="end" className={end}>{whole(hi)}</text>
            <text x={w} y={yp(lo) + 4} textAnchor="end" className={end}>{whole(lo)}</text>
            <text x={w} y={top.vol + 8} textAnchor="end" className={end}>{whole(vmax)}</text>
            <text x={w} y={one + 4} textAnchor="end" className={end}>1</text>
            {known.length > 0 && Math.abs(yr(known.at(-1)!) - one) > 12 && <text x={w} y={yr(known.at(-1)!) + 4} textAnchor="end" className={end}>{known.at(-1)!.toFixed(2)}</text>}
            {["09:15", "11:15", "13:15", "15:15"].map((t, k) => <text key={t} x={k ? x(t) : 0} y={height - 4} textAnchor={k ? "middle" : "start"} className={end}>{t}</text>)}
          </svg>
        )}
      </div>
    </div>
  )
}

function Table({ bars }: { bars: DeltaBar[] }) {
  return (
    <details className="border-t">
      <summary className="cursor-pointer px-4 py-3 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">{tt("Every candle as a table")}</summary>
      <div role="region" tabIndex={0} aria-label={tt("Every candle as a table")} className="max-h-80 overflow-auto border-t">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
            <tr>{[tt("Time"), tt("Price"), tt("Candle"), tt("Volume"), tt("Bid/ask ratio")].map((h, i) => <th key={h} scope="col" className={cn("px-2 py-2 font-medium first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5", i ? "text-right" : "text-left")}>{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y">
            {[...bars].reverse().map(([t, p, v, , d, q]) => (
              <tr key={t}>
                <th scope="row" className="py-1.5 pr-2 pl-4 text-left font-normal sm:pl-5">{t}</th>
                <td className="px-2 py-1.5 text-right">{whole(p)}</td>
                <td className={cn("px-2 py-1.5 text-right", d === 1 ? "text-gain" : d === -1 && "text-loss")}>{d === 1 ? tt("rose") : d === -1 ? tt("fell") : "–"}</td>
                <td className="px-2 py-1.5 text-right">{whole(v)}</td>
                <td className={cn("py-1.5 pr-4 pl-2 text-right sm:pr-5", q != null && (q >= 1 ? "text-gain" : "text-loss"))}>{q == null ? "–" : q.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

/** What waits on both sides now, as one bar. */
function Orders({ r }: { r: DeltaRow }) {
  const o = r.orders
  if (!o) return <p className="px-4 pb-4 text-sm text-muted-foreground sm:px-5">{tt("No buy and sell orders saved yet today.")}</p>
  const buy = (100 * o.buy) / (o.buy + o.sell)
  return (
    <div className="px-4 pb-4 sm:px-5">
      <div aria-hidden className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
        <span className="bg-gain" style={{ width: `${buy}%` }} />
        <span className="flex-1 bg-loss" />
      </div>
      <div className="flex justify-between gap-4 pt-1.5 text-xs">
        <p><span className="font-medium text-gain">{tt("Waiting to buy {0}%", { 0: Math.round(buy) })}</span> <span className="block text-muted-foreground">{tt("{0} lots", { 0: whole(o.buy) })}</span></p>
        <p className="text-right"><span className="font-medium text-loss">{tt("Waiting to sell {0}%", { 0: 100 - Math.round(buy) })}</span> <span className="block text-muted-foreground">{tt("{0} lots", { 0: whole(o.sell) })}</span></p>
      </div>
    </div>
  )
}

function One({ r }: { r: DeltaRow }) {
  const o = r.orders
  const facts: [string, string, string?, string?][] = [
    [tt("Bid/ask ratio"), o ? o.ratio.toFixed(2) : "–", o && tt("at {0}", { 0: o.at }), o && (o.ratio >= 1 ? "text-gain" : "text-loss")],
    [tt("Volume, lots"), whole(r.volume), r.usual != null ? tt("{0}× the usual by now", { 0: r.usual.toFixed(2) }) : undefined],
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
      <Orders r={r} />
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
    <section data-nav="" aria-label={tt("Volume and bid/ask")} className="mc-card overflow-hidden">
      <header className="space-y-1 border-b p-4 sm:p-5">
        <h2 className="font-heading text-lg font-semibold">
          {tt("Volume and bid/ask")}{" "}
          {d?.rows?.length ? <span className="font-normal text-muted-foreground">· {d.day === istDay() ? tt("today, {0}", { 0: d.at.slice(0, 5) }) : dm(d.day)}</span> : null}
        </h2>
        <p className="max-w-[80ch] text-sm leading-relaxed">{tt("From the current month's futures, because an index itself does not trade. The bid/ask ratio is all the orders waiting to buy divided by all those waiting to sell: above 1, more waits to buy.")}</p>
      </header>
      {d?.rows?.length ? (
        <>
          <div className="grid divide-y lg:grid-cols-2 lg:divide-x lg:divide-y-0">{[...d.rows].sort((a, b) => b.name.localeCompare(a.name)).map((r) => <One key={r.name} r={r} />)}</div>
          <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">{tt("Not tested: we have no past orders. Each day is now saved, so it can be tested later. Until then, don't take a trade because of it. These are orders, not trades, and can be cancelled at any time. A bar's colour says which way price went in that candle, not who was buying.")}</p>
        </>
      ) : (
        <p role="status" className="p-4 text-sm text-muted-foreground sm:px-5">{tt("Starts on the next market day, from about 09:16.")}</p>
      )}
    </section>
  )
}
