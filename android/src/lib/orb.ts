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
  all: { symbol: string; price?: number; chg_pct?: number; why?: string; or_low: number | null; or_high: number | null; orb_side: string | null }[];
  info: { day: string; as_of: string; with_data: number; market_open: boolean };
}
/** The one scan the website saves: every stock (server/aitrader/cloud.py ORB_ANY). */
export const SCAN_KEY = "POST /api/scan?min_rvol=0&atr_min=0&atr_max=100";
/** The page's settings and filters, the website's (lib/scanner.ts Settings + Filters). */
export interface OrbFilters {
  plan_from: Range;
  min_rvol: number;
  atr_min: number;
  atr_max: number;
  /** the loudest N a day are the trades; 0 = no limit */
  top: number;
  capital: number;
  risk_pct: number;
  sides: "mixed" | "long" | "short" | "split";
  states: PlanState[];
  trend: "off" | "match" | "bull" | "bear" | "mixed" | "nobuy_bear";
  colour: "off" | "match";
  min_gap: number;
  min_price: number;
  min_delta: number;
  delta_unit: "pct" | "rs";
  breakouts: boolean;
}
const BASE: OrbFilters = { plan_from: "09:30", min_rvol: 2, atr_min: 1.5, atr_max: 6, top: 3, capital: 200_000, risk_pct: 1, sides: "mixed", states: [], trend: "off", colour: "off", min_gap: 0, min_price: 100, min_delta: 0, delta_unit: "pct", breakouts: false };
/** volume 2×, the user's own; "tested": the rule with an edge in the 2020–26 backtest */
export const START = BASE;
export const RULES = { two: { min_rvol: 2, atr_min: 1.5, atr_max: 6, top: 3 }, tested: { min_rvol: 5, atr_min: 2.5, atr_max: 6, top: 3 } };
/** How many of the sheet's filters differ from the start (volume and range have chips of their own). */
export const changed = (f: OrbFilters) =>
  (["top", "sides", "trend", "colour", "min_gap", "min_price", "min_delta", "breakouts"] as const).filter((k) => f[k] !== BASE[k]).length + (f.states.length ? 1 : 0);

export const ORB_SORTS = [["rvol", "RVOL"], ["atr", "ATR"], ["delta_pct", "Potential %"], ["delta_rs", "Potential ₹"], ["r", "Result"], ["break", "Broke out"], ["symbol", "Stock"]] as const;
export type OrbSort = (typeof ORB_SORTS)[number][0];
export const STATES = [["forming", "Range forming"], ["wait", "Waiting"], ["active", "In trade"], ["target", "Target hit"], ["stopped", "Stopped out"], ["closed", "Squared off 15:14"], ["late", "Too late"], ["skip", "Skip"]] as const;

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

/** The gap from entry to target, in % of the entry or ₹ a share; null before there are levels. */
export function deltaOf(p: { entry: number; target: number }, unit: "pct" | "rs"): number | null {
  const d = Math.abs(p.target - p.entry);
  return !(p.entry > 0) || Number.isNaN(d) ? null : unit === "rs" ? d : (100 * d) / p.entry;
}
function filterOk(p: Plan, f: OrbFilters): boolean {
  if (f.min_delta > 0 && (deltaOf(p, f.delta_unit) ?? Infinity) < f.min_delta) return false;
  if (p.price < f.min_price || Math.abs(p.gap_pct) < f.min_gap) return false;
  const t = p.ema_state;
  if (f.trend === "match" && t !== (p.side === "LONG" ? "bull" : "bear")) return false;
  if ((f.trend === "bull" || f.trend === "bear" || f.trend === "mixed") && t !== f.trend) return false;
  if (f.trend === "nobuy_bear" && p.side === "LONG" && t === "bear") return false;
  if (f.colour === "match" && p.or_done) {
    const side = p.or_color === "red" ? "SHORT" : p.or_color === "green" ? "LONG" : null;
    if (!side || (p.break_at && p.side !== side)) return false;
  }
  return true;
}
/** Shares = capital × risk % ÷ (entry − stop), never worth more than the capital. */
function sized(p: Plan, f: OrbFilters): Plan {
  const risk = Math.abs(p.entry - p.stop);
  if (p.is_index || !(risk > 0) || !(p.entry > 0)) return p;
  const qty = Math.max(0, Math.min(Math.floor((f.capital * f.risk_pct) / 100 / risk), Math.floor(f.capital / p.entry)));
  return { ...p, qty, max_loss: qty ? Math.round(qty * risk) : 0 };
}

