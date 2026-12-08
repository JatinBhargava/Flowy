import { Stagger } from "@/components/dash/motion"
import { NoirHero } from "@/components/home/hero"
import { Closing, HowItWorks, PaperBooks, TodaysPicks } from "@/components/home/sections"
import { StrategyFan } from "@/components/home/strategies"
import { dataOf, usePoll } from "@/lib/api"
import { useIndexIntraday } from "@/lib/indices"
import type { PicksResponse } from "@/lib/picks"
import { FRESH_MS } from "@/lib/store"

/**
 * The front page, a clean fintech landing page on white (the Layout drops the cream backdrop here): the dark hero with
 * live market cards, today's picks, the five live paper portfolios, the strategies as a fan of cards, how it works, and a
 * dark closing call to action that echoes the hero.
 */
export function Overview() {
  const picksR = usePoll<PicksResponse>("/api/picks", FRESH_MS)
  const idxR = useIndexIntraday() // NIFTY's 5-minute candles today: the hero's terrain
  const data = dataOf(picksR)
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })

  return (
    <div className="mx-auto max-w-[1240px]">
      <NoirHero data={data} idx={dataOf(idxR)} today={today} />
      <Stagger className="flex flex-col gap-24 pt-12 pb-8 sm:gap-32 sm:pt-16">
        <TodaysPicks data={data} />
        <PaperBooks data={data} />
        <StrategyFan />
        <HowItWorks />
        <Closing />
      </Stagger>
    </div>
  )
}
