import { ChevronDown } from "lucide-react"
import { Fragment, type ReactNode, useState } from "react"

import { CELL, Notes, OpenButton, rowCls, SUB, TH, useWide } from "@/components/board"
import { Segmented, StockLink } from "@/components/mc"
import { rupees } from "@/components/picks/trade-log"
import { dataOf, usePoll } from "@/lib/api"
import { pct, price } from "@/lib/format"
import { tt } from "@/lib/i18n"
import { outStep, raisedStop, stepAt, stepsShown, stepsTo } from "@/lib/orb-second"
import type { Pulse } from "@/lib/scanner"
import { cn } from "@/lib/utils"

/*
 * The ORB page's paper portfolio (user, 23 Dec 2026: "keep the old page in obr just new portfolio table in page with
 * switch 9.30 picks and 9.45 with those 5 picks and what they made or making throughout the day"): Claude's picks on
 * the chosen range (server: aitrader/orb_claude.py), an open trade's money moving with the 20-second prices, the day's
 * total, and the days before. Its switch and day are its own: the page's filters don't touch it.
 */
type Range = "09:30" | "09:45"
type Side = "LONG" | "SHORT"
const RANGES: { key: Range; of: string; at: string }[] = [
  { key: "09:30", of: "09:15–09:30", at: "09:34" },
  { key: "09:45", of: "09:30–09:45", at: "09:48" },
]
interface Cand {
  sym: string
  state: "wait" | "active"
  side: Side
  entry: number
  stop: number
  target: number
  or_high: number
  or_low: number
  atr_rs: number
  rvol: number
}
interface Trade {
  state: "wait" | "open" | "done" | "none"
  side?: Side
  in_at?: string
  entry?: number
  stop?: number
  target?: number
  exit?: number
  qty?: number
  charges?: number
  net?: number
  /** the percent rule (server: aitrader/orb_steps.py): the breakout price, the first stop, the highest T reached */
  level?: number
  stop0?: number
  top?: number
  /** worked out from the live price, not a finished candle */
  live?: boolean
  breaking?: boolean
  why?: string
}
interface Decision {
  status: "ok" | "empty" | "failed"
  /** "steps": the percent rule; days before 24 Dec 2026 have none (0.5 ATR stop, 2R target) */
  rule?: "steps"
  why?: string
  at: string
  asof?: string
  market: string
  cands: Cand[]
  picks: { sym: string; reason: string; risk: string }[]
  skipped: { sym: string; reason: string }[]
  trades?: Record<string, Trade>
}
interface BookDay {
  day: string
  status: Decision["status"]
  picks: number
  trades: number
  won: number
  open: number
  net: number
  balance: number
}
interface Stats {
  n: number
  avg_pct?: number | null
}
interface Answer {
  ok: boolean
  day: string | null
  ranges: Partial<Record<Range, Decision>>
  books?: Record<Range, { start: number; balance: number; days: BookDay[] }>
  record?: Record<Range, { days: number; claude: Stats; loudest: Stats; skipped: Stats }>
}

const tone = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground")
const money = (v: number) => `${v > 0 ? "+" : ""}${rupees(v)}`
const dayOf = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })
/** Fewer finished trades than this say nothing either way. */
const ENOUGH = 50

