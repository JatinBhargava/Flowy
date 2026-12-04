/*
 * The daily picks job (aitrader/picks.py) as served by GET /api/picks. Suggestions only: nothing is traded.
 */

export type Horizon = "today" | "swing" | "long"
export type Evidence = "edge" | "thin" | "nifty" | "screen"

export interface Why {
  points: number
  label: string
  evidence: Evidence | null
}

export interface Pick {
  sym: string
  name: string
  industry: string
  close: number
  horizon: Horizon
  score: number
  evidence: Evidence | null
  why: Why[]
  actionable?: boolean
  rsi?: { m: number | null; w: number | null; d: number | null }
  lows?: { lows: number[]; now: number; rise: number; rising: boolean } | null
  vs200?: number | null
  hi52?: number | null
  plan?: {
    side?: string
    entry?: number
    stop?: number
    target?: number
    qty?: number
    max_loss?: number
    state?: string
    status?: string
    sell_below?: number | null
    exit_rule?: string
  }
}

export interface IndexView {
  name: string
  symbol: string
  kind: "market" | "sector"
  asof: string
  close: number
  chg: number | null
  chg_1m: number | null
  chg_3m: number | null
  vs200: number
  golden: boolean
  trend: "up" | "down" | "mixed"
  rsi: { m: number; w: number; d: number }
  lows: { lows: number[]; now: number; rise: number; rising: boolean } | null
  wlows: { lows: number[]; now: number; rise: number; rising: boolean } | null
  rsidiv: string | null
  signals: string[]
}

export interface PickDay {
  indices?: IndexView[]
  date: string
  asof?: string
  built?: string
  board_built?: string
  today_built?: string
  today_info?: { day?: string; as_of?: string; passed?: number; market_open?: boolean }
  today?: Pick[]
  swing?: Pick[]
  long?: Pick[]
}

export interface RecordRow {
  day: string
  horizon: "swing" | "long"
  sym: string
  score: number
  from: number
  now: number
  ret: number
  nifty: number | null
  vs_nifty: number | null
}

export interface PicksResponse {
  ok: boolean
  status: string
  error: string | null
  days: string[]
  picks: PickDay | null
  evidence: Record<Evidence, string>
  record: {
    summary: {
      swing: { picks: number; avg: number | null; won: number | null; vs_nifty: number | null }
      long: { picks: number; avg: number | null; won: number | null; vs_nifty: number | null }
      today: { picks: number; targets: number; stops: number }
    }
    rows: RecordRow[]
    today: { day: string; sym: string; state: string; status: string }[]
  }
}

export const HORIZON: Record<Horizon, { title: string; sub: string; empty: string }> = {
  today: {
    title: "Today",
    sub: "Intraday · ORB candidate rules (RVOL ≥ 5, ATR 2.5–6%)",
    empty: "No ORB plan yet. The list fills after the opening range, from 09:35 on trading days.",
  },
  swing: {
    title: "Short term",
    sub: "Days to weeks · GFS rules and your RSI screen",
    empty: "No stock meets the short-term rules today. Doing nothing is also a position.",
  },
  long: {
    title: "Longer term",
    sub: "Weeks to months · RSI-Divergence weekly, long-term trend",
    empty: "No stock meets the long-term rules today.",
  },
}

export const EVIDENCE_LABEL: Record<Evidence, { short: string; cls: string }> = {
  edge: { short: "Tested edge", cls: "bg-olive/25 ring-1 ring-olive" },
  thin: { short: "Thin edge", cls: "bg-mustard/30 ring-1 ring-mustard" },
  nifty: { short: "Beat NIFTY", cls: "bg-tan/40 ring-1 ring-tan" },
  screen: { short: "Untested screen", cls: "border border-dashed border-[var(--outline)] bg-card" },
}
