import type { LevelRow } from "./day-levels"

/*
 * What the Levels page's chart shows beside the zones (user, 2 Jan 2027: "can we add pivot, r and s and data order flow ask and bid and
 * volume profile by price"; server: aitrader/index_chart.py, "/api/levels/chart"). Shown only: nothing trades on it.
 */
/** Futures volume by price: vol[i] lots from low + i * step up to the next step. area: the prices round the poc that hold 70 % of it; days: how many sessions count */
export interface Profile { low: number; step: number; vol: number[]; /** of them, lots traded in 1-minute candles that rose; older saves have none */ up?: number[]; poc: number; area: [number, number]; days: number }
/** An option against the day before. both: call and put moved the same way, which time or volatility does */
export type Read = "long" | "short" | "cover" | "unwind" | "flat" | "both"
export interface Leg { px: number; chg: number; oi: number; oi_chg: number; read: Read }
export interface ChartRow { name: string; day: string; asked: Record<"1" | "5", number>; profile: Partial<Record<"1" | "5", Profile>>; expiry?: string; strikes?: { strike: number; call?: Leg; put?: Leg }[] }
export interface LevelsChartData { ok: boolean; computed: string; rows: ChartRow[] }

type Kind = "zone" | "pivot" | "volume" | "option"
/** What a place is made of; the page turns it into words. */
export interface Part { kind: Kind; id: string; low: number; high: number }
export interface Meet { low: number; high: number; parts: Part[] }

/** Every line and zone of the chart, each with the prices it covers. */
export function parts(r: LevelRow, p?: Profile): Part[] {
  const at = (kind: Kind, id: string, v: number): Part => ({ kind, id, low: v, high: v })
  return [
    ...(r.blocks ?? []).filter((z) => !z.broke).map((z): Part => ({ kind: "zone", id: z.kind, low: z.low, high: z.high })),
    ...Object.entries(r.pivots ?? {}).map(([k, v]) => at("pivot", k, v)),
    ...(p ? [at("volume", "poc", p.poc), at("volume", "area_high", p.area[1]), at("volume", "area_low", p.area[0])] : []),
    ...(r.oi?.calls ?? []).map((v) => at("option", "calls", v)),
    ...(r.oi?.puts ?? []).map((v) => at("option", "puts", v)),
  ]
}

/** Places where lines of at least two different kinds lie within a tenth of an average day, the nearest to `px` first. */
export function meets(all: Part[], px: number, adr: number, most = 3): Meet[] {
  const far = 0.1 * adr
  const found = all.filter((a) => a.kind !== "zone").map((a): Meet => {
    const near = all.filter((b) => b.low <= a.high + far && b.high >= a.low)
    const lines = near.filter((b) => b.kind !== "zone")
    return { low: Math.min(...lines.map((b) => b.low)), high: Math.max(...lines.map((b) => b.high)), parts: near }
  }).filter((m) => new Set(m.parts.map((x) => x.kind)).size > 1)
  const used = new Set<Part>()
  const out: Meet[] = []
  for (const m of found.sort((a, b) => b.parts.length - a.parts.length)) {
    if (m.parts.some((x) => x.kind !== "zone" && used.has(x))) continue
    m.parts.forEach((x) => used.add(x))
    out.push(m)
  }
  const away = (m: Meet) => Math.max(m.low - px, px - m.high, 0)
  return out.filter((m) => away(m) <= 1.5 * adr).sort((a, b) => away(a) - away(b)).slice(0, most).sort((a, b) => b.low - a.low)
}

/** Who pushed price, from the volume in rising minutes. Cut-offs from 60 days of both futures (index_chart.py COMMAND): outside the middle half of the days "ahead", outside 8 of 10 "strong". */
export type Side = "buyers" | "sellers"
export interface Command { rose: number; side: Side | null; strong: boolean; above: number | null; below: number | null }
export const USUAL = { "1": [47, 56, 43, 60], "5": [49, 54, 46, 57] } as const
export function command(p: Profile, span: "1" | "5", px: number): Command | null {
  const up = p.up
  if (!up) return null
  const part = (ok: (mid: number) => boolean) => {
    let [v, u] = [0, 0]
    p.vol.forEach((x, i) => { if (ok(p.low + (i + 0.5) * p.step)) { v += x; u += up[i] } })
    return { v, pct: v ? Math.round((100 * u) / v) : 0 }
  }
  const all = part(() => true)
  if (!all.v) return null
  const [lo, hi, low, high] = USUAL[span]
  // a side with under a twentieth of the volume says nothing
  const side = (x: { v: number; pct: number }) => (x.v >= 0.05 * all.v ? x.pct : null)
  return { rose: all.pct, side: all.pct > hi ? "buyers" : all.pct < lo ? "sellers" : null, strong: all.pct >= high || all.pct <= low, above: side(part((m) => m > px)), below: side(part((m) => m <= px)) }
}
