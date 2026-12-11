import { createContext, useMemo, useState } from "react"

import { dataOf, usePoll } from "@/lib/api"

/** The droplet's 20-second live prices (aitrader/publisher.py pulse, "/api/orb/pulse"): [last, day high, day low]. */
export interface Pulse {
  day: string
  at: string
  px: Record<string, [number, number, number]>
}

/** Today's pulse, re-read every 20 s while ``on``; undefined on another day or when there is none. */
export function usePulse(on = true): Pulse | undefined {
  const [today] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }))
  const p = dataOf(usePoll<Pulse>(on ? "/api/orb/pulse" : null, 20_000, false))
  return p && p.day === today ? p : undefined
}

/** Just the last prices, {sym: price}, for tables that show an open position's price now. */
export function useLastPrices(on = true): Record<string, number> | null {
  const p = usePulse(on)
  return useMemo(() => (p ? Object.fromEntries(Object.entries(p.px).map(([s, v]) => [s, v[0]])) : null), [p])
}

/** Last prices for the trade tables below a provider (the Watchlist): open positions show them, with their P&L. */
export const LivePrices = createContext<Record<string, number> | null>(null)
