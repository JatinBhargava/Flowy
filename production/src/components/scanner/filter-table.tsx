import { ArrowDown, ArrowUp } from "lucide-react"
import { useState } from "react"

import type { Plan } from "@/lib/scanner"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"

type Key = "symbol" | "rvol" | "atr" | "r"

/** The trade's result in R: target and stop from the plan, in a trade from the live price (the 20-second pulse when
 *  there is one), squared off from the status line's figure. No trade (waiting, forming, too late, skipped): null. */
function rOf(p: Plan): number | null {
  const risk = Math.abs(p.entry - p.stop)
  if (!(risk > 0)) return null
  const sign = p.side === "LONG" ? 1 : -1
  if (p.state === "target") return Math.abs(p.target - p.entry) / risk
  if (p.state === "stopped") return -1
  if (p.state === "active") return p.live?.r_now ?? (sign * (p.price - p.entry)) / risk
  if (p.state === "closed") {
    const m = p.status.match(/\(([+\-−]?\d+(?:\.\d+)?)R\)/) // "squared off at 15:14 (+1.2R)"
    return m ? Number(m[1].replace("−", "-")) : (sign * (p.price - p.entry)) / risk
  }
  return null
}

/** Every stock the page's filters keep, as a compact table beside the cards: sort by name, RVOL, ATR or R (click a
 *  header; again to reverse); a stock opens its chart. The dot is the trade's side (green buy, red sell). */
export function FilterTable({ plans, selected, onSelect }: { plans: Plan[]; selected?: string | null; onSelect: (sym: string) => void }) {
  const [sort, setSort] = useState<{ k: Key; desc: boolean }>({ k: "rvol", desc: true })
  const num = (p: Plan) => (sort.k === "rvol" ? (p.rvol ?? -1) : sort.k === "r" ? rOf(p) : p.atr_pct)
  const rows = [...plans].sort((a, b) => {
    if (sort.k === "symbol") return sort.desc ? b.symbol.localeCompare(a.symbol) : a.symbol.localeCompare(b.symbol)
    const x = num(a)
    const y = num(b)
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1 // no trade: always last
    return sort.desc ? y - x : x - y
  })
  const head = (k: Key, label: string, right = false) => (
    <th scope="col" aria-sort={sort.k === k ? (sort.desc ? "descending" : "ascending") : "none"} className={cn("py-1.5 font-medium", right && "text-right")}>
      <button
        type="button"
        onClick={() => setSort((s) => (s.k === k ? { k, desc: !s.desc } : { k, desc: k !== "symbol" }))}
        className={cn("inline-flex items-center gap-0.5 hover:text-foreground", sort.k === k && "text-foreground")}
      >
        {label}
        {sort.k === k && (sort.desc ? <ArrowDown aria-hidden className="size-3" /> : <ArrowUp aria-hidden className="size-3" />)}
      </button>
    </th>
  )
  const rCell = (p: Plan) => {
    const r = rOf(p)
    if (r == null) return <span className="text-muted-foreground">—</span>
    const v = Math.round(r * 10) / 10
    return (
      <span className={v > 0 ? "text-gain" : v < 0 ? "text-loss" : undefined}>
        {v > 0 ? "+" : v < 0 ? "−" : ""}
        {Math.abs(v).toFixed(1)}R
      </span>
    )
  }
  return (
    <section className="mc-card flex flex-col gap-1.5 px-3 py-3 xl:sticky xl:top-4" aria-label={tt("Stocks in your filters")}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="eyebrow">{tt("Stocks in your filters")}</p>
        <span className="text-xs text-muted-foreground tabular-nums">{plans.length}</span>
      </div>
      {plans.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">{tt("No stock matches the filters.")}</p>
      ) : (
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full text-xs tabular-nums">
            <thead className="sticky top-0 bg-card text-left text-muted-foreground">
              <tr>
                {head("symbol", tt("Stock"))}
                {head("rvol", "RVOL", true)}
                {head("atr", "ATR", true)}
                {head("r", "R", true)}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.symbol} className={cn("border-t border-border/60", selected === p.symbol && "bg-blue-50 dark:bg-blue-950")}>
                  <td className="py-1 pr-2">
                    <button type="button" onClick={() => onSelect(p.symbol)} className="flex items-center gap-1.5 font-medium hover:underline">
                      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", p.side === "LONG" ? "bg-gain" : "bg-loss")} />
                      {p.symbol}
                    </button>
                  </td>
                  <td className="py-1 text-right">{p.rvol != null ? `${p.rvol.toFixed(1)}×` : "—"}</td>
                  <td className="py-1 text-right">{p.atr_pct.toFixed(1)}%</td>
                  <td className="py-1 pl-2 text-right font-medium">{rCell(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
