/*
 * Live futures volume, the orders waiting on both sides (user, 1 Jan 2027: "can't we get ask and bid ratio or color in chart?") and the
 * estimated delta, which the page no longer shows: the feed is too slow for it. Of NIFTY and BANK NIFTY (user, 31 Dec 2026: "how to get volume and delta volume live?";
 * server: aitrader/index_delta.py, "/api/index/delta"). Volumes in lots.
 */
/** [the candle's start, close, volume, delta (null where the feed does not add up to the candle), 1 rose / -1 fell / 0, bid/ask ratio]; older saves end at the delta */
export type DeltaBar = [string, number, number, number | null, (1 | 0 | -1)?, (number | null)?]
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
  /** lots waiting to be bought and sold at the last look */
  orders?: { buy: number; sell: number; ratio: number; at: string }
  bars: DeltaBar[]
}
export interface IndexDelta { ok: boolean; day: string; at: string; rows: DeltaRow[] }
