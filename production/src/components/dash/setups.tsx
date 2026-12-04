import { motion } from "motion/react"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Journal } from "@/lib/api"
import { pct, ratio } from "@/lib/format"
import { Panel, Stillness } from "./panel"

/** Average net % a closed trade, per setup: bars diverge left (loss) and right (gain) from zero. */
export function Setups({ journal }: { journal?: Journal }) {
  const setups = journal?.setups ?? []
  const max = Math.max(0.1, ...setups.map((s) => Math.abs(s.avg ?? 0)))

  return (
    <Panel eyebrow="By setup" title="Average a closed trade" dot="olive">
      {setups.length === 0 ? (
        <Stillness>The journal has no setups yet.</Stillness>
      ) : (
        <ul className="flex flex-col gap-2">
          {setups.map((s, i) => {
            const w = s.avg == null ? 0 : (Math.abs(s.avg) / max) * 50
            const pos = (s.avg ?? 0) >= 0
            return (
              <li key={s.key}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="group -mx-2 rounded-xl px-2 py-1 outline-none hover:bg-accent/50 focus-visible:bg-accent/50" tabIndex={0}>
                      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                        <span className="truncate">{s.name}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {s.closed ? pct(s.avg) : "no closes"}
                        </span>
                      </div>
                      <div className="relative h-3">
                        <div className="absolute top-1/2 left-0 h-px w-full -translate-y-1/2 bg-border" />
                        <div className="absolute top-[-4px] bottom-[-4px] left-1/2 w-0.5 rounded-full bg-muted-foreground" />
                        {s.avg != null && (
                          <motion.div
                            className="absolute top-0 h-full rounded-full"
                            style={{
                              background: pos ? "var(--gain)" : "var(--loss)",
                              [pos ? "left" : "right"]: "50%",
                            }}
                            initial={{ width: 0 }}
                            animate={{ width: `${w}%` }}
                            transition={{ type: "spring", stiffness: 70, damping: 12, delay: 0.4 + i * 0.08 }}
                          />
                        )}
                      </div>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="text-xs">
                    <p>
                      {s.closed} closed · {s.open} open
                    </p>
                    <p>won {ratio(s.win)} · total {pct(s.total)}</p>
                    {s.open_avg != null && <p>open, marked now: {pct(s.open_avg)}</p>}
                  </TooltipContent>
                </Tooltip>
              </li>
            )
          })}
        </ul>
      )}
      <div className="mt-auto flex items-center justify-between text-[0.7rem] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-loss" /> loses
        </span>
        <span>0</span>
        <span className="flex items-center gap-1.5">
          gains <span className="size-2.5 rounded-full bg-gain" />
        </span>
      </div>
    </Panel>
  )
}
