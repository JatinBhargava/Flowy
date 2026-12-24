// copied from the website by scripts/strings.mjs (npm run strings): do not edit
/*
 * Where a saved answer is kept, by how long it is needed (supabase/split.sql), the same as the server's
 * server/aitrader/cloud.py table_for. The app copies this file (android/scripts/strings.mjs).
 *   stock_pages  one stock's page (?sym=)
 *   day_history  one day's answer (?day= / ?d=)
 *   snapshots    the live boards and the clock's marks
 * Until the split is applied, or for rows saved before it, the readers fall back to snapshots.
 */
export type Table = "snapshots" | "stock_pages" | "day_history"

export function tableFor(key: string): Table {
  if (key.startsWith("clock:")) return "snapshots"
  if (/[?&](sym|symbol)=/.test(key)) return "stock_pages"
  if (/[?&](day|d)=/.test(key)) return "day_history"
  return "snapshots"
}
