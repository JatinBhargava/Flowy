import { motion } from "motion/react"
import { Check, Minus, X } from "lucide-react"

import { Signed, rise } from "@/components/dash/motion"
import { Panel, Stillness } from "@/components/dash/panel"
import { TradeChart } from "@/components/scanner/trade-chart"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Plan } from "@/lib/scanner"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"
/* GET /api/analyze/rules: one stock under the ORB candidate rules (server/aitrader/analyze_rules.py). */

interface Check {
  rule: string
  value: string | null
  ok: boolean
  sell_ok?: boolean
}
export interface RulesResponse {
  ok: boolean
  sym: string
  built: string
  orb?: { ok: boolean; why?: string; day?: string; as_of?: string; in_play?: boolean; checks?: Check[]; plan?: Plan }
  orb_record?: {
    ok: boolean
    why?: string
    from?: string
    to?: string
    days?: number
    in_play?: number
    trades?: number
    targets?: number
    stops?: number
    eod?: number
    won?: number
    avg_r?: number
    total_r?: number
    by_year?: { year: number; trades: number; avg_r: number }[]
    last?: { day: string; side: string; rvol: number; reason: string; r: number }[]
  }
}

function CheckRow({ c, sell }: { c: Check; sell?: boolean }) {
  return (
    <li className="grid grid-cols-[1.25rem_1fr_auto] items-center gap-2 text-xs">
      {c.ok ? (
        <Check aria-label={tt("passes")} className="size-4 text-olive" strokeWidth={3} />
      ) : sell && c.sell_ok ? (
        <Minus aria-label={tt("passes the sell side")} className="size-4 text-mustard-ink" strokeWidth={3} />
      ) : (
        <X aria-label={tt("fails")} className="size-4 text-loss" strokeWidth={2.5} />
      )}
      <span>{c.rule}</span>
      <span className="font-medium tabular-nums">{c.value ?? "—"}</span>
    </li>
  )
}

