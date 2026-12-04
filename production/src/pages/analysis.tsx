import { AnimatePresence, motion } from "motion/react"
import { Check, Info, Search, TriangleAlert } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { useSearchParams } from "react-router"

import { Signed, Stagger, rise } from "@/components/dash/motion"
import { Panel, Stillness } from "@/components/dash/panel"
import { Hero } from "@/components/layout"
import { FIELD, FIELD_LABEL, RsiBar, Segmented } from "@/components/mc"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { BoardRow } from "@/lib/board"
import { Gfs15Analysis, OrbAnalysis, RulesSummary, type RulesResponse } from "@/components/analysis/rules"
import { StockChart } from "@/components/analysis/stock-chart"
import { pct, price } from "@/lib/format"
import { cn } from "@/lib/utils"
import { fetchCached, FRESH_MS } from "@/lib/store"

/* aitrader/analyze.py analyse_stock: one stock, every view the project has. */

interface Point {
  label: string
  value: string
  note: string
  flag: "good" | "warn" | "info" | string
}
interface Analysis {
  ok: boolean
  error?: string
  sym: string
  alternatives: { sym: string; name: string }[] | string[]
  row: BoardRow
  scan?: {
    ok: boolean
    in_play?: boolean
    why?: string
    as_of?: string
    plan?: { side: string; status: string; state: string; entry: number; stop: number; target: number }
  }
  verdict: { trend: string; action: string; headline: string; reasons: string[]; watch_out: string[]; levels: Record<string, number> }
  points: { title: string; items: Point[] }[]
  mc?: {
    ok: boolean
    days: number
    n: number
    c0: number
    stop: number
    target: number
    fan: Record<"p5" | "p25" | "p50" | "p75" | "p95", number[]>
    final: Record<string, number>
    p_up: number
    vol_annual: number
    result: { target: number; stop: number; neither: number; days_target: number; days_stop: number; ev: number; ev_pct: number; win: number }
    from: string
  }
  season?: {
    months: { mon: string; n: number; ex: number; beat: number; verdict: string }[]
    years: string
    current: string
    next: string
    summary: string
  }
  built: string
}

