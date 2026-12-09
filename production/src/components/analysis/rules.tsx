import { motion } from "motion/react"
import { Check, Minus, X } from "lucide-react"

import { Signed, rise } from "@/components/dash/motion"
import { Panel, Stillness } from "@/components/dash/panel"
import { RsiBar } from "@/components/mc"
import { TradeChart } from "@/components/scanner/trade-chart"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Chart15, Spark, type LiveRow } from "@/pages/gfs15"
import { pct } from "@/lib/format"
import type { Plan } from "@/lib/scanner"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"
/* GET /api/analyze/rules: one stock under the ORB candidate rules and MTF Pullback (server/aitrader/analyze_rules.py). */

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
  gfs15?: Partial<LiveRow> & { ok: boolean; why?: string; checks?: Check[] }
}

const GFS_STATE: Record<string, string> = {
  buy: "Buy now: the 15-minute trigger fired on the latest candle",
  sell: "Sell now: the 15-minute trigger fired (mirror)",
  setup_below: "Buy setup: waiting for the 15-minute RSI to cross above its average",
  setup_above: "Buy setup: 15-minute RSI already above its average (wait for a fresh cross)",
  ssetup_above: "Sell setup: waiting for the 15-minute RSI to cross below its average",
  ssetup_below: "Sell setup: 15-minute RSI already below its average",
  near: "Near a buy: up-trend, daily RSI 45–52 (not yet pulled back to 35–45)",
  snear: "Near a sell: down-trend, daily RSI 48–55",
  trend: "Up-trend only: monthly + weekly RSI > 60, but daily RSI is not in 35–45",
  strend: "Down-trend only: monthly + weekly RSI < 40, but daily RSI is not in 55–65",
  none: "No MTF pullback setup: monthly and weekly RSI are not both above 60 (or both below 40)",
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

/** MTF Pullback: the three RSIs against their zones, the 15-minute trigger, the state, recent signals and the chart. */
export function Gfs15Analysis({ data, dailyHist }: { data?: RulesResponse; dailyHist?: { n: number; win: number | null; avg: number | null } | null }) {
  const g = data?.gfs15
  const row = g?.ok ? ({ ...g, sym: data!.sym, name: data!.sym, signals: g.signals ?? [] } as LiveRow) : null
  const rule = { lookback: 49, minRise: 3, count: 3, higherLows: true }
  return (
    <motion.div variants={rise} className="flex flex-col gap-4">
      <div className="grid gap-4 lg:grid-cols-[1fr_1.15fr] [&>*]:min-w-0">
        <Panel eyebrow={g?.ok ? tt("MTF Pullback · {0} {1}", { 0: g.day, 1: g.time }) : tt("MTF Pullback")} title={g?.ok ? GFS_STATE[g.state ?? "none"]?.split(":")[0] ?? tt("MTF Pullback") : tt("MTF Pullback")} dot="mustard">
          {!data ? (
            <Stillness>{tt("Reading the 15-minute candles…")}</Stillness>
          ) : !g?.ok ? (
            <Stillness>{g?.why ?? tt("No data.")}</Stillness>
          ) : (
            <>
              <p className="text-sm">{GFS_STATE[g.state ?? "none"]}</p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    [tt("Monthly"), g.m, undefined, g.strend ? 40 : 60],
                    [tt("Weekly"), g.w, undefined, g.strend ? 40 : 60],
                    [tt("Daily"), g.d, (g.strend ? [55, 65] : [35, 45]) as [number, number], undefined],
                  ] as const
                ).map(([k, v, zone, tick]) => (
                  <div key={k}>
                    <p className="eyebrow !text-[0.55rem]">{k} {tt("RSI")}</p>
                    <RsiBar v={v ?? null} zone={zone as [number, number] | undefined} tick={tick} label={tt("{0} RSI", { 0: k })} />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-[1fr_auto] gap-x-2">
                <span className="eyebrow">{tt("Rule")}</span>
                <span className="eyebrow">{tt("Now")}</span>
              </div>
              <ul className="-mt-2 space-y-1.5">
                {g.checks?.map((c) => <CheckRow key={c.rule} c={c} sell={!!g.strend} />)}
              </ul>
              <div className="flex items-center gap-3">
                <Spark r={row!} rule={rule} />
                <span className="text-[0.7rem] text-muted-foreground">
                  {tt("Last 50 × 15m: RSI (blue) and its RMA 14 (red); hover for each candle")}
                </span>
              </div>
            </>
          )}
        </Panel>

        <Panel eyebrow={tt("Recent 15-minute signals (RSI 60 exit) and the daily MTF pullback record")} title={tt("Its MTF pullback history")} dot="olive">
          {!data ? (
            <Stillness>…</Stillness>
          ) : (
            <>
              {g?.ok && (g.signals ?? []).length > 0 ? (
                <ul className="space-y-1 text-xs tabular-nums">
                  {(g.signals ?? []).map((s) => (
                    <li key={s.day + s.time} className="flex justify-between gap-2 rounded-md bg-muted/50 px-2 py-1">
                      <span>
                        {s.time} · {s.side === "short" ? "sell" : "buy"} {tt("at")} {s.entry} {tt("· daily RSI")} {s.d}
                      </span>
                      <Signed value={s.ret}>{pct(s.ret, 2)}</Signed>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">{tt("No MTF pullback 15-minute signal in the last ~20 sessions of candles held.")}</p>
              )}
              <div className="rounded-lg border border-border px-3 py-2 text-xs">
                <p className="eyebrow mb-1">{tt("MTF pullback daily rule on this stock, since 2008")}</p>
                {dailyHist && dailyHist.n ? (
                  <p className="tabular-nums">
                    {dailyHist.n} {tt("trades ·")} {dailyHist.win}{tt("% won · average")} {pct(dailyHist.avg, 2)} {tt("a trade")}
                  </p>
                ) : (
                  <p className="text-muted-foreground">{tt("No MTF pullback daily trade on this stock in its history.")}</p>
                )}
              </div>
              <p className="text-[0.7rem] text-muted-foreground">
                {tt("On all F&O stocks 2020–26 the MTF pullback setup beat a random entry, but the 15-minute cross itself added nothing over buying at a random time on the setup day: treat the trigger as timing, not as the edge.")}
              </p>
            </>
          )}
        </Panel>
      </div>
      {row && <Chart15 row={row} rule={rule} />}
    </motion.div>
  )
}

/** A strip saying which of the two rule sets the stock passes now, for the top of the section. */
export function RulesSummary({ data }: { data?: RulesResponse }) {
  if (!data) return null
  const items = [
    { k: "ORB today", ok: !!data.orb?.in_play, text: data.orb?.ok ? (data.orb.in_play ? "passes RVOL ≥ 2, ATR 2.5–6%" : data.orb.why) : data.orb?.why },
    {
      k: "MTF Pullback",
      ok: ["buy", "setup_below", "setup_above"].includes(data.gfs15?.state ?? ""),
      text: data.gfs15?.ok ? GFS_STATE[data.gfs15.state ?? "none"]?.split(":")[0] : data.gfs15?.why,
    },
  ]
  return (
    <div className="grid gap-3 sm:grid-cols-2">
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
