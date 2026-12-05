import { AnimatePresence, motion } from "motion/react"
import { Bot, ChevronDown, RefreshCw } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"

import { Starburst } from "@/components/dash/decor"
import { Signed, rise } from "@/components/dash/motion"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { fetchJson } from "@/lib/api"
import { pct, price } from "@/lib/format"
import { rsiWords } from "@/lib/rsi"
import { EVIDENCE_LABEL, HORIZON, type Evidence, type Horizon, type IndexView, type Pick, type PicksResponse } from "@/lib/picks"
import { CLOUD } from "@/lib/cloud"
import { cn } from "@/lib/utils"

/** A small badge naming how well the pick's main rule tested; hover gives the evidence in words. */
export function EvidenceBadge({ e, evidence }: { e: Evidence | null; evidence?: Record<Evidence, string> }) {
  if (!e) return null
  const b = EVIDENCE_LABEL[e]
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className={cn("font-heading rounded-full px-2 py-0.5 text-[0.6rem] font-semibold tracking-wide whitespace-nowrap outline-none", b.cls)}
        >
          {b.short}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 text-xs">{evidence?.[e] ?? b.short}</TooltipContent>
    </Tooltip>
  )
}

/** The reasons, each with the points it added. */
export function WhyList({ p, max = 99 }: { p: Pick; max?: number }) {
  return (
    <ul className="space-y-0.5 text-[0.72rem] leading-snug">
      {p.why.slice(0, max).map((w) => (
        <li key={w.label} className="grid grid-cols-[2.2rem_1fr] gap-1.5">
          <span className={cn("font-heading text-right font-semibold tabular-nums", w.points < 0 ? "text-loss" : "text-muted-foreground")}>
            {w.points > 0 ? "+" : ""}
            {w.points}
          </span>
          <span>{w.label}</span>
        </li>
      ))}
    </ul>
  )
}

function PlanLine({ p }: { p: Pick }) {
  const pl = p.plan ?? {}
  if (p.horizon === "today")
    return (
      <p className="text-[0.72rem] tabular-nums">
        {pl.side === "SHORT" ? "Sell below" : "Buy above"} <b>{price(pl.entry)}</b> · stop {price(pl.stop)} · target {price(pl.target)}
        {pl.qty ? ` · ${pl.qty} shares` : ""}
        <span className="block text-muted-foreground">{pl.status}</span>
      </p>
    )
  return (
    <p className="text-[0.72rem] tabular-nums">
      Close {price(p.close)}
      {pl.stop ? ` · stop ${price(pl.stop)} · target ${price(pl.target)}` : ""}
      {pl.sell_below ? ` · sell below ${price(pl.sell_below)}` : ""}
      <span className="block text-muted-foreground">{pl.exit_rule}</span>
    </p>
  )
}

/** One horizon: the best pick large, the next few compact. */
function Column({ h, list, evidence, i }: { h: Horizon; list: Pick[]; evidence: PicksResponse["evidence"]; i: number }) {
  const [open, setOpen] = useState<string | null>(null)
  const [best, ...rest] = list
  return (
    <motion.section variants={rise} className="mc-card flex flex-col gap-3 p-4">
      <header>
        <p className="eyebrow flex items-center gap-2">
          <span className={cn("size-2 rounded-full ring-2 ring-[var(--outline)]", ["bg-mustard", "bg-olive", "bg-tan"][i])} />
          {HORIZON[h].sub}
        </p>
        <h3 className="font-heading text-lg leading-tight font-semibold">{HORIZON[h].title}</h3>
      </header>

      {!best ? (
        <p className="rounded-xl border-2 border-dashed px-3 py-5 text-center text-xs text-muted-foreground">{HORIZON[h].empty}</p>
      ) : (
        <>
          <motion.div
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 160, damping: 16, delay: 0.3 + i * 0.1 }}
            className="relative overflow-hidden rounded-2xl border-2 border-[var(--outline)] bg-accent/60 p-3"
          >
            <Starburst size={70} spin className="pointer-events-none absolute -top-5 -right-5 opacity-25" />
            <p className="eyebrow !text-[0.55rem]">Best pick</p>
            <div className="flex items-baseline justify-between gap-2">
              <Link to={`/analysis?sym=${encodeURIComponent(best.sym)}`} className="font-heading text-2xl font-bold tracking-tight hover:underline">
                {best.sym}
              </Link>
              <span className="font-heading text-sm font-bold tabular-nums" title="Score: the sum of the points below">
                {best.score} pts
              </span>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              <EvidenceBadge e={best.evidence} evidence={evidence} />
              <span className="truncate text-[0.7rem] text-muted-foreground">{best.name}</span>
              {h === "today" && best.actionable === false && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[0.6rem]">already played out today</span>
              )}
            </div>
            <WhyList p={best} />
            <div className="mt-2 border-t border-border pt-2">
              <PlanLine p={best} />
            </div>
          </motion.div>

          {rest.length > 0 && (
            <ul className="divide-y divide-border/70">
              {rest.slice(0, 3).map((p) => (
                <li key={p.sym}>
                  <button onClick={() => setOpen(open === p.sym ? null : p.sym)} className="flex w-full items-center gap-2 py-1.5 text-left text-xs">
                    <span className="font-heading w-24 truncate font-semibold">{p.sym}</span>
                    <EvidenceBadge e={p.evidence} evidence={evidence} />
                    <span className="ml-auto font-medium tabular-nums">{p.score} pts</span>
                    <motion.span animate={{ rotate: open === p.sym ? 180 : 0 }}>
                      <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
                    </motion.span>
                  </button>
                  <AnimatePresence initial={false}>
                    {open === p.sym && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="space-y-1 pb-2">
                          <WhyList p={p} />
                          <PlanLine p={p} />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </li>
              ))}
            </ul>
          )}
          {list.length > 4 && <p className="text-[0.7rem] text-muted-foreground">+{list.length - 4} more on the Picks page</p>}
        </>
      )}
    </motion.section>
  )
}

