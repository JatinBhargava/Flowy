/*
 * NIFTY 50, NIFTY BANK, NIFTY FIN SERVICE intraday (aitrader/index_intraday.py): the ORB plan and MTF Pullback state,
 * computed by the same code as the stocks. Indices have no volume, so no RVOL: the ORB plan is a reference, not the
 * tested rule; an index is traded through futures or options.
 */
import { usePoll } from "./api"
import { FRESH_MS } from "./store"
import type { Plan } from "./scanner"

export interface IndexIntraday<G = unknown> {
  ok: boolean
  error: string | null
  as_of: string | null
  market_open: boolean
  orb: (Plan & { is_index: true })[]
  gfs15: (G & { is_index: true })[]
}

// what people type → the index it means (spaces ignored)
const ALIASES: Record<string, string[]> = {
  "NIFTY 50": ["NIFTY", "NIFTY50", "NSEI", "INDEX"],
  "NIFTY BANK": ["BANKNIFTY", "NIFTYBANK", "BANK", "INDEX"],
  "NIFTY FIN SERVICE": ["FINNIFTY", "NIFTYFIN", "FINSERVICE", "FIN", "INDEX"],
}

/** Search for indices: "BANKNIFTY", "bank nifty", "fin" and "index" all find what you mean. */
export function indexMatches(q: string, name: string) {
  const t = q.replace(/\s+/g, "").toUpperCase()
  if (!t) return true
  return name.replace(/\s+/g, "").toUpperCase().includes(t) || (ALIASES[name] ?? []).some((a) => a.includes(t) || t.includes(a))
}

/** Could this search mean an index? (3+ letters, so typing a stock name does not download the index candles.) */
export function looksLikeIndex(q: string) {
  const t = q.replace(/\s+/g, "")
  return t.length >= 3 && Object.keys(ALIASES).some((n) => indexMatches(t, n))
}

/** The index views, downloaded at most every 15 minutes (kept in the browser between visits). ``enabled`` false = no download. */
export function useIndexIntraday<G = unknown>(enabled = true) {
  return usePoll<IndexIntraday<G>>(enabled ? "/api/index/intraday" : null, FRESH_MS)
}