interface Line {
  side: Side
  entry: number
  stop: number
  target: number
  /** the percent rule's breakout price and highest T; none on the older days */
  level?: number
  top?: number
}
/** A stock's levels: the trade's own once it is in, else the plan's; both sides while no side has broken. */
function linesOf(c: Cand | undefined, t: Trade | undefined, steps: boolean): Line[] {
  if (t?.side && t.entry != null && t.stop != null && t.target != null) return [{ side: t.side, entry: t.entry, stop: t.stop, target: t.target, level: t.level, top: t.top }]
  if (!c) return []
  if (c.state === "active") return [{ side: c.side, entry: c.entry, stop: c.stop, target: c.target, level: steps ? c.entry : undefined }]
  if (steps)
    return ([["LONG", c.or_high + 0.05, c.or_low], ["SHORT", c.or_low - 0.05, c.or_high]] as const).map(([side, entry, stop]) => ({ side, entry, stop, target: stepAt(entry, side === "LONG", 1), level: entry }))
  const cap = 0.5 * c.atr_rs // as the server's levels()
  const up = c.or_high + 0.05
  const dn = c.or_low - 0.05
  const buyStop = Math.max(c.or_low, up - cap)
  const sellStop = Math.min(c.or_high, dn + cap)
  return [
    { side: "LONG", entry: up, stop: buyStop, target: up + 2 * (up - buyStop) },
    { side: "SHORT", entry: dn, stop: sellStop, target: dn - 2 * (sellStop - dn) },
  ]
}
const deltaOf = (l: Line) => (100 * Math.abs(l.target - l.entry)) / l.entry
/** "T1 ₹101 · T2 ₹102 · T3 ₹103", the reached ones in green; the one target on the older days. */
function Targets({ l }: { l: Line }) {
  if (l.level == null)
    return (
      <>
        {price(l.target)} <span className="text-muted-foreground">{deltaOf(l).toFixed(1)}%</span>
      </>
    )
  return (
    <span className="inline-flex flex-wrap gap-x-2">
      {stepsShown(l.level, l.side === "LONG", l.top).map((s) => (
        <span key={s.n} className={cn("whitespace-nowrap", s.hit ? "font-medium text-gain" : "text-muted-foreground")}>
          {s.hit && <span aria-label={tt("reached")}>✓</span>}T{s.n} {price(s.price)}
        </span>
      ))}
    </span>
  )
}

/** A trade at the live price, between the server's 15-minute updates: an open one's money moves, and one that reached its
 *  stop or target ends there; a waiting one is only marked, its entry comes from the candles. */
function atPrice(t: Trade | undefined, lines: Line[], px: number | undefined): Trade | undefined {
  if (px == null) return t
  if (!t || t.state === "wait") {
    const broke = lines.some((l) => (l.side === "LONG" ? px >= l.entry : px <= l.entry))
    return broke ? { state: "wait", ...t, breaking: true } : t
  }
  if (t.state !== "open" || t.entry == null || t.stop == null || t.target == null || !t.qty) return t
  const sign = t.side === "SHORT" ? -1 : 1
  const steps = t.level != null
  const why = sign * (px - t.stop) <= 0 ? (steps && t.stop !== t.stop0 ? "trail" : "stop") : !steps && sign * (px - t.target) >= 0 ? "target" : undefined
  const exit = why === "stop" ? t.stop : why === "target" ? t.target : px
  const net = sign * (exit - t.entry) * t.qty - (t.charges ?? 0)
  const now: Trade = { ...t, state: why ? "done" : "open", why, exit, net, live: true }
  if (t.level == null || why) return now
  const long = t.side !== "SHORT"
  const top = Math.max(t.top ?? 0, stepsTo(t.level, long, px))
  return { ...now, top, stop: raisedStop(t.level, t.stop, long, top), target: stepAt(t.level, long, top + 1) }
}

function outcome(t: Trade | undefined): string {
  if (t?.breaking) return tt("Breaking out now")
  if (!t || t.state === "wait") return tt("Waiting for the break")
  if (t.state === "none") return t.why === "no break" ? tt("No break") : tt("Not taken")
  const top = t.top ?? 0
  if (t.state === "open") return top ? tt("In trade · T{0} hit", { 0: top }) : tt("In trade since {0}", { 0: t.in_at ?? "" })
  if (t.why === "trail") return outStep(top) ? tt("T{0} hit, out at T{1}", { 0: top, 1: outStep(top) }) : tt("T{0} hit, out at entry", { 0: top })
  if (t.why === "15:15" && top) return tt("T{0} hit, sold 15:14", { 0: top })
  return t.why === "target" ? tt("Target hit") : t.why === "stop" ? tt("Stopped out") : tt("Squared off")
}

function SideTag({ side }: { side: Side }) {
  return <span className={cn("font-medium", side === "LONG" ? "text-gain" : "text-loss")}>{side === "LONG" ? tt("Buy") : tt("Sell")}</span>
}

function Made({ t }: { t: Trade | undefined }) {
  if (t?.net == null) return <span className="text-muted-foreground">—</span>
  return (
    <span className={cn("font-semibold", tone(t.net))}>
      {money(t.net)}
      {t.entry != null && !!t.qty && <span className={cn(SUB, "font-normal")}>{pct((100 * t.net) / (t.entry * t.qty), 2)}</span>}
    </span>
  )
}

