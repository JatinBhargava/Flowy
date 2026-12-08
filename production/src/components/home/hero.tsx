import { ArrowDown, ArrowDownRight, ArrowUpRight, BookOpen, Check } from "lucide-react"
import { motion } from "motion/react"
import { Link } from "react-router"

import { pct, price } from "@/lib/format"
import { tt } from "@/lib/i18n"
import type { IndexIntraday } from "@/lib/indices"
import type { IndexView, Pick, PicksResponse } from "@/lib/picks"
import { cn } from "@/lib/utils"

/*
 * Home hero, after an editorial fintech reference: near-black panel, serif headline, white pill button, glass cards
 * with live numbers floating over a dot "terrain" drawn from NIFTY 50's own 5-minute closes today (each column one
 * candle, its height the price), and the sector indices along the bottom where the reference has its logo strip.
 */

interface Candle {
  t: string
  c: number
}

/** NIFTY's closes as a field of small upright ticks: denser and brighter where the price was higher. */
function Terrain({ closes }: { closes: number[] }) {
  const pts = closes.length >= 12 ? closes : Array.from({ length: 60 }, (_, i) => 100 + 6 * Math.sin(i / 7) + 3 * Math.sin(i / 2.3) + i / 8)
  const W = 1200,
    H = 260,
    rows = 16
  const lo = Math.min(...pts),
    hi = Math.max(...pts),
    span = hi - lo || 1
  const step = W / pts.length
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden className="h-full w-full">
      {pts.map((c, i) => {
        const level = Math.max(1, Math.round(((c - lo) / span) * rows))
        return (
          <g key={i} className="terrain-col" style={{ animationDelay: `${(i / pts.length) * 0.8}s` }}>
            {Array.from({ length: level }, (_, r) => {
              const y = H - 10 - r * ((H - 30) / rows)
              const x = i * step + step / 2 + (r % 2 ? step * 0.25 : 0)
              const top = r === level - 1
              return (
                <line
                  key={r}
                  x1={x}
                  x2={x}
                  y1={y}
                  y2={y - 7}
                  stroke={top ? "#c7f59a" : "#7fd35a"}
                  strokeWidth={top ? 1.8 : 1.2}
                  strokeLinecap="round"
                  opacity={0.25 + 0.75 * (r / rows)}
                />
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

function Glass({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-xl border border-white/15 bg-white/[0.06] p-3.5 text-left text-white shadow-[0_20px_40px_-20px_rgba(0,0,0,0.8)] backdrop-blur-md",
        className,
      )}
    >
      {children}
    </div>
  )
}

const Chg = ({ v }: { v: number | null | undefined }) =>
  v == null ? (
    <span className="text-white/50">—</span>
  ) : (
    <span className={cn("inline-flex items-center gap-0.5 tabular-nums", v >= 0 ? "text-[#9be36f]" : "text-[#ff9b73]")}>
      {v >= 0 ? <ArrowUpRight className="size-3" /> : <ArrowDownRight className="size-3" />}
      {pct(v, 2)}
    </span>
  )

export function NoirHero({ data, idx, today }: { data?: PicksResponse; idx?: IndexIntraday; today: string }) {
  const p = data?.picks
  const indices: IndexView[] = p?.indices ?? []
  const nifty = indices.find((v) => v.name === "NIFTY 50")
  const sectors = indices.filter((v) => v.kind === "sector")
  const up = sectors.filter((s) => (s.chg ?? 0) > 0).length
  const best: Pick | undefined = p?.long?.[0] ?? p?.swing?.[0] ?? p?.today?.[0]
  const nPlan = idx?.orb?.find((o) => o.symbol === "NIFTY 50") as (IndexIntraday["orb"][number] & { candles?: Candle[] }) | undefined
  const closes = (nPlan?.candles ?? []).map((c) => c.c)

  return (
    <section className="relative mb-8 overflow-hidden rounded-2xl bg-[#0b0b0c] px-5 pt-14 text-center text-white sm:px-10 sm:pt-20">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(60%_100%_at_50%_0%,rgba(127,211,90,0.10),transparent)]"
      />
      <div className="relative mx-auto flex max-w-4xl flex-col items-center gap-6">
        <motion.h1
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 80, damping: 16 }}
          className="font-display text-[clamp(3rem,8vw,6rem)] leading-[0.98] tracking-[-0.02em] [text-wrap:balance]"
        >
          {tt("Patience,")} <span className="italic">{tt("measured.")}</span>
        </motion.h1>
        <p className="max-w-xl text-[0.95rem] leading-relaxed text-white/70 sm:text-base">
          {tt("Every stock checked against the few rules that held up on years of real prices. It suggests; it never trades.")}{" "}
          <span className="text-white/50">{today}</span>
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/guide"
            className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-[#0b0b0c] transition-transform hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
          >
            <BookOpen aria-hidden className="size-4" /> {tt("How it works")}
          </Link>
          <a
            href="#picks"
            className="inline-flex items-center gap-2 rounded-full border border-white/25 px-5 py-2.5 text-sm text-white/90 hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
          >
            {tt("Today's picks")} <ArrowDown aria-hidden className="size-4" />
          </a>
        </div>
        <ul className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1.5 text-xs text-white/60">
          {tt("Paper only · NSE stocks · refreshed every 15 minutes in market hours")
            .split("·")
            .map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <Check aria-hidden className="size-3.5 text-[#9be36f]" strokeWidth={2.5} />
                {t.trim()}
              </li>
            ))}
        </ul>
      </div>

      {/* the terrain with live cards over it */}
      <div className="relative mx-auto mt-8 h-[200px] max-w-5xl sm:mt-10 sm:h-[340px]">
        <div className="absolute inset-x-0 bottom-0 h-[170px] [perspective:900px] sm:h-[260px]">
          <div className="h-full w-full origin-bottom [transform:rotateX(38deg)]">
            <Terrain closes={closes} />
          </div>
        </div>

        <Glass className="absolute top-6 left-0 hidden w-56 opacity-60 sm:block">
          <p className="text-[0.7rem] text-white/60">{tt("Sectors today")}</p>
          <p className="mt-1 text-lg tabular-nums">
            {sectors.length ? `${up} / ${sectors.length}` : "—"} <span className="text-xs text-white/60">{tt("rising")}</span>
          </p>
        </Glass>

        <Glass className="absolute bottom-6 left-1/2 w-[min(19rem,88%)] -translate-x-1/2 sm:left-[38%]">
          <p className="flex items-center gap-2 text-xs">
            <span className="size-2 rounded-full bg-[#7fd35a]" /> <b className="font-semibold">NIFTY 50</b>
            <span className="text-white/50">
              · {nifty ? tt(nifty.trend === "up" ? "Up-trend" : nifty.trend === "down" ? "Down-trend" : "Mixed") : "—"}
            </span>
          </p>
          <div className="mt-2 flex items-baseline justify-between text-sm">
            <span className="text-white/60">{tt("Close")}</span>
            <span className="tabular-nums">{nifty ? price(nifty.close).replace("₹", "") : "—"}</span>
          </div>
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-white/60">{tt("Today")}</span>
            <Chg v={nifty?.chg} />
          </div>
          <div className="flex items-baseline justify-between text-sm">
            <span className="text-white/60">{tt("vs 200-day average")}</span>
            <Chg v={nifty?.vs200} />
          </div>
        </Glass>

        {best && (
          <Glass className="absolute top-2 right-0 hidden w-64 sm:block">
            <p className="flex items-center justify-between text-xs">
              <b className="font-semibold">{best.sym}</b>
              <span className="text-white/50">{tt("Best pick")}</span>
            </p>
            <p className="mt-1 truncate text-[0.72rem] text-white/60">{best.why[0]?.label}</p>
            <div className="mt-2 flex items-center justify-between text-sm">
              <span className="tabular-nums">{price(best.close)}</span>
              <span className="rounded bg-[#7fd35a]/20 px-1.5 py-0.5 text-[0.7rem] text-[#c7f59a]">
                {tt("Score")} {best.score}
              </span>
            </div>
          </Glass>
        )}
      </div>

      {/* sector strip, where the reference has its logos */}
      <div className="relative -mx-5 overflow-x-auto border-t border-white/10 px-5 py-5 [scrollbar-width:none] sm:-mx-10 sm:px-10">
        <ul className="flex min-w-max items-center justify-between gap-8 text-sm text-white/55">
          {(sectors.length ? sectors : []).map((s) => (
            <li key={s.name} className="flex items-center gap-2 whitespace-nowrap">
              <span className="font-semibold tracking-wide text-white/75">{s.name.replace(/^NIFTY /, "")}</span>
              <Chg v={s.chg} />
            </li>
          ))}
          {!sectors.length && <li className="mx-auto">{tt("Loading the market…")}</li>}
        </ul>
      </div>
    </section>
  )
}
