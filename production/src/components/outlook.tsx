import { Link } from "react-router"

import { dataOf, usePoll } from "@/lib/api"
import { pct } from "@/lib/format"
import { tt } from "@/lib/i18n"
import { dm, istDay, pts, tone } from "@/lib/index-signal"
import { cn } from "@/lib/utils"
import { type Break, type Lean, type Outlook, planFor } from "@/lib/world"

/*
 * Claude's view of the next session, on the Global page (server: aitrader/outlook.py, twice a day). A view with its score
 * beside it, not a signal; the strikes are conditions at a level.
 */
const LEAN: Record<Lean, [string, string]> = { up: [tt("Up"), "text-gain"], down: [tt("Down"), "text-loss"], sideways: [tt("Sideways"), ""] }
const SURE = { low: tt("low confidence"), medium: tt("medium confidence"), high: tt("high confidence") }
const NAME = { NIFTY: "NIFTY 50", BANKNIFTY: "BANK NIFTY" } as const
const when = (at: string) => (at.slice(0, 10) === istDay() ? at.slice(11, 16) : `${dm(at.slice(0, 10))} ${at.slice(11, 16)}`)

function Row({ under, b, expiry }: { under: string; b: Break; expiry: string }) {
  const up = b.kind === "CE"
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{up ? tt("Resistance") : tt("Support")}</p>
        <p className="font-medium">{pts(b.level)}</p>
      </div>
      <div className="min-w-0 text-right">
        <p className="text-sm">
          {up ? tt("Above it:") : tt("Below it:")} <Link to={`/option-plan?${new URLSearchParams(planFor(under, b, expiry))}`} className={cn("font-medium underline-offset-4 hover:underline", up ? "text-gain" : "text-loss")}>{b.strike.toLocaleString("en-IN")} {b.kind}</Link>
        </p>
        <p className="text-xs text-muted-foreground">{b.target != null ? tt("next level {0}", { 0: pts(b.target) }) : tt("no known level beyond")}</p>
      </div>
    </li>
  )
}

export function OutlookCard() {
  const d = dataOf(usePoll<Outlook>("/api/outlook", 60_000))
  const v = d?.view
  if (!d || !v?.idx) return null
  const over = !!v.score
  const { n, right, sideways } = d.tally
  return (
    <section data-nav="" aria-label={tt("Claude's view")} className="mc-card overflow-hidden">
      <div className="grid lg:grid-cols-[1.15fr_1fr] lg:divide-x">
        <div className="space-y-3 p-4 sm:p-5">
          <header>
            <h2 className="font-heading text-lg font-semibold">{tt("Claude's view for {0}", { 0: dm(v.day) })}</h2>
            <p className="text-xs text-muted-foreground">{over ? tt("This day is over. The next view comes at about 19:45.") : tt("Made {0} from {1} headlines and the figures on this page", { 0: when(v.at), 1: v.headlines })}</p>
          </header>
          <p className="max-w-[65ch] text-sm leading-relaxed">{v.summary}</p>
          <ul className="max-w-[70ch] space-y-2 text-sm leading-relaxed">
            {v.reasons.map((r) => (
              <li key={r.text} className="flex gap-2.5">
                <span aria-label={r.side === "up" ? tt("for up") : r.side === "down" ? tt("for down") : tt("both ways")} role="img" className={cn("w-3 shrink-0 font-medium", r.side === "up" ? "text-gain" : r.side === "down" ? "text-loss" : "text-muted-foreground")}>{r.side === "up" ? "↑" : r.side === "down" ? "↓" : "↕"}</span>
                <span>{r.text}{r.refs.map((x, i) => <a key={x.url} href={x.url} target="_blank" rel="noreferrer" title={x.title} aria-label={tt("Source: {0}", { 0: x.title })} className="ml-1.5 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">{i + 1}</a>)}</span>
              </li>
            ))}
          </ul>
          <p className="max-w-[70ch] text-sm leading-relaxed"><span className="font-medium">{tt("Wrong if:")}</span> {v.risk}</p>
        </div>
        <div className="divide-y max-lg:border-t">
          {(["NIFTY", "BANKNIFTY"] as const).map((k) => {
            const x = v.idx[k]
            return x && (
              <div key={k} className="px-4 pt-4 pb-1 sm:px-5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <h3 className="text-sm font-medium">{NAME[k]}</h3>
                  <p className="text-sm"><span className={cn("font-semibold", LEAN[x.lean][1])}>{LEAN[x.lean][0]}</span> <span className="text-muted-foreground">· {SURE[x.confidence]}</span></p>
                </div>
                <p className="text-xs text-muted-foreground">{tt("last close {0}, options of {1}", { 0: pts(x.close), 1: dm(x.expiry) })}</p>
                <ul className="divide-y"><Row under={k} b={x.up} expiry={x.expiry} /><Row under={k} b={x.down} expiry={x.expiry} /></ul>
              </div>
            )
          })}
        </div>
      </div>
      <div className="space-y-2 border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">
        <p>
          {n ? tt("Right {0} of {1} so far. Saying sideways every time would have been right {2} times.", { 0: right, 1: n, 2: sideways }) : tt("No score yet: each view is checked after the close, right or wrong.")}{" "}
          {tt("It can be wrong, and the strikes are not tested. Wait for the level to break, and set your SL in the Planner.")}
        </p>
        {d.past.length > 0 && (
          <ul className="flex flex-wrap gap-x-5 gap-y-1">
            {d.past.slice(0, 5).map((p) => (
              <li key={p.day}>{dm(p.day)}: {Object.entries(p.idx).map(([k, s], i) => <span key={k}>{i > 0 && ", "}{k} {LEAN[s.lean][0]} <span className={cn("font-medium", s.right ? "text-gain" : "text-loss")}>{s.right ? tt("right") : tt("wrong")}</span> <span className={tone(s.chg)}>({pct(s.chg)})</span></span>)}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
