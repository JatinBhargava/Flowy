import { tt } from "@/lib/i18n";

/** What the index boards' signals share (RSI 60's Index tab, the Index EMA page): the shape, the option, the result in words. */
export type Side = "buy" | "sell";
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
export interface IndexSignal {
  side: Side;
  day: string;
  at: string;
  price: number;
  today: boolean;
  /** none on a signal too late in the day; hit "out": neither by 15:15, left at `exit` */
  sl?: number;
  target?: number;
  hit?: "target" | "sl" | "out" | null;
  hit_at?: string | null;
  exit?: number | null;
  option?: IndexOption;
  /** the EMA rule only: a cross waits for the gap between the EMAs (server: index_ema.py confirm()). `state_at`: the close of
   *  the candle that decided it, or of the latest one; `why` cancelled: a pair crossed back, or the gap stayed too small */
  state?: "waiting" | "confirmed" | "cancelled";
  state_at?: string;
  why?: "back" | "slow" | null;
  gap?: number;
  need?: number;
}

export const pts = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const tone = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
export const dm = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** A signal's result in words, and its profit or loss in % (a sell gains when the index falls). */
export function outcome(s: IndexSignal, last: number) {
  const out = s.exit ?? last;
  const gain = 100 * (s.side === "buy" ? 1 : -1) * (out / s.price - 1);
  const word =
    s.state === "waiting" ? tt("Waiting") : s.state === "cancelled" ? tt("Cancelled") : s.sl == null ? "—" : s.hit === "target" ? tt("Target {0}", { 0: s.hit_at! }) : s.hit === "sl" ? tt("SL {0}", { 0: s.hit_at! }) : s.hit === "out" ? tt("Neither") : tt("open");
  return { word, gain: s.sl == null ? null : gain, cls: s.hit === "target" ? "text-gain" : s.hit === "sl" ? "text-loss" : s.state === "cancelled" ? "text-muted-foreground" : "" };
}

/** The date in India now, "2026-12-25". */
export const istDay = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });

/** When the candle that closes at `at` opened: charts name a candle by this. The day's last 30-minute one is short, 15:15 to 15:30. */
export function opened(at: string, tf: string) {
  if (tf === "30" && at === "15:30") return "15:15";
  const m = Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5)) - Number(tf);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
/** A signal's candle, "11:10–11:15" (user, 27 Dec 2026: the closing time alone read as the next candle on their chart). */
export const candle = (at: string, tf: string) => `${opened(at, tf)}–${at}`;

/** What became of a cross, in words. */
export function stateWords(s: IndexSignal, tf: string) {
  if (s.state === "waiting") return tt("Waiting: EMA gap {0}, needs {1}", { 0: s.gap!.toFixed(1), 1: s.need!.toFixed(1) });
  if (s.state === "cancelled") return s.why === "back" ? tt("Cancelled: the lines crossed back") : tt("Cancelled: the EMA gap stayed too small");
  return s.state_at === s.at ? tt("Confirmed at once") : tt("Confirmed on the {0} candle", { 0: candle(s.state_at!, tf) });
}
