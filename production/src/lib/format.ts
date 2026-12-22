const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })

export const price = (v: number | null | undefined) => (v == null || Number.isNaN(v) ? "—" : `₹${inr.format(v)}`)

export function pct(v: number | null | undefined, digits = 2) {
  if (v == null) return "—"
  const r = Number(v.toFixed(digits)) // so −0.001 prints as 0.00%, not −0.00%
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(digits)}%`
}

export const ratio = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 100)}%`)

/** "2026-12-03 14:45" → "14:45"; keeps the date when it is not today. */
export function clock(ts: string | null | undefined, today = new Date()) {
  if (!ts) return "—"
  const [d, t] = ts.split(" ")
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
  return d === iso ? t : `${d.slice(8, 10)} ${monthShort(d)} ${t ?? ""}`.trim()
}

function monthShort(d: string) {
  const m = Number(d.slice(5, 7))
  return ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1] ?? ""
}

/** Colour for a sign marker only: numbers themselves stay in ink. */
export const signColor = (v: number | null | undefined) =>
  v == null || v === 0 ? "text-muted-foreground" : v > 0 ? "text-gain" : "text-loss"
