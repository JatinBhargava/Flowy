/**
 * "RSI moving up from its last lows".
 *   lows   = the last `count` swing lows of RSI inside the last `lookback` bars. A swing low is lower than the
 *            `pivot` bars before it and not above the (up to `pivot`) bars after it, so a dip one bar ago counts.
 *            If the window has no swing low, its lowest value stands in.
 *   rising = RSI now is at least `minRise` above the latest low, did not fall on the latest bar, and
 *            (with `higherLows`) there are `count` lows and each is higher than the one before.
 * `i`, `low`, `rise` and `bars` refer to the latest low.
 */
export interface FromLow {
  lows: { i: number; v: number }[] // oldest first
  higher: boolean // every low above the one before
  i: number
  low: number
  e: number
  now: number
  rise: number
  bars: number
  rising: boolean
}

export interface RiseRule {
  lookback: number
  minRise: number
  count?: number
  higherLows?: boolean
  pivot?: number
}

export const DEFAULT_RISE: Required<RiseRule> = { lookback: 50, minRise: 3, count: 3, higherLows: true, pivot: 2 }

export function fromLow(values: (number | null | undefined)[], rule: RiseRule = DEFAULT_RISE): FromLow | null {
  const { lookback, minRise, count, higherLows, pivot } = { ...DEFAULT_RISE, ...rule }
  let e = values.length - 1
  while (e >= 0 && values[e] == null) e--
  if (e < 2) return null
  const now = values[e] as number
  const prev = values[e - 1]
  const start = Math.max(0, e - lookback)

  const swings: { i: number; v: number }[] = []
  for (let k = start; k < e; k++) {
    const v = values[k]
    if (v == null) continue
    let ok = true
    for (let j = Math.max(start, k - pivot); j < k && ok; j++) if (values[j] != null && (values[j] as number) <= v) ok = false
    for (let j = k + 1; j <= Math.min(e, k + pivot) && ok; j++) if (values[j] != null && (values[j] as number) < v) ok = false
    if (ok && k - start >= 1) swings.push({ i: k, v })
  }
  let lows = swings.slice(-count)
  if (!lows.length) {
    // no swing low in the window: use its lowest value
    let i = -1
    let low = Infinity
    for (let k = start; k < e; k++) {
      const v = values[k]
      if (v != null && v <= low) {
        low = v
        i = k
      }
    }
    if (i < 0) return null
    lows = [{ i, v: low }]
  }
  const last = lows[lows.length - 1]
  const higher = lows.every((l, k) => k === 0 || l.v > lows[k - 1].v)
  const rise = now - last.v
  const rising = rise >= minRise && prev != null && now >= prev && (!higherLows || (lows.length >= count && higher))
  return { lows, higher, i: last.i, low: last.v, e, now, rise, bars: e - last.i, rising }
}

/** What an RSI 14 value usually means, in words. */
export function rsiWords(v: number) {
  if (v >= 70) return "very strong (often called overbought)"
  if (v >= 60) return "strong: buyers in control"
  if (v >= 50) return "mildly positive"
  if (v >= 40) return "mildly weak"
  if (v >= 30) return "weak: sellers in control"
  return "very weak (often called oversold)"
}
