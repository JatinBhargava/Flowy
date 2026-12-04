import { motion } from "motion/react"

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { Journal } from "@/lib/api"
import { clock, pct, price } from "@/lib/format"
import { cn } from "@/lib/utils"
import { EASE, Signed } from "./motion"
import { Panel, Stillness } from "./panel"

/** Every paper trade in the journal, newest first. */
export function Trades({ journal }: { journal?: Journal }) {
  const names = new Map(journal?.setups.map((s) => [s.key, s.name.split(" ")[0]]) ?? []) // "5m intraday · EMA + RSI cross · …" → "5m"
  const trades = [...(journal?.trades ?? [])].sort((a, b) => (a.sig < b.sig ? 1 : -1))
  const open = trades.filter((t) => t.status === "open").length

  return (
    <Panel
      eyebrow={journal?.since ? `Journal since ${journal.since}` : "Journal"}
      title="Paper trades"
      dot="tan"
      aside={<p className="text-xs text-muted-foreground">{open} open · {trades.length - open} closed</p>}
    >
      {trades.length === 0 ? (
        <Stillness>No paper trades yet. The scanner records one when a setup fires during market hours.</Stillness>
      ) : (
        <div className="-mx-2 max-h-[20rem] overflow-auto">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-card [&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
              <TableRow className="hover:bg-transparent">
                {["Stock", "Entry · stop · target", "Now / exit", "Net", "Why"].map((h, i) => (
                  <TableHead key={h} className={cn("eyebrow h-7", i >= 1 && i <= 3 && "text-right")}>
                    {h}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {trades.map((t, i) => (
                <motion.tr
                  key={`${t.setup}|${t.sym}|${t.sig}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.5, ease: EASE, delay: Math.min(i, 12) * 0.03 }}
                  className="border-b text-xs transition-colors hover:bg-accent/40 [&>td]:py-1"
                >
                  <TableCell>
                    <p className="font-heading font-semibold tracking-wide">{t.sym}</p>
                    <p className="text-xs text-muted-foreground">
                      {t.side} · {clock(t.entry_time ?? t.sig)} · {names.get(t.setup) ?? t.setup}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {price(t.entry)}
                    <p className="text-[0.68rem] text-muted-foreground">
                      {price(t.stop)} · {price(t.target)}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{price(t.exit)}</TableCell>
                  <TableCell className="text-right">
                    <Signed value={t.net} className="justify-end">
                      {pct(t.net)}
                    </Signed>
                  </TableCell>
                  <TableCell className="max-w-28 truncate text-xs" title={t.why}>
                    {t.status === "open" ? (
                      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                        <span className="size-2 rounded-full bg-mustard ring-1 ring-[var(--outline)]" /> open
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{t.why}</span>
                    )}
                  </TableCell>
                </motion.tr>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Panel>
  )
}
