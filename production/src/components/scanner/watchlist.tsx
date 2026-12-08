import { Check, X } from "lucide-react"
import { useEffect, useState } from "react"

import { Panel, Stillness } from "@/components/dash/panel"
import { Pager, Segmented } from "@/components/mc"
import { Signed } from "@/components/dash/motion"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { pct, price } from "@/lib/format"
import type { Row } from "@/lib/scanner"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"
type Filter = "passed" | "near" | "all"

/** The scanner's reasons ("RVOL 3.1 < 5; ATR 1.2% too quiet") in plain words. */
export function plainWhy(why: string): string {
  return why
    .split("; ")
    .map((w) => {
      let m = w.match(/^RVOL ([\d.]+) < ([\d.]+)$/)
      if (m) return `volume only ${m[1]}× usual (needs ${m[2]}×)`
      m = w.match(/^ATR ([\d.]+)% too quiet$/)
      if (m) return `moves only ${m[1]}% a day, too quiet`
      m = w.match(/^ATR ([\d.]+)% too wild$/)
      if (m) return `moves ${m[1]}% a day, too wild`
      m = w.match(/^gap ([+\-\d.]+)% too small$/)
      if (m) return `opened only ${m[1]}% from yesterday`
      m = w.match(/^EMA (\w+) (\w+), trade side (\w+)$/)
      if (m) return `${m[2] === "bull" ? "up" : m[2] === "bear" ? "down" : m[2]}-trend (${m[1]}) against the ${m[3] === "LONG" ? "buy" : "sell"}`
      m = w.match(/^EMA (\w+) (\w+), need (\w+)$/)
      if (m) return `trend (${m[1]}) is ${m[2] === "bull" ? "up" : m[2] === "bear" ? "down" : m[2]}, needs ${m[3] === "bull" ? "up" : "down"}`
      if (w === "in F&O ban") return "in the F&O ban today"
      return w
    })
    .join("; ")
}

