import { ArrowRight, BellRing, Clock3, ListChecks } from "lucide-react"
import type { ReactNode } from "react"
import { Link } from "react-router"

import { pct, price } from "@/lib/format"
import { tt } from "@/lib/i18n"
import { EVIDENCE_LABEL, HORIZON, type Horizon, type Pick, type PicksResponse } from "@/lib/picks"
import { cn } from "@/lib/utils"

/*
 * The home page's light sections, one system for all of them (YC-style fintech landing page): white ground, near-black
 * ink, grey supporting text, hairline borders, serif display headings over a sans body, black pill buttons, and
 * green / orange only for gains and losses.
 */

export const INK = "text-[#0b0b0c] dark:text-foreground"
export const MUTED = "text-[#6b6b6b] dark:text-muted-foreground"
const LINE = "border-black/[0.08] dark:border-white/10"
const CARD = cn("rounded-2xl border bg-white dark:bg-card", LINE)

export function SectionHead({ meta, title, sub, link }: { meta?: string; title: string; sub?: string; link?: { to: string; label: string } }) {
  return (
    <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
      <div className="max-w-2xl">
        <h2 className={cn("font-display text-[clamp(2.2rem,4.4vw,3.4rem)] leading-[1.02] tracking-[-0.015em] [text-wrap:balance]", INK)}>{title}</h2>
        {sub && <p className={cn("mt-3 text-[0.95rem] leading-relaxed", MUTED)}>{sub}</p>}
        {meta && <p className={cn("mt-2 text-xs tabular-nums", MUTED)}>{meta}</p>}
      </div>
      {link && (
        <Link to={link.to} className={cn("inline-flex items-center gap-1.5 text-sm font-medium hover:underline", INK)}>
          {link.label} <ArrowRight className="size-4" />
        </Link>
      )}
    </div>
  )
}

