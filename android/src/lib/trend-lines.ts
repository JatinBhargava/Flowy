// copied from the website by scripts/strings.mjs (npm run strings): do not edit
/*
 * Trend lines on RSI (user, 28 Dec 2026: "what are trend lines and can we place that on rsi chart?"): the latest falling
 * line through two highs, the later one lower, and the latest rising line through two lows, the later one higher. Only to
 * look at: no signal comes from them. The app copies this file (android/scripts/strings.mjs).
 *
 *     turn     a high (low) with EACH candles on both sides lower (higher): known only EACH candles later
 *     line     two turns next to each other that no RSI value crosses before the second one is known
 *     break    the first candle after that whose RSI is beyond the line: the line ends there; else it runs to the last candle
 */
export const EACH = 3
export interface TrendLine {
  kind: "falling" | "rising"
  i1: number
  v1: number
  i2: number
  v2: number
  /** where it ends: the candle that broke it, or the last one */
  end: number
  vEnd: number
  broken: boolean
}

export function trendLines(rsi: (number | null)[]): TrendLine[] {
  return (["falling", "rising"] as const).flatMap((kind) => {
    const s = kind === "falling" ? 1 : -1 // the lows are the highs of the RSI turned over
    const v = rsi.map((x) => (x == null ? null : s * x))
    const turns: number[] = []
    for (let i = EACH; i < v.length - EACH; i++) {
      const at = v[i]
      if (at == null) continue
      let ok = true
      for (let k = 1; k <= EACH && ok; k++) {
        const a = v[i - k]
        const b = v[i + k]
        ok = a != null && b != null && a < at && b <= at // two equal highs side by side: the first
      }
      if (ok) turns.push(i)
    }
    for (let k = turns.length - 1; k > 0; k--) {
      const [i1, i2] = [turns[k - 1], turns[k]]
      const [a, b] = [v[i1]!, v[i2]!]
      if (b >= a) continue
      const line = (i: number) => a + ((b - a) * (i - i1)) / (i2 - i1)
      const beyond = (i: number) => i !== i2 && v[i] != null && v[i]! > line(i) + 1e-6 // touching it is not a break
      let i = i1 + 1
      while (i <= i2 + EACH && !beyond(i)) i++
      if (i <= i2 + EACH) continue // crossed before it could be drawn
      while (i < v.length && !beyond(i)) i++
      const broken = i < v.length
      const end = broken ? i : v.length - 1
      return [{ kind, i1, v1: s * a, i2, v2: s * b, end, vEnd: s * line(end), broken }]
    }
    return []
  })
}
