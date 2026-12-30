import { useIsFocused } from "expo-router";
import { createContext, type ReactNode, startTransition, useContext, useDeferredValue, useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";

import { ANON, BASE } from "./auth";
import { type Polled, usePoll } from "./data";
import ODDS from "./index-odds.json";
import MACD_ODDS from "./index-odds-macd.json";
import { swing } from "./format";
import { useKept } from "./kept";
import { type Levels, useLevels } from "./levels";
import { fold, type Live, listen, overlay } from "./live";
import type { ClaudeBook } from "./orb";

/** Live prices: [last, day high, day low]. The 20-second snapshot with Groww's feed laid over it every 2 s (lib/live.ts). */
export interface Pulse {
  day: string;
  at: string;
  px: Record<string, [number, number, number]>;
}

// ---- RSI 60 stocks (server/aitrader/rsi60.py; production/src/pages/rsi60.tsx)
/** time, entry, what came first, when, the price it ended at, its target, the highest price on the way (server: rsi60.py _signals()) */
export type DaySignal = [at: string, entry: number, hit: "target" | "sl" | null, hitAt: string | null, exit: number, target?: number, best?: number];
export interface Row {
  sym: string;
  name: string;
  open: number;
  now: number;
  chg: number;
  rsi_m: number;
  rsi_w: number;
  rsi_d: number;
  rsi_5: number;
  all: boolean;
  since: string | null;
  first: string | null;
  miss: string[];
  entry?: number;
  sl?: number;
  target?: number;
  risk_pct?: number;
  hit?: "sl" | "target" | null;
  hit_at?: string | null;
  r_now?: number;
  p_target?: number;
  p_sl?: number;
  today?: DaySignal[];
  /** set by the history's filter: `today` holds only the signals that match, out of this many (rsi.tsx withSignals) */
  todayOf?: number;
  /** the same with the 5-minute RSI above 55 / 50: passing, since, levels and odds */
  r5_55?: Partial<Row>;
  r5_50?: Partial<Row>;
}
/** the level the 5-minute RSI must be above */
export type R5 = "60" | "55" | "50";
export interface Stocks {
  ok: boolean;
  session?: string;
  computed?: string;
  shortlist?: number;
  passing?: number;
  rows?: Row[];
}

/** What depends on the 5-minute level, swapped for that level's own version. */
const LEVEL_FIELDS = ["all", "since", "first", "miss", "entry", "sl", "target", "risk_pct", "hit", "hit_at", "r_now", "today", "p_target", "p_sl"] as const;
function atLevel(x: Row, r5: R5): Row {
  const alt = r5 === "55" ? x.r5_55 : r5 === "50" ? x.r5_50 : undefined;
  if (!alt) return x;
  const out: Partial<Row> = { ...x };
  for (const k of LEVEL_FIELDS) delete out[k];
  return { ...out, ...alt } as Row;
}

/** The row at the chosen 5-minute level, with the live price in it. */
export function rowAt(row: Row, r5: R5, q: Pulse | undefined, day: string | undefined): Row {
  const x = atLevel(row, r5);
  const p = q && q.day === day ? q.px[x.sym]?.[0] : undefined;
  if (!p) return x;
  const run = x.entry != null && x.sl != null && x.entry > x.sl && !x.hit;
  return { ...x, now: p, chg: 100 * (p / x.open - 1), ...(run ? { r_now: (p - x.entry!) / (x.entry! - x.sl!) } : {}) };
}

// ---- NIFTY 50 / BANK NIFTY (server/aitrader/index_rsi.py; production/src/components/rsi60-index.tsx)
export type Side = "buy" | "sell";
/** in minutes: 240 and 1440 are 4 hours and 1 day (user, 28 Dec 2026) */
export const TFS = ["5", "15", "30", "240", "1440"] as const;
export type Tf = (typeof TFS)[number];
/** The call or put an index signal names (server: aitrader/index_options.py), with its premium when first seen and now. */
export interface IndexOption {
  under: string;
  kind: "CE" | "PE";
  strike: number;
  expiry: string;
  symbol: string;
  lot: number;
  premium?: number;
  premium_at?: string;
  now?: number;
  now_at?: string;
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "NIFTY 25350 CE · 29 Dec" */
export const optionLabel = (o: IndexOption) => `${o.under} ${o.strike} ${o.kind} · ${Number(o.expiry.slice(8, 10))} ${MON[Number(o.expiry.slice(5, 7)) - 1]}`;
/** Which rule the Index tab shows: RSI crossing its smoothed line at the user's limits, or EMA 9/21 or MACD 9/21/9 crossing with RSI. */
export const RULES = ["rsi", "ema", "macd"] as const;
export type Rule = (typeof RULES)[number];
/** Claude's reading of a MACD + RSI signal (server: aitrader/index_claude.py), made once, a moment after the signal was confirmed. */
export interface ClaudeRead {
  at: string;
  verdict: "agrees" | "mixed" | "against";
  confidence: "low" | "medium" | "high";
  summary: string;
  why: string;
  watch: string;
  points: { area: "chart" | "market" | "shares" | "options" | "news" | "levels" | "past"; side: "for" | "against" | "neutral"; text: string; refs: { title: string; url: string }[] }[];
  headlines: number;
  shares?: { rows: { sym: string; w: number; day: number; m15: number; above: boolean }[]; pull: number };
  options?: { expiry: string; left: number; pcr: number | null; calls: number[]; puts: number[]; move: number | null; mine?: { strike: number; kind: string; px: number; delta: number; gamma: number; theta: number; vega: number; iv: number } };
  held?: { day: string; fii: number | null; dii: number | null; fii_was: number | null };
}
export interface Sig {
  claude?: ClaudeRead;
  /** the EMA rule: when each of its two crosses came; RSI limits with MACD on: when the RSI crossed */
  ema_at?: string;
  /** RSI limits with MACD on: MACD agreeing is what confirms it */
  agree?: boolean;
  rsi_at?: string;
  ema_day?: string;
  rsi_day?: string;
  /** the MACD + RSI rule: when MACD crossed its signal line */
  macd_at?: string;
  macd_day?: string;
  side: Side;
  day: string;
  at: string;
  price: number;
  /** the level the two lines crossed at */
  rsi: number;
  /** its candle's open, high and low; the close is `price` */
  ohl?: [number, number, number];
  today: boolean;
  sl?: number;
  target?: number;
  hit?: "target" | "sl" | "out" | null;
  hit_at?: string | null;
  /** 4 hours and 1 day: the day it was reached */
  hit_day?: string | null;
  exit?: number | null;
  /** the closest it came to the target before it ended (server: index_rsi.py plan()) */
  best?: number | null;
  option?: IndexOption;
  /** a cross waits until its two lines (EMAs, MACD and its signal line, RSI and its own) are `need` apart (server: index_rsi.py hold()); `state_at`: the close of the
   *  candle that decided it; `close`: of the signal's own candle, as `price` is the confirmed entry */
  state?: "waiting" | "confirmed" | "cancelled";
  state_at?: string;
  state_day?: string;
  why?: "back" | "slow" | null;
  gap?: number;
  need?: number;
  close?: number;
}
type Cross = [number, Side, string, string, number, number, number | null, number | null, Sig["hit"], string | null, number | null, number?, number?, number?, (number | null)?, (string | null)?, (string | null)?, (string | null)?, Sig["state"]?, string?, string?, Sig["why"]?, number?];
export interface Frame {
  at: string;
  /** the day of its last finished candle: on 1 day, yesterday until the close */
  day?: string;
  rsi: number;
  ma: number;
  /** after the last finished candle: close, average gain, average loss, RSI, smoothed line, sum of the last 13 RSIs */
  st?: number[];
  signals: Sig[];
  /** the EMA rule (server/aitrader/index_ema.py): which way EMA 9 / 21 and RSI / its line last crossed, and when */
  ema?: Turned | null;
  osc?: Turned | null;
  /** the MACD + RSI rule (server/aitrader/index_macd.py): which way MACD last crossed its signal line, and when */
  macd_turn?: Turned | null;
  /** newest first, every cross up below 50 and down above 50: candles ago, side, day, at, price, level, SL, target, hit, hit at, exit, open, high, low, best, hit day, two blanks, state, day and time of the candle that decided it, why cancelled, the gap */
  crosses?: Cross[];
  /** the same crosses on the candle MACD 9/21/9 agreed on (index_rsi.py agree()), then the RSI cross's own day and time */
  macd?: Cross[];
  /** the crosses MACD has not agreed with, on the RSI's own candle: they wait, or were cancelled */
  macd_off?: Cross[];
  /** a cross MACD has not agreed with yet: side, day, at, level */
  macd_wait?: [Side, string, string, number] | null;
  /** after the last finished candle: EMA 9, EMA 21, MACD's signal line */
  macd_st?: number[];
  /** the user has MACD on (withLevels) */
  macd_on?: boolean;
  /** today's crosses' options, by "13:30:sell" (index_options.py) */
  options?: Record<string, IndexOption>;
  chart: { t: string[]; o: number[]; h: number[]; l: number[]; c: number[]; rsi: (number | null)[]; ma: (number | null)[]; marks: [number, Side, Sig["state"]?][]; /** EMA 9 and EMA 21 */ fast?: number[]; slow?: number[]; macd?: number[]; macd_sig?: number[] };
}
export interface Turned { side: Side; day: string; at: string }
export interface IndexRow {
  name: string;
  day: string;
  price: number;
  chg: number | null;
  prev?: number | null;
  tf: Partial<Record<Tf, Frame>>;
  /** signals, % that reached the target first, % the stop loss first; none when there were too few */
  odds?: Partial<Record<Tf, Partial<Record<Side, number[]>>>>;
}
export interface Indexes {
  ok: boolean;
  low: number;
  high: number;
  /** the points between RSI and its line that confirm a cross */
  gap?: number;
  rows?: IndexRow[];
}
const PULSE: Record<string, string> = { "NIFTY 50": "NIFTY", "BANK NIFTY": "BANKNIFTY" };

const SHOWN = 10; // signals in the list, as the server's
export const FEW = 30; // fewer past signals than this say nothing
type Past = Record<string, Record<Tf, Record<Side, Record<string, number[]>>>>;

const stateOf = (c: Cross, agree: boolean): Sig["state"] => c[18] ?? (agree ? "confirmed" : undefined);

/** The board as if the server's limits were the user's: signals, chart marks and odds; withLevels() of the website. */
function withLevels(v: Indexes, { low, high, macd }: Levels): Indexes {
  return {
    ...v, low, high,
    rows: v.rows?.map((x) => {
      const odds = (tf: Tf) => Object.fromEntries((["buy", "sell"] as const).flatMap((s) => {
        const p = ((macd ? MACD_ODDS : ODDS) as unknown as Past)[x.name]?.[tf]?.[s][s === "buy" ? low : high];
        return p && p[3] >= FEW ? [[s, p.slice(3)]] : [];
      }));
      return {
        ...x,
        odds: Object.fromEntries(TFS.map((k) => [k, odds(k)])),
        tf: Object.fromEntries(Object.entries(x.tf).map(([k, f]) => {
          const beyond = (side: Side, at: number) => (side === "buy" ? at < low : at > high);
          const usual = f.crosses!.map((c) => ({ c, agree: false }));
          // with MACD on: those it agreed with, and those that wait for it or were dropped; newest first
          const all = macd ? [...f.macd!, ...(f.macd_off ?? [])].sort((a, b) => a[0] - b[0]).map((c) => ({ c, agree: true })) : usual;
          const hits = all.filter(({ c }) => beyond(c[1], c[5])).slice(0, SHOWN);
          const n = f.chart.t.length;
          return [k, {
            ...f,
            macd_on: macd,
            macd_wait: macd && f.macd_wait && beyond(f.macd_wait[0], f.macd_wait[3]) ? f.macd_wait : null,
            signals: hits.map(({ c, agree }): Sig => {
              const [, side, day, at, price, rsi, sl, target, hit, hit_at, exit, o, h, l, best, hit_day, rsi_day, rsi_at, , state_day, state_at, why, gap] = c;
              const state = stateOf(c, agree);
              return {
              option: !state || state === "confirmed" ? f.options?.[`${at}:${side}`] : undefined,
              ...(state && { state, state_day: state_day ?? day, state_at: state_at ?? at, why, gap, need: v.gap, agree }),
              side, day, at, price, rsi, today: ((state === "confirmed" && state_day) || day) === x.day, sl: sl ?? undefined, target: target ?? undefined, hit, hit_at, hit_day, exit, best, rsi_day: rsi_day ?? undefined, rsi_at: rsi_at ?? undefined, ohl: o != null ? [o, h!, l!] : undefined,
            }; }),
            chart: { ...f.chart, ...(!macd && { macd: undefined, macd_sig: undefined }), marks: hits.filter(({ c }) => c[0] < n).map(({ c, agree }): [number, Side, Sig["state"]?] => [n - 1 - c[0], c[1], stateOf(c, agree)]).reverse() }, // oldest first
          }];
        })),
      };
    }),
  };
}

/** The signal a card is about: the last of the day; on 4 hours and 1 day the last one, for as long as it waits or runs. */
function current(signals: Sig[], tf: Tf): Sig | undefined {
  const s = signals.find((v) => v.state !== "cancelled" && (v.today || swing(tf)));
  return s && (s.today || s.state === "waiting" || (s.sl != null && !s.hit)) ? s : undefined;
}

/** One index on one timeframe with the live price in it; the same sums as read() on the website. */
export function readIndex(x: IndexRow, tf: Tf, low: number, high: number, pulse?: Pulse) {
  const f = x.tf[tf];
  if (!f) return undefined;
  const px = pulse && pulse.day === x.day ? pulse.px[PULSE[x.name]]?.[0] : undefined;
  const last = px ?? x.price;
  const chg = px && x.prev ? 100 * (px / x.prev - 1) : x.chg;
  let { rsi, ma } = f;
  let forming: Side | undefined;
  const live = !!px && f.st?.length === 6 && (f.at < "15:30" || (f.day ?? x.day) < x.day) && pulse!.at.slice(0, 5) < "15:30"; // a candle is forming
  if (live) {
    const [close, gain, loss, r0, m0, sum] = f.st!;
    const d = px! - close;
    const g = (gain * 13 + Math.max(d, 0)) / 14;
    const l = (loss * 13 + Math.max(-d, 0)) / 14;
    rsi = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    ma = (sum + rsi) / 14;
    const meet = r0 + ((rsi - r0) * (m0 - r0)) / (m0 - r0 + (rsi - ma));
    if (rsi > ma && r0 <= m0 && meet < low) forming = "buy";
    else if (rsi < ma && r0 >= m0 && meet > high) forming = "sell";
  }
  const wait = f.macd_wait ?? undefined;
  if (f.macd_on && live) {
    // a cross now, or one that waits and still holds; and MACD on that side with this price
    const side = forming ?? (wait && (wait[0] === "buy" ? rsi > ma : rsi < ma) ? wait[0] : undefined);
    const [fast, slow, signal] = f.macd_st!;
    const m = fast + (px! - fast) / 5 - (slow + (px! - slow) / 11);
    const h = m - (signal + (m - signal) / 5);
    forming = side && (side === "buy" ? h > 0 : h < 0) ? side : undefined;
  }
  return { f, last, chg, rsi, ma, live, forming, wait, now: current(f.signals, tf) };
}

/** The EMA + RSI or MACD + RSI board, read only once it is chosen. They have no limits: 30 and 70 are only the chart's guide lines. */
export function usePairBoard(rule: "ema" | "macd", on: boolean): Polled<Indexes> {
  const got = usePoll<Omit<Indexes, "low" | "high">>(`/api/index/${rule}`, 60_000, true, on);
  return useMemo(() => ({ ...got, data: got.data && { ...got.data, low: 30, high: 70 } }), [got]);
}

// ---- shared by every tab, so a board is read once
export interface Boards {
  stocks: Polled<Stocks>;
  /** with the user's own limits in it */
  index: Polled<Indexes>;
  /** the user's own limits and the usual ones; none while the board is an old one that can't follow them */
  limits?: ReturnType<typeof useLevels> & { usual: Levels; /** the board has the MACD signals too */ canMacd: boolean };
  pulse: Polled<Pulse>;
  claude: Polled<ClaudeBook>;
  /** the 5-minute RSI level of the lists, the same in RSI 60 and in My bucket; it follows the button (useR5) a moment later */
  r5: R5;
}
const Ctx = createContext<Boards | null>(null);
const R5Ctx = createContext<readonly [R5, (v: R5) => void]>(["60", () => {}]);
export function BoardsProvider({ children }: { children: ReactNode }) {
  const stocks = usePoll<Stocks>("/api/rsi60/live", 60_000);
  const sent = usePoll<Indexes>("/api/rsi60/index", 60_000);
  const own = useLevels();
  const mine = useDeferredValue(own.mine); // − and + answer at once, the board is drawn after them
  const can = !!sent.data?.rows?.length && sent.data.rows.every((x) => Object.values(x.tf).every((f) => f.crosses));
  const canMacd = can && sent.data!.rows!.every((x) => Object.values(x.tf).every((f) => f.macd));
  const index = useMemo(() => {
    if (!can) return sent;
    const { low, high, macd } = mine ?? { low: sent.data!.low, high: sent.data!.high, macd: false };
    return { ...sent, data: withLevels(sent.data!, { low, high, macd: macd && canMacd }) };
  }, [sent, can, canMacd, mine]);
  const [low, high] = [sent.data?.low, sent.data?.high];
  const { mine: chosen, set, state } = own;
  const limits = useMemo(() => (can ? { mine: chosen, set, state, canMacd, usual: { low: low!, high: high! } } : undefined), [can, canMacd, chosen, set, state, low, high]);
  const snap = usePoll<Pulse>("/api/orb/pulse", 20_000, false);
  const live = useLive();
  const pulse = useMemo(() => ({ ...snap, data: overlay(snap.data, live) }), [snap, live]);
  const claude = usePoll<ClaudeBook>("/api/orb/claude", 60_000);
  const [level, setR5] = useKept<R5>("rsi60:r5", "60", ["60", "55", "50"]);
  const r5 = useDeferredValue(level); // the button answers at once, the lists are drawn after it
  const button = useMemo(() => [level, setR5] as const, [level, setR5]);
  const boards = useMemo(() => ({ stocks, index, limits, pulse, claude, r5 }), [stocks, index, limits, pulse, claude, r5]);
  return <R5Ctx.Provider value={button}><Ctx.Provider value={boards}>{children}</Ctx.Provider></R5Ctx.Provider>;
}
export const useBoards = () => useContext(Ctx)!;
/**
 * The boards for a tab: as they are while the tab is on screen; a hidden tab keeps what it had when it was left, so the
 * 2-second prices don't redraw the four tabs nobody is looking at (all are drawn at once, (tabs)/_layout.tsx). Back on
 * screen it catches up at once. Notifications don't depend on it: the droplet sends them.
 */
export function useTabBoards(): Boards {
  const b = useBoards();
  const here = useIsFocused();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- on purpose: hidden, the last value it had on screen
  return useMemo(() => b, [here ? b : null]);
}
/** Groww's live prices from the droplet (server/aitrader/live_px.py), every 2 s in market hours, while the app is on the
 *  screen (user, 24 Dec 2026: "breakout board and momentum and index also use groww live feed? not 20sec pulse"). */
function useLive(): Live | undefined {
  const [live, setLive] = useState<Live>();
  const [on, setOn] = useState(AppState.currentState === "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setOn(s === "active"));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (!on || !BASE || !ANON) return;
    return listen(BASE, ANON, (m) => startTransition(() => setLive((prev) => fold(prev, m)))); // a tap goes first
  }, [on]);
  return live;
}
/** The 5-minute RSI level as its buttons show it, and the way to change it. */
export const useR5 = () => useContext(R5Ctx);
