import { Stagger } from "@/components/dash/motion"
import { ShowHero } from "@/components/home/hero"
import { Closing, HowItWorks } from "@/components/home/sections"
import { StrategyFan } from "@/components/home/strategies"
import { Faq, Features, Funnel, Promises } from "@/components/home/story"

/**
 * The front page, a quant startup's landing page: it sells the method, not today's numbers (those live on the
 * Watchlist and the strategy pages). The hero shows the product working on a drawn example; then the testing funnel and
 * the strategies, what the product does, how it works, three promises, questions, and a closing call to action.
 */
export function Overview() {
  return (
    <div className="mx-auto max-w-[1240px]">
      <ShowHero />
      <Stagger className="flex flex-col gap-28 pt-24 pb-8 sm:gap-36 sm:pt-32">
        <section className="flex flex-col gap-4">
          <Funnel />
          <StrategyFan />
        </section>
        <Features />
        <HowItWorks />
        <Promises />
        <Faq />
        <Closing />
      </Stagger>
    </div>
  )
}