/** The home page block: the agent's best pick per horizon, its track record, and a rebuild button. */
export function PicksBlock({ data, onReload }: { data?: PicksResponse; onReload: () => void }) {
  const [running, setRunning] = useState(false)
  const p = data?.picks
  const rec = data?.record.summary

  const rebuild = async () => {
    setRunning(true)
    try {
      await fetchJson("/api/picks/run", { method: "POST" }, 15_000)
      // the server rebuilds in the background; the short lists take a second, today's list may need the day's candles
      window.setTimeout(onReload, 3000)
      window.setTimeout(onReload, 60_000)
    } finally {
      window.setTimeout(() => setRunning(false), 3000)
    }
  }

  return (
    <motion.section variants={rise} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow flex items-center gap-1.5">
            <Bot aria-hidden className="size-3.5" /> The picks agent · suggestions only, nothing is traded
          </p>
          <h2 className="font-heading text-2xl font-bold tracking-tight">Today's picks</h2>
        </div>
        <div className="flex items-center gap-3 text-[0.7rem] text-muted-foreground">
          <span>
            {p
              ? `Daily board ${p.asof} · built ${p.built}${p.today_built ? ` · intraday ${p.today_built}` : ""}`
              : data
                ? "No picks yet"
                : "Loading…"}
          </span>
          <Link to="/picks" className="font-heading font-semibold text-foreground underline decoration-mustard decoration-2 underline-offset-2">
            All picks & record
          </Link>
          {!CLOUD && (
            <button
              onClick={rebuild}
              disabled={running}
              className="font-heading flex items-center gap-1.5 rounded-full border-2 border-[var(--outline)] bg-card px-3 py-1 text-xs font-semibold text-foreground shadow-[2px_2px_0_0_var(--outline)] disabled:opacity-60"
            >
              <RefreshCw aria-hidden className={cn("size-3", running && "animate-spin")} /> Rebuild
            </button>
          )}
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        {(["today", "swing", "long"] as const).map((h, i) => (
          <Column key={h} h={h} i={i} list={p?.[h] ?? []} evidence={data?.evidence ?? ({} as PicksResponse["evidence"])} />
        ))}
      </div>

      {rec && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl bg-muted/60 px-3 py-2 text-[0.72rem]">
          <span className="font-heading font-semibold">Track record</span>
          {(["swing", "long"] as const).map((h) => {
            const s = rec[h]
            return (
              <span key={h} className="tabular-nums">
                {HORIZON[h].title}:{" "}
                {s.picks ? (
                  <>
                    {s.picks} picks · avg <Signed value={s.avg}>{pct(s.avg, 2)}</Signed> · {s.won}% up · vs NIFTY{" "}
                    <Signed value={s.vs_nifty}>{pct(s.vs_nifty, 2)}</Signed>
                  </>
                ) : (
                  <span className="text-muted-foreground">starts from the next trading day</span>
                )}
              </span>
            )
          })}
          <span className="tabular-nums">
            Intraday:{" "}
            {rec.today.picks ? (
              `${rec.today.targets} hit target, ${rec.today.stops} stopped, of ${rec.today.picks} finished`
            ) : (
              <span className="text-muted-foreground">none finished yet</span>
            )}
          </span>
        </div>
      )}
      <div className="mt-6">
        <IndicesStrip list={p?.indices ?? []} />
      </div>
    </motion.section>
  )
}

const TREND: Record<IndexView["trend"], { word: string; dot: string }> = {
  up: { word: "Up-trend", dot: "bg-gain" },
  down: { word: "Down-trend", dot: "bg-loss" },
  mixed: { word: "Mixed", dot: "bg-tan" },
}