/** Every stock scanned, loudest volume first, with the reason each one did or did not pass. */
export function Watchlist({
  rows,
  minRvol,
  rangeTo,
  selected,
  onSelect,
}: {
  rows: Row[]
  minRvol: number
  rangeTo?: string // the plan's check time ("day so far"); empty = the first 15 minutes
  selected?: string | null
  onSelect?: (sym: string) => void
}) {
  const [filter, setFilter] = useState<Filter>("near")
  const [page, setPage] = useState(0)

  const near = (r: Row) => r.passed || r.rvol >= minRvol * 0.6
  const shown = rows.filter((r) => (filter === "passed" ? r.passed : filter === "near" ? near(r) : true))
  const SIZE = 15
  const pages = Math.max(1, Math.ceil(shown.length / SIZE))
  // back to page 1 when the list changes (another tab, a search); never past the last page
  useEffect(() => setPage(0), [filter, rows.length])
  const at = Math.min(page, pages - 1)
  const list = shown.slice(at * SIZE, (at + 1) * SIZE)
  const maxRvol = Math.max(minRvol * 1.6, ...rows.slice(0, 5).map((r) => r.rvol || 0))
  const counts = { passed: rows.filter((r) => r.passed).length, near: rows.filter(near).length, all: rows.length }

  return (
    <Panel
      eyebrow={tt("Every stock checked, loudest volume first · click a row for its chart")}
      title={tt("Who is close")}
      dot="olive"
      aside={
        <Segmented
          id="wl"
          value={filter}
          onChange={setFilter}
          options={
            [
              ["passed", tt("Pass {0}", { 0: counts.passed })],
              ["near", tt("Nearly {0}", { 0: counts.near })],
              ["all", tt("All {0}", { 0: counts.all })],
            ] as const
          }
        />
      }
    >
      {shown.length === 0 ? (
        <Stillness>{tt("Nothing here yet. Run a scan.")}</Stillness>
      ) : (
        <>
          <div className="-mx-2 overflow-x-auto">
            <Table>
              <TableHeader className="[&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
                <TableRow className="hover:bg-transparent">
                  {(
                    [
                      [tt("Stock")],
                      [tt("Price")],
                      [tt("Today")],
                      [tt("Opened"), tt("the gap: how far today opened from yesterday's close")],
                      [tt("Volume vs usual"), tt("RVOL: volume so far vs the usual by this time of day; the tick is the rule's minimum")],
                      [tt("Moves a day"), tt("ATR: how much it usually moves in a day, as % of price")],
                      [rangeTo ? tt("Range 09:15–{0}", { 0: rangeTo }) : "First 15 min range"],
                      [tt("Broke"), tt("which side of the range the price broke")],
                      [tt("Trend"), tt("EMA 9 / 21 and RSI on 15-minute candles")],
                      [tt("Why not")],
                    ] as const
                  ).map(([h, tip], i) => (
                    <TableHead key={h} title={tip} className={cn("eyebrow h-7", i >= 1 && i <= 5 && "text-right")}>
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((r) => (
                  <TableRow
                    key={r.symbol}
                    onClick={() => onSelect?.(r.symbol)}
                    title={onSelect ? tt("Click to show its chart") : undefined}
                    className={cn(
                      "text-xs hover:bg-row-hover [&>td]:py-1",
                      onSelect && "cursor-pointer",
                      !r.passed && "text-muted-foreground",
                      selected === r.symbol && "bg-mustard/20 text-foreground",
                    )}
                  >
                    <TableCell className="font-heading font-semibold tracking-wide text-foreground">{r.symbol}</TableCell>
                    <TableCell className="text-right tabular-nums">{price(r.price)}</TableCell>
                    <TableCell className="text-right">
                      <Signed value={r.chg_pct} className="justify-end">
                        {pct(r.chg_pct, 1)}
                      </Signed>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{pct(r.gap_pct, 1)}</TableCell>
                    <TableCell className="text-right">
                      <RvolBar v={r.rvol} min={minRvol} max={maxRvol} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.atr_pct != null ? `${r.atr_pct.toFixed(1)}%` : "—"}</TableCell>
                    <TableCell className="text-xs tabular-nums">
                      {r.or_low != null && r.or_high != null ? `${price(r.or_low)} – ${price(r.or_high)}` : "forming"}
                    </TableCell>
                    <TableCell className="text-xs">{r.orb_side === "LONG" ? "up" : r.orb_side === "SHORT" ? "down" : "—"}</TableCell>
                    <TableCell className="text-xs">
                      {r.ema_state === "bull" ? "up" : r.ema_state === "bear" ? "down" : (r.ema_state ?? "—")}
                    </TableCell>
                    <TableCell className="max-w-56 min-w-44 text-xs whitespace-normal">
                      {r.passed ? (
                        <span className="inline-flex items-center gap-1 font-medium text-foreground">
                          <Check aria-hidden className="size-3.5 text-olive" strokeWidth={3} /> {tt("passes")}
                        </span>
                      ) : (
                        <span className="inline-flex items-start gap-1">
                          <X aria-hidden className="mt-0.5 size-3 shrink-0" />
                          {r.banned ? tt("in the F&O ban today") : plainWhy(r.why || "") || "filtered"}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Pager page={at} size={SIZE} total={shown.length} onPage={setPage} what="stocks" />
        </>
      )}
    </Panel>
  )
}

/** RVOL as a short bar with a tick at the scanner's minimum. */
function RvolBar({ v, min, max }: { v: number; min: number; max: number }) {
  const w = Math.min(100, (v / max) * 100)
  const t = Math.min(100, (min / max) * 100)
  return (
    <span className="inline-flex items-center justify-end gap-2 tabular-nums">
      <span className="relative h-2 w-16 rounded-full bg-muted">
        <span className={cn("absolute inset-y-0 left-0 rounded-full", v >= min ? "bg-mustard" : "bg-tan/70")} style={{ width: `${w}%` }} />
        <span className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground" style={{ left: `${t}%` }} />
      </span>
      {v != null ? `${v.toFixed(1)}×` : "—"}
    </span>
  )
}
