import { useCallback, useRef, useState } from "react"

import { fetchJson } from "./api"
import { current, raisedStop, SHOWS, stepAt, stepsTo, type Show } from "./orb-second"
import { age, load, save } from "./store"

/*
 * The ORB intraday scanner (aitrader/scanner.py) as served by POST /api/scan.
 */

export interface ScanConfig {
  universe: string
  min_price: number
  min_rvol: number
  min_gap: number
  atr_min: number
  atr_max: number
  or_minutes: number
  range_to: string
  lookback: number
  top: number
  sides: string
  states: string
  capital: number
  risk_pct: number
  stop_atr: number
  target_r: number
  max_leverage: number
  ema_tf: string
  ema_filter: string
  ema_fresh: number
  range_color?: string
  source: string
}

export type PlanState = "active" | "wait" | "forming" | "target" | "closed" | "late" | "stopped" | "skip"

export interface Candle {
  t: string
  o: number
  h: number
  l: number
  c: number
  v: number
  e9?: number
  e21?: number
}

export interface Plan {
  symbol: string
  is_index?: boolean // NIFTY / BANK / FIN: no volume, no RVOL, no share quantity
  rng?: string // "OR" (the opening range) or "12:30 range" (the day's range up to that check time)
  or_color?: "red" | "green" | "flat" | null // the opening range's close vs its open (null while forming)
  /** Index plans (NIFTY 50, NIFTY BANK): futures volume over the range vs its 20-session average, fetched once a session after 10:15. */
  fut?: { rvol?: number | null; label?: "busy" | "normal" | "quiet" | null; forming?: boolean; pending?: boolean; error?: string } | null
  or_minutes?: number // the index plans use their own opening range (60 min); stocks follow the scan settings
  price: number
  chg_pct: number
  gap_pct: number
  rvol: number | null
  atr_pct: number
  atr_rs: number
  or_low: number
  or_high: number
  or_done: boolean
  day_high: number
  day_low: number
  ema_state: "bull" | "bear" | "mixed" | string
  ema_rsi: number | null
  ema_cross: string | null
  ema_cross_age: number | null
  side: "LONG" | "SHORT" | string
  status: string
  state: PlanState
  /** When the stock joined the list: the 5-minute close at which its RVOL first reached the scan's bar ("10:10"). */
  listed_at?: string | null
  /** The 5-minute candle that first crossed the range ("10:20"): when the trade started. */
  break_at?: string | null
  /** RVOL at the 5-minute close just before the breakout candle: how loud the stock was as it broke out. */
  break_rvol?: number | null
  /** RVOL at each 5-minute close from 09:30 ([["09:30", 1.2], …]): the page lists the stock for its own RVOL setting. */
  rv?: [string, number][]
  /** Set from the 20-second price pulse between scans (livePlan): the live price and what it means for the plan. */
  live?: { at: string; breaking?: "up" | "down" | null; /** past the stop, before the candle that says so */ stop_touched?: boolean }
  /** its first trade is over and it is out of its range again, this side: the levels are this break's (orb-second.ts current()) */
  again?: "up" | "down"
  entry: number
  /** the stop now: the ORB page's plans raise it as the Ts are reached (lib/orb-second.ts) */
  stop: number
  /** the page's plans only: the first stop, the highest T reached, and the exit's price and time */
  stop0?: number
  top?: number
  out?: number | null
  out_at?: string | null
  /** the page's plans: the next T */
  target: number
  risk_per_share: number
  qty: number
  lot: number | null
  max_loss: number
  candles?: Candle[]
}

export interface Row {
  symbol: string
  price: number
  chg_pct: number
  gap_pct: number
  rvol: number
  atr_pct: number
  or_low: number | null
  or_high: number | null
  ema_state: string | null
  ema_rsi: number | null
  orb_side: string | null
  banned: boolean
  passed: boolean
  why: string
}

export interface ScanResult {
  config: ScanConfig
  picks: Plan[]
  all: Row[]
  saved: string
  info: {
    day: string
    as_of: string
    universe: number
    with_data: number
    passed: number
    banned: string[]
    passed_long: number
    passed_short: number
    states: Partial<Record<PlanState, number>>
    replay: boolean
    market_open: boolean
    source: string
    source_note: string
    data_time: string
  }
}

