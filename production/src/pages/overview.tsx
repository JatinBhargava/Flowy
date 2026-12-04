import { useRef, useState } from "react"

import { Equity } from "@/components/dash/equity"
import { Kpis } from "@/components/dash/kpis"
import { Stagger } from "@/components/dash/motion"
import { Phase } from "@/components/dash/phase"
import { Picks } from "@/components/dash/picks"
import { Scorecard } from "@/components/dash/scorecard"
import { Setups } from "@/components/dash/setups"
import { Trades } from "@/components/dash/trades"
import { Hero } from "@/components/layout"
import { dataOf, usePoll, type Journal, type TopPicks } from "@/lib/api"
import { PicksBlock } from "@/components/picks/picks"
import type { PicksResponse } from "@/lib/picks"
import { FRESH_MS } from "@/lib/store"

export function Overview() {
  const [nonce, setNonce] = useState(0)
  const picksR = usePoll<PicksResponse>(`/api/picks?n=${nonce}`, FRESH_MS)
  const journalR = usePoll<Journal>("/api/emascan/journal", 30_000)
  const topR = usePoll<TopPicks>("/api/top", FRESH_MS)
  const journal = dataOf(journalR)
  // while the server rebuilds the board (after 16:15) it answers {status: "scanning"}: keep showing the last ready one
  const lastTop = useRef<TopPicks | undefined>(undefined)
  const topNow = dataOf(topR)
  if (topNow?.status === "ready") lastTop.current = topNow
  const top = lastTop.current ?? topNow
  const refreshing = topNow != null && topNow.status !== "ready" && lastTop.current != null
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })

  return (
    <>
      <Hero bold="Patience," light="measured.">
        {today}. No real orders until a strategy passes every gate.
        {journalR.state === "ready" && ` Journal updated ${journalR.at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.`}
      </Hero>

      <Stagger className="flex flex-col gap-4">
        <PicksBlock data={dataOf(picksR)} onReload={() => setNonce((n) => n + 1)} />

        <Kpis journal={journal} />

        {/* Three across on wide screens; widths vary a little, like a sideboard of mixed cabinets. */}
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-12 [&>*]:min-w-0 [&>*>section]:h-full">
          <div className="xl:col-span-5">
            <Equity journal={journal} />
          </div>
          <div className="xl:col-span-4">
            <Phase />
          </div>
          <div className="xl:col-span-3">
            <Setups journal={journal} />
          </div>
          <div className="xl:col-span-4">
            <Picks top={top} refreshing={refreshing} />
          </div>
          <div className="lg:col-span-2 xl:col-span-5">
            <Trades journal={journal} />
          </div>
          <div className="xl:col-span-3">
            <Scorecard />
          </div>
        </div>
      </Stagger>
    </>
  )
}
