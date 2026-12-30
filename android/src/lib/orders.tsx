import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { accessToken, useAuth } from "./auth";
import { tt } from "./i18n";
import { useKeptObject } from "./kept";

/*
 * REAL ORDERS on the owner's Groww account, the website's (production/src/lib/orders.ts): the same order service, which asks
 * Supabase whose sign-in a request carries and refuses everyone but the owner. All rules are the server's
 * (server/aitrader/manual_trades.py): a checked preview gives a one-time code good for 60 s, and only that code places.
 * Nothing here sends an order again by itself.
 */
const URL = (process.env.EXPO_PUBLIC_ORDER_URL ?? "").replace(/\/$/, "");
/** Groww's intraday (MIS) margin is 20 %; the server checks the exact one before an order. */
export const LEVERAGE = 5;

export interface Funds { ok: boolean; error?: string; mis_available?: number }
export type Kind = "LMT" | "MKT";
export type Size = "fifth" | "full";
export interface Order {
  sym: string; qty: number; kind: Kind; limit: number | null; ltp: number; entry: number; sl: number; target: number; trail: boolean;
  value: number; margin?: number; loss_at_sl: number; gain_at_target: number; rr: number;
}
export type Wish = Pick<Order, "sym" | "qty" | "kind" | "limit" | "sl" | "target" | "trail">;
export interface Trade extends Order {
  id: string;
  status: "waiting" | "open" | "closed" | "cancelled" | "failed";
  why?: string;
  fill?: number;
  filled?: number;
  sl_now?: number;
  locked_r?: number | null;
  /** "oco": SL and target at Groww as one order; "watch": SL at the exchange, the target watched by the server */
  exits?: "oco" | "watch";
  /** no SL at Groww right now; the server keeps trying */
  unprotected?: boolean;
  last?: number;
  pnl?: number;
}
interface Reply { ok: boolean; error?: string }

/** The request left the phone but no answer came: what it asked for may have happened. */
export class NoAnswer extends Error {}

async function call<T extends Reply>(path: string, body?: object, ms = 30_000): Promise<T> {
  const token = await accessToken().catch(() => { throw new Error(tt("No internet: nothing was sent.")); });
  if (!token) throw new Error(tt("Sign in first"));
  const stop = new AbortController();
  const id = setTimeout(() => stop.abort(), ms);
  try {
    const r = await fetch(`${URL}${path}`, {
      method: body ? "POST" : "GET", signal: stop.signal, body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    });
    const j = (await r.json()) as T;
    if (typeof j?.ok !== "boolean") throw new Error(String(r.status));
    return j;
  } catch {
    throw new NoAnswer(tt("The order service did not answer."));
  } finally {
    clearTimeout(id);
  }
}

/** Shares for ⅕ of the 5× buying power (the balance), or for all of it less 2 % (charges, a price tick). */
export const qtyFor = (balance: number, size: Size, px: number) => (px > 0 ? Math.floor((balance * LEVERAGE * (size === "fifth" ? 0.2 : 0.98)) / px) : 0);

export const preview = (o: Wish) => call<Reply & { order?: Order; code?: string; expires_in?: number }>("/orders/manual/preview", { ...o, source: "app" });

export interface Said { ok: boolean; text: string }
/** One of the owner's Groww positions today, any segment, placed anywhere (server/aitrader/groww_today.py). `pnl` before charges;
 *  `charges` the server's estimate from the executed orders, `net` after them (missing from a server before 24 Dec 2026). */
export interface GrowwRow { sym: string; segment: string; product: string; qty: number; avg: number; bought: number; buy_avg: number; sold: number; sell_avg: number; realised: number; ltp: number | null; open_pnl: number; pnl: number; orders?: number; charges?: number; net?: number }
export interface GrowwDay { at: string; positions: GrowwRow[]; open: number; realised: number; open_pnl: number; total: number; charges?: number; net?: number }
interface Orders {
  /** the owner's intraday balance; undefined for everyone else, who then see no order buttons */
  balance?: number;
  trades: Trade[];
  /** the owner's whole Groww account today, cash and F&O, with live P/L; undefined until read */
  groww?: GrowwDay;
  /** the last list could not be read: `trades` may be old */
  stale: boolean;
  /** sends the previewed order, once */
  place: (code: string, sym: string) => Promise<Said>;
  /** asks for a waiting entry to be cancelled, or an open trade to be sold now */
  act: (id: string, what: "cancel" | "exit") => Promise<Said>;
  /** the outcome of an order whose box was closed before the answer came */
  notice?: Said;
  tell: (s?: Said) => void;
  defaults: { size: Size; kind: Kind; trail: boolean };
  remember: (d: Partial<{ size: Size; kind: Kind; trail: boolean }>) => void;
  refresh: () => Promise<void>;
}
const Ctx = createContext<Orders | null>(null);
const FIRST = { size: "fifth", kind: "LMT", trail: true } as const satisfies Orders["defaults"];
const REFUSED = /owner|sign in|sign-in|Flowy's website/i;

