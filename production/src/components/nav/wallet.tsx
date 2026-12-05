import { Wallet } from "lucide-react"
import { NavLink } from "react-router"

import { NumberTicker } from "@/components/ui/number-ticker"
import { dataOf, usePoll } from "@/lib/api"
import { tt } from "@/lib/i18n"
import type { PicksResponse } from "@/lib/picks"
import { FRESH_MS } from "@/lib/store"
import { cn } from "@/lib/utils"

/** The paper wallet in the nav: the Monthly 5 portfolio's value (counts up, Magic UI NumberTicker) and its return. */
export function WalletChip() {
  const pf = dataOf(usePoll<PicksResponse>("/api/picks", FRESH_MS))?.portfolio
  if (!pf) return null
  const ret = pf.ret
  return (
    <NavLink
      to="/picks"
      title={`${tt("Paper wallet")}: Monthly 5 · ${tt("started")} ${pf.started} ${tt("with")} ₹${pf.capital.toLocaleString("en-IN")}`}
      className="hidden items-center gap-2 rounded-full border border-black/[0.08] bg-white py-1 pr-3 pl-1 text-sm hover:border-black/20 lg:flex dark:border-white/10 dark:bg-card"
    >
      <span className="grid size-6 place-items-center rounded-full bg-[#0b0b0c] text-white dark:bg-white dark:text-[#0b0b0c]">
        <Wallet className="size-3.5" aria-hidden />
      </span>
      <span className="hidden text-[#6b6b6b] 2xl:inline dark:text-muted-foreground">{tt("Paper wallet")}</span>
      <span className="font-medium text-[#0b0b0c] dark:text-foreground">
        ₹<NumberTicker value={Math.round(pf.value)} startValue={Math.round(pf.capital * 0.98)} />
      </span>
      <span className={cn("text-xs tabular-nums", ret > 0 ? "text-[#15803d]" : ret < 0 ? "text-[#c2410c]" : "text-[#6b6b6b]")}>
        {ret > 0 ? "▲" : ret < 0 ? "▼" : "■"} {Math.abs(ret).toFixed(1)}%
      </span>
    </NavLink>
  )
}
