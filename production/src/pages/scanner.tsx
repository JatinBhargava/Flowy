import { AnimatePresence, motion } from "motion/react"
import { RuleExplainer } from "@/components/rule-diagram"
import { ChevronDown } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { Starburst } from "@/components/dash/decor"
import { Pager } from "@/components/mc"
import { Stagger, rise } from "@/components/dash/motion"
import { Stillness } from "@/components/dash/panel"
import { Hero } from "@/components/layout"
import { Controls } from "@/components/scanner/controls"
import { BreakoutTimes } from "@/components/scanner/breakout-times"
import { FilterTable } from "@/components/scanner/filter-table"
import { PlanCard } from "@/components/scanner/plan-card"
import { TradeChart } from "@/components/scanner/trade-chart"
import { Watchlist } from "@/components/scanner/watchlist"
import { dataOf, fetchJson, usePoll } from "@/lib/api"
import { cn } from "@/lib/utils"
import { indexMatches, looksLikeIndex, useIndexIntraday } from "@/lib/indices"
import { ALL_STOCKS, CANDIDATE, NO_FILTERS, forSettings, msUntilIst, nextScanAt, withPulse, type Pulse, type ScanResult, activeFilters, isPlanTime, matches, rangeMinutes, serverFilters, useScan, choosePicks, type Filters, type Settings } from "@/lib/scanner"
import { FRESH_MS } from "@/lib/store"
import { CLOUD } from "@/lib/cloud"

import { tt } from "@/lib/i18n"
const KEY = "orb-settings"
const AUTO_MS = FRESH_MS // new candles every 15 minutes, in the background

/** NSE cash hours on this machine's clock (IST). */
const marketOpenNow = () => {
  const d = new Date()
  const m = d.getHours() * 60 + d.getMinutes()
  return d.getDay() >= 1 && d.getDay() <= 5 && m >= 9 * 60 + 15 && m <= 15 * 60 + 30
}

function load<T>(key: string, fallback: T): T {
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? "{}") }
  } catch {
    return fallback
  }
}

