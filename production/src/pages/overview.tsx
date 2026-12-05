import { useState } from "react"

import { Stagger } from "@/components/dash/motion"
import { NoirHero } from "@/components/home/hero"
import { StrategyFan } from "@/components/home/strategies"
import { PicksBlock } from "@/components/picks/picks"
import { dataOf, usePoll } from "@/lib/api"
import { useIndexIntraday } from "@/lib/indices"
import type { PicksResponse } from "@/lib/picks"
import { FRESH_MS } from "@/lib/store"

/**
 * The front page: a dark hero with live market cards, today's picks, then the strategies as a fan of cards.
 * The paper journal, its trades and the roadmap live on their own pages (EMA scan, Picks).
 */
export function Overview() {
  const [nonce, setNonce] = useState(0)
  const picksR = usePoll<PicksResponse>(`/api/picks?n=${nonce}`, FRESH_MS)
  const idxR = useIndexIntraday() // NIFTY's 5-minute candles today: the hero's terrain
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })

  return (
    <>
      <NoirHero data={dataOf(picksR)} idx={dataOf(idxR)} today={today} />

      <Stagger className="flex flex-col gap-10">
        <div id="picks" className="scroll-mt-24">
          <PicksBlock data={dataOf(picksR)} onReload={() => setNonce((n) => n + 1)} />
        </div>
        <StrategyFan />
      </Stagger>
    </>
  )
}
