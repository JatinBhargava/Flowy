import { AnimatePresence, motion } from "motion/react"
import { Bot, ChevronDown, RefreshCw } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"

import { Signed, rise } from "@/components/dash/motion"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { fetchJson } from "@/lib/api"
import { pct, price } from "@/lib/format"
import { rsiWords } from "@/lib/rsi"
import { EVIDENCE_LABEL, HORIZON, type Evidence, type Horizon, type IndexView, type Pick, type PicksResponse } from "@/lib/picks"
import { CLOUD } from "@/lib/cloud"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"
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

const WHEN: Record<Horizon, string> = { today: "Intraday", swing: "Days to weeks", long: "Weeks to months" }

/** The plan as labelled numbers: where to act, where it is wrong, where to take profit. */
function Levels({ p, compact = false }: { p: Pick; compact?: boolean }) {
  const pl = p.plan ?? {}
  const short = pl.side === "SHORT"
  const tiles: { label: string; value?: number | null; tone?: "loss" | "gain" }[] =
    p.horizon === "today"
      ? [
          { label: short ? "Sell below" : "Buy above", value: pl.entry },
          { label: tt("Stop"), value: pl.stop, tone: "loss" },
          { label: tt("Target"), value: pl.target, tone: "gain" },
        ]
      : [
          { label: tt("Entry (close)"), value: pl.entry ?? p.close },
          pl.sell_below ? { label: tt("Sell below"), value: pl.sell_below, tone: "loss" } : { label: tt("Stop"), value: pl.stop, tone: "loss" },
          ...(pl.target ? [{ label: tt("Target"), value: pl.target, tone: "gain" as const }] : []),
        ]
  return (
    <div className={cn("grid gap-2", tiles.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
      {tiles.map((t) => (
        <div key={t.label} className={cn("rounded-xl border border-border bg-card", compact ? "px-2 py-1.5" : "px-3 py-2")}>
          <p className="text-xs font-medium text-muted-foreground">{t.label}</p>
          <p
            className={cn(
              "font-heading font-semibold tabular-nums",
              compact ? "text-sm" : "text-base",
              t.tone === "loss" && "text-loss",
              t.tone === "gain" && "text-gain",
            )}
          >
            {t.value != null ? price(t.value) : "—"}
          </p>
        </div>
      ))}
    </div>
  )
}

/** The reasons in plain rows: points on the left, the reason on the right. The first ``show`` are open. */
function Reasons({ p, show = 2 }: { p: Pick; show?: number }) {
  const [all, setAll] = useState(false)
  const list = all ? p.why : p.why.slice(0, show)
  return (
    <div className="flex flex-col gap-1.5">
      <ul className="flex flex-col gap-1.5 text-[0.8rem] leading-snug">
        {list.map((w) => (
          <li key={w.label} className="flex gap-2">
            <span
              className={cn(
                "font-heading mt-px h-fit shrink-0 rounded-md px-1.5 text-[0.68rem] font-semibold tabular-nums",
                w.points < 0 ? "bg-loss/15 text-loss" : "bg-muted text-foreground",
              )}
            >
              {w.points > 0 ? "+" : ""}
              {w.points}
            </span>
            <span>{w.label}</span>
          </li>
        ))}
      </ul>
      {p.why.length > show && (
        <button onClick={() => setAll(!all)} className="self-start text-[0.72rem] font-semibold text-muted-foreground underline underline-offset-2">
          {all ? tt("Fewer reasons") : tt("{0} more reason{1}", { 0: p.why.length - show, 1: p.why.length - show > 1 ? "s" : "" })}
        </button>
      )}
    </div>
  )
}

/** One horizon: the best pick as a clear card (name, price, levels, reasons), the next few as rows. */
export function HorizonCard({
  h,
  list,
  evidence,
  i,
  more = 3,
}: {
  h: Horizon
  list: Pick[]
  evidence: PicksResponse["evidence"]
  i: number
  more?: number // runner-up rows shown under the best pick (the Picks page shows all)
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [best, ...rest] = list
  return (
    <motion.section variants={rise} className="mc-card flex flex-col p-0">
      <button
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        title={HORIZON[h].sub}
        className="flex w-full flex-col gap-2 rounded-[inherit] p-4 text-left"
      >
        <span className="flex w-full items-center justify-between gap-2">
          <span>
            <span className="eyebrow flex items-center gap-2">
              <span className={cn("size-2 rounded-full ring-2 ring-[var(--outline)]", ["bg-mustard", "bg-olive", "bg-tan"][i])} />
              {WHEN[h]}
            </span>
            <span className="font-heading block text-lg leading-tight font-semibold">{HORIZON[h].title}</span>
          </span>
          <motion.span animate={{ rotate: expanded ? 180 : 0 }} className="rounded-full border border-[var(--outline)] p-1">
            <ChevronDown aria-hidden className="size-4" />
          </motion.span>
        </span>
        {best ? (
          <span className="flex w-full items-baseline gap-2 text-sm">
            <span className="font-heading text-base font-bold">{best.sym}</span>
            <span className="tabular-nums">{price(best.close)}</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              {tt("Score")} {best.score}
            </span>
            {rest.length > 0 && (
              <span className="ml-auto text-xs text-muted-foreground">
                +{rest.length} {tt("more")}
              </span>
            )}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">
            {h === "today" ? tt("No plan yet · fills from 09:35 on trading days") : tt("Nothing today")}
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-4 px-4 pb-4">
              {!best ? (
                <p className="rounded-xl border-2 border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{HORIZON[h].empty}</p>
              ) : (
                <>
                  <motion.div
                    initial={{ scale: 0.97, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ type: "spring", stiffness: 160, damping: 16, delay: 0.2 + i * 0.08 }}
                    className="flex flex-col gap-3 rounded-2xl border border-[var(--outline)] bg-accent/50 p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="eyebrow !text-[0.58rem]">{tt("Best pick")}</p>
                        <Link
                          to={`/analysis?sym=${encodeURIComponent(best.sym)}`}
                          className="font-heading block text-3xl leading-none font-bold tracking-tight hover:underline"
                        >
                          {best.sym}
                        </Link>
                        <p className="mt-1 truncate text-xs text-muted-foreground">{best.name}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-heading text-lg leading-none font-semibold tabular-nums">{price(best.close)}</p>
                        <p className="mt-1 text-[0.65rem] text-muted-foreground">{tt("last close")}</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <EvidenceBadge e={best.evidence} evidence={evidence} />
                      <span
                        className="rounded-full bg-card px-2 py-0.5 text-[0.65rem] font-semibold tabular-nums"
                        title={tt("The sum of the reasons' points")}
                      >
                        {tt("Score")} {best.score}
                      </span>
                      {best.plan?.qty ? (
                        <span className="rounded-full bg-card px-2 py-0.5 text-[0.65rem] tabular-nums">
                          {best.plan.qty} {tt("shares")}
                        </span>
                      ) : null}
                      {h === "today" && best.actionable === false && (
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[0.65rem]">{tt("already played out today")}</span>
                      )}
                    </div>

                    <Levels p={best} />
                    {(best.plan?.status || best.plan?.exit_rule) && (
                      <p className="text-[0.72rem] leading-snug text-muted-foreground">{best.plan?.status ?? best.plan?.exit_rule}</p>
                    )}
                    <div className="border-t border-border/70 pt-3">
                      <Reasons p={best} />
                    </div>
                  </motion.div>

                  {rest.length > 0 && (
                    <div className="flex flex-col">
                      <p className="eyebrow mb-1">{tt("Also on the list")}</p>
                      <ul className="divide-y divide-border/70">
                        {rest.slice(0, more).map((p) => (
                          <li key={p.sym}>
                            <button
                              onClick={() => setOpen(open === p.sym ? null : p.sym)}
                              aria-expanded={open === p.sym}
                              className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-row-hover"
                            >
                              <span className="min-w-0 flex-1">
                                <span className="font-heading block text-sm font-semibold">
                                  {p.sym}
                                  {h === "today" && (
                                    <span className={cn("ml-1.5 text-[0.65rem] font-semibold", p.plan?.side === "SHORT" ? "text-loss" : "text-gain")}>
                                      {p.plan?.side === "SHORT" ? tt("Sell") : tt("Buy")}
                                    </span>
                                  )}
                                  {p.extra && (
                                    <span
                                      className="ml-1.5 rounded bg-muted px-1.5 py-px text-[0.6rem] font-medium text-muted-foreground"
                                      title={tt("Beyond the tested 3 trades a day: shown for information, not part of the rule")}
                                    >
                                      {tt("Extra")}
                                    </span>
                                  )}
                                </span>
                                <span className="block truncate text-[0.7rem] text-muted-foreground">{p.name}</span>
                              </span>
                              <EvidenceBadge e={p.evidence} evidence={evidence} />
                              <span className="w-14 text-right text-xs font-semibold tabular-nums">
                                {tt("Score")} {p.score}
                              </span>
                              <motion.span animate={{ rotate: open === p.sym ? 180 : 0 }}>
                                <ChevronDown aria-hidden className="size-4 text-muted-foreground" />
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
                                  <div className="flex flex-col gap-2.5 pb-3">
                                    <Levels p={p} compact />
                                    <Reasons p={p} />
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {list.length > more + 1 && (
                    <Link to="/picks" className="mt-auto text-xs text-muted-foreground underline underline-offset-2">
                      {list.length - more - 1} {tt("more on the Picks page")}
                    </Link>
                  )}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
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
            <Bot aria-hidden className="size-3.5" /> {tt("The picks agent · suggestions only, nothing is traded")}
          </p>
          <h2 className="font-heading text-2xl font-bold tracking-tight">{tt("Today's picks")}</h2>
        </div>
        <div className="flex items-center gap-3 text-[0.7rem] text-muted-foreground">
          <span>
            {p
              ? tt("Daily board {0} · built {1}{2}", { 0: p.asof, 1: p.built, 2: p.today_built ? ` · intraday ${p.today_built}` : "" })
              : data
                ? tt("No picks yet")
                : tt("Loading…")}
          </span>
          <Link to="/picks" className="font-heading font-semibold text-foreground underline decoration-mustard decoration-2 underline-offset-2">
            {tt("All picks & record")}
          </Link>
          {!CLOUD && (
            <button
              onClick={rebuild}
              disabled={running}
              className="font-heading flex items-center gap-1.5 rounded-full border border-[var(--outline)] bg-card px-3 py-1 text-xs font-semibold text-foreground shadow-sm disabled:opacity-60"
            >
              <RefreshCw aria-hidden className={cn("size-3", running && "animate-spin")} /> {tt("Rebuild")}
            </button>
          )}
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        {(["today", "swing", "long"] as const).map((h, i) => (
          <HorizonCard key={h} h={h} i={i} list={p?.[h] ?? []} evidence={data?.evidence ?? ({} as PicksResponse["evidence"])} />
        ))}
      </div>

      {rec && (
        <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl bg-muted/60 px-4 py-2.5 text-xs">
          <span className="font-heading font-semibold">{tt("Track record")}</span>
          {(["swing", "long"] as const).map((h) => {
            const s = rec[h]
            return (
              <span key={h} className="tabular-nums">
                {HORIZON[h].title}:{" "}
                {s.picks ? (
                  <>
                    {s.picks} {tt("picks · avg")} <Signed value={s.avg}>{pct(s.avg, 2)}</Signed> · {s.won}
                    {tt("% up · vs NIFTY")} <Signed value={s.vs_nifty}>{pct(s.vs_nifty, 2)}</Signed>
                  </>
                ) : (
                  <span className="text-muted-foreground">{tt("starts from the next trading day")}</span>
                )}
              </span>
            )
          })}
          <span className="tabular-nums">
            {tt("Intraday:")}{" "}
            {rec.today.picks ? (
              tt("{0} hit target, {1} stopped, of {2} finished", { 0: rec.today.targets, 1: rec.today.stops, 2: rec.today.picks })
            ) : (
              <span className="text-muted-foreground">{tt("none finished yet")}</span>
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
  up: { word: tt("Up-trend"), dot: "bg-gain" },
  down: { word: tt("Down-trend"), dot: "bg-loss" },
  mixed: { word: tt("Mixed"), dot: "bg-tan" },
}

/** Hover card for one index: every number in words. */
function IndexTip({ v }: { v: IndexView }) {
  return (
    <div className="space-y-1 text-xs leading-snug">
      <p className="font-semibold">
        {v.name} {v.close.toLocaleString("en-IN")} · {TREND[v.trend].word}
      </p>
      <p>
        {v.vs200 >= 0 ? tt("Above") : tt("Below")} {tt("its 200-day average by")} {Math.abs(v.vs200).toFixed(1)}
        {tt("%; 50-day")} {v.golden ? "above" : "below"} {tt("the 200-day.")}
        {v.trend === "mixed" ? tt(" The two disagree, so the trend is mixed.") : ""}
      </p>
      <p>
        {tt("Change: day")} {pct(v.chg, 2)} {tt("· 1 month")} {pct(v.chg_1m, 1)} {tt("· 3 months")} {pct(v.chg_3m, 1)}
      </p>
      <p>
        {tt("RSI monthly")} {v.rsi.m} ({rsiWords(v.rsi.m)}
        {tt(") · weekly")} {v.rsi.w} {tt("· daily")} {v.rsi.d}
      </p>
      {v.signals.length > 0 ? (
        <ul className="list-disc pl-4">
          {v.signals.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : (
        <p className="opacity-75">{tt("None of the project's rules fires on it today.")}</p>
      )}
      <p className="opacity-75">{tt("Backdrop only: these rules were never backtested on indices.")}</p>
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
          <p className="eyebrow">
            {tt("Backdrop, not picks · the rules were never tested on indices · as of")} {list[0].asof}
          </p>
          <h3 className="font-heading text-lg font-semibold">{tt("Market & sectors")}</h3>
        </div>
        <p className="text-[0.7rem] text-muted-foreground">
          {tt("A stock pick gets +0.25 when its sector index is in an up-trend, −0.25 in a down-trend, −0.5 when NIFTY 50 is in a down-trend.")}
        </p>
      </header>
      <div className="grid gap-3 sm:grid-cols-3">
        {market.map((v) => (
          <Tooltip key={v.name}>
            <TooltipTrigger asChild>
              <div tabIndex={0} className="rounded-xl border border-[var(--outline)] bg-accent/50 px-3 py-2 outline-none">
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
                  {tt("vs 200-day")} {pct(v.vs200, 1)} · 1m {pct(v.chg_1m, 1)} {tt("· RSI M")} {v.rsi.m.toFixed(0)} · W {v.rsi.w.toFixed(0)} · D{" "}
                  {v.rsi.d.toFixed(0)}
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
                  {v.signals.length ? tt(" · {0} rule{1}", { 0: v.signals.length, 1: v.signals.length > 1 ? "s" : "" }) : ""}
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