/** The ORB intraday scanner: today's in-play stocks and a full trade plan for each. Paper only. */
export function Scanner() {
  const [settings, setSettings] = useState<Settings>(() => load(KEY, CANDIDATE))
  const [filters, setFilters] = useState<Filters>(() => {
    const f = load(KEY + ":filters", NO_FILTERS)
    return isPlanTime(f.plan_from) ? f : { ...f, plan_from: NO_FILTERS.plan_from } // older saves: "scan" / "open"
  })
  const [auto, setAuto] = useState(() => localStorage.getItem(KEY + ":auto") !== "off")
  // the search is applied in the page; every other filter goes to the server with the rules
  // one request for every passing plan (no side, state or top N cut): those are chosen in the page, instantly
  // always every stock: the RVOL / ATR settings are applied in the page (forSettings), so any setting works
  const request = useMemo(() => ({ ...settings, ...ALL_STOCKS, top: 0, ...serverFilters(filters), sides: "mixed", states: "" }), [settings, filters])
  const requestKey = JSON.stringify(request)
  const { result: live, busy, error, ranAt, run, restore } = useScan(request)
  // a past day: its final scan, saved after that day's close (the last 60 trading days)
  const [todayIso] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }))
  const [day, setDay] = useState("")
  const [past, setPast] = useState<{ day: string; scan?: ScanResult; msg: string }>({ day: "", msg: "" })
  useEffect(() => {
    if (!day) return
    let alive = true
    fetchJson<ScanResult & { error?: string }>(`/api/orb/day?d=${day}`)
      .then((d) => alive && setPast(d?.picks && !d.error ? { day, scan: d, msg: "" } : { day, msg: tt("No saved scan for this day.") }))
      .catch(() => alive && setPast({ day, msg: tt("No saved scan for this day.") }))
    return () => {
      alive = false
    }
  }, [day])
  const raw = day ? (past.day === day ? past.scan : undefined) : live
  // today: every card's price moves with the publisher's 20-second pulse between the 15-minute scans
  const pulse = dataOf(usePoll<Pulse>(day ? null : "/api/orb/pulse", 20_000, false))
  const result = useMemo(() => withPulse(forSettings(raw, settings, filters), pulse), [raw, settings, filters, pulse])
  const first = useRef(true)

  useEffect(() => localStorage.setItem(KEY + ":filters", JSON.stringify(filters)), [filters])

  // on open and on every rule or filter change: show the scan saved in the browser for these settings at once, and ask
  // the server again only when that is older than 15 minutes (it re-filters the candles it holds: seconds)
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(settings)), [settings])
  useEffect(() => {
    let gone = false
    const t = window.setTimeout(
      async () => {
        const old = await restore()
        if (!gone && old >= FRESH_MS) run("filter")
      },
      first.current ? 0 : 700,
    )
    first.current = false
    return () => {
      gone = true
      window.clearTimeout(t)
    }
  }, [requestKey, run, restore])

  // in the background, only while the market is open. The website: re-read the saved scan about when the droplet saves
  // the next one (half a minute after it should be there; two minutes later if it was late), not 15 minutes after the
  // last read. Your own computer: new candles 15 minutes after the last scan.
  const liveAsOf = live?.info.as_of
  useEffect(() => {
    localStorage.setItem(KEY + ":auto", auto ? "on" : "off")
    if (!auto || !ranAt || day) return
    const due = CLOUD ? msUntilIst(nextScanAt(liveAsOf)) : null
    const wait = due == null ? AUTO_MS - (Date.now() - ranAt.getTime()) : due > 0 ? due + 30_000 : 120_000
    const t = window.setTimeout(() => {
      if (marketOpenNow()) run("refresh")
    }, Math.max(5_000, wait))
    return () => window.clearTimeout(t)
  }, [auto, ranAt, run, day, liveAsOf])

  const info = result?.info
  // the index candles are downloaded only once their section is opened, or a search could match an index
  const [showIx, setShowIx] = useState(false)
  const ixOpen = showIx || looksLikeIndex(filters.q)
  const ixR = useIndexIntraday(ixOpen)
  const ixData = dataOf(ixR)
  const ixPlans = (ixData?.orb ?? []).filter((p) => indexMatches(filters.q, p.symbol))
  // every plan that passes, in the chosen states and side (no top N cut), then the day's trades: its top N
  const listed = useMemo(() => result?.picks ?? [], [result])
  const pool = useMemo(() => choosePicks(listed, filters, 0), [listed, filters])
  const allPicks = useMemo(() => choosePicks(listed, filters, filters.breakouts ? 0 : settings.top), [listed, filters, settings.top])
  const picks = allPicks.filter((p) => matches(filters.q, p.symbol))
  // the trade cards, 12 a page (the tested rules give 3 at most; the loose ones can give dozens)
  const CARDS = 12
  const [cardPage, setCardPage] = useState(0)
  const cardAt = Math.min(cardPage, Math.max(0, Math.ceil(picks.length / CARDS) - 1))
  useEffect(() => setCardPage(0), [picks.length, filters.q])
  const nFilters = activeFilters(filters)

  // the trade whose chart is open below the cards: none until you click one (its candles download then)
  const [sel, setSel] = useState<string | null>(null)
  const chartRef = useRef<HTMLDivElement>(null)
  const selected = sel
  const selPlan = [...pool, ...ixPlans].find((p) => p.symbol === selected)
  const selTraded = allPicks.some((p) => p.symbol === selected) || ixPlans.some((p) => p.symbol === selected)
  const extra = pool.filter((p) => !allPicks.some((x) => x.symbol === p.symbol) && matches(filters.q, p.symbol))
  const selRow = selPlan ? undefined : result?.all.find((r) => r.symbol === selected)
  // from the side table or the breakout times: to the stock's card (its page of cards, scrolled to and selected);
  // a stock without a card (past the day's top N) opens its chart instead
  const goTo = (sym: string) => {
    const i = picks.findIndex((p) => p.symbol === sym)
    if (i < 0) {
      select(sym)
      return
    }
    setCardPage(Math.floor(i / CARDS))
    setSel(sym)
    window.setTimeout(() => document.getElementById(`orb-card-${sym}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80)
  }
  const select = (sym: string) => {
    setSel((cur) => (cur === sym ? null : sym))
    window.setTimeout(
      () =>
        chartRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        }),
      60,
    )
  }

  return (
    <>
      <Hero
        bold={tt("Opening range breakout,")}
        light={tt("patiently.")}
        aside={
          info && (
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{
                type: "spring",
                stiffness: 160,
                damping: 14,
                delay: 0.4,
              }}
              className="mc-card flex items-center gap-2.5 px-3 py-2"
            >
              <Starburst size={26} color={info.market_open ? "var(--mustard)" : "var(--tan)"} spin={info.market_open} />
              <div>
                <p className="font-heading text-sm leading-tight font-bold">
                  {info.replay ? tt("Replay {0}", { 0: info.day }) : info.market_open ? tt("Market open") : tt("Market closed")}
                </p>
                <p className="text-[0.7rem] text-muted-foreground tabular-nums">
                  {tt("as of")} {info.as_of} {tt("IST ·")} {info.source === "groww" ? tt("Groww") : tt("Yahoo")} {tt("candles")} {info.data_time}
                </p>
              </div>
            </motion.div>
          )
        }
      >
        {tt("Catch the stocks that wake up early: unusual volume, then a break out of")} {result?.config.range_to ? tt("the day's range up to {0}", { 0: result.config.range_to }) : tt("the first {0} minutes' range", { 0: result?.config.or_minutes ?? 15 })}{tt(". Paper trades only, nothing is ordered.")}
      </Hero>

      <div className="flex flex-col gap-4">
        <Controls
          value={settings}
          onChange={setSettings}
          filters={filters}
          onFilters={setFilters}
          counts={info?.states ?? {}}
          onRun={() => run("refresh")}
          busy={!!busy}
          auto={auto}
          onAuto={setAuto}
          scanAt={day ? undefined : live?.info.as_of}
        />

        <div className="-my-1 flex flex-wrap items-center gap-2 text-xs">
          <label htmlFor="orb-day" className="font-heading font-semibold">
            {tt("Day")}
          </label>
          <input
            id="orb-day"
            type="date"
            value={day || todayIso}
            max={todayIso}
            onChange={(e) => setDay(e.target.value && e.target.value !== todayIso ? e.target.value : "")}
            className="h-7 rounded-md border border-[var(--outline)] bg-card px-2 tabular-nums"
          />
          {day ? (
            <>
              <button onClick={() => setDay("")} className="font-semibold text-foreground underline decoration-mustard decoration-2 underline-offset-2">
                {tt("Back to today")}
              </button>
              <span className="text-muted-foreground">{past.day === day ? past.msg || tt("as at that day's close") : tt("Loading…")}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{tt("today, live · pick a date for a past day (the last 60 trading days)")}</span>
          )}
        </div>

        <AnimatePresence>
          {busy && result && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="-my-1.5 flex items-center gap-3 text-xs text-muted-foreground"
            >
              <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <motion.div
                  className="absolute inset-y-0 w-1/3 rounded-full bg-mustard"
                  animate={{ x: ["-100%", "300%"] }}
                  transition={{
                    duration: 1.4,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                />
              </div>
              {busy === "refresh"
                ? CLOUD
                  ? tt("Reloading the latest saved scan…")
                  : tt("Fetching today's newest candles (Groww: about 2 minutes)…")
                : tt("Re-filtering…")}
            </motion.div>
          )}
        </AnimatePresence>

        {error && (
          <div className="mc-card border-dashed px-5 py-4 text-sm">
            <span className="font-heading font-semibold">{tt("The scan failed.")}</span> {error}
            {result && (
              <span className="text-muted-foreground">
                {" "}
                {tt("Showing the last good scan, from")}{" "}
                {ranAt?.toLocaleTimeString("en-IN", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                .
              </span>
            )}
          </div>
        )}

        {!result ? (
          <div className="mc-card grid min-h-48 place-items-center p-6 text-center">
            <div className="flex flex-col items-center gap-4">
              <Starburst size={44} />
              <p className="font-heading text-lg font-semibold">{busy ? tt("Scanning the market…") : tt("No scan yet.")}</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                {tt("The first scan of the day downloads every stock's candles and takes 1–3 minutes. After that a refresh takes seconds.")}
              </p>
            </div>
          </div>
        ) : (
          <Stagger key={ranAt?.getTime()} className="flex flex-col gap-4">
            {/* the scan in one sentence */}
            <motion.p variants={rise} className="mc-card px-4 py-2.5 text-sm">
              {tt("Checked")} <b>{info!.with_data}</b> {tt("of")} {info!.universe} {tt("stocks.")}{" "}
              {info!.passed === 0 ? (
                <>
                  <b>{tt("None")}</b> {tt("passes the rules right now.")}
                </>
              ) : (
                <>
                  <b>{info!.passed}</b> {tt("pass")}{info!.passed === 1 ? "es" : ""} {tt("the rules (")}{info!.passed_long} {tt("to buy,")} {info!.passed_short} {tt("to sell)")}
                  {pool.length > allPicks.length
                    ? tt(". The rules trade only the {0}{1} with the loudest volume: the cards below. The other {2} are listed under them.", { 0: allPicks.length, 1: filters.sides === "long" ? " buys" : filters.sides === "short" ? " sells" : "", 2: pool.length - allPicks.length })
                    : "."}
                </>
              )}
              {info!.banned.length > 0 && (
                <span className="text-muted-foreground" title={info!.banned.join(", ")}>
                  {" "}
                  {info!.banned.length} {tt("skipped: in the F&O ban today.")}
                </span>
              )}
            </motion.p>

            {info!.source_note && <p className="-mt-2 text-xs text-muted-foreground">{info!.source_note}</p>}

            {nFilters > 0 && (
              <p className="-my-1.5 text-xs text-muted-foreground">
                {tt("Showing")} {picks.length} {tt("of")} {info!.passed} {tt("stocks that pass the rules, after")} {nFilters} {tt("filter")}{nFilters > 1 ? "s" : ""}
                {settings.top ? tt(" and the top {0} cut", { 0: settings.top }) : ""}.{" "}
                <button
                  onClick={() => setFilters(NO_FILTERS)}
                  className="font-semibold text-foreground underline decoration-mustard decoration-2 underline-offset-2"
                >
                  {tt("Clear filters")}
                </button>
              </p>
            )}

            {/* the cards, and beside them (below on a phone) every stock the filters keep, sortable by RVOL / ATR */}
            <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
              <div className="min-w-0 flex-1">
                {picks.length === 0 ? (
                  <motion.div variants={rise}>
                    <Stillness>
                      {nFilters > 0 && info!.passed > 0
                        ? tt("{0} stock{1} the rules, but none matches the filters.", { 0: info!.passed, 1: info!.passed > 1 ? "s pass" : " passes" })
                        : tt("No trade idea right now: no stock has volume {0}× its usual with a daily range of {1}–{2}%. Most days only a few do; a quiet list is the rule working, not a fault.", { 0: settings.min_rvol, 1: settings.atr_min, 2: settings.atr_max })}
                    </Stillness>
                  </motion.div>
                ) : (
                  <div className="flex flex-col gap-3" data-nav={tt("Plans")}>
                    <motion.div layout className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                      <AnimatePresence mode="popLayout">
                        {picks.slice(cardAt * CARDS, (cardAt + 1) * CARDS).map((p) => (
                          <motion.div
                            key={p.symbol}
                            layout
                            initial={{ opacity: 0, scale: 0.92 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.92 }}
                            transition={{
                              type: "spring",
                              stiffness: 260,
                              damping: 24,
                            }}
                            id={`orb-card-${p.symbol}`}
                            className="min-w-0 scroll-mt-24 [&>article]:w-full"
                          >
                            <PlanCard
                              plan={p}
                              rank={allPicks.indexOf(p) + 1}
                              orMinutes={rangeMinutes(result.config)}
                              selected={selected === p.symbol}
                              onSelect={() => select(p.symbol)}
                            />
                          </motion.div>
                        ))}
                      </AnimatePresence>
                    </motion.div>
                    <Pager page={cardAt} size={CARDS} total={picks.length} onPage={setCardPage} what="trade ideas" />
                  </div>
                )}
              </div>
              <aside className="xl:w-64 xl:shrink-0">
                <div className="flex flex-col gap-4 xl:sticky xl:top-4">
                  <FilterTable plans={pool.filter((p) => matches(filters.q, p.symbol))} selected={selected} onSelect={goTo} />
                  <BreakoutTimes plans={pool.filter((p) => matches(filters.q, p.symbol))} onPick={goTo} />
                </div>
              </aside>
            </div>

            {/* stocks that pass but are below the day's top N: listed, not traded */}
            {extra.length > 0 && (
              <motion.section variants={rise} className="mc-card flex flex-col gap-2 px-4 py-3">
                <div>
                  <p className="eyebrow">{tt("Also pass the rules · not traded")}</p>
                  <p className="text-xs text-muted-foreground">
                    {tt("The tested plan takes only the")} {settings.top} {tt("loudest a day; these")} {extra.length} {tt("come next, by volume. Click one for its chart.")}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {extra.map((r) => (
                    <button
                      key={r.symbol}
                      onClick={() => select(r.symbol)}
                      aria-pressed={selected === r.symbol}
                      className={cn(
                        "flex items-center gap-1.5 rounded-full border border-[var(--outline)] px-2.5 py-1 text-xs",
                        selected === r.symbol ? "bg-mustard text-[var(--on-mustard)] shadow-sm" : "bg-card transition-colors hover:bg-row-hover",
                      )}
                    >
                      <b className="font-heading tracking-wide">{r.symbol}</b>
                      <span>{r.side === "LONG" ? "buy" : "sell"}</span>
                      <span className="tabular-nums opacity-75">{r.rvol?.toFixed(1) ?? "—"}{tt("× volume")}</span>
                    </button>
                  ))}
                </div>
              </motion.section>
            )}

            {/* the selected trade's chart, large */}
            <div ref={chartRef} className="scroll-mt-4">
              <AnimatePresence mode="wait">
                {(selPlan || selRow) && (
                  <TradeChart
                    key={selected}
                    plan={selPlan}
                    row={selRow}
                    orMinutes={selPlan?.or_minutes ?? rangeMinutes(result.config)}
                    onClose={() => setSel(null)}
                    eyebrow={selPlan && !selTraded ? tt("Passes the rules · below the day's top by volume: not traded") : undefined}
                  />
                )}
              </AnimatePresence>
            </div>

            <div data-nav={tt("Indices")}>
              <Fold
                eyebrow={tt("For reference · 60-min range · backtest: no edge after costs")}
                title={tt("NIFTY, BANK NIFTY, FIN NIFTY")}
                open={ixOpen}
                onOpen={setShowIx}
                note={ixData?.ok ? tt("Groww 5-minute candles · fetched {0}", { 0: ixData.as_of }) : (ixData?.error ?? "")}
              >
                {!ixData ? (
                  <Stillness>{tt("Downloading the index candles…")}</Stillness>
                ) : !ixData.ok ? (
                  <Stillness>{ixData.error ?? tt("No index candles.")}</Stillness>
                ) : (
                  <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                    {ixPlans.map((p, i) => (
                      <PlanCard
                        key={p.symbol}
                        plan={p}
                        rank={i + 1}
                        orMinutes={p.or_minutes ?? rangeMinutes(result.config)}
                        selected={selected === p.symbol}
                        onSelect={() => select(p.symbol)}
                      />
                    ))}
                  </div>
                )}
              </Fold>
            </div>

            <Watchlist
              rows={result.all.filter((r) => matches(filters.q, r.symbol))}
              minRvol={settings.min_rvol}
              rangeTo={result.config.range_to}
              selected={selected}
              onSelect={select}
            />
          </Stagger>
        )}
        {/* the rule in four steps: reference, after the board you use */}
        <HowItWorks minutes={result?.config.or_minutes ?? 15} upTo={result?.config.range_to} s={settings} />
        <RuleExplainer rule="orb" title={tt("A busy morning, then a breakout")}>
          {tt("Only stocks trading at least 5 times their usual volume qualify. The first 15 minutes set a high and a low; a break above the high is a buy, a break below the low a sell. The stop is the other side of the range, the target twice that risk, and anything open is squared off at 15:14.")}
        </RuleExplainer>
      </div>
    </>
  )
}

/** The plan in four short steps, below the board. */
function HowItWorks({ minutes, upTo, s }: { minutes: number; upTo?: string; s: Settings }) {
  const steps = [
    [tt("Find"), tt("Stocks trading at {0}× their usual volume (so far today, against the same time of day) that usually move {1}–{2}% a day.", { 0: s.min_rvol, 1: s.atr_min, 2: s.atr_max })],
    [
      tt("Wait"),
      upTo
        ? tt("Let the market run from 09:15 to {0}; that stretch's high and low set the range.", { 0: upTo })
        : tt("Let the first {0} minutes set a high and a low (the opening range).", { 0: minutes }),
    ],
    [tt("Enter"), tt("Buy if the price breaks above the high, sell if it breaks below the low.")],
    [tt("Exit"), tt("Stop at the other side of the range; target {0}× the risk; squared off at 15:14 at the latest.", { 0: s.target_r ?? 2 })],
  ]
  return (
    <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {steps.map(([k, v], i) => (
        <li key={k} className="mc-card-sm flex items-start gap-2.5 px-3 py-2">
          <span className="font-heading grid size-6 shrink-0 place-items-center rounded-full border border-[var(--outline)] bg-mustard text-[0.7rem] font-bold text-[var(--on-mustard)]">
            {i + 1}
          </span>
          <p className="text-xs leading-snug">
            <b className="font-heading">{k}.</b> {v}
          </p>
        </li>
      ))}
    </ol>
  )
}

/** A section that stays a one-line bar until clicked. */
function Fold({
  eyebrow,
  title,
  note,
  open,
  onOpen,
  children,
}: {
  eyebrow: string
  title: string
  note?: string
  open: boolean
  onOpen: (v: boolean) => void
  children: ReactNode
}) {
  return (
    <motion.section variants={rise} className="flex flex-col gap-3">
      <button
        onClick={() => onOpen(!open)}
        aria-expanded={open}
        className="mc-card flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-transform hover:-translate-x-px hover:-translate-y-px"
      >
        <span className="space-y-0.5">
          <span className="eyebrow block">{eyebrow}</span>
          <span className="font-heading block text-base leading-tight font-bold">{title}</span>
          {open && note && <span className="block text-[0.7rem] text-muted-foreground">{note}</span>}
        </span>
        <span className="font-heading flex shrink-0 items-center gap-1 rounded-full border border-[var(--outline)] px-3 py-1 text-xs font-semibold">
          {open ? tt("Hide") : tt("Show")} <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {open && children}
    </motion.section>
  )
}
