import { useCallback, useEffect, useState } from "react"

import { CLOUD, cloudFetch } from "./cloud"
import { FRESH_MS, age, load as loadSaved, save } from "./store"

/*
 * The daily signal board (aitrader/signal_board.py): every NIFTY 500 stock with its swing, EMA, golden cross,
 * RSI+MA, MTF pullback (monthly / weekly / daily RSI) and RSI-divergence states. Rebuilt by the server after 16:15.
 *
 * Read from the server's JSON route /api/board (the RSI-divergence page it was once read from was removed, 18 Dec
 * 2026)
 * (`const DATA = {...};`), once per session (~14 MB), and shared by every page that needs it.
 * If a JSON route `/api/board` is ever added, it is used first.
 */

export type DivState = "none" | "armed" | "signal" | "holding" | "closed"

export interface DivVariant {
  tf: "weekly" | "daily"
  pivot: number
  style: "fixed" | "trail"
  partial: boolean
  bar_day: string
  rsi: number | null
  sma10: number | null
  vol_ratio: number | null
  sell_below: number | null
  sell_for: string
  close: number
  state: DivState
  score?: number
  grade?: "strong" | "medium" | "weak"
  rsi_gain?: number
  price_change?: number
  rsi1?: number
  rsi2?: number
  p1?: [string, number]
  p2?: [string, number]
  neck?: number
  left?: number // armed: days left to trigger
  cancel?: number // armed: cancelled below this price
  rsi_ok?: boolean
  entry_day?: string
  entry?: number
  exit?: number
  stop?: number
  ret?: number
  bars?: number
  max_bars?: number
  reason?: string
  reason_text?: string
  hist: { n: number; win: number | null; avg: number | null; strong_n: number; strong_avg: number | null }
}

export interface BoardRow {
  sym: string
  name: string
  industry: string
  day: string
  close: number
  atr: number
  beta: number | null
  chg: number
  vol: number
  hi52: number
  lot: number | null
  stale?: boolean
  ema: { state: string; rsi: number; bull: boolean; bear: boolean; ret?: number; days?: number }
  golden: { state: string; gap: number; vs200: number }
  rsima: { state: string; rsi: number; ma: number }
  gfs: { m: number | null; w: number | null; d: number | null; d_prev: number | null }
  swing: Record<string, { state: string; rsi_ok: boolean; vol_ok: boolean }>
  /** RSI-divergence states: no longer built (removed 18 Dec 2026) */
  rsidiv?: Record<string, DivVariant>
}

export interface Board {
  key: string
  asof: string
  built: string
  universe: number
  missing: number
  rows: BoardRow[]
}

let cache: Promise<Board> | null = null

async function fetchBoard(): Promise<Board> {
  if (CLOUD) return cloudFetch<Board>("/api/board", {}, 90_000)
  try {
    const r = await fetch("/api/board", { signal: AbortSignal.timeout(10_000) })
    if (r.ok && r.headers.get("content-type")?.includes("json")) {
      const d = await r.json()
      if (d?.rows) return d as Board
    }
  } catch {
    /* fall through to the page */
  }
  const html = await fetch("/__aitrader/signals", { signal: AbortSignal.timeout(90_000) })
    .then((r) => r.text())
    .catch(() => {
      throw new Error("The board did not load within 90 s. Is the scanner server running and not busy? Try Reload board.")
    }) // proxied to the server (vite.config.ts)
  const start = html.indexOf("const DATA = ")
  if (start < 0) {
    // the server shows a "building the board" page while it scans
    throw new Error(
      html.includes("Signal board") ? "The board is being built (a few minutes after 16:15). Try again shortly." : "No board data on /signals",
    )
  }
  const end = html.indexOf("\n", start)
  const raw = html
    .slice(start + "const DATA = ".length, end)
    .trim()
    .replace(/;$/, "")
  const d = JSON.parse(raw) as Board | null
  if (!d?.rows) throw new Error("The board is not built yet.")
  return d
}

/**
 * The board, shared by the pages. A reload shows the copy saved in the browser at once; it is downloaded again only
 * when that copy is older than 15 minutes (in the background, the old board stays on screen), or on `reload`.
 */
export function useBoard() {
  const [board, setBoard] = useState<Board>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(true)

  const load = useCallback((force = false) => {
    let alive = true
    setLoading(true)
    setError(undefined)
    void (async () => {
      if (!force && !cache) {
        const saved = await loadSaved<Board>(KEY)
        if (!alive) return
        if (saved) {
          setBoard(saved.value)
          if (age(saved) < FRESH_MS) {
            cache = Promise.resolve(saved.value)
            setLoading(false)
            return
          }
        }
      }
      if (force || !cache) {
        cache = fetchBoard()
        cache.then((b) => save(KEY, b)).catch(() => {})
      }
      cache
        .then((b) => alive && setBoard(b))
        .catch((e) => {
          cache = null
          if (alive) setError(e instanceof Error ? e.message : String(e))
        })
        .finally(() => alive && setLoading(false))
    })()
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => load(), [load])
  return { board, error, loading, reload: () => void load(true) }
}

const KEY = "board"

/** Board key for an RSI-divergence variant: w5ot = weekly, swing 5, first low only, trailing exit. */
export const divKey = (tf: "w" | "d", pivot: number, firstOnly: boolean, trail: boolean) => `${tf}${pivot}${firstOnly ? "o" : ""}${trail ? "t" : ""}`