/** The five paper portfolios, live: each began with ₹2 lakh of paper money and follows one rule. The record, not a backtest. */
export function PaperBooks({ data }: { data?: PicksResponse }) {
  const rows = [
    { label: tt("Monthly 5"), kind: tt("held a month"), b: data?.portfolio, value: data?.portfolio?.value, nifty: data?.portfolio?.nifty_ret },
    { label: tt("ORB · RVOL 5"), kind: tt("Intraday"), b: data?.intraday, value: data?.intraday?.equity },
    { label: tt("ORB · RVOL 2"), kind: tt("Intraday"), b: data?.intraday_rvol2, value: data?.intraday_rvol2?.equity },
    { label: tt("MTF Pullback"), kind: tt("swing, days–weeks"), b: data?.gfs15, value: data?.gfs15?.value },
    { label: tt("RSI Reversal"), kind: tt("Intraday"), b: data?.srsi, value: data?.srsi?.equity },
  ]
  const live = rows.filter((r) => r.b && r.value != null)
  const capital = live.reduce((t, r) => t + (r.b?.capital ?? 0), 0)
  const value = live.reduce((t, r) => t + (r.value ?? 0), 0)
  const maxAbs = Math.max(1, ...live.map((r) => Math.abs(r.b?.ret ?? 0)))
  const tone = (v: number) => (v > 0 ? "text-[#15803d] dark:text-[#4ade80]" : v < 0 ? "text-[#c2410c] dark:text-[#fb923c]" : MUTED)
  return (
    <section>
      <SectionHead
        title={tt("Five paper portfolios, live.")}
        sub={tt("Each started with ₹2 lakh of paper money and follows one rule every trading day. Real prices, real charges, no real orders.")}
        link={{ to: "/picks", label: tt("Open the Watchlist") }}
      />
      <div className={cn(CARD, "overflow-hidden")}>
        {capital > 0 && (
          <div className={cn("flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-b px-5 py-5 sm:px-7", LINE)}>
            <p className={cn("font-display text-[clamp(2.2rem,5vw,3.2rem)] leading-none tabular-nums", INK)}>{rupees(value)}</p>
            <p className={cn("text-sm", MUTED)}>
              {tt("{0} portfolios together, from {1}", { 0: live.length, 1: rupees(capital) })} ·{" "}
              <span className={cn("font-medium tabular-nums", tone(value - capital))}>{pct(((value - capital) / capital) * 100, 2)}</span>
            </p>
          </div>
        )}
        <ul>
          {rows.map((r) => {
            const ret = r.b?.ret
            return (
              <li key={r.label} className={cn("border-b last:border-b-0", LINE)}>
                <Link
                  to="/picks"
                  className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-black/[0.02] sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:px-7 dark:hover:bg-white/[0.03]"
                >
                  <span className="min-w-0">
                    <span className={cn("block font-medium", INK)}>{r.label}</span>
                    <span className={cn("block text-xs", MUTED)}>
                      {r.kind}
                      {r.b?.started ? ` · ${tt("since {0}", { 0: r.b.started })}` : ""}
                    </span>
                  </span>
                  <span className={cn("text-right text-sm tabular-nums sm:order-last", INK)}>
                    {r.value != null ? rupees(r.value) : "—"}
                    <span className={cn("ml-2 inline-block w-16 text-right text-xs", ret != null ? tone(ret) : MUTED)}>{ret != null ? pct(ret, 1) : "—"}</span>
                  </span>
                  {/* the return as a bar either side of zero, scaled to the largest move */}
                  <span aria-hidden className="relative col-span-2 h-1.5 rounded-full bg-black/[0.05] sm:col-span-2 dark:bg-white/[0.07]">
                    <span className="absolute inset-y-0 left-1/2 w-px bg-black/20 dark:bg-white/25" />
                    {ret != null && ret !== 0 && (
                      <span
                        className={cn("absolute inset-y-0 rounded-full", ret > 0 ? "left-1/2 bg-[#16a34a]" : "right-1/2 bg-[#ea580c]")}
                        style={{ width: `${(Math.abs(ret) / maxAbs) * 50}%` }}
                      />
                    )}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
        {data?.portfolio?.nifty_ret != null && (
          <p className={cn("border-t px-5 py-3 text-xs sm:px-7", LINE, MUTED)}>
            {tt("NIFTY over the same time as Monthly 5:")} <span className="tabular-nums">{pct(data.portfolio.nifty_ret, 1)}</span>
          </p>
        )}
      </div>
    </section>
  )
}

const rupees = (v: number) => `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`

const WHEN: Record<Horizon, string> = { today: "Intraday", swing: "Days to weeks", long: "Weeks to months" }

function levels(p: Pick): [string, number | null | undefined, string?][] {
  const pl = p.plan ?? {}
  if (p.horizon === "today")
    return [
      [pl.side === "SHORT" ? tt("Sell below") : tt("Buy above"), pl.entry],
      [tt("Stop"), pl.stop, "loss"],
      [tt("Target"), pl.target, "gain"],
    ]
  return [
    [tt("Entry"), pl.entry ?? p.close],
    pl.sell_below ? [tt("Sell below"), pl.sell_below, "loss"] : [tt("Stop"), pl.stop, "loss"],
    [tt("Target"), pl.target, "gain"],
  ]
}

function PickCard({ h, list }: { h: Horizon; list: Pick[] }) {
  const [best, ...rest] = list
  return (
    <article className={cn(CARD, "flex flex-col p-6")}>
      <div className="flex items-center justify-between text-sm">
        <span className={cn("font-medium", INK)}>{tt(WHEN[h])}</span>
        <span className={MUTED}>{list.length ? `${list.length} ${tt("on the list")}` : ""}</span>
      </div>
      <p className={cn("mt-0.5 text-sm", MUTED)}>{HORIZON[h].title}</p>
      {!best ? (
        <p className={cn("mt-8 mb-2 text-sm leading-relaxed", MUTED)}>{HORIZON[h].empty}</p>
      ) : (
        <>
          <div className="mt-6 flex items-baseline justify-between gap-3">
            <Link to={`/analysis?sym=${encodeURIComponent(best.sym)}`} className={cn("text-2xl font-semibold tracking-tight hover:underline", INK)}>
              {best.sym}
            </Link>
            <span className={cn("text-lg tabular-nums", INK)}>{price(best.close)}</span>
          </div>
          <p className={cn("truncate text-xs", MUTED)}>{best.name}</p>
          <dl className={cn("mt-5 grid grid-cols-3 divide-x border-y text-sm", LINE, "divide-black/[0.08] dark:divide-white/10")}>
            {levels(best).map(([k, v, tone]) => (
              <div key={k} className="px-2 py-3 first:pl-0">
                <dt className={cn("text-xs", MUTED)}>{k}</dt>
                <dd className={cn("mt-0.5 font-medium tabular-nums", tone === "loss" ? "text-[#c2410c]" : tone === "gain" ? "text-[#15803d]" : INK)}>
                  {v != null ? price(v) : "—"}
                </dd>
              </div>
            ))}
          </dl>
          {best.why[0] && <p className={cn("mt-4 text-sm leading-relaxed", INK)}>{best.why[0].label}</p>}
          <div className="mt-auto flex items-center justify-between pt-6 text-sm">
            <span className={MUTED}>
              {tt("Score")} {best.score}
              {best.evidence ? ` · ${EVIDENCE_LABEL[best.evidence].short}` : ""}
            </span>
            <Link to="/picks" className={cn("inline-flex items-center gap-1 font-medium hover:underline", INK)}>
              {rest.length
                ? `+${rest.length} ${tt("more")}${rest.some((x) => x.extra) ? ` (${rest.filter((x) => x.extra).length} ${tt("extra")})` : ""}`
                : tt("Details")}{" "}
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </>
      )}
    </article>
  )
}

export function TodaysPicks({ data }: { data?: PicksResponse }) {
  const p = data?.picks
  const rec = data?.record?.summary
  return (
    <section id="picks" className="scroll-mt-24">
      <SectionHead
        meta={p ? `${tt("daily board")} ${p.asof}` : undefined}
        title={tt("Today's picks")}
        sub={tt("The best stock for each time frame, with where to enter, where it is wrong and where to take profit. Suggestions only.")}
        link={{ to: "/picks", label: tt("All picks and the record") }}
      />
      <div className="grid gap-5 lg:grid-cols-3">
        {(["today", "swing", "long"] as const).map((h) => (
          <PickCard key={h} h={h} list={p?.[h] ?? []} />
        ))}
      </div>
      {rec && (
        <div className={cn("mt-6 flex flex-wrap gap-x-8 gap-y-2 text-sm", MUTED)}>
          {(["swing", "long"] as const).map((k) =>
            rec[k].picks ? (
              <span key={k}>
                <b className={cn("font-medium", INK)}>{HORIZON[k].title}</b> · {rec[k].picks} {rec[k].picks === 1 ? tt("pick") : tt("picks")} ·{" "}
                {pct(rec[k].vs_nifty, 2)} {tt("vs NIFTY")}
              </span>
            ) : null,
          )}
          {rec.today.picks > 0 && (
            <span>
              <b className={cn("font-medium", INK)}>{tt("Intraday")}</b> · {rec.today.targets} {tt("hit target")}, {rec.today.stops} {tt("stopped")}
            </span>
          )}
        </div>
      )}
    </section>
  )
}

export function HowItWorks() {
  const steps: [ReactNode, string, string][] = [
    [
      <Clock3 key="c" className="size-5" />,
      tt("A clock wakes every 15 minutes"),
      tt("From 09:15 to 15:15 on trading days, then once after the close. Weekends and NSE holidays are skipped."),
    ],
    [
      <ListChecks key="l" className="size-5" />,
      tt("Every stock meets the tested rules"),
      tt("Candles from Groww, the same code as the backtests, results saved for the website. Nothing is computed on your phone."),
    ],
    [
      <BellRing key="b" className="size-5" />,
      tt("You get a plan, not an order"),
      tt("Entry, stop and target, ranked by how well each rule tested. Whether to act is always yours."),
    ],
  ]
  return (
    <section>
      <SectionHead title={tt("Measured, then suggested.")} link={{ to: "/guide", label: tt("Read the full guide") }} />
      <ol className="relative grid gap-10 md:grid-cols-3 md:gap-8">
        {/* the line joining the steps: down the left on phones, across on wider screens */}
        <span aria-hidden className="absolute top-5 bottom-5 left-5 w-px bg-gradient-to-b from-black/15 via-black/15 to-transparent md:top-5 md:right-[16%] md:bottom-auto md:left-5 md:h-px md:w-auto md:bg-gradient-to-r dark:from-white/15 dark:via-white/15" />
        {steps.map(([icon, t, d], i) => (
          <li key={t} className="relative grid grid-cols-[2.5rem_1fr] gap-x-4 md:block">
            <span
              className={cn(
                "relative z-10 grid size-10 place-items-center rounded-full border bg-white shadow-[0_1px_2px_rgba(16,24,40,0.06),0_4px_12px_-6px_rgba(16,24,40,0.18)] dark:bg-card",
                LINE,
                i === 2 ? "border-[#16a34a]/40 text-[#15803d] dark:text-[#4ade80]" : INK,
              )}
            >
              {icon}
            </span>
            <div className="md:mt-6 md:pr-6">
              <p className={cn("text-xs tabular-nums", MUTED)}>{i + 1} / 3</p>
              <p className={cn("mt-1 text-[1.05rem] font-medium", INK)}>{t}</p>
              <p className={cn("mt-2 max-w-sm text-sm leading-relaxed", MUTED)}>{d}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function Closing() {
  return (
    <section className="relative overflow-hidden rounded-2xl bg-[#0b0b0c] px-6 py-16 text-center text-white sm:py-20">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-[radial-gradient(60%_100%_at_50%_100%,rgba(127,211,90,0.14),transparent)]"
      />
      <h2 className="font-display relative mx-auto max-w-2xl text-[clamp(2.2rem,5vw,3.6rem)] leading-[1.05] [text-wrap:balance]">
        {tt("Paper-trade the one rule that held.")}
      </h2>
      <p className="relative mx-auto mt-4 max-w-xl text-[0.95rem] leading-relaxed text-white/70">
        {tt("The ORB breakout turned ₹2 lakh into ₹5,17,940 from 2020 and was positive in all 7 years. Watch it live before risking a rupee.")}
      </p>
      <div className="relative mt-8 flex flex-wrap justify-center gap-3">
        <Link
          to="/scanner"
          className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-[#0b0b0c] hover:-translate-y-0.5"
        >
          {tt("Open the ORB scanner")} <ArrowRight className="size-4" />
        </Link>
        <Link
          to="/guide"
          className="inline-flex items-center gap-2 rounded-full border border-white/25 px-5 py-2.5 text-sm text-white/90 hover:bg-white/5"
        >
          {tt("How it works")}
        </Link>
      </div>
    </section>
  )
}
