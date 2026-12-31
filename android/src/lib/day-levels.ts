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
export interface PastDay { day: string; up: boolean; down: boolean; held: number; broke: number; used: number }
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
/** The last days together. */
export const tally = (p: PastDay[]) => ({
  n: p.length, up: p.filter((x) => x.up).length, down: p.filter((x) => x.down).length,
  held: p.reduce((a, x) => a + x.held, 0), broke: p.reduce((a, x) => a + x.broke, 0),
})