/** The settings a person changes on this page. Everything else keeps the server's default. */
export type Settings = Pick<ScanConfig, "universe" | "min_rvol" | "atr_min" | "atr_max" | "top" | "capital" | "risk_pct" | "target_r">

/** Volume at least this many times the usual; 0 = any: every stock that broke its range, earliest first. */
export type Volume = 0 | 2 | 3 | 5
/** The page's six filters (user, 24 Dec 2026: "remove the unnecessery ones and make some sensible filters but limited") and
 *  the search. All applied in the page. */
export interface Filters {
  q: string
  plan_from: PlanTime // the 15-minute candle that sets the range, by its end: 09:30 = 09:15–09:30, 09:45 = 09:30–09:45
  volume: Volume
  sides: "mixed" | "long" | "short"
  show: Show
  max_stop: number // the first stop at most this % from the entry; 0 = any
  trend: boolean // buys only in an up-trend, sells only in a down-trend (the scan's 15-minute EMA 9/21 + RSI)
}

/** The droplet saves the ORB scan once a quarter hour (aitrader/publisher.py): its run starts a minute after each
 *  15-minute close and the scan is saved about 2 minutes later. When the next one should be there after a scan made
 *  at ``asOf`` ("12:47" → "13:03"); null after the day's last run (15:16). */
export function nextScanAt(asOf: string | undefined): string | null {
  const m = asOf?.match(/^(\d{1,2}):(\d{2})/)
  if (!m) return null
  const next = (Math.floor((Number(m[1]) * 60 + Number(m[2])) / 15) + 1) * 15 + 3
  if (next > 15 * 60 + 20) return null
  return `${String(Math.floor(next / 60)).padStart(2, "0")}:${String(next % 60).padStart(2, "0")}`
}

/** Milliseconds from now until ``hhmm`` today in IST (negative once it has passed); null without a time. */
export function msUntilIst(hhmm: string | null): number | null {
  if (!hhmm) return null
  const [h, m] = hhmm.split(":").map(Number)
  const now = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour12: false })
  const [nh, nm, ns] = now.split(":").map(Number)
  return ((h * 60 + m) * 60 - (nh * 3600 + nm * 60 + ns)) * 1000
}

/** A card's listing for the page's own RVOL bar: the first 5-minute close at that RVOL, and "too late" if the stock had
 *  already broken out by then (aitrader/scanner.py plan() does the same for the server's bar). */
function listedFor(p: Plan, bar: number): Plan {
  if (!p.rv?.length) return { ...p, listed_at: bar > 0 ? null : p.listed_at } // an older scan: no curve to read
  const listed = p.rv.find(([, v]) => v >= bar)?.[0] ?? null
  const late = !!(p.or_done && p.break_at && listed && listed > p.break_at && !p.status.includes("too narrow"))
  if (!late) return { ...p, listed_at: listed }
  const word = p.side === "LONG" ? `above ${p.rng ?? "OR"} high` : `below ${p.rng ?? "OR"} low`
  return {
    ...p,
    listed_at: listed,
    state: "late",
    stop: p.stop0 ?? p.stop, // never in the trade: its stop never moved
    status: `broke ${word} at ${p.break_at}, before it was listed at ${listed} (RVOL reached ${bar} only then): not a trade from this list, don't chase`,
  }
}

/** How far the first stop is from the entry, in % of the entry; null before there are levels. */
export function riskOf(p: Pick<Plan, "entry" | "stop" | "stop0">): number | null {
  const d = Math.abs(p.entry - (p.stop0 ?? p.stop))
  return !(p.entry > 0) || Number.isNaN(d) ? null : (100 * d) / p.entry
}

function filterOk(p: Plan, f: Pick<Filters, "max_stop" | "trend">): boolean {
  if (f.trend && p.ema_state !== (p.side === "LONG" ? "bull" : "bear")) return false
  return !(f.max_stop > 0 && (riskOf(p) ?? 0) > f.max_stop) // no levels yet: stays
}

/** The 20-second price pulse (publisher.py, "/api/orb/pulse": [last, day high, day low] a stock) on today's cards. */
export interface Pulse {
  day: string
  at: string
  px: Record<string, [number, number, number]>
}

