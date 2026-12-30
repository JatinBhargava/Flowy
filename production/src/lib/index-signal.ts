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
/** The boards' timeframes, in minutes: 240 and 1440 are 4 hours and 1 day (user, 28 Dec 2026). */
export const TFS = ["5", "15", "30", "240", "1440"] as const;
export type Tf = (typeof TFS)[number];
/** 4 hours and 1 day run over days: no 15:15 exit, and a signal is dated (server: aitrader/index_long.py). */
export const swing = (tf: string) => Number(tf) >= 240;
export const tfName = (tf: string) => (tf === "1440" ? tt("1 day") : tf === "240" ? tt("{0} hr", { 0: 4 }) : tt("{0} min", { 0: tf }));
/** Fewer past signals than this say nothing. */
export const FEW = 30;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "NIFTY 25350 CE · 29 Dec" */
export const optionLabel = (o: IndexOption) => `${o.under} ${o.strike} ${o.kind} · ${Number(o.expiry.slice(8, 10))} ${MON[Number(o.expiry.slice(5, 7)) - 1]}`;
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
export interface IndexSignal {
  claude?: ClaudeRead;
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
  /** 4 hours and 1 day: the day it was reached */
  hit_day?: string | null;
  exit?: number | null;
  /** RSI limits with MACD on: the candle on which the RSI itself crossed */
  rsi_day?: string;
  rsi_at?: string;
  /** the MACD + RSI rule: the candle on which MACD crossed its signal line */
  macd_day?: string;
  macd_at?: string;
  option?: IndexOption;
  /** the EMA rule: the candle on which EMA 9 crossed EMA 21 */
  ema_day?: string;
  ema_at?: string;
  /** RSI limits with MACD on: MACD agreeing is what confirms it */
  agree?: boolean;
  /** a cross waits for a gap between its two lines: the EMAs, MACD and its signal line, or RSI and its own (server: index_rsi.py hold()). `state_at`: the close of
   *  the candle that decided it, or of the latest one; `why` cancelled: a pair crossed back, or the gap stayed too small */
  state?: "waiting" | "confirmed" | "cancelled";
  state_at?: string;
  state_day?: string;
  why?: "back" | "slow" | null;
  gap?: number;
  need?: number;
}

export const pts = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const tone = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
export const dm = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
/** The same with the year when it is not this one: the 1-day signals go back three years. */
export const dmy = (day: string) => (day.slice(0, 4) === istDay().slice(0, 4) ? dm(day) : `${dm(day)} ’${day.slice(2, 4)}`);
/** The signal a card is about: the last of the day; on 4 hours and 1 day the last one, for as long as it waits or runs. */
export function current<S extends IndexSignal>(signals: S[], tf: string): S | undefined {
  const s = signals.find((v) => v.state !== "cancelled" && (v.today || swing(tf)));
  return s && (s.today || s.state === "waiting" || (s.sl != null && !s.hit)) ? s : undefined;
}

/** A signal's result in words, and its profit or loss in % (a sell gains when the index falls). */
export function outcome(s: IndexSignal, last: number) {
  const out = s.exit ?? last;
  const gain = 100 * (s.side === "buy" ? 1 : -1) * (out / s.price - 1);
  const when = s.hit_day ? dmy(s.hit_day) : (s.hit_at ?? "");
  const word =
    s.state === "waiting" ? tt("Waiting") : s.state === "cancelled" ? tt("Cancelled") : s.sl == null ? "—" : s.hit === "target" ? tt("Target {0}", { 0: when }) : s.hit === "sl" ? tt("SL {0}", { 0: when }) : s.hit === "out" ? tt("Neither") : tt("open");
  return { word, gain: s.sl == null ? null : gain, cls: s.hit === "target" ? "text-gain" : s.hit === "sl" ? "text-loss" : s.state === "cancelled" ? "text-muted-foreground" : "" };
}

/** The date in India now, "2026-12-25". */
export const istDay = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });

/** When the candle that closes at `at` opened: charts name a candle by this. The day's last one is short: 15:15 to 15:30 at 30 minutes, 13:15 to 15:30 at 4 hours. */
export function opened(at: string, tf: string) {
  if (tf === "1440") return "09:15";
  if (at === "15:30" && (tf === "30" || tf === "240")) return tf === "30" ? "15:15" : "13:15";
  const m = Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5)) - Number(tf);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
/** A signal's candle, "11:10–11:15" (user, 27 Dec 2026: the closing time alone read as the next candle on their chart). */
export const candle = (at: string, tf: string) => `${opened(at, tf)}–${at}`;
/** The same with its date where that is not plainly today: "24 Dec 09:15–13:15", and on 1 day "24 Dec". */
export const dated = (day: string, at: string, tf: string) => (tf === "1440" ? dmy(day) : swing(tf) ? `${dmy(day)} ${candle(at, tf)}` : candle(at, tf));

/** What became of a cross, in words. */
export function stateWords(s: IndexSignal, tf: string) {
  if (s.state === "waiting") return s.agree ? tt("Waiting for MACD to agree") : s.macd_at ? tt("Waiting: MACD gap {0}, needs {1}", { 0: s.gap!.toFixed(2), 1: s.need!.toFixed(2) }) : s.ema_at ? tt("Waiting: EMA gap {0}, needs {1}", { 0: s.gap!.toFixed(1), 1: s.need!.toFixed(1) }) : tt("Waiting: RSI gap {0}, needs {1}", { 0: s.gap!.toFixed(1), 1: s.need!.toFixed(1) });
  if (s.state === "cancelled") {
    if (s.agree) return s.why === "back" ? tt("Cancelled: RSI crossed back before MACD agreed") : tt("Cancelled: the day ended before MACD agreed");
    return s.why === "back" ? tt("Cancelled: the lines crossed back") : s.ema_at ? tt("Cancelled: the EMA gap stayed too small") : tt("Cancelled: the gap stayed too small");
  }
  if (s.agree) return tt("Confirmed: MACD agreed");
  return s.state_at === s.at && (s.state_day ?? s.day) === s.day ? tt("Confirmed at once") : tt("Confirmed on the {0} candle", { 0: dated(s.state_day ?? s.day, s.state_at!, tf) });
}
