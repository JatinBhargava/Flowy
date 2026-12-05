import { BookOpen } from "lucide-react"
import { motion } from "motion/react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { tt } from "@/lib/i18n"

/*
 * The home page cover, just below the nav bar: a sky (deep blue at the top to pale at the bottom) with soft clouds,
 * moderately rounded corners, white title and a white call to action. Clouds are blurred radial gradients, so no
 * image is downloaded; they drift slowly unless the visitor prefers reduced motion (index.css .cloud).
 */
const CLOUDS: { left: string; bottom: string; w: number; h: number; o: number; d: number }[] = [
  { left: "-6%", bottom: "-28%", w: 46, h: 70, o: 0.95, d: 0 },
  { left: "22%", bottom: "-40%", w: 40, h: 62, o: 0.75, d: 6 },
  { left: "58%", bottom: "-34%", w: 44, h: 66, o: 0.85, d: 3 },
  { left: "80%", bottom: "-18%", w: 34, h: 74, o: 0.9, d: 9 },
  { left: "-10%", bottom: "30%", w: 22, h: 40, o: 0.45, d: 4 },
  { left: "86%", bottom: "38%", w: 20, h: 34, o: 0.4, d: 7 },
]

export function Cover({ title, accent, children }: { title: string; accent: string; children?: ReactNode }) {
  return (
    <section className="relative mb-6 overflow-hidden rounded-2xl border border-black/5 bg-[linear-gradient(180deg,#22308a_0%,#3355c8_38%,#5f97ea_72%,#a9cdf6_100%)] px-6 pt-14 pb-20 text-center text-white shadow-[0_18px_40px_-24px_rgba(30,50,140,0.55)] sm:px-10 sm:pt-20 sm:pb-28 dark:bg-[linear-gradient(180deg,#070b22_0%,#121c52_42%,#22408a_78%,#3b5fae_100%)]">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        {CLOUDS.map((c, i) => (
          <span
            key={i}
            className="cloud absolute rounded-[50%] bg-[radial-gradient(closest-side,rgba(255,255,255,0.95),rgba(255,255,255,0.55)_55%,transparent)] blur-2xl dark:opacity-40"
            style={{ left: c.left, bottom: c.bottom, width: `${c.w}%`, height: `${c.h}%`, opacity: c.o, animationDelay: `-${c.d}s` }}
          />
        ))}
      </div>
      <div className="relative mx-auto flex max-w-3xl flex-col items-center gap-5">
        <span className="rounded-md border border-white/40 bg-white/10 px-2.5 py-0.5 text-xs font-medium tracking-wide backdrop-blur-sm">
          {tt("Paper only: nothing here places an order.")}
        </span>
        <motion.h1
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 90, damping: 16 }}
          className="font-heading text-[clamp(2.4rem,6vw,4.4rem)] leading-[1.02] font-bold tracking-tight [text-wrap:balance]"
        >
          {title} <span className="font-light italic">{accent}</span>
        </motion.h1>
        {children && <p className="text-sm text-white/85 sm:text-base">{children}</p>}
        <Link
          to="/guide"
          className="font-heading mt-1 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-[#1b2559] shadow-[0_8px_20px_-10px_rgba(0,0,0,0.45)] transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
        >
          <BookOpen aria-hidden className="size-4" />
          {tt("How it works")}
        </Link>
      </div>
    </section>
  )
}
