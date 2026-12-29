import { type ReactNode } from "react"

import { Notes } from "@/components/board"
import { Hero } from "@/components/layout"
import { OutlookCard } from "@/components/outlook"
import { dataOf, usePoll } from "@/lib/api"
import { pct } from "@/lib/format"
import { tt } from "@/lib/i18n"
import { dm, istDay, pts, tone } from "@/lib/index-signal"
import { cn } from "@/lib/utils"
import { breadth, crore, type Flow, type Group, GROUPS, isYield, type Quote, signed, vixLevel, type World } from "@/lib/world"

/*
 * Global market status (user, 30 Dec 2026: "add global market status, fii and dii status, india vix, nifty singapor";
 * server: aitrader/world.py, every 3 to 15 minutes). What happened, never what to do: nothing here is a signal.
 */
const TITLE: Record<Group, string> = { futures: tt("US futures"), asia: tt("Asia"), europe: tt("Europe"), us: tt("US"), other: tt("Crude, gold, dollar") }

/** "08:05", or "29 Dec 15:40" on another day. */
const when = (at: string) => (at.slice(0, 10) === istDay() ? at.slice(11, 16) : `${dm(at.slice(0, 10))} ${at.slice(11, 16)}`)

function Figure({ label, value, change, cls, children }: { label: string; value: string; change: string; cls?: string; children: ReactNode }) {
  return (
    <div className="min-w-0 p-4 sm:p-5">
      <h2 className="text-sm font-medium">{label}</h2>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5">
        <span className="font-heading text-2xl leading-tight font-semibold">{value}</span>
        <span className={cn("text-sm font-medium", cls)}>{change}</span>
      </p>
      <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{children}</div>
    </div>
  )
}

