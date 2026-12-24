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
