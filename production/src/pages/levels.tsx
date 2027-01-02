import { Check, X } from "lucide-react"
import { type ReactNode } from "react"
import { Link } from "react-router"

import { Notes } from "@/components/board"
import { Hero } from "@/components/layout"
import { VolumeDelta } from "@/components/volume-delta"
import { ZoneChart } from "@/components/zone-chart"
import { dataOf, usePoll } from "@/lib/api"
import { byLine, ladder, type LevelRow, type Levels, tally } from "@/lib/day-levels"
import { pct } from "@/lib/format"
import { tt } from "@/lib/i18n"
import type { IndexDelta } from "@/lib/index-delta"
import { dm, istDay, tone } from "@/lib/index-signal"
import { cn } from "@/lib/utils"
import { crore, type World } from "@/lib/world"

/*
 * The day's levels (user, 31 Dec 2026: "in new page ... can we conclude what we need every day to predict levels or lines? can we make an
 * analyzer ... which everyday help us"; server: aitrader/day_levels.py). A map with its own score beside it, not a signal.
 */
const STATE = { held: [tt("held"), "text-gain"], broke: [tt("broke"), "text-loss"], testing: [tt("being tested"), "text-foreground"] } as const
/** points past a limit: never shown as 0 */
const beyond = (x: number) => Math.max(1, Math.round(x)).toLocaleString("en-IN")
const whole = (x: number) => Math.round(x).toLocaleString("en-IN")

