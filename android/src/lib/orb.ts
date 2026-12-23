/*
 * The ORB page's rules (production/src/lib/scanner.ts), the parts the app shows: the server saves one scan of every
 * stock, and the app applies the volume bar and the range to it, as the website does. Change them together.
 */
import type { Pulse } from "./boards";

export type PlanState = "active" | "wait" | "forming" | "target" | "closed" | "late" | "stopped" | "skip";
export interface Candle { t: string; o: number; h: number; l: number; c: number; v: number }
export interface Plan {
  symbol: string;
  is_index?: boolean;
  rng?: string;
  or_color?: "red" | "green" | "flat" | null;
  price: number;
  chg_pct: number;
  gap_pct: number;
  rvol: number | null;
  atr_pct: number;
  atr_rs: number;
  or_low: number;
  or_high: number;
  or_done: boolean;
  ema_state: string;
  side: "LONG" | "SHORT" | string;
  status: string;
  state: PlanState;
  listed_at?: string | null;
  break_at?: string | null;
  break_rvol?: number | null;
  rv?: [string, number][];
  live?: { at: string; breaking?: "up" | "down" | null; r_now?: number | null; target_touched?: boolean };
  entry: number;
  stop: number;
  target: number;
  risk_per_share: number;
  qty: number;
  max_loss: number;
  candles?: Candle[];
}
export interface ScanResult {
  config: { target_r: number; stop_atr: number; range_to: string };
  picks: Plan[];
  all: { symbol: string; or_low: number | null; or_high: number | null; orb_side: string | null }[];
  info: { day: string; as_of: string; with_data: number; market_open: boolean };
}
/** The one scan the website saves: every stock (server/aitrader/cloud.py ORB_ANY). */
export const SCAN_KEY = "POST /api/scan?min_rvol=0&atr_min=0&atr_max=100";
export const ATR = [2.5, 6] as const;
/** the plan trades only the loudest few a day */
export const TOP = 3;

/** The volume bar's own listing time, and "too late" when the stock broke out before it reached that bar. */
function listedFor(p: Plan, bar: number): Plan {
  if (!p.rv?.length) return { ...p, listed_at: null };
  const listed = p.rv.find(([, v]) => v >= bar)?.[0] ?? null;
  if (!(p.or_done && p.break_at && listed && listed > p.break_at && !p.status.includes("too narrow"))) return { ...p, listed_at: listed };
  const word = p.side === "LONG" ? `above ${p.rng ?? "OR"} high` : `below ${p.rng ?? "OR"} low`;
  return { ...p, listed_at: listed, state: "late", status: `broke ${word} at ${p.break_at}, before it was listed at ${listed} (RVOL reached ${bar} only then): not a trade from this list, don't chase` };
}
/** A trade squared off at 15:14 is "active" in the scan: here it is over. */
const settled = (p: Plan): Plan => (p.state === "active" && p.status.includes("squared off at") ? { ...p, state: "closed" } : p);

function live(p: Plan, q: Pulse): Plan {
  const x = q.px[p.symbol];
  if (!x || p.is_index) return p;
  // the day's high and low say "it broke" only for a range that starts at the open
  const [last, high, low] = p.rng && p.rng !== "OR" ? [x[0], x[0], x[0]] : x;
  const prev = p.price / (1 + p.chg_pct / 100);
  const risk = Math.abs(p.entry - p.stop);
  const now: Plan["live"] = { at: q.at };
  if (p.or_done && p.state === "wait") now.breaking = high >= p.or_high + 0.05 ? "up" : low <= p.or_low - 0.05 ? "down" : null;
  if (p.state === "active" && risk > 0) {
    const long = p.side === "LONG";
    now.r_now = Math.round(((long ? last - p.entry : p.entry - last) / risk) * 10) / 10;
    now.target_touched = long ? high >= p.target : low <= p.target;
  }
  return { ...p, price: last, chg_pct: prev > 0 ? 100 * (last / prev - 1) : p.chg_pct, live: now };
}

/** Every stock that passes at this volume, loudest first. */
export function passing(r: ScanResult, bar: number, pulse?: Pulse): Plan[] {
  return r.picks
    .map(settled)
    .filter((p) => p.price >= 100 && (p.rvol ?? -1) >= bar && p.atr_pct >= ATR[0] && p.atr_pct <= ATR[1])
    .map((p) => listedFor(p, bar))
    .map((p) => (pulse && pulse.day === r.info.day ? live(p, pulse) : p));
}

