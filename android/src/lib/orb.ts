/*
 * The ORB page's rules (production/src/lib/scanner.ts), the parts the app shows: the server saves one scan of every
 * stock, and the app applies the volume bar and the range to it, as the website does. Change them together.
 */
import type { Pulse } from "./boards";
import { tt } from "./i18n";
import { current, outStep, raisedStop, type Show, stepAt, stepsTo } from "./orb-second";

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
  live?: { at: string; breaking?: "up" | "down" | null; stop_touched?: boolean };
  /** its first trade is over and it is out of its range again, this side: the levels are this break's (orb-second.ts current()) */
  again?: "up" | "down";
  entry: number;
  /** the stop now (it moves up as the Ts are reached), the first one, the highest T, and the exit (lib/orb-second.ts) */
  stop: number;
  stop0?: number;
  top?: number;
  out?: number | null;
  out_at?: string | null;
  /** the next T */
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
/** Volume at least this many times the usual; 0 = any: every stock that broke its range, earliest first. */
export type Volume = 0 | 2 | 3 | 5;
/** The page's six filters, the website's (user, 24 Dec 2026: "remove the unnecessery ones and make some sensible filters but limited"). */
export interface OrbFilters {
  plan_from: Range;
  volume: Volume;
  sides: "mixed" | "long" | "short";
  show: Show;
  /** the first stop at most this % from the entry; 0 = any */
  max_stop: number;
  /** buys only in an up-trend, sells only in a down-trend */
  trend: boolean;
}
export const START: OrbFilters = { plan_from: "09:30", volume: 2, sides: "mixed", show: "all", max_stop: 0, trend: false };
/** What a notification goes by: the filter without "Show". */
export const wishOf = (f: OrbFilters) => ({ range: f.plan_from, volume: f.volume, sides: f.sides, max_stop: f.max_stop, trend: f.trend });
/** The rule behind each volume: 5× is the tested one, with its daily range of 2.5–6 %; the others use the paper portfolio's. */
export const ruleOf = (v: Volume) => ({ min_rvol: v || 2, atr_min: v === 5 ? 2.5 : 1.5, atr_max: 6 });
/** How many filters hide something (the range and the volume are always a choice). */
export const changed = (f: OrbFilters) => (["sides", "show", "max_stop", "trend"] as const).filter((k) => f[k] !== START[k]).length;

export const ORB_SORTS = [["rvol", "RVOL"], ["atr", "ATR"], ["risk", "Stop distance"], ["r", "Result"], ["break", "Broke out"], ["symbol", "Stock"]] as const;
export type OrbSort = (typeof ORB_SORTS)[number][0];
export const STATES = [["forming", "Range forming"], ["wait", "Waiting"], ["active", "In trade"], ["target", "Out in profit"], ["stopped", "Stopped out"], ["closed", "Squared off 15:14"], ["late", "Too late"], ["skip", "Skip"]] as const;

/** The volume bar's own listing time, and "too late" when the stock broke out before it reached that bar. */
function listedFor(p: Plan, bar: number): Plan {
  if (!p.rv?.length) return { ...p, listed_at: null };
  const listed = p.rv.find(([, v]) => v >= bar)?.[0] ?? null;
  if (!(p.or_done && p.break_at && listed && listed > p.break_at && !p.status.includes("too narrow"))) return { ...p, listed_at: listed };
  const word = p.side === "LONG" ? `above ${p.rng ?? "OR"} high` : `below ${p.rng ?? "OR"} low`;
  return { ...p, listed_at: listed, state: "late", stop: p.stop0 ?? p.stop, status: `broke ${word} at ${p.break_at}, before it was listed at ${listed} (RVOL reached ${bar} only then): not a trade from this list, don't chase` };
}

