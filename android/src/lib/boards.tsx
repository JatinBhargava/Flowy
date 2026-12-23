import { createContext, type ReactNode, useContext } from "react";

import { type Polled, usePoll } from "./data";

/** Live prices, every 20 seconds: [last, day high, day low] */
export interface Pulse {
  day: string;
  at: string;
  px: Record<string, [number, number, number]>;
}

// ---- RSI 60 stocks (server/aitrader/rsi60.py; production/src/pages/rsi60.tsx)
export type DaySignal = [at: string, entry: number, hit: "target" | "sl" | null, hitAt: string | null, exit: number, target?: number];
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
}
export interface Stocks {
  ok: boolean;
  session?: string;
  computed?: string;
  shortlist?: number;
  passing?: number;
  rows?: Row[];
}

/** The row with the live price in it. */
export function livePx(x: Row, q: Pulse | undefined, day: string | undefined): Row {
  const p = q && q.day === day ? q.px[x.sym]?.[0] : undefined;
  if (!p) return x;
  const run = x.entry != null && x.sl != null && x.entry > x.sl && !x.hit;
  return { ...x, now: p, chg: 100 * (p / x.open - 1), ...(run ? { r_now: (p - x.entry!) / (x.entry! - x.sl!) } : {}) };
}

// ---- NIFTY 50 / BANK NIFTY (server/aitrader/index_rsi.py; production/src/components/rsi60-index.tsx)
export type Side = "buy" | "sell";
export type Tf = "5" | "15";
export interface Sig {
  side: Side;
  day: string;
  at: string;
  price: number;
  /** the level the two lines crossed at */
  rsi: number;
  today: boolean;
  sl?: number;
  target?: number;
  hit?: "target" | "sl" | "out" | null;
  hit_at?: string | null;
  exit?: number | null;
}
export interface Frame {
  at: string;
  rsi: number;
  ma: number;
  /** after the last finished candle: close, average gain, average loss, RSI, smoothed line, sum of the last 13 RSIs */
  st?: number[];
  signals: Sig[];
  chart: { t: string[]; o: number[]; h: number[]; l: number[]; c: number[]; rsi: (number | null)[]; ma: (number | null)[]; marks: [number, Side][] };
}
export interface IndexRow {
  name: string;
  day: string;
  price: number;
  chg: number | null;
  prev?: number | null;
  tf: Partial<Record<Tf, Frame>>;
  odds?: Record<Tf, Record<Side, [number, number, number]>>;
}
export interface Indexes {
  ok: boolean;
  low: number;
  high: number;
  rows?: IndexRow[];
}
const PULSE: Record<string, string> = { "NIFTY 50": "NIFTY", "BANK NIFTY": "BANKNIFTY" };

/** One index on one timeframe with the live price in it; the same sums as read() on the website. */
export function readIndex(x: IndexRow, tf: Tf, low: number, high: number, pulse?: Pulse) {
  const f = x.tf[tf];
  if (!f) return undefined;
  const px = pulse && pulse.day === x.day ? pulse.px[PULSE[x.name]]?.[0] : undefined;
  const last = px ?? x.price;
  const chg = px && x.prev ? 100 * (px / x.prev - 1) : x.chg;
  let { rsi, ma } = f;
  let forming: Side | undefined;
  const live = !!px && f.st?.length === 6 && f.at < "15:30" && pulse!.at.slice(0, 5) < "15:30"; // a candle is forming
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
  return { f, last, chg, rsi, ma, live, forming, now: f.signals.find((s) => s.today) };
}

// ---- shared by every tab, so a board is read once
interface Boards {
  stocks: Polled<Stocks>;
  index: Polled<Indexes>;
  pulse: Polled<Pulse>;
}
const Ctx = createContext<Boards | null>(null);
export function BoardsProvider({ children }: { children: ReactNode }) {
  const stocks = usePoll<Stocks>("/api/rsi60/live", 60_000);
  const index = usePoll<Indexes>("/api/rsi60/index", 60_000);
  const pulse = usePoll<Pulse>("/api/orb/pulse", 20_000, false);
  return <Ctx.Provider value={{ stocks, index, pulse }}>{children}</Ctx.Provider>;
}
export const useBoards = () => useContext(Ctx)!;
