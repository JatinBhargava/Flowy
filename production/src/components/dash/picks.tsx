import { AnimatePresence, motion } from "motion/react"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import type { Pick, TopPicks } from "@/lib/api"
import { pct, price } from "@/lib/format"
import { Segmented } from "@/components/mc"
import { EASE, Signed } from "./motion"
import { Panel, Stillness } from "./panel"

type Side = "buy" | "sell"

/** Today's top candidates from the signal board (/api/top). */
export function Picks({ top, refreshing = false }: { top?: TopPicks; refreshing?: boolean }) {
  const [side, setSide] = useState<Side>("buy")
  const list = (top?.[side] ?? []) as Pick[]
  const ready = top?.status === "ready"

  return (
    <Panel
      eyebrow={ready ? `Board of ${top?.stocks ?? "—"} stocks · ${top?.asof ?? ""}${refreshing ? " · refreshing" : ""}` : "Signal board"}
      title="Today's five"
      aside={
        <Segmented id="picks-side" value={side} onChange={setSide} options={[["buy", "Buy"], ["sell", "Sell"]] as const} />
      }
    >
      {!ready ? (
        <Stillness>
          {top?.status === "scanning" || top?.status === "downloading"
            ? "The board is being rebuilt with the latest daily candles (a few minutes). Picks appear when it finishes."
            : top?.error ?? "No board yet. Run a scan from the scanner page."}
        </Stillness>
      ) : list.length === 0 ? (
        <Stillness>Nothing passes on the {side} side today. Doing nothing is also a position.</Stillness>
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.ol
            key={side}
            className="flex flex-col divide-y divide-border/70"
            initial="hidden"
            animate="show"
            exit="hidden"
            variants={{ show: { transition: { staggerChildren: 0.06 } }, hidden: {} }}
          >
            {list.map((p, i) => (
              <motion.li
                key={p.sym}
                variants={{
                  hidden: { opacity: 0, x: side === "buy" ? -10 : 10 },
                  show: { opacity: 1, x: 0, transition: { duration: 0.6, ease: EASE } },
                }}
                className="grid grid-cols-[1.5rem_1fr_auto] items-start gap-x-3 gap-y-0.5 py-2"
              >
                <span className="font-heading grid size-6 place-items-center rounded-full bg-foreground text-xs font-semibold text-background tabular-nums">{i + 1}</span>
                <div className="min-w-0">
                  <p className="flex items-baseline gap-2">
                    <span className="font-heading font-semibold tracking-wide">{p.sym}</span>
                    <span className="truncate text-xs text-muted-foreground">{p.name}</span>
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {p.signals.map((s) => (
                      <Badge key={s} variant="outline" className="h-auto max-w-full rounded-full px-2.5 py-0.5 text-[0.68rem] font-normal whitespace-normal text-muted-foreground">
                        {s}
                      </Badge>
                    ))}
                    {p.weekly_provisional && (
                      <Badge variant="outline" className="rounded-full border-mustard bg-mustard/15 text-[0.68rem] font-normal text-foreground">
                        week not closed
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="text-right text-sm">
                  <p className="tabular-nums">{price(p.close)}</p>
                  <Signed value={p.chg} className="text-xs text-muted-foreground">
                    {pct(p.chg)}
                  </Signed>
                </div>
                <span />
                <p className="col-span-2 text-xs text-muted-foreground tabular-nums">
                  stop {price(p.stop)} · target {price(p.target)}
                  {p.lot ? ` · lot ${p.lot}` : ""}
                </p>
              </motion.li>
            ))}
          </motion.ol>
        </AnimatePresence>
      )}
    </Panel>
  )
}
