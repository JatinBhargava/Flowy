import type { DaySignal, Row } from "./boards";

/** The website's sorting of the board (production/src/pages/rsi60.tsx). "rsi" is the server's order: passing first. */
export const SORTS = [
  ["rsi", "5-min RSI"], ["delta_pct", "Potential %"], ["delta_rs", "Potential ₹"], ["sym", "Stock"], ["open", "Open"], ["now", "Now"], ["rsi_m", "Monthly"], ["rsi_w", "Weekly"],
  ["rsi_d", "Daily"], ["since", "Since"], ["entry", "Entry"], ["sl", "Stop loss"], ["target", "Target"], ["odds", "Odds"],
] as const;
export type Sort = (typeof SORTS)[number][0];
export type Dir = "asc" | "desc";
export const firstDir = (s: Sort): Dir => (s === "rsi" || s === "sym" || s === "since" ? "asc" : "desc");

/** The gap from entry to target, in % or ₹; null without levels. */
export function delta(x: Row, unit: "pct" | "rs"): number | null {
  if (!x.all || x.entry == null || x.target == null) return null;
  return unit === "rs" ? x.target - x.entry : (100 * (x.target - x.entry)) / x.entry;
}
/** The same gap for one of the day's signals, as it was when the signal came; null on an old board without its target. */
export function signalDelta([, entry, hit, , exit, target]: DaySignal, unit: "pct" | "rs"): number | null {
  const t = target ?? (hit === "target" ? exit : null);
  if (t == null) return null;
  return unit === "rs" ? Math.round(100 * (t - entry)) / 100 : (100 * (t - entry)) / entry; // to the paisa: a gap of ₹30 is ≥ 30
}
function value(x: Row, by: Sort): number | string | null {
  switch (by) {
    case "delta_pct": return delta(x, "pct");
    case "delta_rs": return delta(x, "rs");
    case "sym": return x.sym;
    case "open": return x.open;
    case "now": return x.chg;
    case "rsi_m": case "rsi_w": case "rsi_d": return x[by];
    case "since": return x.all ? x.since : null;
    case "entry": case "sl": case "target": return x.all ? (x[by] ?? null) : null;
    case "odds": return x.all ? (x.p_target ?? null) : null;
    default: return null;
  }
}
/** Rows without a value are always last. */
export function sorted(rows: Row[], by: Sort, dir: Dir): Row[] {
  if (by === "rsi") return dir === "asc" ? rows : [...rows].reverse();
  return [...rows].sort((a, b) => {
    const x = value(a, by);
    const y = value(b, by);
    if (x == null) return y == null ? 0 : 1;
    if (y == null) return -1;
    const c = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
    return dir === "asc" ? c : -c;
  });
}
