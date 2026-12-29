// copied from the website by scripts/strings.mjs (npm run strings): do not edit
/*
 * The option planner's sums (user, 29 Dec 2026: "can we drag sl and target? in ui"): how many lots of an option fit a
 * loss limit, for the SL chosen. Only arithmetic: nothing here is an order. Before charges.
 * The app copies this file (android/scripts/strings.mjs).
 */
/** Option prices move in steps of 5 paise. */
export const STEP = 0.05
/** Below this premium there is no room for an SL. */
export const MIN_ENTRY = 0.2
/** NSE lot sizes as listed in Dec 2026 (server: runs/index_options-*.json); a signal's option brings its own. */
export const LOTS = { NIFTY: 65, BANKNIFTY: 30 } as const
export type Under = keyof typeof LOTS
/** Where the lines start: SL 30 % under the entry, target 50 % over it. Starting points, not tested. */
export const START = { sl: 0.7, target: 1.5 }

export const step = (v: number) => Number((Math.round(v / STEP) * STEP).toFixed(2))
export const clampSl = (v: number, entry: number) => step(Math.min(entry - STEP, Math.max(STEP, v)))
export const clampTarget = (v: number, entry: number) => step(Math.max(entry + STEP, v))

export interface Plan {
  /** ₹ that may be lost: the share of the money chosen */
  limit: number
  /** ₹ lost and won on one lot, and its price */
  lotLoss: number
  lotGain: number
  lotCost: number
  lots: number
  /** what stopped it from being more lots: the loss limit, or the money itself */
  by: "risk" | "money"
  /** of 100 trades like this, how many must win for no loss */
  wins: number
}

export function plan(p: { money: number; risk: number; entry: number; sl: number; target: number; lot: number }): Plan {
  const limit = (p.money * p.risk) / 100
  const lotLoss = (p.entry - p.sl) * p.lot
  const lotGain = (p.target - p.entry) * p.lot
  const lotCost = p.entry * p.lot
  // a hair over, so 2,000 / 1,000 is never 1 by a rounding error
  const fit = (all: number, one: number) => (one > 0 ? Math.floor(all / one + 1e-9) : 0)
  const byRisk = fit(limit, lotLoss)
  const byMoney = fit(p.money, lotCost)
  return { limit, lotLoss, lotGain, lotCost, lots: Math.min(byRisk, byMoney), by: byMoney < byRisk ? "money" : "risk", wins: Math.ceil((100 * lotLoss) / (lotLoss + lotGain) - 1e-9) }
}

/** The live premiums (server: aitrader/index_chain.py, every 5 s in market hours): [strike, call, put] around the index. */
export type ChainRow = [number, number | null, number | null]
export interface Chain {
  day: string
  at: string
  idx: Partial<Record<Under, { spot: number; lot: number; exp: [string, ChainRow[]][] }>>
}
/** Older than this and a price is "last", not "live". */
const LIVE_S = 30
/** Seconds since midnight in India, whatever the device's own time zone. */
const istSeconds = () => Math.floor((Date.now() + 5.5 * 3_600_000) / 1000) % 86_400
export function isLive(c: Chain, today: string) {
  const [h, m, s] = c.at.split(":").map(Number)
  return c.day === today && Math.abs(istSeconds() - (h * 3600 + m * 60 + s)) <= LIVE_S
}
/** The strike nearest the index. */
export const atMoney = (rows: ChainRow[], spot: number) => rows.reduce((a, b) => (Math.abs(b[0] - spot) < Math.abs(a[0] - spot) ? b : a))[0]