function live(p: Plan, q: Pulse): Plan {
  const x = q.px[p.symbol];
  if (!x || p.is_index) return p;
  // the day's high and low say "it broke" only for a range that starts at the open
  const [last, high, low] = p.rng && p.rng !== "OR" ? [x[0], x[0], x[0]] : x;
  const prev = p.price / (1 + p.chg_pct / 100);
  const now: Plan["live"] = { at: q.at };
  let steps: Partial<Plan> = {};
  if (p.or_done && p.state === "wait") now.breaking = high >= p.or_high + 0.05 ? "up" : low <= p.or_low - 0.05 ? "down" : null;
  if (now.breaking) {
    // until now the side was only a guess from the gap: the break says which one it is, and with it the entry and the stop
    const long = now.breaking === "up";
    const [entry, stop] = long ? [p.or_high + 0.05, p.or_low] : [p.or_low - 0.05, p.or_high];
    steps = { side: long ? "LONG" : "SHORT", entry: Math.round(entry * 100) / 100, stop, stop0: stop, target: stepAt(entry, long, 1), status: `broke ${long ? "above" : "below"} its range in the live prices (${q.at.slice(0, 5)}); the next scan confirms it` };
  }
  if (p.state === "active" && p.entry > 0) {
    const long = p.side === "LONG";
    now.stop_touched = long ? last <= p.stop : last >= p.stop;
    // the day's high is from after the break: before it no price was above the range (a sell: its low)
    const top = Math.max(p.top ?? 0, stepsTo(p.entry, long, long ? high : low));
    if (top > (p.top ?? 0)) steps = { top, stop: raisedStop(p.entry, p.stop, long, top), target: stepAt(p.entry, long, top + 1) };
  }
  return { ...p, ...steps, price: last, chg_pct: prev > 0 ? 100 * (last / prev - 1) : p.chg_pct, live: now };
}

/** How far the first stop is from the entry, in % of the entry; null before there are levels. */
export function riskOf(p: Pick<Plan, "entry" | "stop" | "stop0">): number | null {
  const d = Math.abs(p.entry - (p.stop0 ?? p.stop));
  return !(p.entry > 0) || Number.isNaN(d) ? null : (100 * d) / p.entry;
}
function filterOk(p: Plan, f: OrbFilters): boolean {
  if (f.trend && p.ema_state !== (p.side === "LONG" ? "bull" : "bear")) return false;
  return p.price >= 100 && !(f.max_stop > 0 && (riskOf(p) ?? 0) > f.max_stop); // no levels yet: stays
}
/** Shares for ₹2,00,000 at 1 % risk, never worth more than that. */
function sized(p: Plan): Plan {
  const risk = Math.abs(p.entry - (p.stop0 ?? p.stop));
  if (p.is_index || !(risk > 0) || !(p.entry > 0)) return p;
  const qty = Math.max(0, Math.min(Math.floor(2_000 / risk), Math.floor(200_000 / p.entry)));
  return { ...p, qty, max_loss: qty ? Math.round(qty * risk) : 0 };
}

