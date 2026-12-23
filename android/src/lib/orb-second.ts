// copied from the website by scripts/strings.mjs (npm run strings): do not edit
import type { Plan, PlanState, ScanResult } from "./orb"

/*
 * The ORB page's plans, worked out in the page from the saved scan's own 5-minute candles, for the 09:15–09:30 range and
 * for the 09:30–09:45 candle alone (user, 23 Dec 2026), and for past days too. The side, the break and "too narrow" are
 * aitrader/scanner.py's; the levels are the page's own percent rule (user, 24 Dec 2026: "stop using r concept for now 1%
 * up from the breakout means 1T then 2T so on so forth"), the same as aitrader/orb_steps.py. Change them together:
 *   stop    the other end of the range candle
 *   T1 T2   1 %, 2 % … from the breakout price; nothing is sold there
 *   raise   at T2 the stop moves to the breakout price, at T3 to T1 …, from the next candle on
 *   out     at the stop, or squared off at 15:14
 */
const STEP = 1
const BACK = 2

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
const round2 = (v: number) => Math.round(v * 100) / 100
const rs = (v: number) => `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}%`

/** The price of Tn from the breakout price; n = 0: the breakout price itself. */
export const stepAt = (entry: number, long: boolean, n: number) => round2(entry * (1 + ((long ? 1 : -1) * n * STEP) / 100))
/** The highest T a price has reached. */
export const stepsTo = (entry: number, long: boolean, px: number) => Math.max(0, Math.floor(((long ? 1 : -1) * (px / entry - 1) * 100) / STEP + 1e-9))
/** The stop once ``top`` was reached; it never moves back. */
export function raisedStop(entry: number, stop: number, long: boolean, top: number) {
  if (top < BACK) return stop
  const s = stepAt(entry, long, top - BACK)
  return long ? Math.max(stop, s) : Math.min(stop, s)
}
/** The three Ts worth showing: T1–T3, then the last one reached and the next two. */
export function stepsShown(entry: number, long: boolean, top = 0) {
  const from = Math.max(1, top - 1)
  return [from, from + 1, from + 2].map((n) => ({ n, price: stepAt(entry, long, n), hit: n <= top }))
}
/** Where a trade that ended on a raised stop was sold: the T, or 0 for the breakout price. */
export const outStep = (top: number) => Math.max(0, top - BACK)

