import { tt } from "./i18n";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

export const pts = (v: number) => inr.format(v);
export const price = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? "—" : `₹${inr.format(v)}`);

export function pct(v: number | null | undefined, digits = 2) {
  if (v == null) return "—";
  const r = Number(v.toFixed(digits));
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(digits)}%`;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dm = (day: string) => `${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1] ?? ""}`;

/** Now in India as "2026-12-23 14:50:00", whatever the phone's own time zone. */
export const ist = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
/** "today", or the day: a holiday still shows the last session. */
export const dayName = (day: string) => (day === ist().slice(0, 10) ? tt("today") : dm(day));
export const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

/** "13:45" and 5 minutes: "13:50"; minus 5: "13:40". */
export const later = (hm: string, minutes: number) => {
  const m = Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)) + minutes;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
/** When the candle that ends at `hm` starts: charts name it by this. The day's last one is short at 30 minutes and 4 hours. */
export const startOf = (hm: string, minutes: number) => (minutes === 1440 ? "09:15" : hm === "15:30" && minutes === 30 ? "15:15" : hm === "15:30" && minutes === 240 ? "13:15" : later(hm, -minutes));
/** A signal's candle, "11:10–11:15" (user, 27 Dec 2026: the closing time alone read as the next candle on their chart). */
export const candle = (at: string, tf: string) => `${startOf(at, Number(tf))}–${at}`;
/** 4 hours and 1 day run over days: no 15:15 exit, and a signal is dated (server: aitrader/index_long.py). */
export const swing = (tf: string) => Number(tf) >= 240;
export const tfName = (tf: string) => (tf === "1440" ? tt("1 day") : tf === "240" ? tt("{0} hr", { 0: 4 }) : tt("{0} min", { 0: tf }));
/** The day, with its year when that is not this one: the 1-day signals go back three years. */
export const dmy = (day: string) => (day.slice(0, 4) === ist().slice(0, 4) ? dm(day) : `${dm(day)} ’${day.slice(2, 4)}`);
/** A candle with its date where that is not plainly today: "24 Dec 09:15–13:15", and on 1 day "24 Dec". */
export const dated = (day: string, at: string, tf: string) => (tf === "1440" ? dmy(day) : swing(tf) ? `${dmy(day)} ${candle(at, tf)}` : candle(at, tf));
