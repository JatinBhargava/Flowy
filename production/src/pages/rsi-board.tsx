import { AnimatePresence, motion } from "motion/react"
import { ChevronDown, ExternalLink, RefreshCw } from "lucide-react"
import { Fragment, useEffect, useMemo, useState } from "react"
import { Link } from "react-router"

import { Ohlc } from "@/components/charts/ohlc"

import { Signed, Stagger, rise } from "@/components/dash/motion"
import { Panel, Stillness } from "@/components/dash/panel"
import { Hero } from "@/components/layout"
import { FIELD, FIELD_LABEL, RsiBar, Segmented, Tile } from "@/components/mc"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useBoard, type BoardRow } from "@/lib/board"
import { pct, price } from "@/lib/format"
import { fromLow, type FromLow } from "@/lib/rsi"
import { cn } from "@/lib/utils"
import { fetchCached } from "@/lib/store"

type Tf = "m" | "w" | "d"
const TF_NAME: Record<Tf, string> = { m: "Monthly", w: "Weekly", d: "Daily" }

interface Rule {
  zoneOn: boolean
  zoneTf: Tf
  lo: number
  hi: number
  aboveOn: boolean
  aboveTf: Tf
  above: number
  fnoOnly: boolean
  q: string
  // RSI moving up from its last lowest point (see lib/rsi.ts)
  riseOn: boolean
  riseTf: "d" | "w"
  lookback: number
  minRise: number
  count: number // how many of the last RSI lows to use
  higherLows: boolean // each low higher than the one before
}

// What was asked for: RSI 35–45 on the higher timeframe, daily RSI above 60.
const DEFAULT: Rule = {
  zoneOn: true,
  zoneTf: "w",
  lo: 35,
  hi: 45,
  aboveOn: true,
  aboveTf: "d",
  above: 60,
  fnoOnly: false,
  q: "",
  riseOn: true,
  riseTf: "d",
  lookback: 60,
  minRise: 3,
  count: 3,
  higherLows: true,
}

const PRESETS: { label: string; rule: Partial<Rule> }[] = [
  { label: "Weekly 35–45 + daily > 60", rule: { zoneOn: true, zoneTf: "w", lo: 35, hi: 45, aboveOn: true, aboveTf: "d", above: 60 } },
  { label: "Monthly 35–45 + daily > 60", rule: { zoneOn: true, zoneTf: "m", lo: 35, hi: 45, aboveOn: true, aboveTf: "d", above: 60 } },
  { label: "Daily 35–45", rule: { zoneOn: true, zoneTf: "d", lo: 35, hi: 45, aboveOn: false } },
  { label: "Daily > 60", rule: { zoneOn: false, aboveOn: true, aboveTf: "d", above: 60 } },
]

const KEY = "rsi-board-v2" // v2: the last-3-lows rule
const riseRuleOf = (r: Rule) => ({ lookback: r.lookback, minRise: r.minRise, count: r.count, higherLows: r.higherLows })
const rsiOf = (r: BoardRow, tf: Tf) => r.gfs?.[tf] ?? null

