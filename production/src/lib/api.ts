import { useEffect, useRef, useState } from "react"

import { ANON, BASE, CLOUD, cloudFetch, snapshotKey } from "./cloud"
import { listenBoard } from "./live"
import { age, load, save } from "./store"

/*
 * Shapes served by the AITrader scanner server (aitrader/scanner_server.py).
 * In dev, Vite proxies /api to http://127.0.0.1:8766 (see vite.config.ts).
 */

export interface Pick {
  sym: string
  name: string
  industry: string
  close: number
  chg: number
  score: number
  signals: string[]
  trend: string
  beta: number | null
  fno: boolean
  lot: number | null
  stop: number | null
  target: number | null
  atr: number | null
  weekly_provisional?: boolean
  sell_below?: number | null
}

export interface TopPicks {
  status: string
  error?: string | null
  asof?: string
  built?: string
  stocks?: number
  forming?: boolean
  buy?: Pick[]
  sell?: Pick[]
}

export interface JournalSetup {
  key: string
  name: string
  setup: { tf: number; side: string; rule: string; market: boolean; min_risk: number }
  closed: number
  open: number
  win: number | null // fraction 0..1
  avg: number | null // % net a trade
  total: number | null // % net summed
  open_avg: number | null
}

export interface JournalTrade {
  setup: string
  sym: string
  name?: string
  side: "long" | "short"
  sig: string
  entry_time: string | null
  entry: number | null
  stop: number
  target: number
  status: "open" | "closed" | string
  exit_time: string | null
  exit: number | null
  why: string
  ret: number | null // % gross
  net: number | null // % after charges
  risk: number
  updated: string
}

export interface Journal {
  ok: boolean
  since: string | null
  last_pass: string | null
  error: string | null
  setups: JournalSetup[]
  trades: JournalTrade[]
}

export interface SignalStatus {
  status: string
  error: string | null
  asof: string | null
}

export type Remote<T> = { state: "loading" } | { state: "ready"; data: T; at: Date } | { state: "offline"; error: string; last?: T }

/**
 * fetch + JSON with a time limit. The server answers some requests only after it has downloaded today's candles
 * from Groww (1–3 minutes, longer when Groww rate-limits), and queues others behind that download, so a page must
 * not wait forever: after `ms` it gets an error that says why.
 */
export async function fetchJson<T>(url: string, init: RequestInit = {}, ms = 30_000): Promise<T> {
  if (CLOUD && url.startsWith("/api/")) return cloudFetch<T>(url, init, ms) // the website: saved answers, no server
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(ms) })
  } catch (err) {
    if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new Error(
        `The server did not answer within ${Math.round(ms / 1000)} s. It is probably busy downloading today's candles from Groww (slow when Groww rate-limits); try again in a minute.`,
      )
    }
    throw new Error("Cannot reach the scanner server on :8766. Is `aitrader scan` running?")
  }
  const body = await res.json().catch(() => null)
  if (!res.ok && !(body && typeof body === "object")) throw new Error(`${res.status} ${res.statusText}`)
  return body as T
}

/** Fetch JSON now and every `everyMs`; keeps the last good value when a poll fails. */
/**
 * Fetch ``url`` now and every ``everyMs``. ``url`` null = do not fetch (yet).
 * ``persist`` (default on): the last answer is kept in the browser's store, so a reload shows it at once and the
 * next download waits until it is ``everyMs`` old: reloading the page does not download it again.
 */
export function usePoll<T>(url: string | null, everyMs: number, persist = true): Remote<T> {
  const [value, setValue] = useState<Remote<T>>({ state: "loading" })
  const last = useRef<T | undefined>(undefined)

  useEffect(() => {
    if (url == null) return
    const u = url
    const key = `poll:${u}`
    let alive = true
    let id: number | undefined
    let first: number | undefined
    const ctrl = new AbortController()
    async function tick() {
      try {
        const data = await fetchJson<T>(u, { signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(30_000)]) }, 30_000)
        last.current = data
        if (persist) void save(key, data)
        if (alive) setValue({ state: "ready", data, at: new Date() })
      } catch (err) {
        if (!alive || ctrl.signal.aborted) return
        setValue({ state: "offline", error: err instanceof Error ? err.message : String(err), last: last.current })
      }
    }
    void (async () => {
      let wait = 0
      if (persist) {
        const s = await load<T>(key)
        if (!alive) return
        if (s) {
          last.current = s.value
          setValue({ state: "ready", data: s.value, at: new Date(s.at) })
          wait = Math.max(0, everyMs - age(s))
        }
      }
      if (wait === 0) void tick()
      first = window.setTimeout(() => {
        void tick() // also after a load that fetched at once: without it the first refresh came at twice everyMs
        id = window.setInterval(tick, everyMs)
      }, wait || everyMs)
    })()
    // the server says this board was just saved (events.py board.updated, on the live channel): read it now
    const k = snapshotKey(u)
    const off = CLOUD && BASE && ANON ? listenBoard(BASE, ANON, (m) => m.key === k && void tick()) : undefined
    return () => {
      off?.()
      alive = false
      ctrl.abort()
      window.clearTimeout(first)
      window.clearInterval(id)
    }
  }, [url, everyMs, persist])

  return value
}

export function dataOf<T>(r: Remote<T>): T | undefined {
  return r.state === "ready" ? r.data : r.state === "offline" ? r.last : undefined
}