export function Analysis() {
  const [params, setParams] = useSearchParams()
  const sym = (params.get("sym") ?? "").toUpperCase()
  const [q, setQ] = useState(sym)
  const [hold, setHold] = useState({
    avg: params.get("avg") ?? "",
    qty: params.get("qty") ?? "",
    side: (params.get("side") === "short" ? "short" : "long") as "long" | "short",
  })
  const [names, setNames] = useState<Record<string, string>>({})
  const [focus, setFocus] = useState(false)
  const [data, setData] = useState<Analysis>()
  const [busy, setBusy] = useState(false)
  const reqId = useRef(0)

  useEffect(() => {
    fetchCached<Record<string, string>>("/api/symbols", 24 * 3600_000, 30_000, (v) => !!v && Object.keys(v).length > 0)
      .then(setNames)
      .catch(() => {})
  }, [])

  // analyse whenever the URL changes: ?sym=…[&avg=…&qty=…&side=…]
  const query = params.toString()
  useEffect(() => {
    if (!sym) return
    const id = ++reqId.current
    setBusy(true)
    fetchCached<Analysis>(`/api/analyze?${query}`, FRESH_MS, 120_000)
      .then((d) => id === reqId.current && setData(d))
      .catch((e) => id === reqId.current && setData({ ok: false, error: e instanceof Error ? e.message : String(e) } as Analysis))
      .finally(() => id === reqId.current && setBusy(false))
  }, [sym, query])

  // ORB + GFS 15m for the resolved symbol (a company name resolves in the main analysis first)
  const [rules, setRules] = useState<RulesResponse>()
  const resolved = data?.ok ? data.sym : null
  useEffect(() => {
    setRules(undefined)
    if (!resolved) return
    let alive = true
    fetchCached<RulesResponse>(`/api/analyze/rules?sym=${encodeURIComponent(resolved)}`, FRESH_MS, 120_000)
      .then((r) => alive && setRules(r))
      .catch(
        (e) =>
          alive &&
          setRules({
            ok: false,
            sym: resolved,
            built: "",
            orb: { ok: false, why: String(e) },
            orb_record: { ok: false, why: String(e) },
            gfs15: { ok: false, why: String(e) },
          }),
      )
    return () => {
      alive = false
    }
  }, [resolved])

  const suggestions = useMemo(() => {
    const t = q.trim().toUpperCase()
    if (t.length < 2) return []
    const out: [string, string][] = []
    for (const [s, n] of Object.entries(names)) {
      if (s.startsWith(t) || n.toUpperCase().includes(t)) out.push([s, n])
      if (out.length >= 8) break
    }
    return out
  }, [q, names])

  const go = (s: string) => {
    setQ(s)
    setFocus(false)
    setParams(Number(hold.avg) > 0 ? { sym: s, avg: hold.avg, qty: hold.qty || "0", side: hold.side } : { sym: s })
  }

  return (
    <>
      <Hero bold="One stock," light="every angle.">
        Trend, returns against NIFTY, levels, risk, liquidity, market mood, events and seasonality, plus where each of the project's strategies stands
        on it today and a 20-day range of likely prices. Information, not advice.
      </Hero>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (q.trim()) go(suggestions[0]?.[0] && !names[q.trim().toUpperCase()] ? suggestions[0][0] : q.trim().toUpperCase())
        }}
        className="mc-card relative z-20 mb-4 flex flex-wrap items-end gap-x-3 gap-y-3 px-3.5 py-3"
      >
        <div className="relative w-72 space-y-1">
          <label htmlFor="an-q" className={FIELD_LABEL}>
            NSE symbol or company name
          </label>
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="an-q"
              value={q}
              autoComplete="off"
              placeholder="RELIANCE, Vadilal…"
              onFocus={() => setFocus(true)}
              onBlur={() => setTimeout(() => setFocus(false), 150)}
              onChange={(e) => setQ(e.target.value)}
              className={cn(FIELD, "pl-7")}
            />
          </div>
          <AnimatePresence>
            {focus && suggestions.length > 0 && (
              <motion.ul
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className="mc-card-sm absolute top-full right-0 left-0 mt-1 max-h-72 overflow-auto py-1 text-xs"
              >
                {suggestions.map(([s, n]) => (
                  <li key={s}>
                    <button type="button" onMouseDown={() => go(s)} className="flex w-full gap-2 px-2.5 py-1.5 text-left hover:bg-accent">
                      <b className="font-heading">{s}</b>
                      <span className="truncate text-muted-foreground">{n}</span>
                    </button>
                  </li>
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        </div>
        <span aria-hidden className="hidden h-8 w-0.5 self-center rounded-full bg-border lg:block" />
        <Segmented
          id="hs"
          label="If you hold it"
          value={hold.side}
          onChange={(side) => setHold({ ...hold, side })}
          options={
            [
              ["long", "Long"],
              ["short", "Short"],
            ] as const
          }
        />
        {(
          [
            ["avg", "Your average ₹"],
            ["qty", "Quantity"],
          ] as const
        ).map(([k, label]) => (
          <div key={k} className="w-24 space-y-1">
            <label htmlFor={`an-${k}`} className={FIELD_LABEL}>
              {label}
            </label>
            <Input
              id={`an-${k}`}
              type="number"
              min={0}
              value={hold[k]}
              onChange={(e) => setHold({ ...hold, [k]: e.target.value })}
              className={cn(FIELD, "px-2 text-right tabular-nums")}
            />
          </div>
        ))}
        <button
          type="submit"
          className="font-heading mb-0.5 ml-auto flex items-center gap-1.5 rounded-full border-2 border-[var(--outline)] bg-foreground px-4 py-1.5 text-xs font-bold text-background shadow-[3px_3px_0_0_var(--outline)]"
        >
          <Search aria-hidden className={cn("size-3.5", busy && "animate-pulse")} /> Analyse
        </button>
      </form>

      {!sym ? (
        <Stillness>Type a symbol or a company name. Any stock symbol on the other pages opens here too.</Stillness>
      ) : busy && !data ? (
        <Stillness>Analysing {sym}… (a few seconds)</Stillness>
      ) : data && !data.ok ? (
        <Stillness>
          {data.error ?? "Not found."}
          {Array.isArray(data.alternatives) && data.alternatives.length > 0 && (
            <span className="mt-2 flex flex-wrap justify-center gap-1.5">
              {data.alternatives.map((a) => {
                const s = typeof a === "string" ? a : a.sym
                return (
                  <button
                    key={s}
                    onClick={() => go(s)}
                    className="font-heading rounded-full border-2 border-[var(--outline)] px-2.5 py-0.5 text-xs font-semibold hover:bg-mustard"
                  >
                    {s}
                  </button>
                )
              })}
            </span>
          )}
        </Stillness>
      ) : data ? (
        <Report d={data} busy={busy} rules={rules} />
      ) : null}
    </>
  )
}

const FLAG = {
  good: { icon: Check, cls: "text-olive" },
  warn: { icon: TriangleAlert, cls: "text-loss" },
  info: { icon: Info, cls: "text-muted-foreground" },
} as const

function Report({ d, busy, rules }: { d: Analysis; busy: boolean; rules?: RulesResponse }) {
  const r = d.row
  const div = r.rsidiv?.w5ot
  const action = d.verdict.action
  const states: { k: string; v: string; note?: string }[] = [
    { k: "EMA 9/21 + RSI 50", v: r.ema?.state ?? "—", note: r.ema?.ret != null ? `${pct(r.ema.ret, 1)} over ${r.ema.days} days` : undefined },
    { k: "Golden cross 50/200", v: r.golden?.state ?? "—", note: r.golden ? `50 vs 200-day ${pct(r.golden.gap, 1)}` : undefined },
    { k: "RSI vs its average", v: r.rsima?.state ?? "—", note: r.rsima ? `RSI ${r.rsima.rsi} · avg ${r.rsima.ma}` : undefined },
    {
      k: "RSI-Div weekly (w5ot)",
      v: div?.state ?? "—",
      note: div?.score != null ? `strength ${div.score}` : div?.ret != null ? pct(div.ret, 1) : undefined,
    },
    { k: "Swing (double bottom)", v: r.swing?.["5"]?.state ?? "—" },
    {
      k: "ORB today",
      v: d.scan?.plan ? d.scan.plan.state : d.scan?.in_play ? "in play" : "not in play",
      note: d.scan?.plan ? `${d.scan.plan.side.toLowerCase()} · ${d.scan.plan.status}` : d.scan?.why || undefined,
    },
  ]

  return (
    <Stagger key={d.sym + d.built} className={cn("flex flex-col gap-4 transition-opacity", busy && "opacity-60")}>
      {/* who, price, verdict */}
      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr] [&>*]:min-w-0">
        <motion.section variants={rise} className="mc-card flex flex-col gap-2 p-4">
          <p className="eyebrow">
            {r.industry} {r.lot ? `· F&O lot ${r.lot}` : ""}
          </p>
          <h2 className="font-heading text-3xl leading-none font-bold tracking-tight">{d.sym}</h2>
          <p className="text-sm text-muted-foreground">{r.name}</p>
          <p className="font-heading text-2xl font-semibold tabular-nums">
            {price(r.close)}{" "}
            <Signed value={r.chg} className="text-base">
              {pct(r.chg, 2)}
            </Signed>
          </p>
          <div className="grid grid-cols-3 gap-2 pt-1">
            {(["m", "w", "d"] as const).map((tf) => (
              <div key={tf}>
                <p className="eyebrow !text-[0.55rem]">{tf === "m" ? "Monthly" : tf === "w" ? "Weekly" : "Daily"} RSI</p>
                <RsiBar v={r.gfs?.[tf] ?? null} label={`${tf === "m" ? "Monthly" : tf === "w" ? "Weekly" : "Daily"} RSI`} />
              </div>
            ))}
          </div>
          <p className="mt-auto text-[0.68rem] text-muted-foreground">
            Close of {r.day} · beta {r.beta ?? "—"} · {pct(r.hi52, 1)} from the 52-week high · built {d.built}
          </p>
        </motion.section>

        <motion.section variants={rise} className="mc-card flex flex-col gap-2 p-4">
          <div className="flex items-center gap-3">
            <span
              className={cn(
                "font-heading rounded-full border-2 border-[var(--outline)] px-3 py-1 text-sm font-bold tracking-wide shadow-[2px_2px_0_0_var(--outline)]",
                action.includes("NO") || action.includes("WAIT") ? "bg-card" : "bg-mustard text-[#2e2419]",
              )}
            >
              {action}
            </span>
            <span className="eyebrow">trend {d.verdict.trend}</span>
          </div>
          <p className="font-heading text-lg leading-snug font-semibold">{d.verdict.headline}</p>
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {d.verdict.reasons.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          {d.verdict.watch_out.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-dashed border-loss/60 bg-loss/10 px-3 py-2 text-xs">
              {d.verdict.watch_out.map((x) => (
                <li key={x} className="flex gap-1.5">
                  <TriangleAlert aria-hidden className="mt-0.5 size-3 shrink-0 text-loss" /> {x}
                </li>
              ))}
            </ul>
          )}
          {Object.keys(d.verdict.levels).length > 0 && (
            <p className="flex flex-wrap gap-x-4 text-xs tabular-nums">
              {Object.entries(d.verdict.levels).map(([k, v]) => (
                <span key={k}>
                  <span className="text-muted-foreground">{k}</span> {price(v)}
                </span>
              ))}
            </p>
          )}
        </motion.section>
      </div>

      {/* where each strategy stands */}
      <motion.div variants={rise} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {states.map((s) => (
          <div key={s.k} className="mc-card px-3 py-2">
            <p className="eyebrow !text-[0.55rem]">{s.k}</p>
            <p className="font-heading text-base font-bold capitalize">{s.v}</p>
            {s.note && (
              <p className="truncate text-[0.68rem] text-muted-foreground" title={s.note}>
                {s.note}
              </p>
            )}
          </div>
        ))}
      </motion.div>

      {/* the stock's chart with RSI, its last three lows and where RSI is moving */}
      <StockChart sym={d.sym} />

      {/* the two intraday rule sets on this stock */}
      <motion.section variants={rise} className="flex flex-col gap-3">
        <div>
          <p className="eyebrow">Intraday rules · paper only</p>
          <h3 className="font-heading text-xl font-bold tracking-tight">ORB and GFS 15m on {d.sym}</h3>
        </div>
        <RulesSummary data={rules} />
      </motion.section>
      <OrbAnalysis data={rules} />
      <Gfs15Analysis
        data={rules}
        dailyHist={
          (r.gfs as unknown as { long?: { swing?: { hist?: { n: number; win: number | null; avg: number | null } } } })?.long?.swing?.hist ?? null
        }
      />

      {/* the points, three across */}
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {d.points.map((p) => (
          <motion.div key={p.title} variants={rise}>
            <Panel title={p.title}>
              <ul className="space-y-1.5">
                {p.items.map((it) => {
                  const f = FLAG[it.flag as keyof typeof FLAG] ?? FLAG.info
                  return (
                    <li key={it.label}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <p tabIndex={0} className="flex items-baseline justify-between gap-2 text-xs outline-none">
                            <span className="flex items-center gap-1.5">
                              <f.icon aria-label={it.flag} className={cn("size-3 shrink-0 translate-y-0.5", f.cls)} />
                              {it.label}
                            </span>
                            <span className="font-medium tabular-nums">{it.value}</span>
                          </p>
                        </TooltipTrigger>
                        <TooltipContent className="max-w-72 text-xs">{it.note}</TooltipContent>
                      </Tooltip>
                    </li>
                  )
                })}
              </ul>
            </Panel>
          </motion.div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        {d.mc?.ok && (
          <motion.div variants={rise}>
            <Fan mc={d.mc} />
          </motion.div>
        )}
        {d.season && (
          <motion.div variants={rise}>
            <Season s={d.season} />
          </motion.div>
        )}
      </div>
    </Stagger>
  )
}

/** Monte Carlo: the range of prices over the next N days, from resampled past returns. */
function Fan({ mc }: { mc: NonNullable<Analysis["mc"]> }) {
  const [hv, setHv] = useState<number | null>(null)
  const W = 560
  const H = 200
  const P = { l: 6, r: 80, t: 10, b: 18 }
  const n = mc.fan.p50.length
  const all = [...mc.fan.p5, ...mc.fan.p95, mc.stop, mc.target]
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const x = (i: number) => P.l + (i / (n - 1)) * (W - P.l - P.r)
  const y = (v: number) => P.t + (1 - (v - lo) / (hi - lo || 1)) * (H - P.t - P.b)
  const band = (a: number[], b: number[]) =>
    `M${a.map((v, i) => `${x(i)},${y(v)}`).join("L")}L${b.map((_, i) => `${x(n - 1 - i)},${y(b[n - 1 - i])}`).join("L")}Z`
  const line = (a: number[]) => `M${a.map((v, i) => `${x(i)},${y(v)}`).join("L")}`
  const res = mc.result
  return (
    <Panel eyebrow={`${mc.n.toLocaleString("en-IN")} paths from returns since ${mc.from}`} title={`Next ${mc.days} trading days`} dot="olive">
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full cursor-crosshair"
          role="img"
          aria-label={`Monte Carlo price range over ${mc.days} days`}
          onPointerMove={(e) => {
            const b = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
            const px = ((e.clientX - b.left) / b.width) * W
            setHv(Math.max(0, Math.min(n - 1, Math.round(((px - P.l) / (W - P.l - P.r)) * (n - 1)))))
          }}
          onPointerLeave={() => setHv(null)}
        >
          <motion.path
            d={band(mc.fan.p5, mc.fan.p95)}
            fill="var(--tan)"
            opacity={0.45}
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.45 }}
            transition={{ duration: 0.8 }}
          />
          <motion.path
            d={band(mc.fan.p25, mc.fan.p75)}
            fill="var(--mustard)"
            opacity={0.45}
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.45 }}
            transition={{ duration: 0.8, delay: 0.2 }}
          />
          <motion.path
            d={line(mc.fan.p50)}
            fill="none"
            stroke="var(--foreground)"
            strokeWidth={2}
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.2 }}
          />
          {[
            { v: mc.target, c: "var(--gain)" },
            { v: mc.stop, c: "var(--loss)" },
          ].map((l, i) => (
            <line key={i} x1={P.l} x2={W - P.r} y1={y(l.v)} y2={y(l.v)} stroke={l.c} strokeWidth={1.5} strokeDasharray="5 3" />
          ))}
          {spread(
            [
              { y: y(mc.target), text: `target ${mc.target.toFixed(0)}`, ink: "var(--foreground)" },
              { y: y(mc.stop), text: `stop ${mc.stop.toFixed(0)}`, ink: "var(--foreground)" },
              { y: y(mc.final.p95), text: `top 5% ${mc.final.p95.toFixed(0)}`, ink: "var(--muted-foreground)" },
              { y: y(mc.final.p50), text: `middle ${mc.final.p50.toFixed(0)}`, ink: "var(--muted-foreground)" },
              { y: y(mc.final.p5), text: `bottom 5% ${mc.final.p5.toFixed(0)}`, ink: "var(--muted-foreground)" },
            ],
            12,
          ).map((l) => (
            <text key={l.text} x={W - P.r + 5} y={l.y} dy="0.35em" fontSize={9.5} fill={l.ink}>
              {l.text}
            </text>
          ))}
          {hv != null && (
            <g>
              <line x1={x(hv)} x2={x(hv)} y1={P.t} y2={H - P.b} stroke="var(--foreground)" strokeDasharray="2 3" />
              {(["p5", "p25", "p50", "p75", "p95"] as const).map((k) => (
                <circle
                  key={k}
                  cx={x(hv)}
                  cy={y(mc.fan[k][hv])}
                  r={k === "p50" ? 3.5 : 2.5}
                  fill="var(--card)"
                  stroke="var(--foreground)"
                  strokeWidth={1.2}
                />
              ))}
            </g>
          )}
          <text x={P.l} y={H - 4} fontSize={9.5} fill="var(--muted-foreground)">
            today
          </text>
          <text x={W - P.r} y={H - 4} fontSize={9.5} textAnchor="end" fill="var(--muted-foreground)">
            day {mc.days}
          </text>
        </svg>
        {hv != null && (
          <div
            className="mc-card-sm pointer-events-none absolute top-2 w-60 px-3 py-2 text-[0.7rem] leading-snug"
            style={x(hv) / W > 0.5 ? { right: `calc(${100 - (x(hv) / W) * 100}% + 12px)` } : { left: `calc(${(x(hv) / W) * 100}% + 12px)` }}
          >
            <p className="font-heading text-xs font-bold">{hv === 0 ? "Today" : `After ${hv} trading day${hv > 1 ? "s" : ""}`}</p>
            <p>
              Middle path: <b>₹{mc.fan.p50[hv].toFixed(1)}</b> ({pctOf(mc.fan.p50[hv], mc.c0)} from today's ₹{mc.c0.toFixed(1)})
            </p>
            <p>
              Half of the paths end between ₹{mc.fan.p25[hv].toFixed(0)} and ₹{mc.fan.p75[hv].toFixed(0)} (mustard band).
            </p>
            <p>
              9 in 10 end between ₹{mc.fan.p5[hv].toFixed(0)} and ₹{mc.fan.p95[hv].toFixed(0)} (light band).
            </p>
            <p className="mt-1 opacity-75">
              Each path replays the stock's own past daily moves in random order: a range of what is plausible, not a forecast.
            </p>
          </div>
        )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <li className="flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-mustard/60" /> middle half of paths
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-tan/60" /> 90% of paths
        </li>
      </ul>
      <dl className="grid grid-cols-4 gap-2 text-xs">
        {[
          ["Target first", `${res.target}%`, `~${res.days_target} days`],
          ["Stop first", `${res.stop}%`, `~${res.days_stop} days`],
          ["Neither", `${res.neither}%`, `in ${mc.days} days`],
          ["Ends higher", `${mc.p_up}%`, `vol ${mc.vol_annual}%/yr`],
        ].map(([k, v, n]) => (
          <div key={k}>
            <dt className="eyebrow !text-[0.55rem]">{k}</dt>
            <dd className="font-heading text-lg font-bold tabular-nums">{v}</dd>
            <dd className="text-[0.65rem] text-muted-foreground">{n}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[0.7rem] text-muted-foreground">
        Stop {price(mc.stop)}, target {price(mc.target)}. Expected value {pct(res.ev_pct, 2)} a share: resampled history, not a forecast.
      </p>
    </Panel>
  )
}

const pctOf = (v: number, base: number) => {
  const p = ((v - base) / base) * 100
  return `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(1)}%`
}

/** Push labels apart vertically so none sit closer than `gap` px. */
function spread<T extends { y: number }>(labels: T[], gap: number): T[] {
  const out = [...labels].sort((a, b) => a.y - b.y).map((l) => ({ ...l }))
  for (let i = 1; i < out.length; i++) if (out[i].y - out[i - 1].y < gap) out[i].y = out[i - 1].y + gap
  return out
}

/** Average return vs NIFTY by calendar month, diverging around zero. */
function Season({ s }: { s: NonNullable<Analysis["season"]> }) {
  const max = Math.max(0.5, ...s.months.map((m) => Math.abs(m.ex)))
  return (
    <Panel eyebrow={`${s.years} · vs NIFTY`} title="Seasonality" dot="tan">
      <div className="flex h-36 items-stretch gap-1">
        {s.months.map((m, i) => {
          const h = (Math.abs(m.ex) / max) * 50
          const up = m.ex >= 0
          return (
            <Tooltip key={m.mon}>
              <TooltipTrigger asChild>
                <div
                  tabIndex={0}
                  className={cn("relative flex-1 rounded-md outline-none", m.mon === s.current && "bg-mustard/25 ring-2 ring-mustard")}
                >
                  <div className="absolute inset-x-0 top-1/2 h-px bg-muted-foreground/60" />
                  <motion.div
                    className="absolute inset-x-1 rounded-[3px]"
                    style={{ background: up ? "var(--gain)" : "var(--loss)", [up ? "bottom" : "top"]: "50%" }}
                    initial={{ height: 0 }}
                    animate={{ height: `${h}%` }}
                    transition={{ type: "spring", stiffness: 90, damping: 14, delay: 0.2 + i * 0.03 }}
                  />
                  <span className="absolute inset-x-0 -bottom-0.5 text-center text-[0.6rem] text-muted-foreground">{m.mon.slice(0, 1)}</span>
                </div>
              </TooltipTrigger>
              <TooltipContent className="text-xs">
                {m.mon}: {pct(m.ex, 1)} vs NIFTY on average, beat it in {m.beat}% of {m.n} years
                {m.verdict !== "none" ? ` · ${m.verdict}` : " · no reliable pattern"}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">{s.summary}</p>
    </Panel>
  )
}
