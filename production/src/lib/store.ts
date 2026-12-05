/*
 * The browser's own database (IndexedDB) as a small key → value store, so a page reload shows the last data at once
 * instead of downloading it again. Every value is saved with the time it arrived; callers decide when it is too old
 * (FRESH_MS: 15 minutes for live data). Any failure (private mode, storage full) just means "not saved".
 */
import { fetchJson } from "./api"

export const FRESH_MS = 15 * 60_000

const DB = "aitrader"
const STORE = "kv"
let dbp: Promise<IDBDatabase> | null = null

function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    dbp.catch(() => (dbp = null))
  }
  return dbp
}

export interface Saved<T> {
  at: number // ms since epoch, when it was saved
  value: T
}

export async function load<T>(key: string): Promise<Saved<T> | undefined> {
  try {
    const d = await db()
    return await new Promise((resolve) => {
      const req = d.transaction(STORE).objectStore(STORE).get(key)
      req.onsuccess = () => resolve(req.result as Saved<T> | undefined)
      req.onerror = () => resolve(undefined)
    })
  } catch {
    return undefined
  }
}

export async function save<T>(key: string, value: T): Promise<void> {
  try {
    const d = await db()
    await new Promise<void>((resolve) => {
      const tx = d.transaction(STORE, "readwrite")
      tx.objectStore(STORE).put({ at: Date.now(), value } satisfies Saved<T>, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    })
  } catch {
    /* not saved: the next visit downloads it */
  }
}

export const KEEP_MS = 7 * 24 * 3_600_000

/**
 * Delete saved copies older than ``maxAge`` (default 7 days): every chart, analysis and settings combination opened
 * gets its own entry, so without this the store only grows. Run once when the app starts; returns how many went.
 */
export async function sweep(maxAge = KEEP_MS): Promise<number> {
  try {
    const d = await db()
    return await new Promise<number>((resolve) => {
      let gone = 0
      const tx = d.transaction(STORE, "readwrite")
      const req = tx.objectStore(STORE).openCursor()
      req.onsuccess = () => {
        const c = req.result
        if (!c) return
        const at = (c.value as Partial<Saved<unknown>> | undefined)?.at
        if (typeof at !== "number" || Date.now() - at > maxAge) {
          c.delete()
          gone++
        }
        c.continue()
      }
      tx.oncomplete = () => resolve(gone)
      tx.onerror = () => resolve(gone)
      tx.onabort = () => resolve(gone)
    })
  } catch {
    return 0
  }
}

/** An answer worth keeping: not marked ok: false, no error, not still building. */
const goodAnswer = (v: unknown) => {
  const o = v as { ok?: boolean; error?: unknown; status?: string; loading?: boolean } | null
  return !!o && o.ok !== false && !o.error && o.status !== "running" && !o.loading
}

/** Age of a saved value in ms (Infinity when there is none). */
export const age = (s?: Saved<unknown>) => (s ? Date.now() - s.at : Infinity)

/**
 * GET ``url`` as JSON, from the browser's store when it is younger than ``maxAge`` (default 15 minutes);
 * otherwise downloaded and saved. Use for data opened on demand: a stock's chart, an analysis.
 */
export async function fetchCached<T>(url: string, maxAge = FRESH_MS, timeoutMs = 60_000, ok: (v: T) => boolean = goodAnswer): Promise<T> {
  const s = await load<T>(url)
  if (s && age(s) < maxAge) return s.value
  const v = await fetchJson<T>(url, {}, timeoutMs)
  if (ok(v)) void save(url, v) // never keep an error answer
  return v
}
