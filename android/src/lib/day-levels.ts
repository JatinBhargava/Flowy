// copied from the website by scripts/strings.mjs (npm run strings): do not edit
/*
 * The day's map of NIFTY 50 and BANK NIFTY (user, 31 Dec 2026: "in new page ... can we make an analyzer ... which everyday help us";
 * server: aitrader/day_levels.py, "/api/levels"): its shape and what the website and the app both work out from it.
 * The app copies this file (android/scripts/strings.mjs).
 */
export interface Zone {
  price: number
  why: string[]
  side: "up" | "down"
  /** of 100 days, how many went this far */
  reach: number
  state?: "held" | "broke" | "testing"
  at?: string
}
/** The last day's move retraced; it fell: counted up from its low, it rose: down from its high. Beside the lines, not among them. */
export interface Fib { way: "fell" | "rose"; high: number; low: number; levels: { pct: number; price: number; side: "up" | "down"; reach: number; state?: Zone["state"]; at?: string }[] }
/** A demand or supply zone: where price paused and then left fast. back: how often price came back to it, last: the day it last did; broke: the time, on the last day */
export interface Block { kind: "demand" | "supply"; low: number; high: number; formed: string; /** "YYYY-MM-DD HH:MM", its first candle */ from?: string; back: number; last?: string; broke?: string }
export interface PastDay { day: string; up: boolean; down: boolean; held: number; broke: number; used: number
  /** the levels as they stood before that open: lower limit, S1, pivot, R1, upper limit; prev: the low and high of the day before; and the day itself (older saves have none) */
  map?: [number, number, number, number, number]; prev?: [number, number]; low?: number; high?: number; close?: number; chg?: number
  /** each line met and what became of it */
  met?: [string, "held" | "broke"][]
  /** 23.6, 38.2, 50, 61.8 and 78.6 %: [price, what became of it] */
  fib?: { way: Fib["way"]; levels: [number, Zone["state"] | null][] }
}
export interface LevelRow {
  name: string
  day: string
  last_day: string
  /** what the distances count from: the last close before the open, the open after it */
  from: "close" | "open"
  ref: number
  close: number
  /** the average day's high less its low, in points */
  adr: number
  /** [half the days stay inside, 8 days of 10 do] */
  range: { up: [number, number]; down: [number, number] }
  zones: Zone[]
  now?: { px: number; at: string; high: number; low: number; used: number }
  fib?: Fib
  blocks?: Block[]
  /** the day's pivot and the levels round it, each on its own (the zones above merge close ones) */
  pivots?: Record<"P" | "R1" | "R2" | "S1" | "S2", number>
  /** 15-minute candles of the last sessions: ["YYYY-MM-DD HH:MM", open, high, low, close] */
  candles?: [string, number, number, number, number][]
  oi?: { expiry: string; left: number; pcr: number | null; calls: number[]; puts: number[] }
  past: PastDay[]
}
export interface Levels { ok: boolean; computed: string; rows: LevelRow[] }

export type Step = { kind: "zone"; price: number; z: Zone } | { kind: "limit"; price: number; side: "up" | "down"; often: 5 | 8 } | { kind: "here"; price: number }
/** The ladder, highest price first: the levels, the range's four limits and where the index is. */
export function ladder(r: LevelRow): Step[] {
  const out: Step[] = r.zones.map((z) => ({ kind: "zone", price: z.price, z }))
  for (const side of ["up", "down"] as const) r.range[side].forEach((price, i) => out.push({ kind: "limit", price, side, often: i ? 8 : 5 }))
  out.push({ kind: "here", price: r.now?.px ?? r.ref })
  return out.sort((a, b) => b.price - a.price)
}
/** Every line met on these days by either index: [line, held, broke], the most met first. */
export function byLine(days: PastDay[]): [string, number, number][] {
  const m = new Map<string, [number, number]>()
  for (const p of days) for (const [w, s] of p.met ?? []) {
    const c = m.get(w) ?? [0, 0]
    c[s === "held" ? 0 : 1]++
    m.set(w, c)
  }
  return [...m].map(([w, [h, b]]): [string, number, number] => [w, h, b]).sort((a, b) => b[1] + b[2] - a[1] - a[2])
}
/** The last days together. */
export const tally = (p: PastDay[]) => ({
  n: p.length, up: p.filter((x) => x.up).length, down: p.filter((x) => x.down).length,
  held: p.reduce((a, x) => a + x.held, 0), broke: p.reduce((a, x) => a + x.broke, 0),
})
