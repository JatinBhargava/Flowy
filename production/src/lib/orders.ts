/*
 * The owner's real Groww orders (rules: server/aitrader/live_orders.py). Two ways in:
 *   website   the order service on the owner's cloud server (aitrader/order_service.py, deploy/order-server/), at
 *             VITE_ORDER_URL; it accepts only a signed-in owner's token and only Flowy's own site
 *   local app the server on this computer (/api/orders…), which answers only this computer
 */
import { fetchJson } from "@/lib/api";
import { accessToken } from "@/lib/auth";
import { CLOUD } from "@/lib/cloud";

const ORDER_URL = (
  import.meta.env.VITE_ORDER_URL as string | undefined
)?.replace(/\/$/, "");
/** Real orders can be offered here: the local app, or the website with an order service configured. */
export const ORDERS_AVAILABLE = !CLOUD || !!ORDER_URL;
/** The Real orders page (My portfolio) and its calls: paused (user, 23 Dec 2026: "for now stop real order page and
 *  it's call"). true brings it back; the RSI 60 page's own buttons don't depend on it. */
export const REAL_ORDERS_PAGE: boolean = false;

async function call<T>(
  path: string,
  init: RequestInit,
  ms: number,
): Promise<T> {
  if (!CLOUD) return fetchJson<T>(`/api${path}`, init, ms);
  if (!ORDER_URL) throw new Error("No order service is set up for this site");
  const token = await accessToken();
  if (!token) throw new Error("Sign in first");
  const r = await fetch(`${ORDER_URL}${path}`, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(ms),
  });
  const body = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok && !(body && typeof body === "object" && "ok" in body))
    throw new Error(body?.error ?? `Order service: ${r.status}`);
  return body;
}

