import { Stagger } from "@/components/dash/motion"
import { ShowHero } from "@/components/home/hero"
import { Closing, HowItWorks } from "@/components/home/sections"
import { StrategyFan } from "@/components/home/strategies"
import { Faq, Features, Funnel, Promises } from "@/components/home/story"
import { SectionBar } from "@/components/nav/section-bar"
import { tt } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/**
 * The front page, a quant startup's landing page: it sells the method, not today's numbers (those live on the
 * Watchlist and the strategy pages). The hero shows the product working on a drawn example; then the testing funnel and
 * the strategies, what the product does, how it works, three promises, questions, and a closing call to action.
 * On phones and tablets a sticky bar under the header jumps between the sections and marks the one in view.
 */
const SECTIONS = [
  ["method", tt("Method")],
  ["features", tt("Features")],
  ["how", tt("How it works")],
  ["promises", tt("Promises")],
  ["faq", tt("FAQ")],
] as const

export function Overview() {
  const anchor = "scroll-mt-32 sm:scroll-mt-36 lg:scroll-mt-24" // for #links from elsewhere; the bar computes its own offset
  return (
    <div className="mx-auto max-w-[1240px]">
      <ShowHero />
      <SectionBar sections={SECTIONS} className="mt-3 lg:hidden" />
      <Stagger className="flex flex-col gap-16 pt-10 pb-4 sm:gap-28 sm:pt-24 lg:gap-36 lg:pt-32">
        <section id="method" className={cn("flex flex-col gap-4", anchor)}>
          <Funnel />
          <StrategyFan />
        </section>
        <div id="features" className={anchor}>
          <Features />
        </div>
        <div id="how" className={anchor}>
          <HowItWorks />
        </div>
        <div id="promises" className={anchor}>
          <Promises />
        </div>
        <div id="faq" className={anchor}>
          <Faq />
        </div>
        <Closing />
      </Stagger>
    </div>
  )
}
