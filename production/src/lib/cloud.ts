/*
 * Cloud mode (the public website): built with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY set, the app has no
 * server to call. A scheduled job (server/aitrader/cloud.py, run by GitHub Actions) saves each answer the pages need
 * to the Supabase table "snapshots", keyed by the URL the page asks for; big ones go to the public bucket "flowy".
 * The anon key can only read. The jobs also save what a click opens (stock charts, each tracked stock's Analysis, past
 * Watchlist days: cloud.py follow_ups); only answers built from your own input (Holdings) need the local server.
 */

const BASE = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "")
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const CLOUD = !!(BASE && ANON)

export const LOCAL_ONLY =
  "The website saves this only for the stocks and settings its scheduled jobs cover, and this one isn't among them yet. It works when AITrader runs on your computer."

/** The snapshot key for a request: same as server/aitrader/cloud.py snapshot_key, minus cache-busting parameters. */
export function snapshotKey(url: string, method = "GET"): string {
  const u = new URL(url, "http://x")
  for (const p of ["n", "force"]) u.searchParams.delete(p)
  const path = u.pathname + (u.searchParams.size ? `?${u.searchParams.toString()}` : "")
  return method.toUpperCase() === "POST" ? `POST ${path}` : path
}

/** What the page asked for, from Supabase. Throws LOCAL_ONLY when no job saves it. */
export async function cloudFetch<T>(url: string, init: RequestInit = {}, ms = 30_000): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase()
  const key = snapshotKey(url, method)
  const headers = { apikey: ANON! }
  const q = `${BASE}/rest/v1/snapshots?select=data,built_at&key=eq.${encodeURIComponent(key)}`
  let res: Response
  try {
    res = await fetch(q, { headers, signal: AbortSignal.timeout(ms) })
  } catch {
    throw new Error("Cannot reach the data store (Supabase). Check your connection and try again.")
  }
  if (!res.ok) throw new Error(`Data store: ${res.status} ${res.statusText}`)
  const rows = (await res.json()) as { data: unknown; built_at: string }[]
  if (!rows.length) throw new Error(LOCAL_ONLY)
  const data = rows[0].data as { $file?: string } | null
  if (data && typeof data === "object" && "$file" in data && data.$file) {
    const f = await fetch(`${BASE}/storage/v1/object/public/flowy/${data.$file}`, { signal: AbortSignal.timeout(Math.max(ms, 90_000)) })
    if (!f.ok) throw new Error(`Data store file: ${f.status} ${f.statusText}`)
    return (await f.json()) as T
  }
  return data as T
}
