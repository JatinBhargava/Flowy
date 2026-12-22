import { Check, X } from "lucide-react"
import { useEffect, useState } from "react"

import { TH, useWide } from "@/components/board"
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
  rangeTo?: string // "09:45" = the 09:30–09:45 candle; empty = the first 15 minutes
  selected?: string | null
  onSelect?: (sym: string) => void
}) {
  const [filter, setFilter] = useState<Filter>("near")
  const [page, setPage] = useState(0)
  const wide = useWide()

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
    <section data-nav="" aria-labelledby="orb-close" className="mc-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <h2 id="orb-close" className="font-heading text-base leading-tight font-semibold">{tt("Who is close")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{tt("Every stock checked, loudest volume first")}</p>
        </div>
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
      </div>
      {shown.length === 0 ? (
        <p className="border-t px-4 py-6 text-sm text-muted-foreground">{tt("Nothing here yet. Run a scan.")}</p>
      ) : !wide ? (
        <>
          <ul className="divide-y border-t">
            {list.map((r) => (
              <li key={r.symbol} className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs tabular-nums">
                <div className="min-w-0">
                  <button type="button" onClick={() => onSelect?.(r.symbol)} className="font-heading text-[0.85rem] font-semibold tracking-wide">{r.symbol}</button>
                  <p className="text-[0.7rem] text-muted-foreground">
                    {r.passed ? tt("passes") : r.banned ? tt("in the F&O ban today") : plainWhy(r.why || "") || "filtered"}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[0.85rem] font-medium">{price(r.price)}</p>
                  <p className="text-[0.7rem] text-muted-foreground">
                    <span className={r.chg_pct >= 0 ? "text-gain" : "text-loss"}>{pct(r.chg_pct, 1)}</span> · {r.rvol != null ? `${r.rvol.toFixed(1)}×` : "—"}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <div className="px-4 py-3"><Pager page={at} size={SIZE} total={shown.length} onPage={setPage} what="stocks" /></div>
        </>
      ) : (
        <>
          <div className="overflow-x-auto border-t">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {(
                    [
                      [tt("Stock")],
                      [tt("Price")],
                      [tt("Today")],
                      [tt("Opened"), tt("the gap: how far today opened from yesterday's close")],
                      [tt("Volume vs usual"), tt("RVOL: volume so far vs the usual by this time of day; the tick is the rule's minimum")],
                      [tt("Moves a day"), tt("ATR: how much it usually moves in a day, as % of price")],
                      [rangeTo ? tt("Range 09:30–{0}", { 0: rangeTo }) : tt("First 15 min range")],
                      [tt("Broke"), tt("which side of the range the price broke")],
                      [tt("Trend"), tt("EMA 9 / 21 and RSI on 15-minute candles")],
                      [tt("Why not")],
                    ] as const
                  ).map(([h, tip], i) => (
                    <TableHead key={h} title={tip} className={cn(TH, i === 0 && "pl-4", i >= 1 && i <= 5 && "text-right")}>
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
                    title={onSelect ? tt("Go to its row") : undefined}
                    className={cn(
                      "text-xs hover:bg-row-hover [&>td]:py-1",
                      onSelect && "cursor-pointer",
                      !r.passed && "text-muted-foreground",
                      selected === r.symbol && "bg-muted/60 text-foreground",
                    )}
                  >
                    <TableCell className="pl-4 font-heading font-semibold tracking-wide text-foreground">{r.symbol}</TableCell>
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
                      {r.or_low != null && r.or_high != null ? `${price(r.or_low)} – ${price(r.or_high)}` : rangeTo ? "—" : "forming"}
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
          <div className="px-4 py-3"><Pager page={at} size={SIZE} total={shown.length} onPage={setPage} what="stocks" /></div>
        </>
      )}
    </section>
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