/** Stocks by RSI on monthly, weekly and daily candles: a zone on one timeframe, a level on another. */
export function RsiBoard() {
  const { board, error, loading, reload } = useBoard()
  const [rule, setRule] = useState<Rule>(() => {
    try {
      return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }
    } catch {
      return DEFAULT
    }
  })
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(rule)), [rule])
  const set = <K extends keyof Rule>(k: K, v: Rule[K]) => setRule((r) => ({ ...r, [k]: v }))

  const { hits: hitsAll, near: nearAll } = useMemo(() => {
    const rows = (board?.rows ?? []).filter((r) => !r.stale && (!rule.fnoOnly || r.lot) && (!rule.q || r.sym.includes(rule.q)))
    const zoneOk = (r: BoardRow, pad = 0) => {
      const v = rsiOf(r, rule.zoneTf)
      return !rule.zoneOn || (v != null && v >= rule.lo - pad && v <= rule.hi + pad)
    }
    const aboveOk = (r: BoardRow, pad = 0) => {
      const v = rsiOf(r, rule.aboveTf)
      return !rule.aboveOn || (v != null && v > rule.above - pad)
    }
    const sortTf = rule.aboveOn ? rule.aboveTf : rule.zoneTf
    const by = (a: BoardRow, b: BoardRow) => (rsiOf(b, sortTf) ?? 0) - (rsiOf(a, sortTf) ?? 0)
    const hits = rows.filter((r) => zoneOk(r) && aboveOk(r)).sort(by)
    const set = new Set(hits.map((r) => r.sym))
    // near: within 3 RSI points of passing both
    const near = rows.filter((r) => !set.has(r.sym) && zoneOk(r, 3) && aboveOk(r, 3)).sort(by)
    return { hits, near }
  }, [board, rule.zoneOn, rule.zoneTf, rule.lo, rule.hi, rule.aboveOn, rule.aboveTf, rule.above, rule.fnoOnly, rule.q])

  // the RSI series is not on the board: fetch it for the candidates only (cached), then test the rise
  const candidates = useMemo(() => [...hitsAll, ...nearAll.slice(0, 40)].map((r) => r.sym), [hitsAll, nearAll])
  const series = useSeries(candidates, rule.riseTf)
  const lows = useMemo(() => {
    const m = new Map<string, FromLow | null | undefined>()
    for (const sym of candidates) {
      const v = series.get(sym)
      m.set(sym, v === undefined ? undefined : v === null ? null : fromLow(v, riseRuleOf(rule)))
    }
    return m
  }, [series, candidates, rule.lookback, rule.minRise, rule.count, rule.higherLows])
  const keepRise = (r: BoardRow) => !rule.riseOn || lows.get(r.sym)?.rising === true
  const hits = hitsAll.filter(keepRise)
  const near = nearAll.filter(keepRise)
  const checking = rule.riseOn ? candidates.filter((c) => lows.get(c) === undefined).length : 0

  const describe = [
    rule.zoneOn && `${TF_NAME[rule.zoneTf].toLowerCase()} RSI ${rule.lo}–${rule.hi}`,
    rule.riseOn &&
      `${rule.riseTf === "d" ? "daily" : "weekly"} RSI up ${rule.minRise}+ from its last low${rule.higherLows ? `, last ${rule.count} lows rising` : ""}`,
    rule.aboveOn && `${TF_NAME[rule.aboveTf].toLowerCase()} RSI above ${rule.above}`,
  ]
    .filter(Boolean)
    .join(" and ")

  return (
    <>
      <Hero bold="RSI," light="by timeframe.">
        Every NIFTY 500 stock where {describe || "(no condition set)"}, from the daily board
        {board ? ` built ${board.built}, prices to ${board.asof}` : ""}. A screen, not a tested strategy: the GFS backtest of monthly / weekly / daily
        RSI rules found 77% winners but no edge over a random entry.
      </Hero>

      {/* the rule, one row */}
      <section className="mc-card mb-4 flex flex-wrap items-end gap-x-3 gap-y-3 px-3.5 py-3">
        <div className="flex flex-wrap gap-1.5 self-center">
          {PRESETS.map((p) => {
            const on = Object.entries(p.rule).every(([k, v]) => rule[k as keyof Rule] === v)
            return (
              <button
                key={p.label}
                onClick={() => setRule((r) => ({ ...r, ...p.rule }))}
                aria-pressed={on}
                className={cn(
                  "font-heading rounded-full border-2 border-[var(--outline)] px-3 py-1 text-xs font-semibold",
                  on ? "bg-mustard text-[#2e2419] shadow-[2px_2px_0_0_var(--outline)]" : "bg-card hover:bg-accent",
                )}
              >
                {p.label}
              </button>
            )
          })}
        </div>
        <span aria-hidden className="hidden h-8 w-0.5 self-center rounded-full bg-border xl:block" />

        <div className={cn("flex items-end gap-2", !rule.zoneOn && "opacity-50")}>
          <Switch checked={rule.zoneOn} onCheckedChange={(v) => set("zoneOn", v)} aria-label="Use the RSI zone" className="mb-1.5" />
          <Segmented
            id="ztf"
            label="RSI zone on"
            value={rule.zoneTf}
            onChange={(v) => set("zoneTf", v)}
            options={
              [
                ["m", "M"],
                ["w", "W"],
                ["d", "D"],
              ] as const
            }
          />
          <Num label="From" value={rule.lo} onChange={(v) => set("lo", v)} />
          <Num label="To" value={rule.hi} onChange={(v) => set("hi", v)} />
        </div>
        <div className={cn("flex items-end gap-2", !rule.aboveOn && "opacity-50")}>
          <Switch checked={rule.aboveOn} onCheckedChange={(v) => set("aboveOn", v)} aria-label="Use the RSI level" className="mb-1.5" />
          <Segmented
            id="atf"
            label="RSI above, on"
            value={rule.aboveTf}
            onChange={(v) => set("aboveTf", v)}
            options={
              [
                ["m", "M"],
                ["w", "W"],
                ["d", "D"],
              ] as const
            }
          />
          <Num label="Above" value={rule.above} onChange={(v) => set("above", v)} />
        </div>
        <div className="flex items-end gap-3">
          <div className="w-28 space-y-1">
            <label htmlFor="rb-q" className={FIELD_LABEL}>
              Symbol
            </label>
            <Input id="rb-q" value={rule.q} placeholder="Search" onChange={(e) => set("q", e.target.value.toUpperCase())} className={FIELD} />
          </div>
          <label className="mb-1.5 flex items-center gap-1.5 text-xs">
            <Switch checked={rule.fnoOnly} onCheckedChange={(v) => set("fnoOnly", v)} /> F&O only
          </label>
        </div>
        <div className={cn("flex items-end gap-2", !rule.riseOn && "opacity-50")}>
          <Switch checked={rule.riseOn} onCheckedChange={(v) => set("riseOn", v)} aria-label="RSI rising from its last low" className="mb-1.5" />
          <Segmented
            id="rtf"
            label="RSI up from low"
            value={rule.riseTf}
            onChange={(v) => set("riseTf", v)}
            options={
              [
                ["d", "D"],
                ["w", "W"],
              ] as const
            }
          />
          <Num label="Lows" value={rule.count} onChange={(v) => set("count", Math.max(1, Math.min(5, Math.round(v))))} />
          <Num label="In bars" value={rule.lookback} onChange={(v) => set("lookback", Math.max(5, Math.round(v)))} />
          <Num label="Up ≥" value={rule.minRise} onChange={(v) => set("minRise", v)} />
          <label className="mb-1.5 flex items-center gap-1.5 text-xs" title="Each of the last lows higher than the one before">
            <Switch checked={rule.higherLows} onCheckedChange={(v) => set("higherLows", v)} /> Higher lows
          </label>
        </div>
        <button
          onClick={reload}
          className="font-heading mb-0.5 ml-auto flex items-center gap-1.5 rounded-full border-2 border-[var(--outline)] bg-foreground px-3.5 py-1.5 text-xs font-bold text-background shadow-[3px_3px_0_0_var(--outline)]"
        >
          <RefreshCw aria-hidden className={cn("size-3.5", loading && "animate-spin")} /> Reload board
        </button>
      </section>

      {error && <div className="mc-card mb-4 border-dashed px-4 py-3 text-sm">{error}</div>}

      {!board ? (
        <Stillness>{loading ? "Loading the daily board (about 14 MB, a few seconds)…" : "No board."}</Stillness>
      ) : (
        <Stagger className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <motion.div variants={rise}>
              <Tile value={hits.length} label="Match" note={checking ? `checking ${checking} RSI lines…` : describe} />
            </motion.div>
            <motion.div variants={rise}>
              <Tile value={near.length} label="Within 3 points" note="almost there on both" />
            </motion.div>
            <motion.div variants={rise}>
              <Tile value={board.rows.length} label="Stocks on the board" note={`${board.missing} without data`} />
            </motion.div>
            <motion.div variants={rise}>
              <Tile value={board.asof.slice(5)} label="Daily close" note={`built ${board.built}`} />
            </motion.div>
          </div>

          <motion.div variants={rise}>
            <Panel eyebrow={describe} title={`${hits.length} stock${hits.length === 1 ? "" : "s"} match`}>
              <Rows
                rows={hits}
                rule={rule}
                lows={lows}
                empty={
                  checking
                    ? `Checking the RSI line of ${checking} stocks…`
                    : rule.riseOn && hitsAll.length
                      ? `${hitsAll.length} match the RSI levels, but their RSI is not moving up from its last low. Turn the rise off to see them.`
                      : "No stock matches right now. Try the monthly preset, or widen the zone."
                }
              />
            </Panel>
          </motion.div>
          <motion.div variants={rise}>
            <Panel eyebrow="Within 3 RSI points of both conditions" title="Close to matching" dot="tan">
              <Rows rows={near.slice(0, 40)} rule={rule} lows={lows} empty={checking ? "Checking…" : "None."} />
            </Panel>
          </motion.div>
        </Stagger>
      )}
    </>
  )
}

