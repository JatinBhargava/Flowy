/*
 * Live futures volume and estimated delta of NIFTY and BANK NIFTY (user, 31 Dec 2026: "how to get volume and delta volume live?";
 * server: aitrader/index_delta.py, "/api/index/delta"). Volumes in lots.
 */
/** [the candle's start, close, volume, delta: null where the feed does not add up to the candle] */
export type DeltaBar = [string, number, number, number | null]
export interface DeltaRow {
  name: string
  sym: string
  expiry: string
  lot: number
  px: number
  volume: number
  /** today's volume so far over the usual by this time */
  usual?: number
  /** bought less sold since `since`; null: no estimate */
  delta: number | null
  since: string | null
  /** candles after `since` without a delta */
  missing: number
  read: "up_up" | "up_down" | "down_up" | "down_down" | "flat" | null
  oi?: { now: number; chg: number }
  bars: DeltaBar[]
}
export interface IndexDelta { ok: boolean; day: string; at: string; rows: DeltaRow[] }

/** The delta added up candle by candle; null before the first and where a candle has none (the sum goes on after it). */
export function running(bars: DeltaBar[]): (number | null)[] {
  let sum = 0
  return bars.map((b) => (b[3] == null ? null : (sum += b[3])))
}