function Why({ p }: { p: Decision["picks"][number] }) {
  return (
    <div className="max-w-[75ch] space-y-1 text-xs leading-relaxed whitespace-normal">
      <p>{p.reason}</p>
      <p className="text-muted-foreground">
        <span className="font-medium text-foreground">{tt("Risk")}:</span> {p.risk}
      </p>
    </div>
  )
}

interface Row {
  p: Decision["picks"][number]
  t?: Trade
  c?: Cand
  lines: Line[]
}
function rowsOf(x: Decision | undefined, px?: Pulse["px"]): Row[] {
  return (x?.status === "ok" ? x.picks : []).map((p) => {
    const c = x?.cands.find((k) => k.sym === p.sym)
    const t = x?.trades?.[p.sym]
    const steps = x?.rule === "steps"
    const now = atPrice(t, linesOf(c, t, steps), px?.[p.sym]?.[0])
    return { p, c, lines: linesOf(c, now, steps), t: now }
  })
}
const madeBy = (rows: Row[]) => rows.reduce((s, r) => s + (r.t?.net ?? 0), 0)
const running = (rows: Row[]) => rows.some((r) => !r.t || r.t.state === "open" || r.t.state === "wait")

function PicksTable({ rows }: { rows: Row[] }) {
  const wide = useWide()
  const [open, setOpen] = useState<string>()
  const net = madeBy(rows)
  const total = running(rows) ? tt("Making so far, after charges") : tt("Made, after charges")
  const toggle = (s: string) => setOpen((o) => (o === s ? undefined : s))
  if (!wide)
    return (
      <>
        <ul className="divide-y border-t text-xs tabular-nums">
          {rows.map(({ p, t, lines }) => (
            <li key={p.sym} className="space-y-1.5 py-3 pr-2 pl-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <StockLink sym={p.sym} className="text-[0.85rem]" />
                  <span className="block text-[0.7rem] text-muted-foreground">{outcome(t)}</span>
                </div>
                <div className="flex items-start gap-1 text-right">
                  <Made t={t} />
                  <OpenButton sym={p.sym} open={open === p.sym} toggle={() => toggle(p.sym)} />
                </div>
              </div>
              {lines.map((l) => (
                <p key={l.side} className="text-muted-foreground">
                  <SideTag side={l.side} /> {price(l.entry)} · {tt("Stop")} {price(l.stop)}{l.level == null ? ` · ${tt("Target")} ` : " "}<Targets l={l} />
                </p>
              ))}
              {open === p.sym && <Why p={p} />}
            </li>
          ))}
        </ul>
        <p className="flex justify-between border-t px-4 py-3 text-sm font-semibold tabular-nums">
          {total} <span className={tone(net)}>{money(net)}</span>
        </p>
      </>
    )
  return (
    <div className="overflow-x-auto border-t">
      <table className="w-full tabular-nums">
        <thead>
          <tr className="border-b">
            <th className={cn(TH, "pl-4 text-left")}>{tt("Stock")}</th>
            <th className={cn(TH, "text-left")}>{tt("Side")}</th>
            <th className={cn(TH, "text-right")}>{tt("Entry")}</th>
            <th className={cn(TH, "text-right")}>{tt("Stop")}</th>
            <th className={cn(TH, "text-right")}>{tt("Targets")}</th>
            <th className={cn(TH, "text-right")}>{tt("Quantity")}</th>
            <th className={cn(TH, "text-left")}>{tt("Status")}</th>
            <th className={cn(TH, "text-right")}>{tt("Made")}</th>
            <th className={cn(TH, "w-10")}>
              <span className="sr-only">{tt("Details")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(({ p, t, c, lines }) => (
            <Fragment key={p.sym}>
              <tr className={rowCls(open === p.sym)} onClick={() => toggle(p.sym)}>
                <td className="py-2 pr-2 pl-4 whitespace-nowrap">
                  <StockLink sym={p.sym} className="text-[0.85rem]" />
                  {c && <span className={cn(SUB, "text-muted-foreground")}>{tt("{0}× volume", { 0: c.rvol.toFixed(1) })}</span>}
                </td>
                <td className="px-2 py-2">
                  {lines.map((l) => (
                    <span key={l.side} className="block">
                      <SideTag side={l.side} />
                    </span>
                  ))}
                </td>
                <td className={CELL}>
                  {lines.map((l) => (
                    <span key={l.side} className="block">
                      {price(l.entry)}
                    </span>
                  ))}
                </td>
                <td className={CELL}>
                  {lines.map((l) => (
                    <span key={l.side} className="block">
                      {price(l.stop)}
                    </span>
                  ))}
                </td>
                <td className={CELL}>
                  {lines.map((l) => (
                    <span key={l.side} className="block">
                      <Targets l={l} />
                    </span>
                  ))}
                </td>
                <td className={CELL}>{t?.qty ?? "—"}</td>
                <td className="px-2 py-2 whitespace-nowrap">
                  {outcome(t)}
                  {t?.exit != null && (
                    <span className={cn(SUB, "text-muted-foreground")}>{t.state === "open" ? tt("now {0}", { 0: price(t.exit) }) : tt("out at {0}", { 0: price(t.exit) })}</span>
                  )}
                </td>
                <td className={CELL}>
                  <Made t={t} />
                </td>
                <td className="pr-2">
                  <OpenButton sym={p.sym} open={open === p.sym} toggle={() => toggle(p.sym)} />
                </td>
              </tr>
              {open === p.sym && (
                <tr className="border-t-0! bg-muted/60">
                  <td colSpan={9} className="px-4 pt-1 pb-3">
                    <Why p={p} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t text-sm font-semibold">
            <td colSpan={7} className="py-3 pr-2 pl-4">
              {total}
            </td>
            <td className={cn("px-2 py-3 text-right whitespace-nowrap", tone(net))}>{money(net)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

/** The range's days, latest first; a tap shows that day's picks above. */
function Days({ days, shown, today, now, onDay }: { days: BookDay[]; shown?: string; today: string; /** the latest day's money at the live prices */ now?: { day: string; net: number }; onDay: (day: string) => void }) {
  const diff = (d: BookDay) => (now?.day === d.day ? now.net - d.net : 0)
  return (
    <table className="w-full border-t text-xs tabular-nums">
      <thead>
        <tr className="border-b">
          <th className={cn(TH, "pl-4 text-left")}>{tt("Day")}</th>
          <th className={cn(TH, "text-right")}>{tt("Won")}</th>
          <th className={cn(TH, "text-right")}>{tt("Made")}</th>
          <th className={cn(TH, "pr-4 text-right")}>{tt("Balance")}</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {days.map((d) => (
          <tr key={d.day} className={cn("cursor-pointer hover:bg-muted/40", shown === d.day && "bg-muted/60")} onClick={() => onDay(d.day)}>
            <td className="py-1 pr-2 pl-2 whitespace-nowrap">
              <button type="button" aria-current={shown === d.day ? "true" : undefined} title={tt("Show this day's picks")} className="rounded-sm px-2 py-1.5 font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                {d.day === today ? tt("today") : dayOf(d.day)}
              </button>
            </td>
            <td className={cn(CELL, "text-muted-foreground")}>{d.trades ? tt("{0} of {1}", { 0: d.won, 1: d.trades }) : tt("no trade")}</td>
            <td className={cn(CELL, "font-semibold", tone(d.net + diff(d)))}>{money(d.net + diff(d))}</td>
            <td className={cn(CELL, "pr-4")}>{rupees(d.balance + diff(d))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Stat({ label, children, sub, cls }: { label: string; children: ReactNode; sub?: string; cls?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.7rem] text-muted-foreground">{label}</dt>
      <dd className={cn("text-sm font-semibold sm:text-base", cls)}>{children}</dd>
      {sub && <dd className="text-[0.7rem] text-muted-foreground">{sub}</dd>}
    </div>
  )
}

export function OrbPortfolio({ today, pulse }: { today: string; pulse?: Pulse }) {
  const [range, setRange] = useState<Range>("09:30")
  const [day, setDay] = useState<string>()
  // folded to its heading and the day's money (user, 23 Dec 2026), and remembered in this browser
  const [shut, setShut] = useState(() => localStorage.getItem("orb:claude-shut") === "1")
  const fold = () => {
    localStorage.setItem("orb:claude-shut", shut ? "0" : "1")
    setShut(!shut)
  }
  const got = usePoll<Answer>("/api/orb/claude", 60_000)
  const v = dataOf(got)
  const latest = !day || day === v?.day
  const past = usePoll<Answer>(latest ? null : `/api/orb/claude?d=${day}`, 15 * 60_000)
  const pv = latest ? v : dataOf(past)
  // usePoll keeps the last answer while another day loads: never show it under the wrong date
  const shown = latest || pv?.day === day ? pv : undefined
  const shownDay = latest ? (v?.day ?? undefined) : day
  const isToday = !!shownDay && shownDay === today
  const r = RANGES.find((k) => k.key === range)!
  const x = shown?.ranges[range]
  const fresh = (d: Decision | undefined) => (pulse && v?.day === pulse.day && d?.asof && pulse.at.slice(0, 5) >= d.asof ? pulse.px : undefined)
  const rows = rowsOf(x, latest ? fresh(x) : undefined)
  const net = madeBy(rows)
  const lines = rows.some((k) => k.t?.live)
  const book = v?.books?.[range]
  const last = v?.ranges[range]
  const now = v?.day && last?.status === "ok" ? { day: v.day, net: madeBy(rowsOf(last, fresh(last))) } : undefined
  const saved = now ? (book?.days.find((d) => d.day === now.day)?.net ?? 0) : 0
  const balance = (book?.balance ?? 0) + (now ? now.net - saved : 0)
  const rec = v?.record?.[range]
  const note = "border-t px-4 py-3 text-xs text-muted-foreground"
  return (
    <section data-nav="" aria-labelledby="orb-portfolio" className="mc-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
        <div className="min-w-0">
          <h2 id="orb-portfolio" className="font-heading text-sm font-semibold">
            <button type="button" aria-expanded={!shut} aria-controls="orb-portfolio-body" onClick={fold} className="-my-1 flex items-center gap-1.5 rounded-sm py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {tt("Claude's picks: paper portfolio")}
              <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", !shut && "rotate-180")} />
            </button>
          </h2>
          <p className="mt-0.5 text-[0.7rem] text-muted-foreground tabular-nums">
            {tt("range {0}", { 0: r.of })}
            {x && shownDay && ` · ${isToday ? tt("today") : dayOf(shownDay)} ${x.at.slice(0, 5)}`}
            {isToday && x?.asof && ` · ${lines ? tt("prices live {0}", { 0: pulse!.at }) : tt("prices of {0}", { 0: x.asof })}`}
            {!latest && (
              <button type="button" onClick={() => setDay(undefined)} className="ml-2 rounded-sm font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {tt("Back to the latest")}
              </button>
            )}
          </p>
        </div>
        {shut ? (
          rows.length > 0 && <span className={cn("text-sm font-semibold tabular-nums", tone(net))}>{money(net)}</span>
        ) : (
          <Segmented value={range} onChange={setRange} label={tt("Opening range")} options={RANGES.map((k) => [k.key, tt("{0} picks", { 0: k.key })] as const)} />
        )}
      </div>
      <div id="orb-portfolio-body" hidden={shut}>
        {got.state === "offline" && !v && <p className={note}>{tt("The picks could not be loaded. Trying again every minute.")}</p>}
        {got.state === "loading" && !v && (
          <p role="status" className={note}>
            {tt("Loading the picks…")}
          </p>
        )}
        {!latest && !shown && (
          <p role="status" className={note}>
            {past.state === "offline" ? tt("This day's picks could not be loaded.") : tt("Loading the picks…")}
          </p>
        )}
        {v && !!book?.days.length && (
          <dl className="grid grid-cols-3 gap-3 border-t px-4 py-3 tabular-nums">
            <Stat label={isToday ? tt("Today") : shownDay ? dayOf(shownDay) : tt("Day")} cls={tone(net)} sub={running(rows) && isToday ? tt("so far") : undefined}>
              {money(net)}
            </Stat>
            <Stat label={tt("Balance")} sub={tt("started with {0}", { 0: rupees(book.start) })}>
              {rupees(balance)}
            </Stat>
            <Stat label={tt("Since the start")} cls={tone(balance - book.start)} sub={`${((100 * (balance - book.start)) / book.start).toFixed(2)}%`}>
              {money(balance - book.start)}
            </Stat>
          </dl>
        )}
        {v && latest && !isToday && (
          <p className={note}>
            {tt("Picks come at about {0} on a market day.", { 0: r.at })}
            {x && ` ${tt("Below: the last picks, from {0}.", { 0: dayOf(v.day!) })}`}
          </p>
        )}
        {shown && isToday && !x && <p className={note}>{tt("Picks come at about {0} on a market day.", { 0: r.at })}</p>}
        {shown && !latest && !x && <p className={note}>{tt("No picks were made for this range that day.")}</p>}
        {x?.status === "empty" && <p className={note}>{tt("Nothing to pick from: no stock passed the rule when it looked.")}</p>}
        {x?.status === "failed" && (
          <p className={note}>
            {tt("No picks: Claude did not answer.")} {x.why && `(${x.why})`}
          </p>
        )}
        {x?.status === "ok" && (rows.length ? <PicksTable key={`${range}-${shownDay}`} rows={rows} /> : <p className={note}>{tt("It picked none of the {0} stocks that passed.", { 0: x.cands.length })}</p>)}
        {!!book?.days.length && (
          <div className="border-t">
            <Notes title={tt("Day by day ({0})", { 0: book.days.length })}>
              <Days days={book.days} shown={shownDay} today={today} now={now} onDay={setDay} />
            </Notes>
          </div>
        )}
        {x?.status === "ok" && x.skipped.length > 0 && (
          <div className="border-t">
            <Notes title={tt("Skipped, and why ({0})", { 0: x.skipped.length })}>
              <ul className="space-y-2 px-4 pb-3 text-xs tabular-nums">
                {x.skipped.map((s) => {
                  const t = x.trades?.[s.sym]
                  return (
                    <li key={s.sym} className="max-w-[80ch] leading-relaxed text-muted-foreground">
                      <span className="font-heading font-semibold text-foreground">{s.sym}</span>
                      {t?.net != null && <span className={cn("ml-1.5 font-semibold", tone(t.net))}>{money(t.net)}</span>} {s.reason || tt("No reason given.")}
                    </li>
                  )
                })}
              </ul>
            </Notes>
          </div>
        )}
        <div className="border-t">
          <Notes>
            <div className="space-y-3 px-4 pb-3 text-xs leading-relaxed text-muted-foreground tabular-nums">
              {!!rec?.days && (
                <dl className="max-w-md space-y-1">
                  {(
                    [
                      [tt("Claude's picks"), rec.claude],
                      [tt("Just the 5 loudest"), rec.loudest],
                      [tt("What Claude skipped"), rec.skipped],
                    ] as const
                  ).map(([label, s]) => (
                    <div key={label} className="flex justify-between gap-3">
                      <dt>
                        {label} · {tt("{0} trades", { 0: s.n })}
                      </dt>
                      <dd className={cn("font-semibold whitespace-nowrap", tone(s.avg_pct ?? 0))}>{s.avg_pct == null ? "—" : `${pct(s.avg_pct)} ${tt("a trade")}`}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {!!rec?.days && rec.claude.n < ENOUGH && <p>{tt("Too few trades to judge yet: wait for at least {0}.", { 0: ENOUGH })}</p>}
              <p className="max-w-[80ch]">{tt("₹2,00,000 for each range, ₹40,000 a stock, all sold by 15:15. After slippage and charges.")}</p>
              <p className="max-w-[80ch]">{tt("From 24 Dec 2026: the first stop is the low of the range candle for a buy, its high for a sell. T1 is 1% from the breakout price, T2 2% and so on. At T2 the stop moves to the breakout price, at T3 to T1, always two steps behind. Earlier days keep the rule they were traded with.")}</p>
              <p className="max-w-[80ch]">
                {tt("Claude reads the stocks with volume at least 2× usual, a usual day of 1.5–6% and a breakout not yet 1% old (the 20 loudest): their levels, last candles, trend, the news headlines and NIFTY. It picks up to 5 for each range, once a day; your page filters don't change its list. The paper trade starts with the first 5-minute candle after the pick, so an earlier breakout is never counted. An open trade moves with the live price; entries and exits are confirmed from the candles every 15 minutes. It is an opinion, not a tested edge, and it never places an order.")}
              </p>
            </div>
          </Notes>
        </div>
      </div>
    </section>
  )
}
