// copied from the website by scripts/strings.mjs (npm run strings): do not edit
import type { Plan, PlanState, ScanResult } from "./orb"

/*
 * The 09:45 plan (user, 23 Dec 2026): the range is the 09:30–09:45 candle alone, and only a break after 09:45 counts.
 * Worked out in the page from the scan's own 5-minute candles, because the website saves one scan (the 09:30 one) and
 * the past days are kept the same way. The rules are aitrader/scanner.py's analyse() and plan(), line for line: with the
 * range 09:15–09:30 this gives the server's own plans.
 */

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
const round2 = (v: number) => Math.round(v * 100) / 100
const rs = (v: number) => `₹${v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signed = (v: number) => `${v >= 0 ? "+" : "-"}${Math.abs(v).toFixed(1)}`

export function planOnRange(p: Plan, from: string, to: string, targetR: number, stopAtr: number): Plan {
  const bars = p.candles ?? []
  const [start, end] = [mins(from), mins(to)]
  const rng = `${from}–${to}`
  const inside = bars.filter((c) => mins(c.t) >= start && mins(c.t) < end)
  const base: Plan = { ...p, rng, live: undefined, break_at: null, break_rvol: null }
  // complete only once the range's last candle is in, as on the server
  if (!inside.length || mins(inside[inside.length - 1].t) < end - 5)
    // no levels yet: the 09:30 plan's must not stand in for them
    return { ...base, or_low: NaN, or_high: NaN, entry: NaN, stop: NaN, target: NaN, risk_per_share: NaN, qty: 0, max_loss: 0, or_done: false, or_color: null, side: p.gap_pct >= 0 ? "LONG" : "SHORT", state: "forming", status: `range ${rng} forming (known at ${to})` }

  const hi = Math.max(...inside.map((c) => c.h))
  const lo = Math.min(...inside.map((c) => c.l))
  const [o, c] = [inside[0].o, inside[inside.length - 1].c]
  const after = bars.filter((b) => mins(b.t) >= end)
  const up = after.findIndex((b) => b.h > hi)
  const dn = after.findIndex((b) => b.l < lo)
  const long = up >= 0 && (dn < 0 || up <= dn) ? true : dn >= 0 ? false : p.gap_pct >= 0
  const cap = stopAtr * p.atr_rs
  const levels = (buy: boolean) => {
    const entry = buy ? hi + 0.05 : lo - 0.05
    const stop = buy ? Math.max(lo, entry - cap) : Math.min(hi, entry + cap)
    const risk = Math.abs(entry - stop)
    return { entry, stop, risk, target: buy ? entry + targetR * risk : entry - targetR * risk }
  }
  const { entry, stop, risk, target } = levels(long)
  const sign = long ? 1 : -1
  const k = long ? up : dn
  const word = long ? `above ${rng} high` : `below ${rng} low`

  let state: PlanState
  let status: string
  if (risk <= 0.1 * (p.atr_rs || 0)) {
    state = "skip"
    status = `${rng} range too narrow (under 0.1 ATR: bad data or hardly traded), no real stop: skip`
  } else {
    // walk the candles from the break; within one candle the stop is taken first (the cautious reading)
    let out: "waiting" | "open" | "stopped" | "target" = "waiting"
    let at = ""
    for (const b of after) {
      if (out === "waiting") {
        if (long ? b.h < entry : b.l > entry) continue
        out = "open"
      }
      if (long ? b.l <= stop : b.h >= stop) out = "stopped"
      else if (long ? b.h >= target : b.l <= target) out = "target"
      if (out !== "open") {
        at = b.t
        break
      }
    }
    const ended = mins(bars[bars.length - 1].t) + 5 >= 15 * 60 + 15
    const moved = (sign * (p.price - entry)) / risk
    if (out === "waiting" && ended) {
      state = "skip"
      status = `no break of the ${rng} range: day over`
    } else if (out === "waiting") {
      const [b, s] = [levels(true), levels(false)]
      state = "wait"
      status = `inside the ${rng} range, waiting for a break: buy above ${rs(b.entry)} (stop ${rs(b.stop)}, target ${rs(b.target)}) or short below ${rs(s.entry)} (stop ${rs(s.stop)}, target ${rs(s.target)}), whichever breaks first`
    } else if (out === "open" && ended) {
      const px = bars.find((b) => b.t === "15:10")?.c ?? p.price // the 15:10 candle closes at 15:15
      state = "closed"
      status = `broke ${word} · squared off at 15:14 (${signed((sign * (px - entry)) / risk)}R): trade over`
    } else if (out === "target") {
      state = "target"
      status = `broke ${word} · target hit at ${at} (+${targetR}R): trade over, don't re-enter`
    } else if (out === "stopped") {
      state = "stopped"
      status = `broke ${word}, then stopped out at ${at} (−1R): trade over`
    } else if (p.price >= lo && p.price <= hi) {
      state = "skip"
      status = `broke ${word} but fell back inside the range: failed breakout, skip`
    } else if (moved > 1) {
      state = "late"
      status = `broke ${word} · already ${moved.toFixed(1)}R past entry: too late, don't chase`
    } else {
      state = "active"
      status = `broke ${word} · in progress, now ${signed(moved)}R from entry`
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
    entry: round2(entry),
    stop: round2(stop),
    target: round2(target),
    risk_per_share: round2(risk),
    state,
    status,
    break_at,
    break_rvol: break_at ? (p.rv?.find(([t]) => t === break_at)?.[1] ?? null) : null,
  }
}

/** The saved scan with every stock re-planned on the ``minutes`` that end at ``to`` ("09:45" → 09:30–09:45). A stock
 *  that got no plan (F&O ban, low price) has no candles here, so its range is left out rather than shown from 09:15. */
export function rescan(r: ScanResult | undefined, to: string, minutes = 15): ScanResult | undefined {
  if (!r) return r
  const from = hhmm(mins(to) - minutes)
  const picks = r.picks.map((p) => (p.is_index ? p : planOnRange(p, from, to, r.config.target_r, r.config.stop_atr)))
  const by = new Map(picks.map((p) => [p.symbol, p]))
  const all = r.all.map((x) => {
    const p = by.get(x.symbol)
    return p?.or_done ? { ...x, or_low: p.or_low, or_high: p.or_high, orb_side: p.break_at ? p.side : null } : { ...x, or_low: null, or_high: null, orb_side: null }
  })
  return { ...r, picks, all, config: { ...r.config, range_to: to } }
}