/** The trade's result in R; null when there is no trade. */
export function rOf(p: Plan): number | null {
  const risk = Math.abs(p.entry - p.stop);
  if (!(risk > 0)) return null;
  const sign = p.side === "LONG" ? 1 : -1;
  if (p.state === "target") return Math.abs(p.target - p.entry) / risk;
  if (p.state === "stopped") return -1;
  if (p.state === "active") return p.live?.r_now ?? (sign * (p.price - p.entry)) / risk;
  if (p.state === "closed") {
    const m = p.status.match(/\(([+\-−]?\d+(?:\.\d+)?)R\)/); // "squared off at 15:14 (+1.2R)"
    return m ? Number(m[1].replace("−", "-")) : (sign * (p.price - p.entry)) / risk;
  }
  return null;
}
export const deltaPct = (p: { entry: number; target: number }) => (p.entry > 0 && !Number.isNaN(p.target) ? (100 * Math.abs(p.target - p.entry)) / p.entry : null);

// ---- Claude's picks: paper portfolio (server/aitrader/orb_claude.py; production/src/components/scanner/orb-portfolio.tsx)
export type Range = "09:30" | "09:45";
type Side = "LONG" | "SHORT";
interface Cand { sym: string; state: "wait" | "active"; side: Side; entry: number; stop: number; target: number; or_high: number; or_low: number; atr_rs: number; rvol: number }
export interface Trade {
  state: "wait" | "open" | "done" | "none";
  side?: Side;
  in_at?: string;
  entry?: number;
  stop?: number;
  target?: number;
  exit?: number;
  qty?: number;
  charges?: number;
  net?: number;
  r?: number;
  breaking?: boolean;
  why?: string;
}
interface Decision {
  status: "ok" | "empty" | "failed";
  why?: string;
  at: string;
  asof?: string;
  cands: Cand[];
  picks: { sym: string; reason: string; risk: string }[];
  trades?: Record<string, Trade>;
}
export interface BookDay { day: string; trades: number; won: number; net: number; balance: number }
export interface ClaudeBook {
  ok: boolean;
  day: string | null;
  ranges: Partial<Record<Range, Decision>>;
  books?: Record<Range, { start: number; balance: number; days: BookDay[] }>;
}
export interface Line { side: Side; entry: number; stop: number; target: number }

/** A pick's levels: the trade's own once it is in, else the plan's; both sides while neither has broken. */
function linesOf(c: Cand | undefined, t: Trade | undefined): Line[] {
  if (t?.side && t.entry != null && t.stop != null && t.target != null) return [{ side: t.side, entry: t.entry, stop: t.stop, target: t.target }];
  if (!c) return [];
  if (c.state === "active") return [{ side: c.side, entry: c.entry, stop: c.stop, target: c.target }];
  const cap = 0.5 * c.atr_rs;
  const up = c.or_high + 0.05;
  const dn = c.or_low - 0.05;
  const buyStop = Math.max(c.or_low, up - cap);
  const sellStop = Math.min(c.or_high, dn + cap);
  return [
    { side: "LONG", entry: up, stop: buyStop, target: up + 2 * (up - buyStop) },
    { side: "SHORT", entry: dn, stop: sellStop, target: dn - 2 * (sellStop - dn) },
  ];
}
/** Between the server's 15-minute updates: an open trade's money moves, and one at its stop or target ends there. */
function atPrice(t: Trade | undefined, lines: Line[], px: number | undefined): Trade | undefined {
  if (px == null) return t;
  if (!t || t.state === "wait") return lines.some((l) => (l.side === "LONG" ? px >= l.entry : px <= l.entry)) ? { state: "wait", ...t, breaking: true } : t;
  if (t.state !== "open" || t.entry == null || t.stop == null || t.target == null || !t.qty) return t;
  const sign = t.side === "SHORT" ? -1 : 1;
  const why = sign * (px - t.stop) <= 0 ? "stop" : sign * (px - t.target) >= 0 ? "target" : undefined;
  const exit = why === "stop" ? t.stop : why === "target" ? t.target : px;
  const net = sign * (exit - t.entry) * t.qty - (t.charges ?? 0);
  return { ...t, state: why ? "done" : "open", why, exit, net, r: net / (Math.abs(t.entry - t.stop) * t.qty) };
}
export function claudeRows(v: ClaudeBook, range: Range, pulse?: Pulse) {
  const x = v.ranges[range];
  const px = pulse && v.day === pulse.day && x?.asof && pulse.at.slice(0, 5) >= x.asof ? pulse.px : undefined;
  return (x?.status === "ok" ? x.picks : []).map((p) => {
    const t = x!.trades?.[p.sym];
    const lines = linesOf(x!.cands.find((k) => k.sym === p.sym), t);
    return { p, lines, t: atPrice(t, lines, px?.[p.sym]?.[0]) };
  });
}