export function planOnRange(p: Plan, from: string, to: string): Plan {
  const bars = p.candles ?? []
  const [start, end] = [mins(from), mins(to)]
  const first = from === "09:15"
  const name = first ? "OR" : `${from}–${to} range`
  const rng = first ? "OR" : `${from}–${to}`
  const inside = bars.filter((c) => mins(c.t) >= start && mins(c.t) < end)
  const base: Plan = { ...p, rng, live: undefined, break_at: null, break_rvol: null, top: 0, out: null, out_at: null }
  // complete only once the range's last candle is in, as on the server
  if (!inside.length || mins(inside[inside.length - 1].t) < end - 5 || (first && !p.or_done))
    // no levels yet: the saved scan's must not stand in for them
    return { ...base, or_low: NaN, or_high: NaN, entry: NaN, stop: NaN, stop0: NaN, target: NaN, risk_per_share: NaN, qty: 0, max_loss: 0, or_done: false, or_color: null, side: p.gap_pct >= 0 ? "LONG" : "SHORT", state: "forming", status: `range ${from}–${to} forming (known at ${to})` }

  const hi = Math.max(...inside.map((c) => c.h))
  const lo = Math.min(...inside.map((c) => c.l))
  const [o, c] = [inside[0].o, inside[inside.length - 1].c]
  const after = bars.filter((b) => mins(b.t) >= end && mins(b.t) < 15 * 60 + 15) // squared off by then: later candles are not the trade's
  const up = after.findIndex((b) => b.h > hi)
  const dn = after.findIndex((b) => b.l < lo)
  const long = up >= 0 && (dn < 0 || up <= dn) ? true : dn >= 0 ? false : p.gap_pct >= 0
  const levels = (buy: boolean) => (buy ? { entry: round2(hi + 0.05), stop: round2(lo) } : { entry: round2(lo - 0.05), stop: round2(hi) })
  const { entry, stop: stop0 } = levels(long)
  const sign = long ? 1 : -1
  const k = long ? up : dn
  const word = long ? `above ${rng} high` : `below ${rng} low`
  const pc = (px: number) => signed(100 * sign * (px / entry - 1))

  let state: PlanState
  let status: string
  let stop = stop0
  let top = 0
  let out: number | null = null
  let out_at: string | null = null
  if (Math.abs(entry - stop0) <= 0.1 * (p.atr_rs || 0)) {
    state = "skip"
    status = `${name} too narrow (under 0.1 ATR: bad data or hardly traded), no real stop: skip`
  } else {
    // walk the candles from the break; within one candle the stop is taken first (the cautious reading)
    let inTrade = false
    for (const b of after) {
      const opened = inTrade // a later candle can open beyond the stop
      if (!inTrade) {
        if (long ? b.h < entry : b.l > entry) continue
        inTrade = true
      }
      if (long ? b.l <= stop : b.h >= stop) {
        out = opened ? (long ? Math.min(b.o, stop) : Math.max(b.o, stop)) : stop
        out_at = b.t
        break
      }
      top = Math.max(top, stepsTo(entry, long, long ? b.h : b.l))
      stop = raisedStop(entry, stop, long, top)
    }
    const ended = mins(bars[bars.length - 1].t) + 5 >= 15 * 60 + 15
    const best = top ? ` · T${top} hit` : ""
    if (!inTrade && ended) {
      state = "skip"
      status = `no break of the ${name}: day over`
    } else if (!inTrade) {
      const [b, s] = [levels(true), levels(false)]
      state = "wait"
      status = `inside the ${name}, waiting for a break: buy above ${rs(b.entry)} (stop ${rs(b.stop)}) or short below ${rs(s.entry)} (stop ${rs(s.stop)}), whichever breaks first`
    } else if (out != null && top < BACK) {
      state = "stopped"
      status = `broke ${word}${best}, then stopped out at ${out_at} (${pc(out)}): trade over`
    } else if (out != null) {
      const n = outStep(top)
      state = n ? "target" : "closed"
      status = `broke ${word}${best}, then out at ${n ? `T${n}` : "the entry price"} at ${out_at} (${pc(out)}): trade over`
    } else if (ended) {
      out = bars.find((b) => b.t === "15:10")?.c ?? p.price // the 15:10 candle closes at 15:15
      out_at = "15:14"
      state = "closed"
      status = `broke ${word}${best} · squared off at 15:14 (${pc(out)}): trade over`
    } else {
      state = "active"
      status = `broke ${word} at ${after[k].t}: in the trade` // the live T and stop are on the row: a sentence from the saved candles would lag them
    }
  }
  const break_at = k >= 0 ? after[k].t : null
  return {
    ...base,
    or_low: lo,
    or_high: hi,
    or_done: true,
    or_color: c < o ? "red" : c > o ? "green" : "flat",
    side: long ? "LONG" : "SHORT",
    entry,
    stop,
    stop0,
    top,
    out,
    out_at,
    target: stepAt(entry, long, top + 1),
    risk_per_share: round2(Math.abs(entry - stop0)),
    state,
    status,
    break_at,
    break_rvol: break_at ? (p.rv?.find(([t]) => t === break_at)?.[1] ?? null) : null,
  }
}

/** The ORB page's "Show" filter (user, 24 Dec 2026: "make some sensible filters but limited"; "add one more na, past 1%"). */
export type Show = "all" | "enter" | "past" | "trade" | "done"
export const SHOWS: Show[] = ["all", "enter", "past", "trade", "done"]

/*
 * "Can enter" (user, 24 Dec 2026: "no matter when or after how many times if it breaks its range show it ... not touched 1%
 * but outside breakout range"; "as a trading master fix this orb conditions and consider my request"):
 *   - out of the range now, either side, at most ENTER_WITHIN % past the breakout level; further out: "Past 1%"
 *   - whatever happened before: a stop, a T reached, a break the other way. A finished trade's stock out again is a new
 *     break (current()): its side, entry, stop and Ts are that break's, the first trade's result stays in its status
 *   - until LAST_ENTRY: a trade is squared off at 15:14, too soon after for one taken later to get anywhere
 * Only the first break of the day is the tested rule; a later one is not.
 */
export const ENTER_WITHIN = 1
export const LAST_ENTRY = "15:00"
const OVER: PlanState[] = ["target", "stopped", "closed"]

