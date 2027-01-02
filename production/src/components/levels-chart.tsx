import {
  type AutoscaleInfo, CandlestickSeries, createChart, type IChartApi, type IPriceLine, type IPrimitivePaneRenderer, type ISeriesApi, type ISeriesPrimitive, LineStyle,
  type SeriesAttachedParameter, TickMarkType, type Time, type UTCTimestamp,
} from "lightweight-charts"
import { Minus, Plus } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import type { LevelRow } from "@/lib/day-levels"
import { tt } from "@/lib/i18n"
import { dm } from "@/lib/index-signal"
import type { Profile } from "@/lib/levels-chart"
import { cn } from "@/lib/utils"

/*
 * The chart itself, drawn with TradingView's free Lightweight Charts on our own candles (user, 2 Jan 2027: "through trading view?" … "yes").
 * The zones and the volume by price are drawn by Layer; the rest are the library's price lines. Loaded only when the page needs it.
 */
export interface Show { zones: boolean; pivots: boolean; volume: boolean; options: boolean }
type Candle = NonNullable<LevelRow["candles"]>[number]
const H = 440
const whole = (x: number) => Math.round(x).toLocaleString("en-IN")
// our times are India's: written as if they were UTC, because the library shows UTC
const utc = (t: string) => (Date.parse(`${t.replace(" ", "T")}:00Z`) / 1000) as UTCTimestamp
const ist = (t: Time) => new Date((t as number) * 1000).toISOString()
const colours = () => {
  const s = getComputedStyle(document.documentElement)
  const v = (n: string) => s.getPropertyValue(n).trim()
  const probe = document.createElement("canvas").getContext("2d")!
  const solid = (c: string) => { // any CSS colour as #rrggbb: the library reads no others
    probe.fillStyle = "#888888"
    probe.fillStyle = c
    probe.fillRect(0, 0, 1, 1)
    return `#${[...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map((x) => x.toString(16).padStart(2, "0")).join("")}`
  }
  const at = (n: string) => getComputedStyle(document.body).getPropertyValue(n).trim() || v(n)
  const ink = solid(getComputedStyle(document.body).color)
  return { gain: solid(at("--gain")), loss: solid(at("--loss")), ink, border: solid(at("--border")), card: solid(at("--card")) }
}
type Colours = ReturnType<typeof colours>