export interface RealOrder {
  sym: string;
  side: "BUY" | "SELL";
  qty: number;
  product: "CNC" | "MIS";
  order_type: "MARKET" | "LIMIT";
  price: number | null;
  ltp: number;
  value: number;
}
export interface Settings {
  enabled: boolean;
  /** null: no extra cap (0 in server/.env) */
  max_value: number | null;
  max_per_day: number | null;
}
export interface Preview {
  ok: boolean;
  error?: string;
  order?: RealOrder;
  code?: string;
  expires_in?: number;
  settings?: Settings;
}
export interface Placed {
  ok: boolean;
  error?: string;
  order?: RealOrder;
  ref?: string;
  groww?: Record<string, unknown>;
}
export interface Status {
  ok: boolean;
  error?: string;
  settings: Settings;
  placed_today: number;
  log: {
    at: string;
    kind: string;
    order?: RealOrder;
    ref?: string;
    groww?: Record<string, unknown>;
    error?: string;
  }[];
  groww_orders?: { order_list?: Record<string, unknown>[] } & Record<
    string,
    unknown
  >;
  groww_error?: string;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const orderStatus = () => call<Status>("/orders", {}, 30_000);
export const previewOrder = (o: Partial<RealOrder>) =>
  call<Preview>("/orders/preview", json(o), 30_000);
export const placeOrder = (code: string) =>
  call<Placed>("/orders/place", json({ code }), 45_000);

/** Automatic trading (server/aitrader/autotrade.py), on the order service only: shadow mode for now. */
export interface AutoSide {
  entry: number;
  stop: number;
  qty: number;
  cut?: string | null;
}
export interface AutoPick {
  sym: string;
  /** added by the opt-in refill, from next in line (its rank) */
  refill?: boolean;
  rank?: number;
  rvol: number;
  or_color?: "red" | "green" | "flat" | null; // the 15-minute range's close vs its open
  sides?: { LONG: AutoSide; SHORT: AutoSide };
  skip?: string | null;
  state: "waiting" | "pending" | "open" | "closed" | "done" | "skipped";
  status?: string;
  side?: "LONG" | "SHORT";
  qty?: number;
  fill?: number;
  in_at?: string;
  exit?: number;
  out_at?: string;
  why?: string;
  now?: number;
  open_pnl?: number;
  net?: number;
  charges?: number;
  lock_r?: number | null;
  cur_stop?: number;
}
export interface AutoBench {
  sym: string;
  rank: number;
  rvol: number;
  or_color?: "red" | "green" | "flat" | null;
  sides: {
    LONG: { entry: number; stop: number };
    SHORT: { entry: number; stop: number };
  };
  now?: number;
  /** a re-ranked stock's moving range: its last 15 minutes ("10:55–11:10") */
  win?: string;
}
export interface AutoView {
  ok: boolean;
  error?: string | null;
  state: {
    strategy: string | null;
    mode: string;
    loss?: LossSetting | null;
    resume?: { day: string; at: string };
    /** opt-in: a freed slot goes to the top next-in-line stock, at most `max` a day */
    refill?: { on: boolean; max: number };
    /** stocks a day set on the page (absent: the server's default) */
    slots?: number;
    /** extra strategies run in shadow beside the main one, each with its own day */
    also?: string[];
  };
  /** today's record of each extra shadow strategy (null before its plan) */
  also?: { key: string; label: string; today: AutoView["today"] }[];
  refill_max?: number;
  /** stocks a day for real orders: in use from the next plan, the server's default, the most allowed */
  slots?: number;
  slots_default?: number;
  slots_max?: number;
  /** shadow: next in line is re-ranked by RVOL to now, keeping stocks at or above this */
  rerank_rvol?: number;
  /** the limit when the page sets none: the server's ₹ setting if any, else pct % of the cash */
  loss_default?: { pct: number; server_rs: number | null };
  modes: string[];
  market_hours?: boolean;
  /** colour: the strategy trades only the side its range's colour points to */
  strategies: {
    key: string;
    label: string;
    rule: string;
    colour?: boolean;
    /** a sell needs the red range to have closed in this lowest part of it (0.3: the lowest 30%) */
    red_close?: number | null;
    /** a forward test the order server runs in shadow only (never live) */
    shadow_only?: boolean;
    /** no new entry from this time (HH:MM): ORB · RVOL ≥ 2 15:00 (12:00 through 11 Dec 2026), else 15:05 */
    last_entry?: string;
  }[];
  today: {
    day: string;
    label: string;
    mode?: string;
    planned_at: string;
    purse: number;
    mis_available: number | null;
    caps: {
      max_value: number | null;
      max_per_day: number | null;
      /** stocks the day was planned with (its slots) */
      slots?: number;
      max_day_loss?: number;
      /** where today's limit came from, e.g. "2% of the cash (default)" */
      loss_basis?: string;
      /** the page's setting the day was planned (or last changed) with */
      loss_set?: LossSetting | null;
    };
    picks: AutoPick[];
    /** the next 5 by RVOL still inside their range (from ranks 6–25), refreshed at each 5-minute close until the
     *  last entry time: shown only, never traded */
    bench?: AutoBench[];
    /** the 5-minute candle of the last refresh (HH:MM), and how many of ranks 6–25 have left their range */
    bench_at?: string;
    /** the refill setting the day was planned with, and how many were used */
    refill?: { on: boolean; max: number; used: number };
    bench_out?: number;
    /** shadow: the last rescan by RVOL to now (its 5-minute candle, the bar, the data's time) */
    rerank?: { min: number; at: string; as_of?: string | null; win_min?: number };
    events: {
      at: string;
      sym: string;
      event: string;
      sent?: string;
      reply?: unknown;
    }[];
    net?: number;
    halted?: string | null;
    /** shadow: when the owner lifted a reached limit (the asked time), and when the limit had been reached */
    resumed_at?: string;
    halted_was?: string;
    updated?: string;
    note?: string;
  } | null;
  last_run: string | null;
}
/** The daily loss limit set on the page: ₹, % of the cash read at 09:31, or off (no daily limit). */
export type LossSetting = { rs?: number; pct?: number; off?: boolean };
/** Set the daily loss limit (null = the default). Any time; mid-day it applies at the next check (≤ 20 s). */
export const setLossLimit = (loss: LossSetting | null) =>
  call<AutoView>("/orders/auto/loss", json({ loss }), 30_000);
/** Shadow only: lift today's reached loss limit (the loop does it at its next check, ≤ 20 s). */
export const resumeToday = () =>
  call<AutoView>("/orders/auto/resume", json({}), 30_000);
/** The opt-in refill of freed slots: on only outside market hours; off (or a lower cap) any time. */
export const setRefill = (on: boolean, max: number) =>
  call<AutoView>("/orders/auto/refill", json({ on, max }), 30_000);
/** Stocks a day for real orders (1 to slots_max). Any time; applies from the next plan at 09:31. */
export const setAlso = (keys: string[]) =>
  call<AutoView>("/orders/auto/also", json({ keys }), 30_000);
export const setSlots = (slots: number) =>
  call<AutoView>("/orders/auto/slots", json({ slots }), 30_000);
export const autoStatus = () => call<AutoView>("/orders/auto", {}, 30_000);
export const setAuto = (strategy: string | null, mode: string) =>
  call<AutoView>("/orders/auto", json({ strategy, mode }), 30_000);

/** The owner's Groww cash (order service /orders/funds; refused for anyone else). */
export interface Funds {
  ok: boolean;
  error?: string;
  cash?: number;
  used?: number;
  mis_available?: number;
  cnc_available?: number;
  at?: string;
}
export const walletFunds = () => call<Funds>("/orders/funds", {}, 20_000);

/** Mr. Green on the owner's open Groww positions (order service /orders/green; read only, refused for anyone else). */
export interface GreenPosition {
  sym: string;
  qty: number;
  side: "long" | "short";
  product: string;
  avg: number;
  px: number;
  pnl: number;
  pct: number;
  verdict: "HOLD" | "TIGHTEN" | "EXIT";
  why: string;
  sl: number | null;
  target: number | null;
  rsi5: number | null;
  followed: boolean;
  notes: string[];
  green: { verdict?: string; why?: string; ai?: { read: string; impact: string; risk: string } | null } | null;
}
export interface GreenPositions {
  ok: boolean;
  error?: string;
  at?: string;
  positions?: GreenPosition[];
  open?: number;
  pnl_open?: number;
  realised?: number;
  market_open?: boolean;
}
export const greenPositions = () => call<GreenPositions>("/orders/green", {}, 30_000);

/** The owner's own trades from the RSI 60 board (order service /orders/manual…, server/aitrader/manual_trades.py):
 *  REAL ORDERS, intraday, buy side; the droplet then manages the SL, the target, the 1R rule and the 15:14 exit. */
export interface ManualOrder {
  sym: string;
  qty: number;
  kind: "LMT" | "MKT";
  limit: number | null;
  ltp: number;
  entry: number;
  sl: number;
  target: number;
  trail: boolean;
  value: number;
  /** ₹ of intraday margin Groww blocks (its calculator, charges included) */
  margin?: number;
  loss_at_sl: number;
  gain_at_target: number;
  rr: number;
}
export interface ManualPreview {
  ok: boolean;
  error?: string;
  order?: ManualOrder;
  code?: string;
  expires_in?: number;
}
export interface ManualTrade extends ManualOrder {
  id: string;
  status: "waiting" | "open" | "closed" | "cancelled" | "failed";
  why?: string;
  created: string;
  in_at?: string;
  out_at?: string;
  fill?: number;
  filled?: number;
  sl_now?: number;
  locked_r?: number | null;
  /** how the exits are held: "oco" = SL and target at Groww as one OCO; "watch" = SL at the exchange, target watched */
  exits?: "oco" | "watch";
  /** no SL at Groww right now (refused or cancelled; the droplet keeps trying) */
  unprotected?: boolean;
  last?: number;
  exit?: number;
  pnl?: number;
  r?: number;
  events?: { at: string; what: string }[];
}
export const manualPreview = (o: {
  sym: string;
  qty: number;
  kind: "LMT" | "MKT";
  limit: number | null;
  sl: number;
  target: number;
  trail: boolean;
}) => call<ManualPreview>("/orders/manual/preview", json(o), 30_000);
export const manualPlace = (code: string) =>
  call<{ ok: boolean; error?: string; trade?: ManualTrade }>("/orders/manual/place", json({ code }), 30_000);
export const manualList = () => call<{ ok: boolean; error?: string; trades?: ManualTrade[] }>("/orders/manual", {}, 20_000);
export const manualCancel = (id: string) => call<{ ok: boolean; error?: string }>("/orders/manual/cancel", json({ id }), 20_000);
export const manualExit = (id: string) => call<{ ok: boolean; error?: string }>("/orders/manual/exit", json({ id }), 20_000);

/** The clean-up batch (server: aitrader/cleanup.py, order_service.py /orders/cleanup): the owner only. */
export interface CleanupSettings {
  nightly: boolean;
  at: string;
  scan_times: string[];
  keep: Record<string, number>;
  on: Record<string, boolean>;
}
export interface CleanupRun {
  at: string;
  by: string;
  dry: boolean;
  result: Record<string, number | string>;
}
export interface CleanupView {
  ok: boolean;
  error?: string;
  settings: CleanupSettings;
  kinds: Record<string, { what: "table" | "files"; least: number; most: number }>;
  preview: Record<string, number | string>;
  runs: CleanupRun[];
}
export const cleanupView = (quick = false) => call<CleanupView>(`/orders/cleanup${quick ? "?quick=1" : ""}`, {}, 60_000);
export const cleanupSave = (s: Partial<CleanupSettings>) =>
  call<{ ok: boolean; settings: CleanupSettings; error?: string }>("/orders/cleanup/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) }, 20_000);
export const cleanupRun = (dry: boolean, only?: string[]) =>
  call<{ ok: boolean; run: CleanupRun; error?: string }>("/orders/cleanup/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dry, only }) }, 120_000);

/** The event logs (server: aitrader/events.py read; order_service.py GET /orders/events): the owner only. */
export interface LoggedEvent {
  id: string;
  topic: string;
  at: string;
  scope?: string;
  bus: string;
  data: Record<string, unknown>;
  done: string[];
  failed: { by: string; why: string; at?: string }[];
}
export interface EventLogView {
  ok: boolean;
  error?: string;
  day: string;
  days: string[];
  buses: string[];
  topics: Record<string, number>;
  listeners: Record<string, { done?: number; failed?: number }>;
  total: number;
  events: LoggedEvent[];
}
/** Dr. Kungfu Panda, the owner's trading agent (server: aitrader/agent/panda.py, panda_live.py; GET /orders/agent). Live
 *  is shadow only: it writes down the orders it would send on the Groww cash and never sends one. */
export type TraceStep = [stage: string, ok: boolean, note: string]
export interface AgentSignal {
  source: "orb5" | "rsi60" | "macd5" | "macd15"; sym: string; side: "buy" | "sell"; at: string; entry: number; stop: number; target?: number | null; trail?: number
  r?: number; score: number; taken: boolean; why: string | null; ended?: string; traits: string[]; trace: TraceStep[]
  state?: "open" | "closed"; now?: number
  /** the call or put the index agent bought on paper, 1 lot; ``net`` after charges */
  opt?: { label: string; lot: number; buy: number; now: number; sell?: number; net?: number }
}
export interface AgentExam { source: string | null; kind: string | null; why: string; adopted: boolean; exam: string; v?: number }
export interface AgentDay {
  day: string; replay?: boolean; signals: AgentSignal[]; paper: { r: number; net: number; n: number }
  live: { on: boolean; r: number; net: number; n: number; cash: number | null }; exam?: AgentExam[]; note?: string
}
/** ``least``: only signals with more than this, in ₹, from the entry to the target */
/** What one strategy's own trades made; ``replay``: how many were replayed afterwards on the day's candles, ``past``: R a trade on 2020–26. */
export interface AgentResult { trades: number; wins: number; r: number; net: number; open: number; skipped: number; replay: number; past: number; capital?: number; equity?: number }
export interface AgentSource { name: string; on: boolean; v: number; stop: string[]; least?: number | null; trail?: boolean; g: number; w: Record<string, number> }
/** The index agent's real trades (server: aitrader/index_live.py): one lot of the option a signal names, on the owner's Groww. */
export type RealMode = "off" | "confirm" | "auto";
export interface RealTrade {
  id: string; sym: string; side: "buy" | "sell"; at: string; option: string | null; status: "offered" | "waiting" | "open" | "exiting" | "closed" | "skipped" | "failed"
  why?: string; exit?: number | boolean | null; premium?: number; cost?: number; est_loss?: number; cash?: number; left_s: number; filled?: number; fill?: number; sl?: number; last?: number; net?: number; elsewhere?: number | null
  stop: number; trail?: number; target: number | null; events: { at: string; what: string }[]
}
export interface IndexReal { mode: RealMode; risk_pct: number; risks: number[]; enabled: boolean; most: number; net: number; trades: RealTrade[] }
export type IndexAct = { do: "mode"; mode?: RealMode; risk_pct?: number } | { do: "place" | "skip" | "exit"; id: string };
/** One index's own book: its capital, trades and lessons (user, 2 Jan 2027: "both with their owon capital"). */
export type IndexBook = Pick<AgentView, "started" | "paper" | "sources" | "today" | "days" | "history"> & { sym: string; plan: "candle" | "zone"; options_from?: string; before?: { trades: number; r: number; net: number } | null }
/** The index agent (server: aitrader/agent/index_agent.py): MACD + RSI on 5 and 15 minutes, on paper, and its real trades. */
export type IndexAgentView = Pick<AgentView, "name" | "started" | "stages" | "paper" | "sources" | "today" | "days" | "history"> & { real?: IndexReal; books?: Record<"nifty" | "bank", IndexBook> }
export interface AgentView {
  ok: boolean; error?: string; name: string; started: string | null; stages: string[]
  paper: { capital: number; equity: number; trades: number; wins: number; r: number; net: number; win_rate: number | null }
  live: { mode: "auto" | "off"; on: boolean; since: string | null; cash: number | null; trades: number; r: number; net: number }
  promote: { trades: number; need_trades: number; r: number; recent_r: number; days: number; demote_r: number }
  sources: Record<string, AgentSource>; results?: Record<string, AgentResult>; today?: AgentDay | null; days: AgentDay[]; history: (AgentExam & { day: string })[]
  /** missing on an older server, null when it could not be read */
  index?: IndexAgentView | null
}
export const agentView = () => call<AgentView>("/orders/agent", {}, 30_000)
/** ``said``: why a tap was not done. */
export const agentIndex = (what: IndexAct) =>
  call<AgentView & { said?: string | null }>("/orders/agent/index", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(what) }, 60_000)
export const agentLive = (mode: "auto" | "off") =>
  call<AgentView>("/orders/agent/live", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }) }, 20_000)

export const eventLog = (p: { day?: string; bus?: string; topic?: string; q?: string }) =>
  call<EventLogView>(`/orders/events?${new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][])}&limit=300`, {}, 30_000);