/** Every stock that passes, loudest first; with any volume every stock that broke its range, earliest first. */
export function passing(r: ScanResult, f: OrbFilters, pulse?: Pulse): Plan[] {
  // as it stands now: the live prices, then a finished trade's stock out of its range again as that new break; the filters
  // and the shares go by that (the side it breaks now, not the guessed one)
  const now = (p: Plan) => current(pulse && pulse.day === r.info.day ? live(p, pulse) : p);
  const kept = r.picks.filter((p) => filterOk(now(p), f));
  const x = ruleOf(f.volume);
  if (!f.volume) {
    // one that the live prices show breaking out now has no time yet: it is the latest
    const at = (p: Plan) => p.break_at ?? "99";
    return kept.map(now).filter((p) => p.break_at || p.live?.breaking).sort((a, b) => at(a).localeCompare(at(b)) || a.symbol.localeCompare(b.symbol)).map(sized);
  }
  return kept.filter((p) => (p.rvol ?? -1) >= x.min_rvol && p.atr_pct >= x.atr_min && p.atr_pct <= x.atr_max).map((p) => sized(now(listedFor(p, x.min_rvol))));
}
/** Every stock of the scan on one range, for the search: as in the list where it passes the filters, else as if there were none. */
export function everyPlan(r: ScanResult | undefined, f: OrbFilters, pulse?: Pulse): Map<string, Plan> {
  if (!r) return new Map();
  const free = r.picks.map((p) => sized(current(pulse && pulse.day === r.info.day ? live(p, pulse) : p)));
  return new Map([...free, ...passing(r, f, pulse)].map((p) => [p.symbol, p]));
}
/** The chosen side, loudest first. */
export const onSide = (plans: Plan[], sides: OrbFilters["sides"]) => (sides === "mixed" ? plans : plans.filter((p) => p.side === sides.toUpperCase()));
export function sortPlans(plans: Plan[], by: OrbSort, desc: boolean): Plan[] {
  const val = (p: Plan) => (by === "rvol" ? p.rvol : by === "atr" ? p.atr_pct : by === "r" ? madeOf(p) : by === "risk" ? riskOf(p) : by === "break" ? p.break_at : p.symbol);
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
/** ₹ at a price, after charges, for the plan's shares. */
export function moneyAt(p: Plan) {
  const long = p.side !== "SHORT";
  return (exit: number) => (long ? exit - p.entry : p.entry - exit) * p.qty - charges((long ? p.entry : exit) * p.qty, (long ? exit : p.entry) * p.qty);
}

/** What the trade made, or is making, in % of the entry; null when there is no trade. */
export function madeOf(p: Plan): number | null {
  if (p.again || !(p.entry > 0) || !["target", "stopped", "active", "closed"].includes(p.state)) return null; // out again: no trade on this break
  return (100 * (p.side === "LONG" ? 1 : -1) * ((p.state === "active" ? p.price : (p.out ?? p.price)) - p.entry)) / p.entry;
}
/** Which T a trade reached and where it ended; null: its state says it all. */
export function stepWords(top: number, state: "open" | "trail" | "15:14"): string | null {
  if (!top) return null;
  if (state === "open") return tt("In trade · T{0} hit", { 0: top });
  if (state === "15:14") return tt("T{0} hit, sold 15:14", { 0: top });
  return outStep(top) ? tt("T{0} hit, out at T{1}", { 0: top, 1: outStep(top) }) : tt("T{0} hit, out at entry", { 0: top });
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
  /** the percent rule (server: aitrader/orb_steps.py): the breakout price, the first stop, the highest T reached */
  level?: number;
  stop0?: number;
  top?: number;
  breaking?: boolean;
  why?: string;
}
interface Decision {
  status: "ok" | "empty" | "failed";
  /** "steps": the percent rule; days before 24 Dec 2026 have none (0.5 ATR stop, 2R target) */
  rule?: "steps";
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
export interface Line { side: Side; entry: number; stop: number; target: number; level?: number; stop0?: number; top?: number }

/** A pick's levels: the trade's own once it is in, else the plan's; both sides while neither has broken. */
function linesOf(c: Cand | undefined, t: Trade | undefined, steps: boolean): Line[] {
  if (t?.side && t.entry != null && t.stop != null && t.target != null) return [{ side: t.side, entry: t.entry, stop: t.stop, target: t.target, level: t.level, stop0: t.stop0, top: t.top }];
  if (!c) return [];
  if (c.state === "active") return [{ side: c.side, entry: c.entry, stop: c.stop, target: c.target, level: steps ? c.entry : undefined }];
  if (steps)
    return ([["LONG", c.or_high + 0.05, c.or_low], ["SHORT", c.or_low - 0.05, c.or_high]] as const).map(([side, entry, stop]) => ({ side, entry, stop, target: stepAt(entry, side === "LONG", 1), level: entry }));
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
  const steps = t.level != null;
  const why = sign * (px - t.stop) <= 0 ? (steps && t.stop !== t.stop0 ? "trail" : "stop") : !steps && sign * (px - t.target) >= 0 ? "target" : undefined;
  const exit = why === "stop" ? t.stop : why === "target" ? t.target : px;
  const net = sign * (exit - t.entry) * t.qty - (t.charges ?? 0);
  const now: Trade = { ...t, state: why ? "done" : "open", why, exit, net };
  if (t.level == null || why) return now;
  const long = t.side !== "SHORT";
  const top = Math.max(t.top ?? 0, stepsTo(t.level, long, px));
  return { ...now, top, stop: raisedStop(t.level, t.stop, long, top), target: stepAt(t.level, long, top + 1) };
}
export function claudeRows(v: ClaudeBook, range: Range, pulse?: Pulse) {
  const x = v.ranges[range];
  const px = pulse && v.day === pulse.day && x?.asof && pulse.at.slice(0, 5) >= x.asof ? pulse.px : undefined;
  return (x?.status === "ok" ? x.picks : []).map((p) => {
    const t = x!.trades?.[p.sym];
    const c = x!.cands.find((k) => k.sym === p.sym);
    const steps = x!.rule === "steps";
    const now = atPrice(t, linesOf(c, t, steps), px?.[p.sym]?.[0]);
    return { p, lines: linesOf(c, now, steps), t: now };
  });
}