function livePlan(p: Plan, q: Pulse): Plan {
  const x = q.px[p.symbol]
  if (!x || p.is_index) return p
  // the day's high and low say "it broke" only for a range that starts at the open; the 09:30–09:45 range can sit
  // inside the first candle's, so there the last price alone decides
  const [last, high, low] = p.rng && p.rng !== "OR" ? [x[0], x[0], x[0]] : x
  const prev = p.price / (1 + p.chg_pct / 100)
  const live: Plan["live"] = { at: q.at }
  let steps: Partial<Plan> = {}
  if (p.or_done && p.state === "wait") {
    live.breaking = high >= p.or_high + 0.05 ? "up" : low <= p.or_low - 0.05 ? "down" : null
    if (live.breaking) {
      // until now the side was only a guess from the gap: the break says which one it is, and with it the entry and the
      // stop (the same in android/src/lib/orb.ts)
      const long = live.breaking === "up"
      const [entry, stop] = long ? [p.or_high + 0.05, p.or_low] : [p.or_low - 0.05, p.or_high]
      steps = { side: long ? "LONG" : "SHORT", entry: Math.round(entry * 100) / 100, stop, stop0: stop, target: stepAt(entry, long, 1), status: `broke ${long ? "above" : "below"} its range in the live prices (${q.at.slice(0, 5)}); the next scan confirms it` }
    }
  }
  if (p.state === "active" && p.entry > 0) {
    const long = p.side === "LONG"
    live.stop_touched = long ? last <= p.stop : last >= p.stop
    // the day's high is from after the break: before it no price was above the range (a sell: its low)
    const top = Math.max(p.top ?? 0, stepsTo(p.entry, long, long ? high : low))
    if (top > (p.top ?? 0)) steps = { top, stop: raisedStop(p.entry, p.stop, long, top), target: stepAt(p.entry, long, top + 1) }
  }
  return { ...p, ...steps, price: last, chg_pct: prev > 0 ? 100 * (last / prev - 1) : p.chg_pct, live }
}

/**
 * The scan of every stock, as the page's settings see it: RVOL ≥ the setting and ATR inside the range (each card's
 * listing and "too late" recomputed for that RVOL), loudest first; or, with "All breakouts", every stock that broke its
 * range or is breaking it now, earliest first. Then today's live prices, if any. The counts the page shows are recomputed to match.
 */
/** A plan sized for the page's capital and risk a trade, as aitrader/scanner.py plan(): shares = capital × risk% ÷
 *  (entry − stop), capped so that shares × entry stays within the capital (no leverage). The saved scan is sized for
 *  ₹2,00,000 at 1 %; the card's value, risk and money follow from these shares. */
function sized(p: Plan, s: Pick<Settings, "capital" | "risk_pct">): Plan {
  const risk = Math.abs(p.entry - (p.stop0 ?? p.stop))
  if (p.is_index || !(risk > 0) || !(p.entry > 0)) return p
  const qty = Math.max(0, Math.min(Math.floor((s.capital * s.risk_pct) / 100 / risk), Math.floor(s.capital / p.entry)))
  return { ...p, qty, max_loss: qty ? Math.round(qty * risk) : 0 }
}

/** The scan calls a trade squared off at 15:14 "active" (its status line says it is over): "closed" here, so the page,
 *  its counts and its filters don't show finished trades as running. */
export const settled = (p: Plan): Plan => (p.state === "active" && p.status.includes("squared off at") ? { ...p, state: "closed" } : p)

/** What the trade made, or is making, in % of the entry: the exit's price, or the live one while it is in. No trade
 *  (waiting, forming, too late, skipped): null. */
export function madeOf(p: Plan): number | null {
  if (p.again || !(p.entry > 0) || !["target", "stopped", "active", "closed"].includes(p.state)) return null // out again: no trade on this break
  return (100 * (p.side === "LONG" ? 1 : -1) * ((p.state === "active" ? p.price : (p.out ?? p.price)) - p.entry)) / p.entry
}