function Num({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="w-14 space-y-1">
      <span className={FIELD_LABEL}>{label}</span>
      <Input
        type="number"
        min={0}
        max={100}
        value={value}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v)) onChange(Math.max(0, Math.min(100, v)))
        }}
        className={cn(FIELD, "px-2 text-right font-medium tabular-nums")}
        aria-label={label}
      />
    </div>
  )
}

function Rows({ rows, rule, lows, empty }: { rows: BoardRow[]; rule: Rule; lows: Map<string, FromLow | null | undefined>; empty: string }) {
  // ?open=SYM opens that stock's chart on load (a link straight to a chart)
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(location.search).get("open"))
  if (!rows.length) return <Stillness>{empty}</Stillness>
  const zone = (tf: Tf) => (rule.zoneOn && rule.zoneTf === tf ? ([rule.lo, rule.hi] as [number, number]) : undefined)
  const tick = (tf: Tf) => (rule.aboveOn && rule.aboveTf === tf ? rule.above : undefined)
  const COLS = 12
  return (
    <div className="-mx-2 overflow-x-auto">
      <Table>
        <TableHeader className="[&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
          <TableRow className="hover:bg-transparent">
            {[
              "",
              "Stock",
              "Close",
              "Day",
              "Monthly RSI",
              "Weekly RSI",
              "Daily RSI",
              `${rule.riseTf === "d" ? "Daily" : "Weekly"} RSI from low`,
              "Daily RSI was",
              "EMA 9/21",
              "vs 52w high",
              "Industry",
            ].map((h, i) => (
              <TableHead key={i} className={cn("eyebrow h-7", i >= 2 && i <= 3 && "text-right")}>
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <Fragment key={r.sym}>
              <TableRow
                onClick={() => setOpen(open === r.sym ? null : r.sym)}
                aria-expanded={open === r.sym}
                className={cn("cursor-pointer text-xs hover:bg-accent/40 [&>td]:py-1", open === r.sym && "bg-accent/40")}
              >
                <TableCell className="w-6">
                  <motion.span className="inline-block" animate={{ rotate: open === r.sym ? 180 : 0 }}>
                    <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
                  </motion.span>
                </TableCell>
                <TableCell>
                  <span className="font-heading font-semibold tracking-wide">{r.sym}</span>
                  <span className="ml-1.5 text-muted-foreground">{r.lot ? "F&O" : ""}</span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{price(r.close)}</TableCell>
                <TableCell className="text-right">
                  <Signed value={r.chg} className="justify-end">
                    {pct(r.chg, 1)}
                  </Signed>
                </TableCell>
                {(["m", "w", "d"] as const).map((tf) => (
                  <TableCell key={tf}>
                    <RsiBar v={rsiOf(r, tf)} zone={zone(tf)} tick={tick(tf)} label={`${TF_NAME[tf]} RSI`} />
                  </TableCell>
                ))}
                <TableCell className="whitespace-nowrap">
                  <LowCell fl={lows.get(r.sym)} />
                </TableCell>
                <TableCell className="tabular-nums text-muted-foreground">{r.gfs?.d_prev?.toFixed(0) ?? "—"}</TableCell>
                <TableCell>{r.ema?.state ?? "—"}</TableCell>
                <TableCell className="tabular-nums">{pct(r.hi52, 1)}</TableCell>
                <TableCell className="max-w-40 truncate text-muted-foreground" title={r.industry}>
                  {r.industry}
                </TableCell>
              </TableRow>
              <AnimatePresence initial={false}>
                {open === r.sym && (
                  <tr>
                    <td colSpan={COLS} className="p-0">
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ type: "spring", stiffness: 160, damping: 22 }}
                        className="overflow-hidden"
                      >
                        <RsiChart row={r} rule={rule} />
                      </motion.div>
                    </td>
                  </tr>
                )}
              </AnimatePresence>
            </Fragment>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

interface Candles {
  ok: boolean
  error?: string
  dates: string[]
  o: number[]
  h: number[]
  l: number[]
  c: number[]
  rsi: (number | null)[]
}

// one fetch per stock and timeframe for the session
const chartCache = new Map<string, Promise<Candles>>()
function loadCandles(sym: string, tf: "d" | "w") {
  const k = `${sym}|${tf}`
  if (!chartCache.has(k)) {
    const qs = new URLSearchParams({ sym, ...(tf === "d" ? { t: "d" } : {}) })
    chartCache.set(
      k,
      fetchCached<Candles>(`/api/rsidiv/detail?${qs}`).catch((e) => {
        chartCache.delete(k) // let a later try fetch again
        return { ok: false, error: e instanceof Error ? e.message : String(e) } as Candles
      }),
    )
  }
  return chartCache.get(k)!
}

/** The stock's candles and RSI, right under its row: daily or weekly, with the board's RSI levels drawn in. */
function RsiChart({ row, rule }: { row: BoardRow; rule: Rule }) {
  const [tf, setTf] = useState<"d" | "w">(rule.aboveOn && rule.aboveTf === "w" ? "w" : "d")
  const [bars, setBars] = useState<"60" | "120" | "250">("120")
  const [data, setData] = useState<Candles>()
  useEffect(() => {
    let alive = true
    setData(undefined)
    loadCandles(row.sym, tf).then((d) => alive && setData(d))
    return () => {
      alive = false
    }
  }, [row.sym, tf])

  // the board's levels for this timeframe go on the RSI pane
  const guides = [...(rule.zoneOn && rule.zoneTf === tf ? [rule.lo, rule.hi] : []), ...(rule.aboveOn && rule.aboveTf === tf ? [rule.above] : [])]
  const n = Number(bars)
  const a = data?.ok ? Math.max(0, data.c.length - n) : 0
  const sl = <T,>(x: T[]) => x.slice(a)

  return (
    <div className="border-b-2 border-dashed border-border bg-muted/30 px-3 py-3">
      <div className="mb-2 flex flex-wrap items-end gap-3">
        <div>
          <p className="font-heading text-base leading-tight font-bold">{row.sym}</p>
          <p className="text-[0.7rem] text-muted-foreground">{row.name}</p>
        </div>
        <Segmented
          id={`tf-${row.sym}`}
          label="Candles"
          value={tf}
          onChange={setTf}
          options={
            [
              ["d", "Daily"],
              ["w", "Weekly"],
            ] as const
          }
        />
        <Segmented
          id={`n-${row.sym}`}
          label="Bars"
          value={bars}
          onChange={setBars}
          options={
            [
              ["60", "60"],
              ["120", "120"],
              ["250", "250"],
            ] as const
          }
        />
        <p className="text-[0.7rem] text-muted-foreground">
          RSI now: monthly {row.gfs?.m?.toFixed(0) ?? "—"} · weekly {row.gfs?.w?.toFixed(0) ?? "—"} · daily {row.gfs?.d?.toFixed(0) ?? "—"}
        </p>
        <Link
          to={`/analysis?sym=${encodeURIComponent(row.sym)}`}
          className="font-heading ml-auto flex items-center gap-1 text-xs font-semibold text-muted-foreground underline decoration-mustard decoration-2 underline-offset-2 hover:text-foreground"
        >
          Full analysis <ExternalLink aria-hidden className="size-3" />
        </Link>
      </div>
      {!data ? (
        <p className="py-10 text-center text-xs text-muted-foreground">Loading {tf === "d" ? "daily" : "weekly"} candles…</p>
      ) : !data.ok ? (
        <p className="py-10 text-center text-xs text-muted-foreground">{data.error ?? "No candles."}</p>
      ) : (
        <Ohlc
          t={sl(data.dates).map((d) => d.slice(2))}
          o={sl(data.o)}
          h={sl(data.h)}
          l={sl(data.l)}
          c={sl(data.c)}
          rsi={{ values: sl(data.rsi), guides: guides.length ? guides : [30, 50, 70], fromLow: riseRuleOf(rule) }}
          height={360}
          width={1300}
        />
      )}
      {tf === "w" && <p className="mt-1 text-[0.65rem] text-muted-foreground">The last weekly bar is this week so far.</p>}
    </div>
  )
}

/** "↗ +6.2 · 5 bars · rising"; hover explains it. */
function LowCell({ fl }: { fl: FromLow | null | undefined }) {
  if (fl === undefined) return <span className="text-muted-foreground">…</span>
  if (fl === null) return <span className="text-muted-foreground">—</span>
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex items-center gap-1 tabular-nums outline-none">
          <span className={cn("font-semibold", fl.rising ? "text-gain" : "text-muted-foreground")} aria-hidden>
            {fl.rising ? "↗" : fl.rise > 0 ? "↘" : "–"}
          </span>
          <span>
            {fl.rise >= 0 ? "+" : ""}
            {fl.rise.toFixed(1)}
          </span>
          <span className="text-muted-foreground">
            · lows {fl.lows.map((p) => p.v.toFixed(0)).join(" → ")} · {fl.rising ? "rising" : "not rising"}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-72 text-xs leading-snug">
        <p>
          Last {fl.lows.length} RSI low{fl.lows.length > 1 ? "s" : ""}, oldest first: <b>{fl.lows.map((p) => p.v.toFixed(1)).join(" → ")}</b>
          {fl.lows.length > 1 ? (fl.higher ? " — each higher than the one before." : " — not each higher than the one before.") : "."}
        </p>
        <p>
          Latest low {fl.bars} bars ago; RSI is now <b>{fl.now.toFixed(1)}</b>, {fl.rise.toFixed(1)} points above it.
        </p>
        <p>
          {fl.rising
            ? "Counted as moving up."
            : "Not counted as moving up (lows not rising, not enough lows, not far enough above the last low, or fell on the latest bar)."}
        </p>
        <p className="opacity-75">Open the row to see this drawn on the chart.</p>
      </TooltipContent>
    </Tooltip>
  )
}

/** RSI series for many stocks, six requests at a time; undefined = still loading, null = no data. */
function useSeries(syms: string[], tf: "d" | "w") {
  const [map, setMap] = useState<Map<string, (number | null)[] | null>>(new Map())
  const key = syms.join(",") + "|" + tf
  useEffect(() => {
    let alive = true
    const out = new Map<string, (number | null)[] | null>()
    setMap(new Map())
    const queue = [...syms]
    const worker = async () => {
      while (alive && queue.length) {
        const sym = queue.shift()!
        const d = await loadCandles(sym, tf)
        out.set(sym, d.ok ? d.rsi : null)
        if (alive) setMap(new Map(out))
      }
    }
    Promise.all(Array.from({ length: 6 }, worker))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return map
}