/** ORB under the candidate rules: the checklist, today's plan and chart, and the stock's own ORB record. */
export function OrbAnalysis({ data }: { data?: RulesResponse }) {
  const o = data?.orb
  const r = data?.orb_record
  return (
    <motion.div variants={rise} className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[1fr_1.15fr] [&>*]:min-w-0">
        <Panel
          eyebrow={o?.ok ? tt("ORB · candidate rules · {0} as of {1}", { 0: o.day, 1: o.as_of }) : tt("ORB · candidate rules")}
          title={!o ? "ORB" : !o.ok ? tt("ORB: no data") : o.in_play ? tt("ORB: in play today") : tt("ORB: not in play today")}
          dot="mustard"
        >
          {!data ? (
            <Stillness>{tt("Checking today's opening range… (a few seconds)")}</Stillness>
          ) : !o?.ok ? (
            <Stillness>{o?.why ?? tt("No intraday data.")}</Stillness>
          ) : (
            <>
              <ul className="space-y-1.5">
                {o.checks?.map((c) => <CheckRow key={c.rule} c={c} />)}
              </ul>
              <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs leading-snug">
                {o.in_play
                  ? tt("It passes every rule: the scanner would list it today (top 3 by RVOL), with the plan below.")
                  : tt("Not a candidate today ({0}). The plan below is what the opening range implies, for reference only.", { 0: o.why })}
              </p>
            </>
          )}
        </Panel>

        <Panel
          eyebrow={r?.ok ? tt("This stock's ORB record · {0} to {1} · {2} sessions on disk", { 0: r.from, 1: r.to, 2: r.days }) : tt("This stock's ORB record")}
          title={tt("When it was in play before")}
          dot="olive"
        >
          {!data ? (
            <Stillness>{tt("Replaying its 5-minute history…")}</Stillness>
          ) : !r?.ok ? (
            <Stillness>{r?.why ?? tt("No history.")}</Stillness>
          ) : !r.trades ? (
            <Stillness>{tt("It never passed RVOL ≥ 2 and ATR 2.5–6% on an opening range in")} {r.days} {tt("sessions.")}</Stillness>
          ) : (
            <>
              <dl className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {[
                  [tt("In play"), tt("{0} days", { 0: r.in_play })],
                  [tt("Traded"), r.trades],
                  [tt("Target"), r.targets],
                  [tt("Stopped"), r.stops],
                  [tt("Squared off 15:14"), r.eod],
                  [tt("Avg a trade"), `${(r.avg_r ?? 0) > 0 ? "+" : ""}${r.avg_r?.toFixed(3)}R`],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-muted/60 px-2 py-1.5">
                    <dt className="eyebrow !text-[0.55rem]">{k}</dt>
                    <dd className="font-heading text-base font-bold tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              {r.by_year && r.by_year.length > 0 && (
                <div className="flex items-end gap-1.5">
                  {r.by_year.map((y) => {
                    const h = Math.min(100, (Math.abs(y.avg_r) / 1.5) * 100)
                    return (
                      <Tooltip key={y.year}>
                        <TooltipTrigger asChild>
                          <div tabIndex={0} className="flex flex-1 flex-col items-center gap-0.5 outline-none">
                            <div className="relative h-12 w-full rounded bg-muted/50">
                              <div className="absolute inset-x-0 top-1/2 h-px bg-muted-foreground/60" />
                              <div
                                className="absolute inset-x-1 rounded-[3px]"
                                style={{ background: y.avg_r >= 0 ? "var(--gain)" : "var(--loss)", height: `${h / 2}%`, [y.avg_r >= 0 ? "bottom" : "top"]: "50%" }}
                              />
                            </div>
                            <span className="text-[0.6rem] text-muted-foreground tabular-nums">{String(y.year).slice(2)}</span>
                          </div>
                        </TooltipTrigger>
                        <TooltipContent className="text-xs">
                          {y.year}: {y.trades} {tt("trade")}{y.trades === 1 ? "" : "s"}{tt(", average")} {y.avg_r > 0 ? "+" : ""}
                          {y.avg_r.toFixed(2)}R
                        </TooltipContent>
                      </Tooltip>
                    )
                  })}
                </div>
              )}
              <ul className="space-y-0.5 text-[0.7rem] tabular-nums">
                {r.last?.map((t) => (
                  <li key={t.day} className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.day} · {t.side.toLowerCase()} {tt("· RVOL")} {t.rvol.toFixed(1)}× · {t.reason === "eod" ? tt("closed 15:15") : t.reason}
                    </span>
                    <Signed value={t.r}>
                      {t.r > 0 ? "+" : ""}
                      {t.r.toFixed(2)}R
                    </Signed>
                  </li>
                ))}
              </ul>
              <p className="text-[0.7rem] text-muted-foreground">
                {tt("R before charges.")} {r.trades} {tt("trades is a small sample: this describes the stock, it does not prove an edge. On all F&O stocks over 7 years, RVOL ≥ 2 made about +0.005R a trade (no edge); the scanner's RVOL ≥ 5 rule made +0.089R.")}
              </p>
            </>
          )}
        </Panel>
      </div>
      {o?.ok && o.plan && <TradeChart plan={o.plan} orMinutes={15} eyebrow={tt("Today's ORB plan · 5-minute candles · {0}", { 0: o.in_play ? "passes the rules" : "for reference: does not pass" })} />}
    </motion.div>
  )
}

/** A strip saying whether the stock passes the ORB rules now, for the top of the section (MTF Pullback removed 18 Dec 2026). */
export function RulesSummary({ data }: { data?: RulesResponse }) {
  if (!data) return null
  const items = [
    { k: "ORB today", ok: !!data.orb?.in_play, text: data.orb?.ok ? (data.orb.in_play ? "passes RVOL ≥ 2, ATR 2.5–6%" : data.orb.why) : data.orb?.why },
  ]
  return (
    <div className="grid gap-3">
      {items.map((x) => (
        <div key={x.k} className={cn("mc-card flex items-center gap-3 px-3.5 py-2.5", x.ok && "ring-4 ring-olive/60")}>
          {x.ok ? <Check aria-hidden className="size-5 text-olive" strokeWidth={3} /> : <X aria-hidden className="size-5 text-muted-foreground" />}
          <div className="min-w-0">
            <p className="eyebrow">{x.k}</p>
            <p className="truncate text-sm font-medium">{x.text ?? "—"}</p>
          </div>
        </div>
      ))}
    </div>
  )
}