/** The zones behind the candles and the volume by price at the right. */
class Layer implements ISeriesPrimitive<Time> {
  at: SeriesAttachedParameter<Time> | null = null
  row: LevelRow
  profile?: Profile
  show: Show
  c: Colours
  constructor(row: LevelRow, show: Show, c: Colours, profile?: Profile) {
    this.row = row
    this.show = show
    this.c = c
    this.profile = profile
  }
  attached(p: SeriesAttachedParameter<Time>) { this.at = p }
  detached() { this.at = null }
  /** the candles always fit; so do the nearest zone on each side and the first pivots */
  autoscaleInfo(): AutoscaleInfo | null {
    const px = this.row.now?.px ?? this.row.close
    const zones = this.show.zones ? (["supply", "demand"] as const).flatMap((k) => (this.row.blocks ?? []).filter((z) => z.kind === k && !z.broke).sort((a, b) => Math.abs(a.low - px) - Math.abs(b.low - px)).slice(0, 1)) : []
    const vs = [...zones.flatMap((z) => [z.low, z.high]), ...(this.show.pivots && this.row.pivots ? [this.row.pivots.R1, this.row.pivots.S1] : [])]
    return vs.length ? { priceRange: { minValue: Math.min(...vs), maxValue: Math.max(...vs) } } : null
  }
  paneViews() {
    return [{ zOrder: () => "bottom" as const, renderer: () => ({ draw: (target: Parameters<IPrimitivePaneRenderer["draw"]>[0]) => this.draw(target) }) }]
  }
  draw(target: Parameters<IPrimitivePaneRenderer["draw"]>[0]) {
    const at = this.at
    if (!at) return
    target.useMediaCoordinateSpace(({ context: g, mediaSize: { width: w } }) => {
      const y = (v: number) => at.series.priceToCoordinate(v)
      const x = (t: string) => at.chart.timeScale().timeToCoordinate(utc(t))
      const half = at.chart.timeScale().options().barSpacing / 2
      g.save()
      if (this.show.zones) for (const z of this.row.blocks ?? []) {
        const [t, b] = [y(z.high), y(z.low)]
        if (t == null || b == null) continue
        const c = z.kind === "supply" ? this.c.loss : this.c.gain
        const last = this.row.candles!.at(-1)![0].slice(0, 10)
        const broke = z.broke && this.row.candles!.findLast((k) => k[0] <= `${last} ${z.broke}`)?.[0]
        const x1 = Math.max(0, (x(z.from ?? `${z.formed} 09:15`) ?? 0) - half)
        const x2 = broke ? (x(broke) ?? w) + half : w
        if (x2 <= 0) continue
        g.globalAlpha = 0.2
        g.fillStyle = g.strokeStyle = c
        if (!z.broke) g.fillRect(x1, t, x2 - x1, Math.max(3, b - t))
        g.globalAlpha = 0.7
        g.setLineDash(z.broke ? [4, 3] : [])
        g.strokeRect(x1 + 0.5, t + 0.5, x2 - x1 - 1, Math.max(3, b - t) - 1)
      }
      const p = this.show.volume && this.profile
      if (p) {
        const most = Math.max(...p.vol)
        p.vol.forEach((v, i) => {
          const low = p.low + i * p.step
          const [t, b] = [y(low + p.step), y(low)]
          if (t == null || b == null || !v) return
          const inside = low + p.step / 2 > p.area[0] && low + p.step / 2 < p.area[1]
          const len = (v / most) * Math.max(0.2 * w, 120) // wider than the lines' names on a phone
          const up = p.up ? (len * p.up[i]) / v : 0
          const bar = (from: number, wide: number, c: string, strong: number, weak: number) => {
            g.globalAlpha = inside ? strong : weak
            g.fillStyle = c
            g.fillRect(from, t + 0.5, wide, Math.max(1, b - t - 1))
          }
          if (!p.up) return bar(w - len, len, this.c.ink, 0.34, 0.14)
          bar(w - up, up, this.c.gain, 0.65, 0.28) // rising candles from the edge, falling ones after them
          bar(w - len, len - up, this.c.loss, 0.65, 0.28)
        })
      }
      g.restore()
    })
  }
}

function lines(series: ISeriesApi<"Candlestick">, r: LevelRow, show: Show, c: Colours, p: Profile | undefined): IPriceLine[] {
  const add = (price: number, title: string, color: string, lineStyle: LineStyle) => series.createPriceLine({ price, title, color, lineStyle, lineWidth: 1, axisLabelVisible: true })
  const soft = `${c.ink}99`
  return [
    ...(show.pivots ? Object.entries(r.pivots ?? {}).map(([k, v]) => add(v, k === "P" ? tt("Pivot") : k, k === "P" ? c.ink : k[0] === "R" ? c.loss : c.gain, k === "P" ? LineStyle.Solid : LineStyle.Dashed)) : []),
    ...(show.volume && p ? [add(p.poc, "POC", soft, LineStyle.Solid)] : []),
    ...(show.options ? [...(r.oi?.calls ?? []).map((v) => add(v, tt("Call OI"), c.loss, LineStyle.Dotted)), ...(r.oi?.puts ?? []).map((v) => add(v, tt("Put OI"), c.gain, LineStyle.Dotted))] : []),
  ]
}

const look = (c: Colours) => ({
  layout: { background: { color: "transparent" }, textColor: c.ink, fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11, attributionLogo: true },
  grid: { vertLines: { visible: false }, horzLines: { visible: false } },
  rightPriceScale: { borderColor: c.border },
  timeScale: { borderColor: c.border, timeVisible: true, tickMarkFormatter: (t: Time, k: TickMarkType) => (k >= TickMarkType.Time ? ist(t).slice(11, 16) : dm(ist(t).slice(0, 10))) },
  crosshair: { vertLine: { color: `${c.ink}55`, labelBackgroundColor: c.ink }, horzLine: { color: `${c.ink}55`, labelBackgroundColor: c.ink } },
})
const candles = (c: Colours) => ({ upColor: c.gain, downColor: c.loss, wickUpColor: c.gain, wickDownColor: c.loss, borderVisible: false, priceLineColor: c.ink })