export function forSettings(
  r: ScanResult | undefined,
  s: Pick<Settings, "min_rvol" | "atr_min" | "atr_max" | "capital" | "risk_pct">,
  f: Pick<Filters, "max_stop" | "trend" | "volume">,
  q?: Pulse,
) {
  if (!r) return r
  // as it stands now: the live prices, then a finished trade's stock out of its range again as that new break; the filters
  // (side, stop within, with the trend) and the shares go by that
  const now = (p: Plan) => current(q && q.day === r.info.day ? livePlan(p, q) : p)
  const at = (p: Plan) => p.break_at ?? "99" // breaking out now: no time yet, the latest
  const kept = r.picks.map(settled).filter((p) => filterOk(now(p), f))
  const picks = (f.volume === 0
    ? kept.map(now).filter((p) => p.break_at || p.live?.breaking).sort((a, b) => at(a).localeCompare(at(b)) || a.symbol.localeCompare(b.symbol))
    : kept.filter((p) => (p.rvol ?? -1) >= s.min_rvol && p.atr_pct >= s.atr_min && p.atr_pct <= s.atr_max).map((p) => now(listedFor(p, s.min_rvol)))
  ).map((p) => sized(p, s))
  const states: Partial<Record<PlanState, number>> = {}
  for (const p of picks) states[p.state] = (states[p.state] ?? 0) + 1
  const passed_long = picks.filter((p) => p.side === "LONG").length
  // "Who is close" by the page's own volume and range settings: the saved scan asks for every stock, so it "passes" all
  const all = f.volume === 0
    ? r.all
    : r.all.map((x) => {
        const why = [
          x.passed ? "" : x.why,
          (x.rvol ?? 0) < s.min_rvol ? `RVOL ${(x.rvol ?? 0).toFixed(1)} < ${s.min_rvol}` : "",
          x.atr_pct != null && x.atr_pct < s.atr_min ? `ATR ${x.atr_pct.toFixed(1)}% too quiet` : "",
          x.atr_pct != null && x.atr_pct > s.atr_max ? `ATR ${x.atr_pct.toFixed(1)}% too wild` : "",
        ].filter(Boolean)
        return { ...x, passed: x.passed && why.length === 0, why: [...new Set(why)].join("; ") }
      })
  return { ...r, picks, all, info: { ...r.info, passed: picks.length, passed_long, passed_short: picks.length - passed_long, states } }
}

export const NO_FILTERS: Filters = { q: "", plan_from: "09:30", volume: 5, sides: "mixed", show: "all", max_stop: 0, trend: false }

/** How many filters hide something (the search counts as one). The range and the volume are always a choice. */
export function activeFilters(f: Filters) {
  return (f.q.trim() ? 1 : 0) + (f.sides !== "mixed" ? 1 : 0) + (f.show !== "all" ? 1 : 0) + (f.max_stop > 0 ? 1 : 0) + (f.trend ? 1 : 0)
}

/** The saved filters, also those of before 24 Dec 2026 (their volume was among the settings). */
export function readFilters(saved: Record<string, unknown>, old: Record<string, unknown>): Filters {
  const v = saved.volume ?? (saved.breakouts ? 0 : typeof old.min_rvol === "number" ? (old.min_rvol >= 5 ? 5 : old.min_rvol >= 3 ? 3 : 2) : NO_FILTERS.volume)
  return {
    ...NO_FILTERS,
    plan_from: isPlanTime(saved.plan_from) ? saved.plan_from : "09:30",
    volume: ([0, 2, 3, 5] as const).find((x) => x === v) ?? NO_FILTERS.volume,
    sides: saved.sides === "long" || saved.sides === "short" ? saved.sides : "mixed",
    show: SHOWS.find((x) => x === saved.show) ?? "all",
    max_stop: [1, 2, 3].find((x) => x === saved.max_stop) ?? 0,
    trend: saved.trend === true,
  }
}

/** What the page asks the server for, whatever the filters: the one scan of every stock it saves (server/aitrader/cloud.py). */
export const EVERY_STOCK = { universe: "fno", min_rvol: 0, atr_min: 0, atr_max: 100, top: 0, capital: 200_000, risk_pct: 1, target_r: 2, ema_filter: "off", ema_tf: "15m", min_gap: 0, min_price: 100, range_color: "off", range_to: "", sides: "mixed", states: "" } as const

/**
 * The 15-minute candle that sets the range, by the time it ends: 09:30 = 09:15–09:30 (the opening range), 09:45 =
 * 09:30–09:45 alone (user, 23 Dec 2026; 10:00 and 10:30 removed). Backtest 2020–26, RVOL ≥ 5, ATR 2.5–6 %
 * (server/runs/orb_0945_study.py), R a trade after slippage, before charges / total R over 7 years: both are positive
 * every year and equal within the noise (95 %: 0.055–0.132 and 0.074–0.153).
 */
