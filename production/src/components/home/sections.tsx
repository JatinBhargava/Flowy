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

export function SectionHead({ eyebrow, title, sub, link }: { eyebrow: string; title: string; sub?: string; link?: { to: string; label: string } }) {
  return (
    <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
      <div className="max-w-2xl">
        <p className={cn("text-sm font-medium", MUTED)}>{eyebrow}</p>
        <h2 className={cn("font-display mt-2 text-[clamp(2rem,4vw,3rem)] leading-[1.05] [text-wrap:balance]", INK)}>{title}</h2>
        {sub && <p className={cn("mt-3 text-[0.95rem] leading-relaxed", MUTED)}>{sub}</p>}
      </div>
      {link && (
        <Link to={link.to} className={cn("inline-flex items-center gap-1.5 text-sm font-medium hover:underline", INK)}>
          {link.label} <ArrowRight className="size-4" />
        </Link>
      )}
    </div>
  )
}

/** Four facts that define the product, as a hairline-ruled band of big numbers. */
export function Metrics() {
  const items: [string, string][] = [
    ["15", tt("trading ideas tested on up to 18 years of real prices")],
    ["1", tt("beat a random entry in all 7 years: the ORB breakout")],
    ["15 min", tt("between checks of every F&O stock in market hours")],
    ["₹0", tt("in real orders. Every trade here is on paper.")],
  ]
  return (
    <section className={cn("grid grid-cols-2 border-y lg:grid-cols-4", LINE)}>
      {items.map(([n, t], i) => (
        <div key={n} className={cn("px-2 py-8 sm:px-6", i > 0 && "lg:border-l", i % 2 === 1 && "border-l", i >= 2 && "border-t lg:border-t-0", LINE)}>
          <p className={cn("font-display text-[clamp(2.4rem,4vw,3.4rem)] leading-none", INK)}>{n}</p>
          <p className={cn("mt-3 max-w-[16rem] text-sm leading-relaxed", MUTED)}>{t}</p>
        </div>
      ))}
    </section>
  )
}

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
        eyebrow={p ? `${tt("Today")} · ${tt("daily board")} ${p.asof}` : tt("Today")}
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
      <SectionHead eyebrow={tt("How it works")} title={tt("Measured, then suggested.")} link={{ to: "/guide", label: tt("Read the full guide") }} />
      <div className="grid gap-5 md:grid-cols-3">
        {steps.map(([icon, t, d]) => (
          <div key={t} className={cn(CARD, "p-6")}>
            <span className={cn("grid size-10 place-items-center rounded-full border", LINE, INK)}>{icon}</span>
            <p className={cn("mt-5 font-medium", INK)}>{t}</p>
            <p className={cn("mt-2 text-sm leading-relaxed", MUTED)}>{d}</p>
          </div>
        ))}
      </div>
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
