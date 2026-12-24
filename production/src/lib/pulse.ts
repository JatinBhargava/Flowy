import { createContext, useEffect, useMemo, useState } from "react"

import { dataOf, usePoll } from "@/lib/api"
import { ANON, BASE } from "@/lib/cloud"
import { fold, type Live, listen, overlay } from "@/lib/live"

/** The droplet's live prices (aitrader/publisher.py pulse, "/api/orb/pulse", with live_px.py's feed): [last, day high, day low]. */
export interface Pulse {
  day: string
  at: string
  px: Record<string, [number, number, number]>
}

/**
 * The pulse with Groww's live prices laid over it (lib/live.ts: every second in market hours, while the page is in view); the
 * 20-second snapshot underneath stays, and is all there is when the live channel is quiet or down.
 */
export function useLivePulse(on = true): Pulse | undefined {
  const snap = dataOf(usePoll<Pulse>(on ? "/api/orb/pulse" : null, 20_000, false))
  const [live, setLive] = useState<Live>()
  const [seen, setSeen] = useState(() => typeof document === "undefined" || document.visibilityState === "visible")
  useEffect(() => {
    const look = () => setSeen(document.visibilityState === "visible")
    document.addEventListener("visibilitychange", look)
    return () => document.removeEventListener("visibilitychange", look)
  }, [])
  useEffect(() => {
    if (!on || !seen || !BASE || !ANON) return
    return listen(BASE, ANON, (m) => setLive((prev) => fold(prev, m)))
  }, [on, seen])
  return useMemo(() => overlay(snap, live), [snap, live])
}

/** Today's pulse, live; undefined on another day or when there is none. */
export function usePulse(on = true): Pulse | undefined {
  const [today] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }))
  const p = useLivePulse(on)
  return p && p.day === today ? p : undefined
}

/** Just the last prices, {sym: price}, for tables that show an open position's price now. */
export function useLastPrices(on = true): Record<string, number> | null {
  const p = usePulse(on)
  return useMemo(() => (p ? Object.fromEntries(Object.entries(p.px).map(([s, v]) => [s, v[0]])) : null), [p])
}

/** Last prices for the trade tables below a provider (the Watchlist): open positions show them, with their P&L. */
export const LivePrices = createContext<Record<string, number> | null>(null)