/** Every stock that passes, loudest first; with "All breakouts" every stock that broke its range, earliest first. */
export function passing(r: ScanResult, f: OrbFilters, pulse?: Pulse): Plan[] {
  const kept = r.picks.filter((p) => filterOk(p, f)).map((p) => sized(settled(p), f));
  const rows = f.breakouts
    ? kept.filter((p) => p.break_at).sort((a, b) => (a.break_at ?? "").localeCompare(b.break_at ?? "") || a.symbol.localeCompare(b.symbol))
    : kept.filter((p) => (p.rvol ?? -1) >= f.min_rvol && p.atr_pct >= f.atr_min && p.atr_pct <= f.atr_max).map((p) => listedFor(p, f.min_rvol));
  return rows.map((p) => (pulse && pulse.day === r.info.day ? live(p, pulse) : p));
}
/** Every stock of the scan on one range, for the search: as in the list where it passes the filters, else as if there were none. */
export function everyPlan(r: ScanResult | undefined, f: OrbFilters, pulse?: Pulse): Map<string, Plan> {
  if (!r) return new Map();
  const free: OrbFilters = { ...f, min_rvol: -1, atr_min: 0, atr_max: Infinity, min_price: 0, min_gap: 0, min_delta: 0, trend: "off", colour: "off", breakouts: false };
  return new Map([...passing(r, free, pulse), ...passing(r, f, pulse)].map((p) => [p.symbol, p]));
}
/** The chosen states, then the side, then the top N ("split": N buys and N sells). */
export function choose(plans: Plan[], f: Pick<OrbFilters, "sides" | "states">, top: number): Plan[] {
  const kept = f.states.length ? plans.filter((p) => f.states.includes(p.state)) : plans;
  const cut = (x: Plan[]) => (top > 0 ? x.slice(0, top) : x);
  if (f.sides === "split") return [...cut(kept.filter((p) => p.side === "LONG")), ...cut(kept.filter((p) => p.side === "SHORT"))];
  if (f.sides === "long" || f.sides === "short") return cut(kept.filter((p) => p.side === f.sides.toUpperCase()));
  return cut(kept);
}
export function sortPlans(plans: Plan[], by: OrbSort, desc: boolean): Plan[] {
  const val = (p: Plan) => (by === "rvol" ? p.rvol : by === "atr" ? p.atr_pct : by === "r" ? rOf(p) : by === "delta_pct" ? deltaOf(p, "pct") : by === "delta_rs" ? deltaOf(p, "rs") : by === "break" ? p.break_at : p.symbol);
  return [...plans].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1;
    const c = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
    return desc ? -c : c;
  });
}

/** Intraday charges of one round trip, the backtest's formula (aitrader/scan_backtest.py). */
function charges(buy: number, sell: number) {
  const brokerage = Math.min(20, 0.0003 * buy) + Math.min(20, 0.0003 * sell);
  const txn = 0.0000297 * (buy + sell);
  const sebi = 10e-7 * (buy + sell);
  return brokerage + txn + sebi + 0.00025 * sell + 0.00003 * buy + 0.18 * (brokerage + txn + sebi);
}
/** ₹ at the target and at the stop, after charges. */
export function planMoney(p: Plan) {
  const long = p.side !== "SHORT";
  const at = (exit: number) => (long ? exit - p.entry : p.entry - exit) * p.qty - charges((long ? p.entry : exit) * p.qty, (long ? exit : p.entry) * p.qty);
  return { win: at(p.target), loss: at(p.stop), value: p.entry * p.qty };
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