/** The time of the plan's price: the live pulse's, else the end of its last 5-minute candle; null without either. */
export function asOf(p: Plan): string | null {
  if (p.live?.at) return p.live.at.slice(0, 5)
  const c = p.candles
  return c?.length ? hhmm(mins(c[c.length - 1].t) + 5) : null
}
/** Too late for a new entry: from LAST_ENTRY on, and on a past day. */
export const tooLate = (p: Plan) => (asOf(p) ?? "") >= LAST_ENTRY

/** The side a stock is out of its range on now. ``past``: false (the default) at most ENTER_WITHIN % past the breakout
 *  level, true further out, null either. Null inside the range, without one, or too late. */
export function outside(p: Plan, past: boolean | null = false): "up" | "down" | null {
  if (!p.or_done || p.state === "skip" || !(p.or_high > 0) || !(p.price > 0) || tooLate(p)) return null
  const [up, dn] = [p.or_high + 0.05, p.or_low - 0.05]
  const side = p.price >= up ? "up" : p.price <= dn ? "down" : null
  if (!side || past == null) return side
  const level = side === "up" ? up : dn
  return (100 * Math.abs(p.price - level)) / level > ENTER_WITHIN === past ? side : null
}

/** A plan as it stands now: a stock whose trade is over (or at its stop in the live prices) and that is out of its range
 *  again is a new break, with that break's side, entry, stop and Ts, and ``again`` set; else the plan as it is. */
export function current(p: Plan): Plan {
  const over = OVER.includes(p.state) || (p.state === "active" && !!p.live?.stop_touched)
  const side = over ? outside(p, null) : null
  if (!side) return p
  const long = side === "up"
  const entry = round2(long ? p.or_high + 0.05 : p.or_low - 0.05)
  const stop0 = long ? p.or_low : p.or_high
  const top = stepsTo(entry, long, p.price) // the Ts it is past now
  const out = p.state === "active" ? p.stop : (p.out ?? p.price)
  const made = p.entry > 0 ? (100 * (p.side === "LONG" ? 1 : -1) * (out - p.entry)) / p.entry : 0
  const how = p.state === "active" ? "at its stop now" : p.state === "stopped" ? `stopped out at ${p.out_at}` : p.state === "target" ? `out at T${outStep(p.top ?? 0)} at ${p.out_at}` : `out at ${p.out_at}`
  return {
    ...p,
    again: side,
    side: long ? "LONG" : "SHORT",
    entry,
    stop0,
    stop: raisedStop(entry, stop0, long, top),
    top,
    target: stepAt(entry, long, top + 1),
    risk_per_share: round2(Math.abs(entry - stop0)),
    status: `first trade (${p.side === "LONG" ? "buy" : "sell"} from ${rs(p.entry)}): ${how} (${signed(made)}) · now ${long ? "above" : "below"} its range again: a new break, ${long ? "buy above" : "sell below"} ${rs(entry)}, stop ${rs(stop0)} (not the tested rule: that is the day's first break)`,
  }
}

/** "enter": before the break (the range still forming, or waiting), or out of the range now by at most 1 %; "past":
 *  further out; "trade": in its first trade; "done": the first trade is over. */
export function shown(p: Plan, show: Show): boolean {
  if (show === "enter") {
    if (p.state === "forming" || (p.state === "wait" && !p.live?.breaking && !tooLate(p))) return true
    return outside(p) != null
  }
  if (show === "past") return outside(p, true) != null
  if (show === "trade") return p.state === "active" && !p.again
  return show === "all" || OVER.includes(p.state) || !!p.again
}

/** The saved scan with every stock re-planned on the ``minutes`` that end at ``to`` ("09:30" → 09:15–09:30, "09:45" → 09:30–09:45). A stock
 *  that got no plan (F&O ban, low price) has no candles here, so its range is left out rather than shown from 09:15. */
export function rescan(r: ScanResult | undefined, to: string, minutes = 15): ScanResult | undefined {
  if (!r) return r
  const from = hhmm(mins(to) - minutes)
  const picks = r.picks.map((p) => (p.is_index ? p : planOnRange(p, from, to)))
  if (from === "09:15") return { ...r, picks } // the opening range: the saved rows are already on it
  const by = new Map(picks.map((p) => [p.symbol, p]))
  const all = r.all.map((x) => {
    const p = by.get(x.symbol)
    return p?.or_done ? { ...x, or_low: p.or_low, or_high: p.or_high, orb_side: p.break_at ? p.side : null } : { ...x, or_low: null, or_high: null, orb_side: null }
  })
  return { ...r, picks, all, config: { ...r.config, range_to: to } }
}