function Ladder({ r }: { r: LevelRow }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-y text-xs text-muted-foreground">
          <th scope="col" className="py-2 pr-2 pl-4 text-left font-medium sm:pl-5">{tt("Price")}</th>
          <th scope="col" className="px-2 py-2 text-left font-medium">{tt("What it is")}</th>
          <th scope="col" className="py-2 pr-4 pl-2 text-right font-medium sm:pr-5">{tt("Reached on")}</th>
        </tr>
      </thead>
      <tbody>
        {ladder(r).map((x) => {
          if (x.kind === "here")
            return (
              <tr key="here" className="bg-foreground text-background">
                <th scope="row" className="py-2 pr-2 pl-4 text-left font-semibold whitespace-nowrap sm:pl-5">{whole(x.price)}</th>
                <td colSpan={2} className="py-2 pr-4 pl-2 font-medium sm:pr-5">{r.now ? tt("Now, at {0}", { 0: r.now.at }) : tt("Close on {0}", { 0: dm(r.last_day) })}</td>
              </tr>
            )
          if (x.kind === "limit")
            return (
              <tr key={`${x.side}${x.often}`} className="border-t border-dashed border-foreground/30 bg-muted/60">
                <th scope="row" className="py-2 pr-2 pl-4 text-left font-medium whitespace-nowrap sm:pl-5">{whole(x.price)}</th>
                <td colSpan={2} className="py-2 pr-4 pl-2 text-xs sm:pr-5">
                  {x.side === "up" ? (x.often === 8 ? tt("8 days of 10 stay below this") : tt("Half the days stay below this")) : x.often === 8 ? tt("8 days of 10 stay above this") : tt("Half the days stay above this")}
                </td>
              </tr>
            )
          const s = x.z.state && STATE[x.z.state]
          return (
            <tr key={x.price} className="border-t">
              <th scope="row" className="py-2 pr-2 pl-4 text-left font-medium whitespace-nowrap sm:pl-5">{whole(x.price)}</th>
              <td className="px-2 py-2 leading-snug">
                {x.z.why.map((w) => tt(w)).join(", ")}
                {s && <span className={cn("block text-xs font-medium", s[1])}>{s[0]} · {x.z.at}</span>}
              </td>
              <td className="py-2 pr-4 pl-2 text-right whitespace-nowrap text-muted-foreground sm:pr-5">{tt("{0} of 100 days", { 0: x.z.reach })}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** Where price paused and then left fast, around the index's price. Beside the lines and out of their score, like Fibonacci. */
function Blocks({ r }: { r: LevelRow }) {
  if (!r.blocks) return null
  const px = r.now?.px ?? r.close
  const rows = [...r.blocks.map((b) => ({ at: (b.low + b.high) / 2, b })), { at: px, b: null }].sort((a, b) => b.at - a.at)
  const none = (["supply", "demand"] as const).filter((k) => !r.blocks!.some((b) => b.kind === k && !b.broke))
  return (
    <section aria-label={tt("Demand and supply zones")} className="border-t">
      <div className="space-y-1 px-4 pt-4 pb-3 sm:px-5">
        <h3 className="text-sm font-semibold">{tt("Demand and supply zones")}</h3>
        <p className="text-sm leading-relaxed">{tt("Where price paused and then left fast. Buyers may be waiting in a demand zone, sellers in a supply zone.")}</p>
      </div>
      <table className="w-full text-sm">
        <thead className="sr-only"><tr><th scope="col">{tt("Price")}</th><th scope="col">{tt("What it is")}</th><th scope="col">{tt("Distance")}</th></tr></thead>
        <tbody>
          {rows.map(({ b }) => {
            if (!b)
              return (
                <tr key="here" className="bg-foreground text-background">
                  <th scope="row" className="py-2 pr-2 pl-4 text-left font-semibold whitespace-nowrap sm:pl-5">{whole(px)}</th>
                  <td colSpan={2} className="py-2 pr-4 pl-2 font-medium sm:pr-5">{r.now ? tt("Now, at {0}", { 0: r.now.at }) : tt("Close on {0}", { 0: dm(r.last_day) })}</td>
                </tr>
              )
            return (
              <tr key={`${b.kind}${b.low}${b.high}`} className="border-t align-top">
                <th scope="row" className="py-2 pr-2 pl-4 text-left font-medium whitespace-nowrap sm:pl-5">{whole(b.low)}–{whole(b.high)}</th>
                <td className="px-2 py-2 leading-snug">
                  {b.kind === "supply" ? tt("Supply") : tt("Demand")} <span className="text-muted-foreground">· {tt("formed {0}", { 0: dm(b.formed) })}</span>
                  <span className={cn("block text-xs", b.broke ? "font-medium text-loss" : b.back ? "text-muted-foreground" : "font-medium")}>
                    {b.broke ? tt("Broke at {0}", { 0: b.broke }) : b.back ? tt("Tested: price came back {0}×, last on {1}", { 0: b.back, 1: dm(b.last!) }) : tt("Fresh: price hasn't come back yet")}
                  </span>
                </td>
                <td className="py-2 pr-4 pl-2 text-right text-muted-foreground sm:pr-5">
                  {px < b.low ? tt("{0} points above", { 0: beyond(b.low - px) }) : px > b.high ? tt("{0} points below", { 0: beyond(px - b.high) }) : tt("price is in it")}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {none.map((k) => <p key={k} className="border-t px-4 py-2 text-sm text-muted-foreground sm:px-5">{k === "supply" ? tt("No unbroken supply zone in the candles we have.") : tt("No unbroken demand zone in the candles we have.")}</p>)}
      <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">{tt("Tested on 2021–26, on price's first return to 1,919 zones: it moved away as far as the stop 46 times in 100, against 45 at a random place. That does not cover costs, so a zone is a place to watch, not a reason to trade.")}</p>
    </section>
  )
}

const FIB = [23.6, 38.2, 50, 61.8, 78.6]
/** The last day's move retraced, beside the lines and out of their score: tested, and no better than any price. */
function Fibonacci({ r }: { r: LevelRow }) {
  if (!r.fib) return null
  const { way, high, low, levels } = r.fib
  const v = { 0: dm(r.last_day), 1: whole(way === "fell" ? high : low), 2: whole(way === "fell" ? low : high) }
  return (
    <section aria-label={tt("Fibonacci levels")} className="border-t">
      <div className="space-y-1 px-4 pt-4 pb-3 sm:px-5">
        <h3 className="text-sm font-semibold">{tt("Fibonacci levels")}</h3>
        <p className="text-sm leading-relaxed">{way === "fell" ? tt("On {0} it fell from {1} to {2}. These are the bounce levels, counted up from the low.", v) : tt("On {0} it rose from {1} to {2}. These are the pullback levels, counted down from the high.", v)}</p>
      </div>
      <table className="w-full text-sm">
        <thead className="sr-only"><tr><th scope="col">{tt("Price")}</th><th scope="col">{tt("What it is")}</th><th scope="col">{tt("Reached on")}</th></tr></thead>
        <tbody>
          {[...levels].sort((a, b) => b.price - a.price).map((x) => {
            const s = x.state && STATE[x.state]
            return (
              <tr key={x.pct} className="border-t">
                <th scope="row" className="py-2 pr-2 pl-4 text-left font-medium whitespace-nowrap sm:pl-5">{whole(x.price)}</th>
                <td className="px-2 py-2">{x.pct}%{s && <span className={cn("ml-2 text-xs font-medium", s[1])}>{s[0]} · {x.at}</span>}</td>
                <td className="py-2 pr-4 pl-2 text-right whitespace-nowrap text-muted-foreground sm:pr-5">{tt("{0} of 100 days", { 0: x.reach })}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">{tt("Tested on 2021–26: price turned back at these 49 times in 100, the same as at a random price nearby. They are not in the score.")}</p>
    </section>
  )
}

/** The same for the last days, and what became of each. */
function FibDays({ all }: { all: { name: string; days: LevelRow["past"] }[] }) {
  const some = all.map((x) => ({ ...x, days: x.days.filter((p) => p.fib) })).filter((x) => x.days.length)
  if (!some.length) return null
  return (
    <div className="border-t">
      <h3 className="px-4 pt-4 text-sm font-medium sm:px-5">{tt("Fibonacci levels on these days")}</h3>
      {some.map((x) => (
        <div key={x.name} role="region" tabIndex={0} aria-label={`${x.name}, ${tt("Fibonacci levels")}`} className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <table className="w-full text-sm">
            <caption className="px-4 pt-3 pb-1 text-left font-medium sm:px-5">{x.name}</caption>
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th scope="col" className="sticky left-0 bg-card py-2 pr-2 pl-4 text-left font-medium sm:pl-5">{tt("Day")}</th>
                <th scope="col" className="px-2 py-2 text-left font-medium whitespace-nowrap">{tt("The day before")}</th>
                {FIB.map((f) => <th key={f} scope="col" className="px-2 py-2 text-right font-medium last:pr-4 sm:last:pr-5">{f}%</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {x.days.map((p) => (
                <tr key={p.day} className="align-top">
                  <th scope="row" className="sticky left-0 bg-card py-2 pr-2 pl-4 text-left font-medium whitespace-nowrap sm:pl-5">{dm(p.day)}</th>
                  <td className="px-2 py-2 text-muted-foreground">{p.fib!.way === "fell" ? tt("fell") : tt("rose")}</td>
                  {p.fib!.levels.map(([v, s], i) => (
                    <td key={i} className="px-2 py-2 text-right whitespace-nowrap last:pr-4 sm:last:pr-5">
                      {whole(v)}
                      <span className={cn("block text-xs", s === "held" || s === "broke" ? STATE[s][1] : "text-muted-foreground")}>{s === "held" || s === "broke" ? STATE[s][0] : s ? tt("undecided") : tt("not reached")}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}

const Mark = ({ ok, label }: { ok: boolean; label: string }) => <span role="img" aria-label={label} className={cn("inline-flex", ok ? "text-gain" : "text-loss")}>{ok ? <Check className="size-4" /> : <X className="size-4" />}</span>

function Score({ r }: { r: LevelRow }) {
  const t = tally(r.past)
  if (!t.n) return null
  return (
    <details className="group border-t">
      <summary className="cursor-pointer px-4 py-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-5">
        <span className="font-medium">{tt("The last {0} days:", { 0: t.n })}</span> {tt("stayed below the upper limit on {0}, above the lower on {1}. Levels met: {2} held, {3} broke.", { 0: t.up, 1: t.down, 2: t.held, 3: t.broke })}
      </summary>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-y text-xs text-muted-foreground">
            <th scope="col" className="py-2 pr-2 pl-4 text-left font-medium sm:pl-5">{tt("Day")}</th>
            <th scope="col" className="px-2 py-2 text-center font-medium">{tt("Upper")}</th>
            <th scope="col" className="px-2 py-2 text-center font-medium">{tt("Lower")}</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">{tt("Held / broke")}</th>
            <th scope="col" className="py-2 pr-4 pl-2 text-right font-medium sm:pr-5">{tt("Range used")}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {r.past.map((p) => (
            <tr key={p.day}>
              <th scope="row" className="py-2 pr-2 pl-4 text-left font-normal whitespace-nowrap sm:pl-5">{dm(p.day)}</th>
              <td className="px-2 py-2 text-center"><Mark ok={p.up} label={p.up ? tt("stayed inside") : tt("went beyond")} /></td>
              <td className="px-2 py-2 text-center"><Mark ok={p.down} label={p.down ? tt("stayed inside") : tt("went beyond")} /></td>
              <td className="px-2 py-2 text-right">{p.held} / {p.broke}</td>
              <td className="py-2 pr-4 pl-2 text-right sm:pr-5">{p.used}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

/** The last 7 days: each day's levels as they stood before the open, beside what the index then did. */
const LAST = 7
function LastDays({ rows }: { rows: LevelRow[] }) {
  const all = rows.map((r) => ({ name: r.name, days: r.past.slice(0, LAST).filter((p) => p.map) })).filter((x) => x.days.length)
  if (!all.length) return null
  const met = byLine(all.flatMap((x) => x.days))
  const th = "px-2 py-2 text-right font-medium whitespace-nowrap"
  const td = "px-2 py-2 text-right whitespace-nowrap"
  return (
    <section data-nav="" aria-label={tt("The last {0} days, level by level", { 0: LAST })} className="mc-card overflow-hidden">
      <header className="space-y-1 p-4 sm:p-5">
        <h2 className="font-heading text-lg font-semibold">{tt("The last {0} days, level by level", { 0: LAST })}</h2>
        <p className="max-w-[80ch] text-sm leading-relaxed">{tt("The levels as they stood before each open, beside what the index then did. 8 days of 10 should stay inside each limit.")}</p>
      </header>
      {all.map((x) => (
        <div key={x.name} role="region" tabIndex={0} aria-label={x.name} className="overflow-x-auto border-t outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <table className="w-full text-sm">
            <caption className="px-4 pt-3 pb-1 text-left font-medium sm:px-5">{x.name}</caption>
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th scope="col" className="sticky left-0 bg-card py-2 pr-2 pl-4 text-left font-medium sm:pl-5">{tt("Day")}</th>
                {[tt("Last day's low"), tt("Last day's high"), tt("Lower limit"), "S1", tt("Pivot"), "R1", tt("Upper limit"), tt("Day's low"), tt("Day's high"), tt("Close")].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}
                <th scope="col" className={cn(th, "pr-4 sm:pr-5")}>{tt("Result")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {x.days.map((p) => (
                <tr key={p.day}>
                  <th scope="row" className="sticky left-0 bg-card py-2 pr-2 pl-4 text-left font-medium whitespace-nowrap sm:pl-5">{dm(p.day)}</th>
                  {[0, 1].map((i) => <td key={i} className={cn(td, "text-muted-foreground")}>{p.prev ? whole(p.prev[i]) : "–"}</td>)}
                  {p.map!.map((v, i) => <td key={i} className={cn(td, "text-muted-foreground")}>{whole(v)}</td>)}
                  <td className={cn(td, !p.down && "font-medium text-loss")}>{whole(p.low!)}</td>
                  <td className={cn(td, !p.up && "font-medium text-loss")}>{whole(p.high!)}</td>
                  <td className={td}>{whole(p.close!)} <span className={tone(p.chg!)}>{pct(p.chg!)}</span></td>
                  <td className={cn(td, "pr-4 sm:pr-5")}>
                    {p.up && p.down ? <span className="text-gain">{tt("inside")}</span> : <span className="text-loss">{[!p.down && tt("{0} below", { 0: beyond(p.map![0] - p.low!) }), !p.up && tt("{0} above", { 0: beyond(p.high! - p.map![4]) })].filter(Boolean).join(", ")}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <FibDays all={all} />
      {met.length > 0 && (
        <div className="space-y-2 border-t p-4 sm:p-5">
          <h3 className="text-sm font-medium">{tt("Which lines held on these days, both indexes together")}</h3>
          <ul className="grid gap-x-8 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {met.map(([w, h, b]) => (
              <li key={w} className="flex justify-between gap-3 border-b py-1.5"><span>{tt(w)}</span><span className="whitespace-nowrap text-muted-foreground">{tt("{0} held, {1} broke", { 0: h, 1: b })}</span></li>
            ))}
          </ul>
          <p className="text-xs leading-relaxed text-muted-foreground">{tt("A few days are too few to trust one line over another: over five years price turned back at a line 47 times in 100, the same as at a random price.")}</p>
        </div>
      )}
    </section>
  )
}

function Card({ r }: { r: LevelRow }) {
  return (
    <section data-nav="" aria-label={r.name} className="mc-card min-w-0 overflow-hidden">
      <header className="space-y-1 p-4 sm:p-5">
        <h2 className="font-heading text-lg font-semibold">{r.name} <span className="font-normal text-muted-foreground">· {tt("levels for {0}", { 0: r.day === istDay() ? tt("today") : dm(r.day) })}</span></h2>
        <p className="text-sm leading-relaxed">
          {tt("An average day moves {0} points from low to high.", { 0: whole(r.adr) })}{" "}
          {r.now
            ? r.now.used >= 100 ? tt("Today has already moved {0}% of that: a further long move is less usual.", { 0: r.now.used }) : tt("Today has moved {0}% of that so far.", { 0: r.now.used })
            : tt("8 days of 10 stay below {0}, and 8 of 10 above {1}.", { 0: whole(r.range.up[1]), 1: whole(r.range.down[1]) })}
        </p>
      </header>
      <Ladder r={r} />
      <Blocks r={r} />
      <Fibonacci r={r} />
      <Score r={r} />
    </section>
  )
}

/** What to look at every day, in order, with today's figures and what our tests say of each. */
function Checklist({ rows }: { rows: LevelRow[] }) {
  const w = dataOf(usePoll<World>("/api/world", 60_000))
  const { gift, vix, flows } = w?.india ?? {}
  const f = flows?.[0]
  const items: { name: string; now: ReactNode; use: string; proof: string }[] = [
    { name: tt("The day's usual range"), now: rows.map((r) => <span key={r.name} className="block">{r.name}: {whole(r.range.down[1])} {tt("to")} {whole(r.range.up[1])}</span>),
      use: tt("Put targets inside it. A target beyond it needs a rare day."), proof: tt("Tested: held on about 8 days of 10 on each side, in 2021–23 and again in 2024–26.") },
    { name: tt("The lines: pivot, yesterday's high and low, averages"), now: tt("in the tables above"),
      use: tt("Use them to place a stop or a target, and wait to see what price does there."), proof: tt("Tested: price turned back at a line 47 times in 100, the same as at a random price.") },
    { name: tt("Strikes with the most open options"), now: rows.filter((r) => r.oi).map((r) => <span key={r.name} className="block">{r.name}: {tt("calls {0}, puts {1}", { 0: r.oi!.calls.map(whole).join(", ") || "—", 1: r.oi!.puts.map(whole).join(", ") || "—" })}</span>),
      use: tt("Many traders watch these strikes, most of all near expiry."), proof: tt("Not tested: we have no past option data.") },
    { name: tt("What happened overnight"), now: <>{gift && <span className="block">{tt("GIFT Nifty")} <span className={tone(gift.chg)}>{pct(gift.chg)}</span></span>}{vix && <span className="block">{tt("India VIX")} {vix.price.toFixed(1)}</span>}{f && <span className="block">FII <span className={tone(f.fii.net)}>{crore(f.fii.net)}</span></span>}</>,
      use: tt("GIFT Nifty hints at the open, VIX at the size of the day."), proof: tt("Not tested here.") },
    { name: tt("News and events"), now: <><Link className="block underline underline-offset-4 hover:no-underline" to="/news">{tt("News")}</Link><Link className="block underline underline-offset-4 hover:no-underline" to="/world">{tt("Claude's view")}</Link></>,
      use: tt("On a big event day (RBI, Budget, Fed) expect a wider range."), proof: tt("Claude's view is scored every day on the Global page.") },
    { name: tt("After the open"), now: rows.map((r) => <span key={r.name} className="block">{r.name}: {r.now ? tt("{0}% of the range used", { 0: r.now.used }) : tt("from 09:20")}</span>),
      use: tt("The map is drawn again from the opening price. See how much of the range is already used."), proof: tt("Tested: following the break of the first 15 minutes made nothing on average, before costs.") },
  ]
  return (
    <section data-nav="" aria-label={tt("Check these every day")} className="mc-card overflow-hidden">
      <h2 className="p-4 font-heading text-lg font-semibold sm:px-5">{tt("Check these every day, in this order")}</h2>
      <ol className="divide-y border-t">
        {items.map((x, i) => (
          <li key={x.name} className="grid gap-x-6 gap-y-1.5 px-4 py-4 text-sm sm:px-5 md:grid-cols-[1.1fr_1fr_1.5fr]">
            <h3 className="font-medium">{i + 1}. {x.name}</h3>
            <div>{x.now}</div>
            <div className="leading-relaxed"><p>{x.use}</p><p className="text-xs text-muted-foreground">{x.proof}</p></div>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function LevelsPage() {
  const got = usePoll<Levels>("/api/levels", 60_000)
  const live = usePoll<IndexDelta>("/api/index/delta", 15_000)
  const d = dataOf(got)
  return (
    <>
      <Hero bold={tt("Levels for the day,")} light={tt("and how they did.")}>
        {tt("How far NIFTY 50 and BANK NIFTY usually go, the lines traders watch, and a score every day. It does not say up or down.")}
      </Hero>
      {!d?.rows?.length ? (
        <p role="status" className="mc-card px-4 py-6 text-sm text-muted-foreground">{got.state === "loading" ? tt("Loading…") : tt("The levels aren't saved yet. Trying again every minute.")}</p>
      ) : (
        <div className="space-y-5 tabular-nums">
          <div className="grid items-start gap-5 lg:grid-cols-2">{d.rows.map((r) => <Card key={r.name} r={r} />)}</div>
          <ZoneChart rows={d.rows} live={live} />
          <VolumeDelta got={live} />
          <LastDays rows={d.rows} />
          <Checklist rows={d.rows} />
          <section data-nav="" className="mc-card overflow-hidden">
            <Notes>
              <div className="max-w-[80ch] space-y-3 px-4 pb-4 text-xs leading-relaxed text-muted-foreground">
                <p>{tt("Before the open, distances count from the last close; after it, from the opening price. The range comes from the average high less low of the last 14 days and from how far NIFTY and BANK NIFTY went on 1,462 days from 2021 to 2026.")}</p>
                <p>{tt("Pivot = (high + low + close) / 3 of the day before. R1 and S1 are the first levels above and below it, R2 and S2 the next. CPR is the band around the pivot. Lines very close together are shown as one.")}</p>
                <p>{tt("Demand and supply zones come from 15-minute candles: one to three small candles, then a close at least two average candles away. Only the nearest are shown. They are a guess from the chart's shape, not real orders. A zone breaks when a 5-minute candle closes beyond it.")}</p>
                <p>{tt("Volume by price comes from the current month's futures, because an index itself does not trade: each 1-minute candle's volume is spread over its range and moved to the index's price. It is an estimate. Lines meet when they lie within a tenth of an average day of each other. The chart is made with TradingView's Lightweight Charts, on Groww's prices.")}</p>
                <p>{tt("Held: after touching the level, price went back a fifth of an average day before going a fifth beyond it. Broke: the other way round.")}</p>
                <p>{tt("Saved {0}. Information only, not investment advice.", { 0: d.computed.slice(0, 10) === istDay() ? d.computed.slice(11) : `${dm(d.computed.slice(0, 10))} ${d.computed.slice(11)}` })}</p>
              </div>
            </Notes>
          </section>
        </div>
      )}
    </>
  )
}