/** Each day's net buying as a bar from the middle line: right bought, left sold. */
function Flows({ days }: { days: Flow[] }) {
  const most = Math.max(...days.flatMap((d) => [Math.abs(d.fii.net), Math.abs(d.dii.net)]), 1)
  const bar = (v: number) => (
    <span className="flex items-center gap-3">
      <span aria-hidden className="relative h-2 min-w-10 flex-1 max-sm:hidden">
        <span className="absolute inset-y-[-3px] left-1/2 w-px bg-border" />
        <span className={cn("absolute inset-y-0 rounded-sm", v >= 0 ? "left-1/2 bg-gain" : "right-1/2 bg-loss")} style={{ width: `${(50 * Math.abs(v)) / most}%` }} />
      </span>
      <span className={cn("ml-auto w-24 shrink-0 text-right font-medium", tone(v))}>{crore(v)}</span>
    </span>
  )
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-xs text-muted-foreground">
          <th className="py-2 pr-2 pl-4 text-left font-medium sm:pl-5">{tt("Day")}</th>
          <th className="px-2 py-2 text-right font-medium">FII</th>
          <th className="py-2 pr-4 pl-2 text-right font-medium sm:pr-5">DII</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {days.map((d) => (
          <tr key={d.day}>
            <th scope="row" className="py-2.5 pr-2 pl-4 text-left font-normal whitespace-nowrap sm:pl-5">{dm(d.day)}</th>
            <td className="w-[42%] px-2 py-2.5" title={`${tt("bought {0}, sold {1}", { 0: crore(d.fii.buy).slice(1), 1: crore(d.fii.sell).slice(1) })}`}>{bar(d.fii.net)}</td>
            <td className="w-[42%] py-2.5 pr-4 pl-2 sm:pr-5" title={`${tt("bought {0}, sold {1}", { 0: crore(d.dii.buy).slice(1), 1: crore(d.dii.sell).slice(1) })}`}>{bar(d.dii.net)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Markets({ title, rows }: { title: string; rows: Quote[] }) {
  return (
    <section data-nav="" aria-label={title} className="mc-card mb-5 min-w-0 break-inside-avoid overflow-hidden">
      <h2 className="px-4 pt-4 pb-2 text-sm font-medium">{title}</h2>
      <ul className="divide-y border-t">
        {rows.map((q) => (
          <li key={q.sym} className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span className="min-w-0">
              <span className="block truncate text-sm">{q.name}</span>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", q.open ? "bg-gain" : "bg-muted-foreground/40")} />
                {q.open ? tt("Open") : tt("Closed")} · {when(q.at)}
              </span>
            </span>
            <span className="text-right">
              <span className="block text-sm font-medium">{pts(q.price)}{isYield(q) ? "%" : ""}</span>
              <span className={cn("block text-xs font-medium", tone(q.chg))}>{isYield(q) ? tt("{0} points", { 0: signed(q.pts, 2) }) : pct(q.chg)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function WorldPage() {
  const got = usePoll<World>("/api/world", 60_000)
  const v = dataOf(got)
  const d = v?.india ? v : undefined
  const { gift, vix, flows } = d?.india ?? {}
  const b = breadth(d?.world ?? [])
  const last = flows?.[0]
  const level = vix && { low: tt("Low: small moves expected"), normal: tt("Normal"), high: tt("High: big moves expected") }[vixLevel(vix.price)]
  return (
    <>
      <Hero bold={tt("Global markets,")} light={tt("before you trade here.")}>
        {tt("GIFT Nifty, India VIX, what FIIs and DIIs did, and the world's markets.")}
      </Hero>
      {!d ? (
        <p role="status" className="mc-card px-4 py-6 text-sm text-muted-foreground">{got.state === "loading" ? tt("Loading…") : tt("The global market status isn't saved yet. Trying again every minute.")}</p>
      ) : (
        <div className="space-y-5 tabular-nums">
          <section data-nav="" aria-label={tt("India")} className="mc-card grid divide-y overflow-hidden sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            {gift && (
              <Figure label={tt("GIFT Nifty")} value={pts(gift.price)} change={pct(gift.chg)} cls={tone(gift.chg)}>
                {tt("{0} future · {1}", { 0: dm(gift.expiry), 1: when(gift.at) })}
              </Figure>
            )}
            {vix && (
              <Figure label={tt("India VIX")} value={pts(vix.price)} change={pct(vix.chg)}>
                {level} · {tt("year {0} to {1}", { 0: vix.year[0].toFixed(1), 1: vix.year[1].toFixed(1) })} · {when(vix.at)}
              </Figure>
            )}
            {last && (["fii", "dii"] as const).map((k) => (
              <Figure key={k} label={k === "fii" ? tt("FII (foreign)") : tt("DII (Indian funds)")} value={crore(last[k].net)} change={last[k].net > 0 ? tt("bought") : last[k].net < 0 ? tt("sold") : ""} cls={tone(last[k].net)}>
                {tt("net on {0}, shares only", { 0: dm(last.day) })}
              </Figure>
            ))}
          </section>
          <OutlookCard />
          {b.of > 0 && (
            <p className="text-sm">
              {tt("World share markets on their last day:")} <span className="font-medium text-gain">{tt("{0} up", { 0: b.up })}</span>, <span className="font-medium text-loss">{tt("{0} down", { 0: b.down })}</span>. {b.open ? tt("{0} open now.", { 0: b.open }) : tt("All closed now.")} <span className="text-muted-foreground">{tt("Updated {0}", { 0: when(d.at) })}</span>
            </p>
          )}
          <div className="gap-5 sm:columns-2 lg:columns-3">
            {GROUPS.map((g) => {
              const rows = d.world.filter((q) => q.group === g)
              return rows.length ? <Markets key={g} title={TITLE[g]} rows={rows} /> : null
            })}
          </div>
          {flows && flows.length > 1 && (
            <section data-nav="" aria-label={tt("FII and DII, day by day")} className="mc-card overflow-hidden">
              <h2 className="px-4 pt-4 pb-1 text-sm font-medium sm:px-5">{tt("FII and DII, day by day")}</h2>
              <Flows days={flows} />
            </section>
          )}
          <section data-nav="" className="mc-card overflow-hidden">
            <Notes>
              <div className="max-w-[80ch] space-y-3 px-4 pb-4 text-xs leading-relaxed text-muted-foreground">
                <p>{tt("GIFT Nifty is the NIFTY future traded at GIFT City almost around the clock; it was called SGX Nifty when it traded in Singapore. Its change is from its own last close. It usually stands a little above the NIFTY itself, so compare the change, not the level.")}</p>
                <p>{tt("India VIX is how much NIFTY is expected to move, read from option prices. When it rises, options cost more. It says how much, not which way.")}</p>
                <p>{tt("FII are foreign institutions, DII are Indian ones such as mutual funds and insurers. The figures are what they bought less what they sold in shares, not in futures and options. NSE publishes them once a day, in the evening, and they are provisional. Earlier days collect here from 29 Dec 2026.")}</p>
                <p>{tt("World prices come from Yahoo and can be about 15 minutes late. US futures count from their last price before the evening session, so in our morning they show what happened overnight.")}</p>
                <p>{tt("Claude's view is made at about 19:45 for the next trading day, and again at about 08:50 with the night's news. Claude chooses the direction and the two levels; the levels themselves are counted from recent highs and lows, the pivot and the strikes with the most open options. The strike is the listed one nearest the level.")}</p>
                <p>{tt("Information only. We have not tested whether any of this predicts NIFTY.")}</p>
              </div>
            </Notes>
          </section>
        </div>
      )}
    </>
  )
}
