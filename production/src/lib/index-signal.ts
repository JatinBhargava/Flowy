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
}

export const pts = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const tone = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
export const dm = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** A signal's result in words, and its profit or loss in % (a sell gains when the index falls). */
export function outcome(s: IndexSignal, last: number) {
  const out = s.exit ?? last;
  const gain = 100 * (s.side === "buy" ? 1 : -1) * (out / s.price - 1);
  const word =
    s.sl == null ? "—" : s.hit === "target" ? tt("Target {0}", { 0: s.hit_at! }) : s.hit === "sl" ? tt("SL {0}", { 0: s.hit_at! }) : s.hit === "out" ? tt("Neither") : tt("open");
  return { word, gain: s.sl == null ? null : gain, cls: s.hit === "target" ? "text-gain" : s.hit === "sl" ? "text-loss" : "" };
}

/** The date in India now, "2026-12-25". */
export const istDay = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
