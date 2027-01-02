import { Fragment, lazy, Suspense, useState } from "react"

import type { Show } from "@/components/levels-chart"
import { Orders } from "@/components/volume-delta"
import { dataOf, type Remote, usePoll } from "@/lib/api"
import type { LevelRow } from "@/lib/day-levels"
import { tt } from "@/lib/i18n"
import type { IndexDelta } from "@/lib/index-delta"
import { dm, istDay } from "@/lib/index-signal"
import { type ChartRow, command, type Leg, type LevelsChartData, meets, type Part, parts, USUAL } from "@/lib/levels-chart"
import { cn } from "@/lib/utils"

/*
 * The Levels page's chart card (user, 1 Jan 2027: "can you create chart with demand and supply zones?"; 2 Jan: pivots, volume by price, the
 * waiting orders and the options' open interest). The chart is levels-chart.tsx, loaded when the card is shown.
 */
const LevelsChart = lazy(() => import("@/components/levels-chart"))
const whole = (x: number) => Math.round(x).toLocaleString("en-IN")
const DAYS = [5, 15] as const
const SPAN = ["1", "5"] as const
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(Math.abs(x) < 10 ? 1 : 0)}%`

function Switch<T extends string | number>({ label, all, now, set, show }: { label: string; all: readonly T[]; now: T; set: (x: T) => void; show: (x: T) => string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-full border p-0.5">
      {all.map((x) => (
        <button key={x} type="button" aria-pressed={x === now} onClick={() => set(x)} className={cn("min-h-9 rounded-full px-3 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring", x === now ? "bg-foreground font-medium text-background" : "text-muted-foreground hover:text-foreground")}>{show(x)}</button>
      ))}
    </div>
  )
}

const LAYERS: [keyof Show, string][] = [["zones", tt("Zones")], ["pivots", tt("Pivots")], ["volume", tt("Volume by price")], ["options", tt("Option strikes")]]
const PART: Record<string, string> = { supply: tt("supply zone"), demand: tt("demand zone"), P: tt("pivot"), poc: tt("POC"), area_high: tt("top of the value area"), area_low: tt("bottom of the value area"), calls: tt("most open calls"), puts: tt("most open puts") }
const name = (p: Part) => PART[p.id] ?? p.id

function Meeting({ r, c }: { r: LevelRow; c?: ChartRow["profile"]["1"] }) {
  const px = r.now?.px ?? r.close
  const found = meets(parts(r, c), px, r.adr)
  return (
    <div className="border-t px-4 py-4 sm:px-5">
      <h3 className="text-sm font-medium">{tt("Where different lines meet")}</h3>
      {found.length ? (
        <ul className="pt-2 text-sm">
          {found.map((m) => (
            <li key={m.low} className="flex flex-wrap gap-x-4 py-1">
              <span className="w-32 font-medium">{Math.round(m.low) === Math.round(m.high) ? whole(m.low) : `${whole(m.low)}–${whole(m.high)}`}</span>
              <span className="min-w-0 flex-1 basis-48 text-muted-foreground">{[...new Set(m.parts.map(name))].join(", ")}</span>
              <span className="text-muted-foreground">{m.low > px ? tt("{0} above", { 0: whole(m.low - px) }) : m.high < px ? tt("{0} below", { 0: whole(px - m.high) }) : tt("price is here")}</span>
            </li>
          ))}
        </ul>
      ) : <p className="pt-1 text-sm text-muted-foreground">{tt("None near the price now.")}</p>}
    </div>
  )
}

/** Who pushed price, over the last day and over five. */
function InCommand({ c, px, early }: { c: ChartRow; px: number; early: boolean }) {
  const got = SPAN.flatMap((n) => { const p = c.profile[n]; const x = p && command(p, n, px); return x ? [{ n, x }] : [] })
  if (!got.length) return null
  const half = (v: number) => (v > 50 ? tt("buyers {0}%", { 0: v }) : v < 50 ? tt("sellers {0}%", { 0: 100 - v }) : tt("even"))
  return (
    <div className="border-t px-4 py-4 sm:px-5">
      <h3 className="text-sm font-medium">{tt("Who is in command")}</h3>
      <div className="grid gap-x-10 gap-y-5 pt-3 md:grid-cols-2">
        {got.map(({ n, x }) => {
          const wait = n === "1" && early
          return (
            <div key={n}>
              <p className="text-xs text-muted-foreground">{n === "1" ? dm(c.day) : tt("{0} days", { 0: 5 })}</p>
              <p className={cn("text-lg font-semibold", !wait && (x.side === "buyers" ? "text-gain" : x.side === "sellers" && "text-loss"))}>
                {wait ? tt("Too early to say") : !x.side ? tt("Nobody: about even") : x.side === "buyers" ? (x.strong ? tt("Buyers, strongly") : tt("Buyers")) : x.strong ? tt("Sellers, strongly") : tt("Sellers")}
              </p>
              <div aria-hidden className="my-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full"><span className="bg-gain" style={{ width: `${x.rose}%` }} /><span className="flex-1 bg-loss" /></div>
              <p className="flex justify-between gap-4 text-xs"><span className="font-medium text-gain">{tt("Buyers {0}%", { 0: x.rose })}</span><span className="font-medium text-loss">{tt("Sellers {0}%", { 0: 100 - x.rose })}</span></p>
              <p className="pt-1.5 text-xs leading-relaxed text-muted-foreground">
                {tt("Usually buyers have {0} to {1}%.", { 0: USUAL[n][0], 1: USUAL[n][1] })}
                {x.above != null && <> {tt("Above the price: {0}.", { 0: half(x.above) })}</>}
                {x.below != null && <> {tt("Below it: {0}.", { 0: half(x.below) })}</>}
              </p>
            </div>
          )
        })}
      </div>
      <p className="max-w-[90ch] pt-3 text-xs leading-relaxed text-muted-foreground">{tt("An estimate: volume in minutes when price rose counts for buyers, when it fell for sellers, because Groww does not send who started a trade. It tells what has happened, not what comes next: on 60 days the side in command won the next day less than half the time.")}</p>
    </div>
  )
}

const READ: Record<Leg["read"], string> = { long: tt("new buying"), short: tt("new selling"), cover: tt("sellers closing"), unwind: tt("buyers closing"), flat: tt("little change"), both: "–" }
function Strikes({ c, px }: { c: ChartRow; px: number }) {
  const s = c.strikes!
  const here = s.findIndex((x) => x.strike <= px) // the price's own line goes above the first strike below it
  const legs = s.flatMap((x) => [x.call, x.put]).filter((l): l is Leg => !!l)
  const both = legs.some((l) => l.read === "both")
  const says = legs.some((l) => l.read !== "both" && l.read !== "flat") // else the columns would be empty
  const cell = (l: Leg | undefined, last: boolean) => (
    <>
      <td className="px-2 py-1.5 text-right">{l ? <>{l.px.toFixed(l.px < 1000 ? 1 : 0)} <span className="block text-xs text-muted-foreground sm:inline">{signed(l.chg)}</span></> : "–"}</td>
      <td className={cn("px-2 py-1.5 text-right", !says && last && "pr-4 sm:pr-5")}>{l ? signed(l.oi_chg) : "–"}</td>
      {says && <td className={cn("px-2 py-1.5 text-left text-muted-foreground", last && "pr-4 sm:pr-5")}>{l ? READ[l.read] : "–"}</td>}
    </>
  )
  return (
    <details className="border-t" open>
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">{tt("Options near the price, against the day before")} <span className="font-normal text-muted-foreground">· {tt("expiry {0}", { 0: dm(c.expiry!) })}</span></summary>
      <div role="region" tabIndex={0} aria-label={tt("Options near the price, against the day before")} className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-y text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-2 pr-2 pl-4 text-left font-medium sm:pl-5">{tt("Strike")}</th>
              {[tt("Call"), tt("Put")].flatMap((n) => [[n, "text-right"], [`${n} OI`, "text-right"], ...(says ? [[tt("What it may mean"), "text-left"]] : [])]).map(([h, a], i) => <th key={i} scope="col" className={cn("px-2 py-2 font-medium", a, i === (says ? 5 : 3) && "pr-4 sm:pr-5")}>{h}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">
            {s.map((x, i) => (
              <Fragment key={x.strike}>
                {i === here && i > 0 && <tr className="bg-foreground text-background"><th scope="row" colSpan={says ? 7 : 5} className="px-4 py-1.5 text-left font-medium sm:px-5">{whole(px)} <span className="font-normal">· {tt("price is here")}</span></th></tr>}
                <tr>
                  <th scope="row" className="py-1.5 pr-2 pl-4 text-left font-medium sm:pl-5">{whole(x.strike)}</th>
                  {cell(x.call, false)}{cell(x.put, true)}
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="max-w-[90ch] px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">
        {both && <>{tt("Where the call and the put moved the same way, no meaning is given: time passing or volatility does that, not buyers or sellers.")} </>}
        {tt("OI: contracts still open. Every contract has a buyer and a seller, so this is a clue at most. Not tested.")}
      </p>
    </details>
  )
}

export function ZoneChart({ rows, live }: { rows: LevelRow[]; live: Remote<IndexDelta> }) {
  const some = rows.filter((r) => r.candles?.length)
  const extra = dataOf(usePoll<LevelsChartData>("/api/levels/chart", 60_000))
  const [index, setIndex] = useState("")
  const [days, setDays] = useState<(typeof DAYS)[number]>(5)
  const [span, setSpan] = useState<(typeof SPAN)[number]>("5")
  const [show, setShow] = useState<Show>({ zones: true, pivots: true, volume: true, options: false })
  const r = some.find((x) => x.name === index) ?? some[0]
  const c = extra?.rows?.find((x) => x.name === r?.name)
  if (!r) return null
  const p = c?.profile[span]
  const d = dataOf(live)
  const o = d?.rows?.find((x) => x.name === r.name)
  const key = "mr-1.5 inline-block h-2.5 w-4 align-[-1px]"
  return (
    <section data-nav="" aria-label={tt("Demand and supply on the chart")} className="mc-card overflow-hidden">
      <header className="space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="space-y-1">
            <h2 className="font-heading text-lg font-semibold">{tt("Demand and supply on the chart")}</h2>
            <p className="max-w-[70ch] text-sm leading-relaxed">{tt("15-minute candles. Each zone starts where price paused before it left fast.")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Switch label={tt("Index")} all={some.map((x) => x.name)} now={r.name} set={setIndex} show={(x) => x} />
            <Switch label={tt("Days shown")} all={DAYS} now={days} set={setDays} show={(x) => tt("{0} days", { 0: x })} />
          </div>
        </div>
        <div role="group" aria-label={tt("Show on the chart")} className="flex flex-wrap gap-2">
          {LAYERS.map(([k, n]) => (
            <button key={k} type="button" aria-pressed={show[k]} onClick={() => setShow({ ...show, [k]: !show[k] })} className={cn("min-h-9 rounded-full border px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", show[k] ? "border-foreground/60 bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}>{n}</button>
          ))}
        </div>
      </header>
      <Suspense fallback={<div className="grid h-[496px] place-items-center text-sm text-muted-foreground">{tt("Loading…")}</div>}>
        <LevelsChart key={r.name} r={r} days={days} show={show} profile={p} />
      </Suspense>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-4 text-xs text-muted-foreground sm:px-5">
        {show.zones && <><span><span aria-hidden className={cn(key, "border border-loss/70 bg-loss/20")} />{tt("Supply zone")}</span><span><span aria-hidden className={cn(key, "border border-gain/70 bg-gain/20")} />{tt("Demand zone")}</span></>}
        {show.zones && r.blocks?.some((z) => z.broke) && <span>{tt("dashed: broken")}</span>}
        {show.volume && p && (
          <>
            {p.up ? (
              <>
                <span><span aria-hidden className={cn(key, "bg-gain/65")} />{tt("Volume while price rose")}</span>
                <span><span aria-hidden className={cn(key, "bg-loss/65")} />{tt("Volume while price fell")}</span>
                <span>{tt("stronger colour: 70% of the volume")}</span>
              </>
            ) : <span><span aria-hidden className={cn(key, "bg-foreground/35")} />{tt("Futures volume by price; the darker part holds 70% of it")}</span>}
            <Switch label={tt("Volume of")} all={SPAN} now={span} set={setSpan} show={(x) => (x === "1" ? tt("Last day") : tt("{0} days", { 0: x }))} />
            {p.days < c!.asked[span] && <span>{tt("{0} of {1} days: Groww has no candles for the rest", { 0: p.days, 1: c!.asked[span] })}</span>}
          </>
        )}
      </div>
      {p && show.volume && (
        <dl className="grid grid-cols-2 gap-x-4 border-t px-4 py-3 text-sm sm:px-5">
          <div><dt className="text-xs text-muted-foreground">{tt("POC: the price with the most volume")}</dt><dd className="font-semibold">{whole(p.poc)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{tt("Value area: 70% of the volume")}</dt><dd className="font-semibold">{whole(p.area[0])}–{whole(p.area[1])}</dd></div>
        </dl>
      )}
      {c && <InCommand c={c} px={r.now?.px ?? r.close} early={extra!.computed < `${c.day} 10:15`} />}
      <Meeting r={r} c={p} />
      <div className="border-t pt-4">
        <h3 className="px-4 pb-2 text-sm font-medium sm:px-5">{tt("Futures orders waiting now")}{o?.orders && <span className="font-normal text-muted-foreground"> · {d!.day === istDay() ? tt("today, {0}", { 0: o.orders.at }) : `${dm(d!.day)}, ${o.orders.at}`}</span>}</h3>
        {o?.orders ? <Orders r={o} /> : <p className="px-4 pb-4 text-sm text-muted-foreground sm:px-5">{tt("Starts on the next market day, from about 09:16.")}</p>}
      </div>
      {c?.strikes?.length && c.expiry ? <Strikes c={c} px={r.now?.px ?? r.close} /> : null}
      <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">{tt("In our tests price turned at a zone, or where lines meet, about as often as at a random place. The volume by price is not tested. Use this to see where you are, not as a reason to trade.")}</p>
    </section>
  )
}