/** Hover card for one index: every number in words. */
function IndexTip({ v }: { v: IndexView }) {
  return (
    <div className="space-y-1 text-xs leading-snug">
      <p className="font-semibold">
        {v.name} {v.close.toLocaleString("en-IN")} · {TREND[v.trend].word}
      </p>
      <p>
        {v.vs200 >= 0 ? "Above" : "Below"} its 200-day average by {Math.abs(v.vs200).toFixed(1)}%; 50-day {v.golden ? "above" : "below"} the 200-day.
        {v.trend === "mixed" ? " The two disagree, so the trend is mixed." : ""}
      </p>
      <p>
        Change: day {pct(v.chg, 2)} · 1 month {pct(v.chg_1m, 1)} · 3 months {pct(v.chg_3m, 1)}
      </p>
      <p>
        RSI monthly {v.rsi.m} ({rsiWords(v.rsi.m)}) · weekly {v.rsi.w} · daily {v.rsi.d}
      </p>
      {v.signals.length > 0 ? (
        <ul className="list-disc pl-4">
          {v.signals.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : (
        <p className="opacity-75">None of the project's rules fires on it today.</p>
      )}
      <p className="opacity-75">Backdrop only: these rules were never backtested on indices.</p>
    </div>
  )
}

/** Market and sector indices: a backdrop for the picks, not picks. */
export function IndicesStrip({ list, full = false }: { list: IndexView[]; full?: boolean }) {
  if (!list.length) return null
  const market = list.filter((v) => v.kind === "market")
  const sectors = list.filter((v) => v.kind === "sector")
  return (
    <motion.section variants={rise} className="mc-card flex flex-col gap-3 p-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="eyebrow">Backdrop, not picks · the rules were never tested on indices · as of {list[0].asof}</p>
          <h3 className="font-heading text-lg font-semibold">Market & sectors</h3>
        </div>
        <p className="text-[0.7rem] text-muted-foreground">
          A stock pick gets +0.25 when its sector index is in an up-trend, −0.25 in a down-trend, −0.5 when NIFTY 50 is in a down-trend.
        </p>
      </header>
      <div className="grid gap-3 sm:grid-cols-3">
        {market.map((v) => (
          <Tooltip key={v.name}>
            <TooltipTrigger asChild>
              <div tabIndex={0} className="rounded-xl border-2 border-[var(--outline)] bg-accent/50 px-3 py-2 outline-none">
                <p className="flex items-center justify-between gap-2">
                  <span className="font-heading text-sm font-bold">{v.name}</span>
                  <span className="flex items-center gap-1.5 text-[0.7rem]">
                    <span className={cn("size-2 rounded-full", TREND[v.trend].dot)} /> {TREND[v.trend].word}
                  </span>
                </p>
                <p className="font-heading text-xl font-bold tabular-nums">
                  {v.close.toLocaleString("en-IN")}{" "}
                  <Signed value={v.chg} className="text-xs font-medium">
                    {pct(v.chg, 2)}
                  </Signed>
                </p>
                <p className="text-[0.68rem] text-muted-foreground tabular-nums">
                  vs 200-day {pct(v.vs200, 1)} · 1m {pct(v.chg_1m, 1)} · RSI M {v.rsi.m.toFixed(0)} · W {v.rsi.w.toFixed(0)} · D {v.rsi.d.toFixed(0)}
                </p>
              </div>
            </TooltipTrigger>
            <TooltipContent className="max-w-80">
              <IndexTip v={v} />
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      <div className={cn("grid gap-2", full ? "sm:grid-cols-2 lg:grid-cols-4" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6")}>
        {sectors.map((v) => (
          <Tooltip key={v.name}>
            <TooltipTrigger asChild>
              <div tabIndex={0} className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-[0.7rem] outline-none hover:bg-accent/60">
                <p className="flex items-center gap-1.5">
                  <span className={cn("size-1.5 shrink-0 rounded-full", TREND[v.trend].dot)} />
                  <span className="font-heading truncate font-semibold">{v.name.replace("NIFTY ", "")}</span>
                  <Signed value={v.chg} className="ml-auto">
                    {pct(v.chg, 1)}
                  </Signed>
                </p>
                <p className="text-muted-foreground tabular-nums">
                  {TREND[v.trend].word} · 200d {pct(v.vs200, 0)} · D {v.rsi.d.toFixed(0)}
                  {v.signals.length ? ` · ${v.signals.length} rule${v.signals.length > 1 ? "s" : ""}` : ""}
                </p>
                {full &&
                  v.signals.map((x) => (
                    <p key={x} className="mt-0.5 leading-snug">
                      · {x}
                    </p>
                  ))}
              </div>
            </TooltipTrigger>
            <TooltipContent className="max-w-80">
              <IndexTip v={v} />
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
    </motion.section>
  )
}