export const PLAN_TIMES = [
  { t: "09:30", from: "09:15", r: 0.093, total: 333, recommended: true },
  { t: "09:45", from: "09:30", r: 0.114, total: 422, recommended: false },
] as const
export type PlanTime = (typeof PLAN_TIMES)[number]["t"]
export const isPlanTime = (v: unknown): v is PlanTime => PLAN_TIMES.some((x) => x.t === v)

/** The chosen side of every passing plan, loudest first. */
export const onSide = (plans: Plan[], f: Pick<Filters, "sides">) => (f.sides === "mixed" ? plans : plans.filter((p) => p.side === f.sides.toUpperCase()))

export const matches = (q: string, symbol: string) => !q.trim() || symbol.toLowerCase().includes(q.trim().toLowerCase())

/** The rule behind each volume: 5× is the tested one, with its daily range of 2.5–6 % (ROADMAP.md, phase 1); the others use the
 *  paper portfolio's 1.5–6 %. Every stock that passes is a trade; shares are for ₹2,00,000 at 1 % risk. */
export const settingsFor = (v: Volume): Settings => ({ universe: "fno", min_rvol: v || 2, atr_min: v === 5 ? 2.5 : 1.5, atr_max: 6, top: 0, capital: 200_000, risk_pct: 1, target_r: 2 })

/**
 * Intraday equity charges for one round trip, discount-broker pricing.
 * Same formula as aitrader/scan_backtest.py charges(), so the page and the backtest agree.
 */
export function charges(buyValue: number, sellValue: number) {
  const brokerage = Math.min(20, 0.0003 * buyValue) + Math.min(20, 0.0003 * sellValue)
  const txn = 0.0000297 * (buyValue + sellValue)
  const sebi = 10e-7 * (buyValue + sellValue)
  const stt = 0.00025 * sellValue
  const stamp = 0.00003 * buyValue
  const gst = 0.18 * (brokerage + txn + sebi)
  return brokerage + txn + sebi + stt + stamp + gst
}

/** ₹ at a price, after charges, for the plan's shares. */
export function moneyAt(p: Plan) {
  const long = p.side !== "SHORT"
  return (exit: number) => {
    const buy = (long ? p.entry : exit) * p.qty
    const sell = (long ? exit : p.entry) * p.qty
    const cost = charges(buy, sell)
    const gross = (long ? exit - p.entry : p.entry - exit) * p.qty
    return { gross, cost, net: gross - cost }
  }
}

/** ₹ outcomes of a plan at its target and at its stop, after charges. */
export function planMoney(p: Plan) {
  const at = moneyAt(p)
  const win = at(p.target)
  const loss = at(p.stop)
  return { win, loss, value: p.entry * p.qty, costShare: win.gross > 0 ? win.cost / win.gross : 1 }
}

/** Run scans on demand; keeps the last good result while a new one is running. */
export function useScan(settings: typeof EVERY_STOCK) {
  const [result, setResult] = useState<ScanResult>()
  const [busy, setBusy] = useState<false | "refresh" | "filter">(false)
  const [error, setError] = useState<string>()
  const [ranAt, setRanAt] = useState<Date>()
  const inFlight = useRef(false)
  const latest = useRef(settings)
  latest.current = settings

  /**
   * filter  = re-run the rules on the candles the server already holds for today (seconds; loads them if it has none)
   * refresh = fetch today's newest candles first (Groww: about 2 minutes)
   */
  const run = useCallback(async (mode: "refresh" | "filter") => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(mode)
    setError(undefined)
    try {
      // filter: seconds once the server holds today's candles (the first load of the day: 1–3 min); refresh: a Groww download
      const d = await fetchJson<ScanResult & { error?: string }>(
        "/api/scan",
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...latest.current, cached: mode === "filter" }) },
        mode === "filter" ? 240_000 : 420_000,
      )
      if (d.error) throw new Error(d.error)
      setResult(d as ScanResult)
      setRanAt(new Date())
      void save(scanKey(latest.current), d) // a reload shows it at once
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }, [])

  /** Show the last scan saved in the browser for these settings; returns its age in ms (Infinity if none). */
  const restore = useCallback(async () => {
    const s = await load<ScanResult>(scanKey(latest.current))
    if (s) {
      setResult(s.value)
      setRanAt(new Date(s.at))
    }
    return age(s)
  }, [])

  return { result, busy, error, ranAt, run, restore }
}

const scanKey = (s: object) => `scan:${JSON.stringify(s)}`