export default function LevelsChart({ r, days, show, profile }: { r: LevelRow; days: number; show: Show; profile?: Profile }) {
  const box = useRef<HTMLDivElement>(null)
  const api = useRef<{ chart: IChartApi; series: ISeriesApi<"Candlestick">; layer: Layer; lines: IPriceLine[] } | null>(null)
  const [pick, setPick] = useState<Candle | null>(null)
  const [theme, setTheme] = useState(0)
  const cs = r.candles!
  const b = pick ?? cs[cs.length - 1]

  const all = useRef(cs)
  const fit = (chart: IChartApi) => {
    const first = [...new Set(all.current.map((c) => c[0].slice(0, 10)))].slice(-days)[0]
    const from = all.current.findIndex((c) => c[0] >= first)
    const n = all.current.length - from
    chart.timeScale().setVisibleLogicalRange({ from: from - 0.5, to: all.current.length + n * (show.volume ? (chart.timeScale().width() < 500 ? 0.55 : 0.28) : 0.04) }) // room for the volume at the right
  }

  useEffect(() => {
    const el = box.current
    if (!el) return
    const c = colours()
    const chart = createChart(el, {
      ...look(c), autoSize: true,
      localization: { priceFormatter: whole, timeFormatter: (t: Time) => `${dm(ist(t).slice(0, 10))}, ${ist(t).slice(11, 16)}` },
      // the page scrolls with the wheel and with a finger up or down; drag sideways, pinch or the buttons move the chart
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false }, handleScale: { mouseWheel: false, pinch: true, axisPressedMouseMove: true },
    })
    const series = chart.addSeries(CandlestickSeries, candles(c))
    const layer = new Layer(r, show, c, profile)
    series.attachPrimitive(layer)
    chart.subscribeCrosshairMove((e) => setPick(e.time == null ? null : all.current.find((k) => utc(k[0]) === e.time) ?? null))
    api.current = { chart, series, layer, lines: [] }
    const eye = new MutationObserver(() => setTheme((x) => x + 1))
    eye.observe(document.documentElement, { attributes: true })
    eye.observe(document.body, { attributes: true, attributeFilter: ["class", "data-theme"] })
    return () => {
      eye.disconnect()
      chart.remove()
      api.current = null
    }
    // the chart is made once; what it shows is set below
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    all.current = cs
    const a = api.current
    if (!a) return
    const c = colours()
    a.chart.applyOptions(look(c))
    a.series.applyOptions(candles(c))
    a.series.setData(cs.map(([t, open, high, low, close]) => ({ time: utc(t), open, high, low, close })))
    Object.assign(a.layer, { row: r, show, c, profile })
    a.lines.forEach((l) => a.series.removePriceLine(l))
    a.lines = lines(a.series, r, show, c, profile)
  }, [r, cs, show, profile, theme])

  useEffect(() => {
    if (api.current) fit(api.current.chart)
  }, [days, show.volume, r.name]) // eslint-disable-line react-hooks/exhaustive-deps

  const zoom = (k: number) => {
    const s = api.current?.chart.timeScale()
    const v = s?.getVisibleLogicalRange()
    if (s && v) s.setVisibleLogicalRange({ from: v.to - Math.max(20, (v.to - v.from) * k), to: v.to })
  }
  return (
    <div className="px-4 pb-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pb-2">
        <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{dm(b[0].slice(0, 10))}, {b[0].slice(11)}</span>
          {[tt("Open"), tt("High"), tt("Low"), tt("Close")].map((n, k) => <span key={n}>{n} <b className="font-medium text-foreground">{whole(b[(k + 1) as 1 | 2 | 3 | 4])}</b></span>)}
        </p>
        <div className="flex gap-1">
          {([[tt("Zoom out"), Minus, 1.4], [tt("Zoom in"), Plus, 1 / 1.4]] as const).map(([n, Icon, k]) => (
            <button key={n} type="button" aria-label={n} title={n} onClick={() => zoom(k)} className="grid size-9 place-items-center rounded-full border text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><Icon className="size-4" /></button>
          ))}
          <button type="button" onClick={() => api.current && (fit(api.current.chart), api.current.chart.priceScale("right").applyOptions({ autoScale: true }))} className={cn("min-h-9 rounded-full border px-3 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring")}>{tt("Reset")}</button>
        </div>
      </div>
      <div ref={box} role="img" aria-label={tt("{0}: 15-minute candles with the demand and supply zones. The list above has the prices.", { 0: r.name })} style={{ height: H }} />
    </div>
  )
}
