// copied from the website by scripts/strings.mjs (npm run strings): do not edit
/*
 * The global market status (user, 30 Dec 2026: "add global market status, fii and dii status, india vix, nifty singapor";
 * server: aitrader/world.py, "/api/world"): its shape and what the website and the app both work out from it.
 * The app copies this file (android/scripts/strings.mjs).
 */
export interface Quote {
  sym: string
  name: string
  group: Group
  price: number
  /** % since the close before; for a yield read `pts` */
  chg: number
  pts: number
  /** IST, "2026-12-30 08:05" */
  at: string
  open: boolean
}
export type Group = "futures" | "us" | "asia" | "europe" | "other"
export const GROUPS: readonly Group[] = ["futures", "asia", "europe", "us", "other"]
export interface Flow {
  day: string
  /** ₹ crore in the cash market */
  fii: { buy: number; sell: number; net: number }
  dii: { buy: number; sell: number; net: number }
}
export interface World {
  at: string
  india: {
    gift?: { price: number; chg: number; pts: number; at: string; expiry: string }
    vix?: { price: number; chg: number; prev: number; year: [number, number]; at: string }
    /** newest first */
    flows?: Flow[]
  }
  world: Quote[]
}

/** How many of the world's share indexes rose and fell on their last day; futures, crude, gold and the dollar are not counted. */
export function breadth(rows: Quote[]) {
  const r = rows.filter((x) => x.group === "us" || x.group === "asia" || x.group === "europe")
  return { up: r.filter((x) => x.chg > 0).length, down: r.filter((x) => x.chg < 0).length, open: r.filter((x) => x.open).length, of: r.length }
}
/** India VIX in a word: under 12 low, over 20 high. The usual marks, not tested here. */
export const vixLevel = (v: number): "low" | "normal" | "high" => (v < 12 ? "low" : v > 20 ? "high" : "normal")
/** "+₹4,731 cr" */
export const crore = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}\u00a0cr`
export const signed = (v: number, digits: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}`
export const isYield = (q: Quote) => q.sym === "^TNX"
