import { BookOpen } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"

import { Stagger } from "@/components/dash/motion"
import { Scorecard } from "@/components/dash/scorecard"
import { Hero } from "@/components/layout"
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
      <Hero
        bold={tt("Patience,")}
        light={tt("measured.")}
        aside={
          <Link
            to="/guide"
            className="font-heading flex items-center gap-2 rounded-full border-2 border-[var(--outline)] bg-card px-4 py-2 text-sm font-semibold shadow-[3px_3px_0_0_var(--outline)] transition-transform hover:-translate-y-0.5"
          >
            <BookOpen aria-hidden className="size-4" />
            {tt("How it works")}
            <span className="text-xs font-normal text-muted-foreground">{tt("strategies, results, schedule")}</span>
          </Link>
        }
      >
        {today}{tt(". Paper only: nothing here places an order.")}
      </Hero>

      <Stagger className="flex flex-col gap-10">
        <PicksBlock data={dataOf(picksR)} onReload={() => setNonce((n) => n + 1)} />
        <Scorecard />
      </Stagger>
    </>
  )
}
