import { useState } from "react"

import { Stagger } from "@/components/dash/motion"
import { Scorecard } from "@/components/dash/scorecard"
import { Cover } from "@/components/cover"
import { PicksBlock } from "@/components/picks/picks"
import { dataOf, usePoll } from "@/lib/api"
import type { PicksResponse } from "@/lib/picks"
import { FRESH_MS } from "@/lib/store"

import { tt } from "@/lib/i18n"
/**
 * The front page: today's picks (with their record and the market behind them), then what the backtests say to trust.
 * The paper journal, its trades and the roadmap live on their own pages (EMA scan, Picks).
 */
export function Overview() {
  const [nonce, setNonce] = useState(0)
  const picksR = usePoll<PicksResponse>(`/api/picks?n=${nonce}`, FRESH_MS)
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })

  return (
    <>
      <Cover title={tt("Patience,")} accent={tt("measured.")}>
        {today}
      </Cover>

      <Stagger className="flex flex-col gap-10">
        <PicksBlock data={dataOf(picksR)} onReload={() => setNonce((n) => n + 1)} />
        <Scorecard />
      </Stagger>
    </>
  )
}
