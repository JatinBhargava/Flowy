import { ArrowDown, ArrowUp } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"

import { ListSkeleton, Notes, useWide } from "@/components/board"
import { Hero } from "@/components/layout"
import { FIELD, FIELD_LABEL, Pager, Segmented } from "@/components/mc"
import { RuleExplainer } from "@/components/rule-diagram"
import { Input } from "@/components/ui/input"
import { BreakoutTimes } from "@/components/scanner/breakout-times"
import { Controls } from "@/components/scanner/controls"
import { OrbPortfolio } from "@/components/scanner/orb-portfolio"
import { IndexPlans } from "@/components/scanner/indices"
import { ORB_SORTS, PlanList, PlanTable, sortPlans, type Group, type OrbSort } from "@/components/scanner/signals"
import { Watchlist } from "@/components/scanner/watchlist"
import { rescan } from "@/lib/orb-second"
import { dataOf, fetchJson, usePoll } from "@/lib/api"
import { cn } from "@/lib/utils"
import { indexMatches, looksLikeIndex, useIndexIntraday } from "@/lib/indices"
import { ALL_STOCKS, CANDIDATE, NO_FILTERS, forSettings, msUntilIst, nextScanAt, withPulse, type Pulse, type ScanResult, activeFilters, isPlanTime, matches, serverFilters, useScan, choosePicks, settled, type Filters, type Settings } from "@/lib/scanner"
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

/*
 * Laid out for the task (user, 23 Dec 2026: "revamp the ORB page the same way" as RSI 60): the day's trades first, one
 * row a stock that opens its plan; the stocks that pass but aren't traded under them; the breakouts by time and the
 * indices beside them, or as tabs under 1360 px; then who is close, and the rule folded away.
 */
