import { useReducedMotion } from "motion/react"
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import type { Journal } from "@/lib/api"
import { clock, pct } from "@/lib/format"
import { Panel, Stillness } from "./panel"

interface Point {
  n: number
  cum: number
  sym?: string
  net?: number
  at?: string
}

/** Running sum of net % over closed paper trades, in the order they closed. */
export function Equity({ journal }: { journal?: Journal }) {
  const reduce = useReducedMotion()
  const closed = (journal?.trades ?? [])
    .filter((t) => t.status === "closed" && t.net != null && t.exit_time)
    .sort((a, b) => (a.exit_time! < b.exit_time! ? -1 : 1))

  let cum = 0
  const points: Point[] = [{ n: 0, cum: 0 }]
  closed.forEach((t, i) => {
    cum += t.net!
    points.push({ n: i + 1, cum: +cum.toFixed(3), sym: t.sym, net: t.net!, at: t.exit_time! })
  })

  return (
    <Panel
      eyebrow="Forward test"
      title="Paper journal, net % added up"
      aside={
        closed.length > 0 && (
          <p className="text-right text-xs text-muted-foreground">
            sum of {closed.length} trades
            <br />
            <span className="font-heading text-xl font-semibold text-foreground tabular-nums">{pct(cum)}</span>
          </p>
        )
      }
    >
      {closed.length < 2 ? (
        <Stillness>
          {closed.length === 0
            ? "No paper trade has closed yet. The line starts once the first one does."
            : "One trade has closed. The line needs a second to have a shape."}
        </Stillness>
      ) : (
        <div className="min-h-48 w-full flex-1">
          <ResponsiveContainer width="100%" height="100%" minHeight={192}>
            <AreaChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
              <defs>
                <linearGradient id="ink" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--gain)" stopOpacity={0.28} />
                  <stop offset="100%" stopColor="var(--gain)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="1 5" strokeWidth={1.5} />
              <XAxis
                dataKey="n"
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                tickFormatter={(n) => (n === 0 ? "start" : `#${n}`)}
                minTickGap={24}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={52}
                tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                tickFormatter={(v: number) => pct(v, 1)}
              />
              <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeWidth={1.5} />
              <Tooltip
                cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1, strokeDasharray: "3 3" }}
                content={({ active, payload }) => {
                  const p = active && (payload?.[0]?.payload as Point | undefined)
                  if (!p) return null
                  return (
                    <div className="mc-card-sm min-w-40 px-3 py-2 text-xs">
                      {p.sym ? (
                        <>
                          <p className="font-medium">
                            #{p.n} · {p.sym}
                          </p>
                          <p className="text-muted-foreground">closed {clock(p.at)}</p>
                          <p className="mt-1.5 flex justify-between gap-4">
                            <span className="text-muted-foreground">this trade</span>
                            <span className="tabular-nums">{pct(p.net)}</span>
                          </p>
                        </>
                      ) : (
                        <p className="text-muted-foreground">start</p>
                      )}
                      <p className="flex justify-between gap-4">
                        <span className="text-muted-foreground">running sum</span>
                        <span className="tabular-nums">{pct(p.cum)}</span>
                      </p>
                    </div>
                  )
                }}
              />
              <Area
                type="linear"
                dataKey="cum"
                stroke="var(--gain)"
                strokeWidth={2}
                fill="url(#ink)"
                dot={false}
                activeDot={{ r: 5, fill: "var(--gain)", stroke: "var(--card)", strokeWidth: 2 }}
                isAnimationActive={!reduce}
                animationDuration={1600}
                animationEasing="ease-out"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="text-xs leading-relaxed text-muted-foreground">
        A sum of percentages, not an account balance: each trade is weighted the same. Charges are already taken off.
      </p>
    </Panel>
  )
}