/** Remade for each account (its key is the email), so nothing of the owner's is left after signing out. */
export function OrdersProvider({ children }: { children: ReactNode }) {
  const { gate, email } = useAuth();
  return <Holder key={`${gate} ${email}`} on={gate === "ok" && !!URL}>{children}</Holder>;
}
function Holder({ on, children }: { on: boolean; children: ReactNode }) {
  const [balance, setBalance] = useState<number>();
  const [trades, setTrades] = useState<Trade[]>([]);
  const [groww, setGroww] = useState<GrowwDay>();
  const [stale, setStale] = useState(false);
  const [notice, tell] = useState<Said>();
  const [defaults, remember] = useKeptObject<Orders["defaults"]>("rsi60:place", FIRST);
  const alive = useRef(true);
  const refused = useRef(false);
  const known = useRef<Set<string>>(undefined); // the trades of the last list read
  const owner = balance != null;

  const funds = useCallback(async () => {
    if (!on || refused.current) return;
    try {
      const f = await call<Funds>("/orders/funds", undefined, 20_000);
      if (!f.ok && REFUSED.test(f.error ?? "")) refused.current = true; // not the owner: never asked again
      if (alive.current && (f.ok || refused.current)) setBalance(f.ok ? (f.mis_available ?? 0) : undefined);
    } catch {
      /* no answer: asked again in a minute; a balance already read stays, the server checks the margin itself */
    }
  }, [on]);
  const list = useCallback(async () => {
    if (!on || refused.current) return;
    try {
      const r = await call<Reply & { trades?: Trade[] }>("/orders/manual", undefined, 20_000);
      if (!alive.current) return;
      if (r.ok) {
        known.current = new Set(r.trades?.map((t) => t.id));
        setTrades(r.trades ?? []);
      }
      setStale(!r.ok);
      return r.ok ? r.trades : undefined;
    } catch {
      if (alive.current) setStale(true);
    }
  }, [on]);

  const positions = useCallback(async () => {
    if (!on || refused.current) return;
    try {
      const r = await call<Reply & GrowwDay>("/orders/groww", undefined, 20_000);
      if (alive.current && r.ok) setGroww(r); // not answered (an older server, Groww down): the last one stays
    } catch {
      /* asked again in 15 s */
    }
  }, [on]);

  // the balance every minute; the trades every 10 s, for the owner; neither while the app is not on the screen
  useEffect(() => {
    alive.current = true;
    if (!on) return;
    const every = (ms: number, f: () => Promise<unknown>) => {
      void f();
      return setInterval(() => void f(), ms);
    };
    let ids: ReturnType<typeof setInterval>[] = [];
    const halt = () => ids.forEach(clearInterval);
    const go = () => {
      halt();
      ids = owner ? [every(60_000, funds), every(10_000, list), every(15_000, positions)] : [every(60_000, funds)];
    };
    go();
    const sub = AppState.addEventListener("change", (s) => (s === "active" ? go() : halt()));
    return () => {
      alive.current = false;
      halt();
      sub.remove();
    };
  }, [on, owner, funds, list, positions]);

  const refresh = useCallback(async () => void (await Promise.all([funds(), list(), positions()])), [funds, list, positions]);
  const place = useCallback(async (code: string, sym: string): Promise<Said> => {
    const before = known.current;
    const sent = (id = "") => ({ ok: true, text: tt("Order sent to Groww ({0}). The stop loss goes in as soon as it fills.", { 0: id }) });
    try {
      const r = await call<Reply & { trade?: Trade }>("/orders/manual/place", { code });
      if (r.ok) return sent(r.trade?.id);
      if (!/expired/i.test(r.error ?? "")) return { ok: false, text: r.error ?? tt("Not placed") };
    } catch (e) {
      if (!(e instanceof NoAnswer)) return { ok: false, text: (e as Error).message };
    } finally {
      void refresh();
    }
    // No answer, or "expired" for a code shown as good. The phone's network layer sends a request again by itself when the
    // line drops, and the second one finds the code used: the order may be in. So the list is asked, never the user's luck.
    await new Promise((done) => setTimeout(done, 1500));
    const mine = before && (await list())?.find((t) => t.sym === sym && !before.has(t.id));
    return mine ? sent(mine.id) : { ok: false, text: tt("No clear answer came. The order MAY have been sent: look at your orders today and in Groww before you try again.") };
  }, [refresh, list]);
  const act = useCallback(async (id: string, what: "cancel" | "exit"): Promise<Said> => {
    try {
      const r = await call<Reply>(`/orders/manual/${what}`, { id }, 20_000);
      return r.ok ? { ok: true, text: what === "exit" ? tt("Asked to sell now") : tt("Asked to cancel") } : { ok: false, text: r.error ?? tt("Not accepted") };
    } catch (e) {
      return { ok: false, text: e instanceof NoAnswer ? tt("No answer came. Check Groww before you try again.") : (e as Error).message };
    } finally {
      void refresh();
    }
  }, [refresh]);
  const value = useMemo(() => ({ balance, trades, groww, stale, place, act, notice, tell, defaults, remember, refresh }), [balance, trades, groww, stale, place, act, notice, defaults, remember, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useOrders = () => useContext(Ctx)!;

/** The clean-up batch (server: aitrader/cleanup.py; order_service.py /orders/cleanup): the owner only. */
export interface CleanupSettings { nightly: boolean; at: string; scan_times: string[]; keep: Record<string, number>; on: Record<string, boolean> }
export interface CleanupRun { at: string; by: string; dry: boolean; result: Record<string, number | string> }
export interface CleanupView extends Reply { settings: CleanupSettings; kinds: Record<string, { what: string; least: number; most: number }>; preview: Record<string, number | string>; runs: CleanupRun[] }
export const cleanupView = () => call<CleanupView>("/orders/cleanup", undefined, 60_000);
export const cleanupSave = (s: CleanupSettings) => call<Reply & { settings: CleanupSettings }>("/orders/cleanup/settings", s, 20_000);
export const cleanupRun = (dry: boolean) => call<Reply & { run: CleanupRun }>("/orders/cleanup/run", { dry }, 120_000);

/** Dr. Kungfu Panda, the owner's trading agent (server: aitrader/agent/panda.py; GET /orders/agent): the owner only. Live is
 *  shadow only: it writes down the orders it would send on the Groww cash and never sends one. */
export type TraceStep = [stage: string, ok: boolean, note: string];
export interface AgentSignal { source: "orb5" | "rsi60" | "macd5" | "macd15"; sym: string; side: "buy" | "sell"; at: string; entry: number; stop: number; target?: number | null; trail?: number; r?: number; score: number; taken: boolean; why: string | null; ended?: string; traits: string[]; trace: TraceStep[]; state?: "open" | "closed"; now?: number }
export interface AgentExam { source: string | null; kind: string | null; why: string; adopted: boolean; exam: string; v?: number }
export interface AgentDay { day: string; signals: AgentSignal[]; paper: { r: number; net: number; n: number }; live: { on: boolean; r: number; net: number; n: number; cash: number | null }; exam?: AgentExam[]; note?: string }
export interface AgentSource { name: string; on: boolean; v: number; stop: string[]; g: number; w: Record<string, number> }
/** The index agent's real trades (server: aitrader/index_live.py): one lot of the option a signal names, on the owner's Groww. */
export type RealMode = "off" | "confirm" | "auto";
export interface RealTrade {
  id: string; sym: string; side: "buy" | "sell"; at: string; option: string | null; status: "offered" | "waiting" | "open" | "exiting" | "closed" | "skipped" | "failed"
  why?: string; exit?: number | boolean | null; premium?: number; cost?: number; est_loss?: number; cash?: number; left_s: number; filled?: number; fill?: number; sl?: number; last?: number; net?: number; elsewhere?: number | null
  stop: number; trail?: number; target: number | null; events: { at: string; what: string }[]
}
export interface IndexReal { mode: RealMode; risk_pct: number; risks: number[]; enabled: boolean; most: number; net: number; trades: RealTrade[] }
export type IndexAct = { do: "mode"; mode?: RealMode; risk_pct?: number } | { do: "place" | "skip" | "exit"; id: string };
/** The index agent (server: aitrader/agent/index_agent.py): MACD + RSI on 5 and 15 minutes, on paper, and its real trades. */
export type IndexAgentView = Pick<AgentView, "name" | "started" | "stages" | "paper" | "sources" | "today" | "days" | "history"> & { real?: IndexReal };
export interface AgentView extends Reply {
  name: string; started: string | null; stages: string[];
  paper: { capital: number; equity: number; trades: number; wins: number; r: number; net: number; win_rate: number | null };
  live: { mode: "auto" | "off"; on: boolean; since: string | null; cash: number | null; trades: number; r: number; net: number; shadow: true };
  promote: { trades: number; need_trades: number; r: number; recent_r: number; days: number; demote_r: number };
  sources: Record<string, AgentSource>; today?: AgentDay | null; days: AgentDay[]; history: (AgentExam & { day: string })[];
  /** missing on an older server, null when it could not be read */
  index?: IndexAgentView | null;
}
export const agentView = () => call<AgentView>("/orders/agent", undefined, 30_000);
/** ``said``: why a tap was not done. */
export const agentIndex = (what: IndexAct) => call<AgentView & { said?: string | null }>("/orders/agent/index", what, 60_000);
export const agentLive = (mode: "auto" | "off") => call<AgentView>("/orders/agent/live", { mode }, 20_000);

/** The event logs (server: aitrader/events.py read; order_service.py GET /orders/events): the owner only. */
export interface LoggedEvent { id: string; topic: string; at: string; scope?: string; bus: string; data: Record<string, unknown>; done: string[]; failed: { by: string; why: string }[] }
export interface EventLogView extends Reply { day: string; days: string[]; buses: string[]; topics: Record<string, number>; listeners: Record<string, { done?: number; failed?: number }>; total: number; events: LoggedEvent[] }
export const eventLog = (p: { day?: string; topic?: string; q?: string }) =>
  call<EventLogView>(`/orders/events?${Object.entries(p).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&")}&limit=150`, undefined, 30_000);
