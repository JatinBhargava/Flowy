/*
 * Cloud mode (the public website): built with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY set, the app has no
 * server to call. A scheduled job (server/aitrader/cloud.py, run by GitHub Actions) saves each answer the pages need
 * to the Supabase table "snapshots", keyed by the URL the page asks for; big ones go to the public bucket "flowy".
 * The anon key can only read. The jobs also save what a click opens (stock charts, each tracked stock's Analysis, past
 * Watchlist days: cloud.py follow_ups); only answers built from your own input (Holdings) need the local server.
 */

import { tt } from "./i18n";
import { tableFor } from "./tables";

export const BASE = (
  import.meta.env.VITE_SUPABASE_URL as string | undefined
)?.replace(/\/$/, "");
export const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY as
  string | undefined;

export const CLOUD = !!(BASE && ANON);

export const LOCAL_ONLY =
  "The website saves this only for the stocks and settings its scheduled jobs cover, and this one isn't among them yet. It works when AITrader runs on your computer.";

// the ORB page's default filters; a scan with others is saved under a key that names them (server/aitrader/cloud.py)
const SCAN_DEFAULT = { min_rvol: 5, atr_min: 2.5, atr_max: 6 } as const;

/**
 * The snapshot key for a request: same as server/aitrader/cloud.py snapshot_key, minus cache-busting parameters. An ORB
 * scan with other volume / range filters than the default carries them in its key, so the website answers each setting
 * with the scan run for it (or says it has none), never with the default scan.
 */
export function snapshotKey(
  url: string,
  method = "GET",
  body?: BodyInit | null,
): string {
  const u = new URL(url, "http://x");
  for (const p of ["n", "force"]) u.searchParams.delete(p);
  const path =
    u.pathname + (u.searchParams.size ? `?${u.searchParams.toString()}` : "");
  if (method.toUpperCase() !== "POST") return path;
  if (path === "/api/scan" && typeof body === "string") {
    let b: Record<string, unknown> = {};
    try {
      b = JSON.parse(body);
    } catch {
      /* not JSON: the plain key */
    }
    const f = (Object.keys(SCAN_DEFAULT) as (keyof typeof SCAN_DEFAULT)[]).map(
      (k) => [k, Number(b[k] ?? SCAN_DEFAULT[k])] as const,
    );
    if (f.some(([k, v]) => v !== SCAN_DEFAULT[k]))
      return `POST ${path}?` + f.map(([k, v]) => `${k}=${String(v)}`).join("&");
  }
  return `POST ${path}`;
}

/** Settings the website has a saved ORB scan for: the default, volume 2 with the default range, and the RVOL ≥ 2 book's. */
export const SCAN_SAVED_FOR =
  "any volume and daily range: the page filters the one saved scan of every stock";

/** What the page asked for, from Supabase. Throws LOCAL_ONLY when no job saves it. */
export async function cloudFetch<T>(
  url: string,
  init: RequestInit = {},
  ms = 30_000,
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const key = snapshotKey(url, method, init.body);
  // signed in: the account's token (needed once supabase/auth.sql locks the data); else the public key, as before
  const { accessToken } = await import("@/lib/auth");
  const token = await accessToken();
  const headers = { apikey: ANON!, Authorization: `Bearer ${token ?? ANON}` };
  // its own table (lib/tables.ts); a row saved before the split, or a table not made yet: snapshots
  const read = async (table: string) => {
    const q = `${BASE}/rest/v1/${table}?select=data,built_at&key=eq.${encodeURIComponent(key)}`;
    let res: Response;
    try {
      res = await fetch(q, { headers, signal: AbortSignal.timeout(ms) });
    } catch {
      throw new Error(
        "Cannot reach the data store (Supabase). Check your connection and try again.",
      );
    }
    if (res.status === 404 && table !== "snapshots") return [];
    if (!res.ok) throw new Error(`Data store: ${res.status} ${res.statusText}`);
    return (await res.json()) as { data: unknown; built_at: string }[];
  };
  const table = tableFor(key);
  let rows = await read(table);
  if (!rows.length && table !== "snapshots") rows = await read("snapshots");
  if (!rows.length)
    throw new Error(
      key.startsWith("POST /api/scan?")
        ? tt(
            "The website saves the ORB scan only for {0}. Choose one of those, or run AITrader on your computer for other settings.",
            { 0: tt(SCAN_SAVED_FOR) },
          )
        : LOCAL_ONLY,
    );
  const data = rows[0].data as { $file?: string } | null;
  if (data && typeof data === "object" && "$file" in data && data.$file) {
    const f = token
      ? await fetch(
          `${BASE}/storage/v1/object/authenticated/flowy/${data.$file}`,
          { headers, signal: AbortSignal.timeout(Math.max(ms, 90_000)) },
        )
      : await fetch(`${BASE}/storage/v1/object/public/flowy/${data.$file}`, {
          signal: AbortSignal.timeout(Math.max(ms, 90_000)),
        });
    if (!f.ok) throw new Error(`Data store file: ${f.status} ${f.statusText}`);
    return (await f.json()) as T;
  }
  return data as T;
}
