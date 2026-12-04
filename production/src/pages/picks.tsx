import { motion } from "motion/react"
import { useEffect, useState } from "react"

import { Signed, Stagger, rise } from "@/components/dash/motion"
import { Panel, Stillness } from "@/components/dash/panel"
import { Hero } from "@/components/layout"
import { StockLink, Tile } from "@/components/mc"
import { EvidenceBadge, IndicesStrip, WhyList } from "@/components/picks/picks"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { dataOf, fetchJson, usePoll } from "@/lib/api"
import { pct, price } from "@/lib/format"
import { HORIZON, type PickDay, type PicksResponse } from "@/lib/picks"
import { cn } from "@/lib/utils"
import { FRESH_MS } from "@/lib/store"

/** Every pick of a day with all its reasons, past days, and how the picks did since. */
export function Picks() {
  const r = usePoll<PicksResponse>("/api/picks", FRESH_MS)
  const data = dataOf(r)
  const [day, setDay] = useState<string | null>(null)
  const [past, setPast] = useState<PickDay | null>(null)

  useEffect(() => {
    if (!day || day === data?.picks?.date) {
      setPast(null)
      return
    }
    fetchJson<{ ok: boolean; picks: PickDay }>(`/api/picks?day=${day}`, {}, 20_000)
      .then((d) => setPast(d.picks))
      .catch(() => setPast(null))
  }, [day, data?.picks?.date])

  const shown = past ?? data?.picks
  const rec = data?.record

  return (
    <>
      <Hero bold="The picks," light="explained.">
        Every day the server applies the project's rules to every stock and ranks what passes by how well each rule tested: a tested edge (ORB)
        outranks a thin one (GFS), which outranks a screen that was never backtested. It suggests; it never trades. Each pick is kept, so the record
        below shows what they did next against NIFTY.
      </Hero>

      {!data ? (
        <Stillness>{r.state === "offline" ? r.error : "Loading the picks…"}</Stillness>
      ) : (
        <Stagger className="flex flex-col gap-4">
          <motion.div variants={rise} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="eyebrow">Day</span>
            <span className="text-[0.7rem] text-muted-foreground">
              {shown ? `board ${shown.asof ?? "—"} · built ${shown.built ?? "—"}${shown.today_built ? ` · intraday ${shown.today_built}` : ""}` : ""}
            </span>
            {data.days
              .slice()
              .reverse()
              .map((d) => (
                <button
                  key={d}
                  onClick={() => setDay(d)}
                  className={cn(
                    "font-heading rounded-full border-2 border-[var(--outline)] px-2.5 py-0.5 font-semibold",
                    (day ?? data.picks?.date) === d ? "bg-mustard text-[#2e2419]" : "bg-card hover:bg-accent",
                  )}
                >
                  {d.slice(5)}
                </button>
              ))}
          </motion.div>

          <div className="grid items-start gap-4 xl:grid-cols-3">
            {(["today", "swing", "long"] as const).map((h) => {
              const list = shown?.[h] ?? []
              return (
                <motion.div key={h} variants={rise}>
                  <Panel eyebrow={HORIZON[h].sub} title={`${HORIZON[h].title} · ${list.length}`}>
                    {list.length === 0 ? (
                      <Stillness>{HORIZON[h].empty}</Stillness>
                    ) : (
                      <ol className="space-y-3">
                        {list.map((p, i) => (
                          <li key={p.sym} className="rounded-xl border border-border bg-card/60 p-2.5">
                            <p className="flex items-center gap-2">
                              <span className="font-heading grid size-5 place-items-center rounded-full bg-foreground text-[0.6rem] font-bold text-background">
                                {i + 1}
                              </span>
                              <StockLink sym={p.sym} />
                              <EvidenceBadge e={p.evidence} evidence={data.evidence} />
                              <span className="font-heading ml-auto text-sm font-bold tabular-nums">{p.score} pts</span>
                            </p>
                            <p className="mb-1 truncate pl-7 text-[0.68rem] text-muted-foreground">
                              {p.name} · {price(p.close)}
                            </p>
                            <div className="pl-7">
                              <WhyList p={p} />
                              {p.plan?.exit_rule && <p className="mt-1 text-[0.68rem] text-muted-foreground">{p.plan.exit_rule}</p>}
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </Panel>
                </motion.div>
              )
            })}
          </div>

          <IndicesStrip list={shown?.indices ?? []} full />

          {rec && (
            <motion.div variants={rise}>
              <Panel eyebrow="Top 3 short- and long-term picks of each saved day, close then vs the latest close" title="Track record" dot="olive">
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {(["swing", "long"] as const).map((h) => (
                    <Tile
                      key={h}
                      value={rec.summary[h].picks ? pct(rec.summary[h].avg, 1) : "—"}
                      label={`${HORIZON[h].title}, avg since pick`}
                      note={
                        rec.summary[h].picks
                          ? `${rec.summary[h].picks} picks · ${rec.summary[h].won}% up · vs NIFTY ${pct(rec.summary[h].vs_nifty, 2)}`
                          : "fills from the next trading day"
                      }
                    />
                  ))}
                  <Tile value={rec.summary.today.targets} label="Intraday targets hit" note={`of ${rec.summary.today.picks} finished ORB picks`} />
                  <Tile value={rec.summary.today.stops} label="Intraday stops hit" note="paper only" />
                </div>
                {rec.rows.length === 0 ? (
                  <Stillness>Nothing to compare yet: a pick needs at least one more daily close.</Stillness>
                ) : (
                  <div className="-mx-2 max-h-96 overflow-auto">
                    <Table>
                      <TableHeader className="sticky top-0 bg-card [&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
                        <TableRow className="hover:bg-transparent">
                          {["Picked", "Horizon", "Stock", "Score", "Close then", "Now", "Since", "NIFTY", "vs NIFTY"].map((x) => (
                            <TableHead key={x} className="eyebrow h-7">
                              {x}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rec.rows
                          .slice()
                          .reverse()
                          .map((x) => (
                            <TableRow key={x.day + x.horizon + x.sym} className="text-xs [&>td]:py-1">
                              <TableCell className="tabular-nums">{x.day}</TableCell>
                              <TableCell>{HORIZON[x.horizon].title}</TableCell>
                              <TableCell>
                                <StockLink sym={x.sym} />
                              </TableCell>
                              <TableCell className="tabular-nums">{x.score}</TableCell>
                              <TableCell className="tabular-nums">{price(x.from)}</TableCell>
                              <TableCell className="tabular-nums">{price(x.now)}</TableCell>
                              <TableCell>
                                <Signed value={x.ret}>{pct(x.ret, 2)}</Signed>
                              </TableCell>
                              <TableCell className="tabular-nums text-muted-foreground">{pct(x.nifty, 2)}</TableCell>
                              <TableCell>
                                <Signed value={x.vs_nifty}>{pct(x.vs_nifty, 2)}</Signed>
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
                <p className="text-[0.7rem] text-muted-foreground">
                  A handful of days proves nothing either way. Judge the agent after months, the same way the roadmap judges a strategy.
                </p>
              </Panel>
            </motion.div>
          )}
        </Stagger>
      )}
    </>
  )
}