type Tab = "signals" | "breakouts" | "indices"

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
  const saved = day ? (past.day === day ? past.scan : undefined) : live
  // 09:45: every stock planned again on its 09:30–09:45 candle, from the candles in the same scan
  const raw = useMemo(() => (filters.plan_from === "09:30" ? saved : rescan(saved, filters.plan_from)), [saved, filters.plan_from])
  // today: every card's price moves with the publisher's 20-second pulse between the 15-minute scans
  const livePulse = dataOf(usePoll<Pulse>("/api/orb/pulse", 20_000, false)) // the portfolio shows today beside a past day
  const pulse = day ? undefined : livePulse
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
  const nFilters = activeFilters(filters)
  const extra = pool.filter((p) => !allPicks.some((x) => x.symbol === p.symbol) && matches(filters.q, p.symbol))

  const wide = useWide()
  const [tab, setTab] = useState<Tab>("signals")
  const [sort, setSort] = useState<{ k: OrbSort; desc: boolean }>({ k: "rvol", desc: true })
  const tapSort = (k: OrbSort) => setSort((s) => (s.k === k ? { k, desc: !s.desc } : { k, desc: k !== "symbol" && k !== "break" }))
  // "All breakouts" comes earliest first (the scan's order) until another sort is chosen
  useEffect(() => setSort(filters.breakouts ? { k: "break", desc: false } : { k: "rvol", desc: true }), [filters.breakouts])
  // the trades, then the others that pass, 25 rows a page (the tested rules give a handful; the loose ones dozens)
  const ROWS = 25
  const trades = sortPlans(picks, sort.k, sort.desc)
  const others = sortPlans(extra, sort.k, sort.desc)
  const total = trades.length + others.length
  const [rowPage, setRowPage] = useState(0)
  const at = Math.min(rowPage, Math.max(0, Math.ceil(total / ROWS) - 1))
  useEffect(() => setRowPage(0), [total, filters.q])
  const from = at * ROWS
  const pageOthers = others.slice(Math.max(0, from - trades.length), Math.max(0, from + ROWS - trades.length))
  const groups: Group[] = [
    { key: "trades", rows: trades.slice(from, from + ROWS) },
    {
      key: "others",
      title: tt("Also pass the rules · not traded"),
      note: tt("the plan takes only the {0} loudest a day", { 0: settings.top }),
      rows: pageOthers,
    },
  ].filter((g) => g.rows.length)

  // the open row; a stock picked elsewhere (a breakout, who is close) opens its row and scrolls to it
  const [sel, setSel] = useState<string | null>(null)
  const goTo = (sym: string) => {
    setSel(sym)
    const i = [...trades, ...others].findIndex((p) => p.symbol === sym)
    if (i < 0) return
    setTab("signals")
    setRowPage(Math.floor(i / ROWS))
    window.setTimeout(() => document.getElementById(`orb-${sym}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80)
  }
  const only = (t: Tab) => (tab === t ? "" : "max-[1359px]:hidden")

  return (
    <>
      <Hero bold={tt("Opening range breakout,")} light={tt("patiently.")}>
        {info
          ? [
              info.replay ? tt("Replay {0}", { 0: info.day }) : `${info.day} · ${info.market_open ? tt("Market open") : tt("Market closed")}`,
              `${tt("as of")} ${info.as_of} ${tt("IST ·")} ${info.source === "groww" ? tt("Groww") : tt("Yahoo")} ${tt("candles")}`,
              tt("{0} of {1} stocks pass: {2} to buy, {3} to sell", { 0: info.passed, 1: info.with_data, 2: info.passed_long, 3: info.passed_short }),
              ...(pulse && pulse.day === info.day ? [tt("prices live {0}", { 0: pulse.at })] : []),
            ].join(" · ")
          : tt("Stocks that wake up early: unusual volume, then a break out of the morning's range.")}
      </Hero>

      <div className="flex flex-col gap-5">
        <OrbPortfolio today={todayIso} pulse={livePulse} />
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
          day={
            <div className="flex items-center gap-1.5 text-xs">
              <label htmlFor="orb-day" className="font-medium text-muted-foreground">
                {tt("Day")}
              </label>
              <input
                id="orb-day"
                type="date"
                value={day || todayIso}
                max={todayIso}
                title={tt("today, live · pick a date for a past day (the last 60 trading days)")}
                onChange={(e) => setDay(e.target.value && e.target.value !== todayIso ? e.target.value : "")}
                className={cn(FIELD, "px-2 tabular-nums outline-none dark:[color-scheme:dark] focus-visible:ring-2 focus-visible:ring-ring")}
              />
            </div>
          }
        />

        {day && (
          <p className="-mt-2 text-xs text-muted-foreground">
            {past.day === day ? past.msg || tt("as at that day's close") : tt("Loading…")} ·{" "}
            <button onClick={() => setDay("")} className="font-semibold text-foreground underline underline-offset-2">
              {tt("Back to today")}
            </button>
          </p>
        )}
        {error && (
          <p role="alert" className="mc-card px-4 py-3 text-sm">
            <span className="font-semibold text-loss">{tt("The scan failed.")}</span> {error}
            {result && ranAt && (
              <span className="text-muted-foreground">
                {" "}
                {tt("Showing the last good scan, from")} {ranAt.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.
              </span>
            )}
          </p>
        )}
        <p role="status" className="sr-only">
          {busy ? (busy === "refresh" ? tt("Reloading the latest saved scan…") : tt("Re-filtering…")) : ""}
        </p>
        {busy === "refresh" && !CLOUD && (
          <p className="-mt-2 text-xs text-muted-foreground">{tt("Fetching today's newest candles (Groww: about 2 minutes)…")}</p>
        )}

        <div className="min-[1360px]:hidden">
          <Segmented<Tab>
            value={tab}
            onChange={(t) => {
              setTab(t)
              if (t === "indices") setShowIx(true)
            }}
            options={[
              ["signals", `${tt("Signals")} ${total}`],
              ["breakouts", tt("Breakouts")],
              ["indices", tt("Indices")],
            ]}
          />
        </div>

        <div className="grid items-start gap-5 min-[1360px]:grid-cols-[minmax(0,1fr)_22rem]">
          <section data-nav="" aria-labelledby="orb-signals" className={cn("mc-card min-w-0 overflow-hidden", only("signals"))}>
            <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3 px-4 py-4">
              <div className="min-w-0">
                <h2 id="orb-signals" className="font-heading text-base leading-tight font-semibold">
                  {filters.breakouts ? tt("All breakouts") : tt("Trades by the rules")}{" "}
                  <span className="font-normal text-muted-foreground">{trades.length}</span>
                </h2>
                {nFilters > 0 && (
                  <button onClick={() => setFilters(NO_FILTERS)} className="mt-1 text-xs font-medium underline underline-offset-2">
                    {tt("Clear filters")} ({nFilters})
                  </button>
                )}
                {info && info.banned.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground" title={info.banned.join(", ")}>
                    {info.banned.length} {tt("skipped: in the F&O ban today.")}
                  </p>
                )}
                {info?.source_note && <p className="mt-1 text-xs text-muted-foreground">{info.source_note}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <div className="flex items-center gap-1.5" title={tt("Gap from entry to target")}>
                <label htmlFor="orb-delta" className={FIELD_LABEL}>
                  {tt("Delta at least")}
                </label>
                <Input
                  id="orb-delta"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={filters.delta_unit === "pct" ? 0.1 : 1}
                  value={filters.min_delta || ""}
                  onChange={(e) => setFilters({ ...filters, min_delta: Math.max(0, Number(e.target.value) || 0) })}
                  placeholder={tt("any")}
                  className="h-8 w-16 tabular-nums"
                />
                <Segmented<Filters["delta_unit"]>
                  value={filters.delta_unit}
                  onChange={(v) => setFilters({ ...filters, delta_unit: v })}
                  options={[
                    ["pct", "%"],
                    ["rs", "₹"],
                  ]}
                />
              </div>
              <div className="flex items-center gap-1.5">
                <label htmlFor="orb-sort" className={FIELD_LABEL}>
                  {tt("Sort")}
                </label>
                <select
                  id="orb-sort"
                  value={sort.k}
                  onChange={(e) => tapSort(e.target.value as OrbSort)}
                  className={cn(FIELD, "min-w-28 px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:text-base")}
                >
                  {ORB_SORTS.map(([k, label]) => (
                    <option key={k} value={k}>
                      {tt(label)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => tapSort(sort.k)}
                  aria-label={tt("Reverse the order")}
                  title={tt("Reverse the order")}
                  className="grid size-8 place-items-center rounded-full border text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {sort.desc ? <ArrowDown className="size-3.5" /> : <ArrowUp className="size-3.5" />}
                </button>
              </div>
              </div>
            </div>
            {!result ? (
              busy || (day && past.day !== day) ? (
                <>
                  <p className="px-4 pb-4 text-xs text-muted-foreground">{tt("Scanning the market…")}</p>
                  <ListSkeleton />
                </>
              ) : (
                <p className="border-t px-4 py-6 text-sm text-muted-foreground">
                  {tt("No scan yet.")} {tt("The first scan of the day downloads every stock's candles and takes 1–3 minutes. After that a refresh takes seconds.")}
                </p>
              )
            ) : (
              <>
                {trades.length === 0 && (
                  <p className="border-t px-4 py-6 text-sm leading-relaxed text-muted-foreground">
                    {nFilters > 0 && info!.passed > 0
                      ? tt("{0} stock{1} the rules, but none matches the filters.", { 0: info!.passed, 1: info!.passed > 1 ? "s pass" : " passes" })
                      : tt("No trade idea right now: no stock has volume {0}× its usual with a daily range of {1}–{2}%. Most days only a few do; a quiet list is the rule working, not a fault.", { 0: settings.min_rvol, 1: settings.atr_min, 2: settings.atr_max })}
                  </p>
                )}
                {groups.length > 0 &&
                  (wide ? (
                    <PlanTable groups={groups} openSym={sel} setOpenSym={setSel} sort={sort.k} desc={sort.desc} tapSort={tapSort} />
                  ) : (
                    <PlanList groups={groups} openSym={sel} setOpenSym={setSel} />
                  ))}
                {total > ROWS && (
                  <div className="border-t px-4 py-3">
                    <Pager page={at} size={ROWS} total={total} onPage={setRowPage} what="stocks" />
                  </div>
                )}
              </>
            )}
            <div className="border-t">
              <Notes>
                <HowItWorks minutes={result?.config.or_minutes ?? 15} upTo={result?.config.range_to} s={settings} />
              </Notes>
            </div>
          </section>

          <div className={cn("min-w-0 space-y-5", tab === "signals" && "max-[1359px]:hidden")}>
            <div className={only("breakouts")}>
              <BreakoutTimes plans={[...trades, ...others]} onPick={goTo} />
            </div>
            <div className={only("indices")}>
              <IndexPlans
                plans={ixPlans.map(settled)}
                open={ixOpen}
                onOpen={setShowIx}
                loading={!ixData}
                error={ixData && !ixData.ok ? (ixData.error ?? tt("No index candles.")) : undefined}
                note={ixData?.ok ? tt("Groww 5-minute candles · fetched {0}", { 0: ixData.as_of }) : undefined}
              />
            </div>
          </div>
        </div>

        {result && (
          <Watchlist
            rows={result.all.filter((r) => matches(filters.q, r.symbol))}
            minRvol={settings.min_rvol}
            rangeTo={result.config.range_to}
            selected={sel}
            onSelect={goTo}
          />
        )}
        <section className="mc-card overflow-hidden">
          <Notes title={tt("How the rule reads a chart")}>
            <RuleExplainer rule="orb" title={tt("A busy morning, then a breakout")}>
              {result?.config.range_to && `${tt("You have the 09:30–{0} range chosen: that candle takes the place of the first 15 minutes below.", { 0: result.config.range_to })} `}
              {tt("Only stocks trading at least 5 times their usual volume qualify. The first 15 minutes set a high and a low; a break above the high is a buy, a break below the low a sell. The stop is the other side of the range, the target twice that risk, and anything open is squared off at 15:14.")}
            </RuleExplainer>
          </Notes>
        </section>
      </div>
      {/* room under the page, so Mr. Green's window never sits on the last row */}
      <div aria-hidden className="h-28" />
    </>
  )
}

/** The plan in four short steps, folded under the signals. */
function HowItWorks({ minutes, upTo, s }: { minutes: number; upTo?: string; s: Settings }) {
  const steps = [
    [tt("Find"), tt("Stocks trading at {0}× their usual volume (so far today, against the same time of day) that usually move {1}–{2}% a day.", { 0: s.min_rvol, 1: s.atr_min, 2: s.atr_max })],
    [
      tt("Wait"),
      upTo
        ? tt("Let the 09:30–{0} candle finish: its high and low set the range. The first 15 minutes are left out, and only a break after {0} counts.", { 0: upTo })
        : tt("Let the first {0} minutes set a high and a low (the opening range).", { 0: minutes }),
    ],
    [tt("Enter"), tt("Buy if the price breaks above the high, sell if it breaks below the low.")],
    [tt("Exit"), tt("Stop at the other side of the range; target {0}× the risk; squared off at 15:14 at the latest.", { 0: s.target_r ?? 2 })],
  ]
  return (
    <div className="max-w-[80ch] space-y-3 px-4 pb-4 text-xs leading-relaxed text-muted-foreground">
      <p>
        {tt("Catch the stocks that wake up early: unusual volume, then a break out of")} {upTo ? tt("the 09:30–{0} range", { 0: upTo }) : tt("the first {0} minutes' range", { 0: minutes })}
        {tt(". Paper trades only, nothing is ordered.")}
      </p>
      <ol className="list-decimal space-y-1.5 pl-4">
        {steps.map(([k, v]) => (
          <li key={k}>
            <b className="font-medium text-foreground">{k}.</b> {v}
          </li>
        ))}
      </ol>
      <p>
        {tt("₹ on the card: net at target / net at stop, after charges (₹20 an order cap, STT 0.025% on the sell, exchange, SEBI, stamp, GST: the backtest's formula).")}
      </p>
    </div>
  )
}
