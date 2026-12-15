import { AnimatePresence, motion } from "motion/react"
import { RuleExplainer } from "@/components/rule-diagram"
import { ChevronDown, RefreshCw } from "lucide-react"
import { Fragment, useCallback, useEffect, useRef, useState } from "react"

import { Ohlc } from "@/components/charts/ohlc"
import { Breath, Signed, Stagger, rise } from "@/components/dash/motion"
import { Panel, Stillness } from "@/components/dash/panel"
import { Hero } from "@/components/layout"
import { FIELD, FIELD_LABEL, Segmented, StockLink, Tile } from "@/components/mc"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { fetchJson } from "@/lib/api"
import { CLOUD } from "@/lib/cloud"
import { pct, price } from "@/lib/format"
import { cn } from "@/lib/utils"
import { FRESH_MS, age, fetchCached, load as loadSaved, save } from "@/lib/store"

import { tt } from "@/lib/i18n"
// the website: the droplet re-scans these presets on live prices every minute; your own computer: every 15 minutes
const EVERY_MS = CLOUD ? 60_000 : FRESH_MS
/* aitrader/ema_scan.py: EMA 9/21 + RSI (5/15 until 15 Dec 2026) on every F&O stock, topped up with live prices every scan. */

interface Setup {
  tf: "15" | "60"
  side: "long" | "short" | "both"
  rule: "X" | "A" | "B"
  ma: "sma9" | "rma14"
  window: number
  age: number
  mkt: boolean
  minrisk: number
  /** shown only in a stock uptrend (a sell: downtrend), filtered in the page: not part of the saved scan's key */
  up?: boolean
}

/** What each rule checks, in words (the server keeps the short keys X / A / B). */
const RULE: Record<Setup["rule"], { short: string; full: string }> = {
  X: { short: tt("EMA cross only"), full: "the 9 EMA crosses above the 21 EMA" },
  A: { short: tt("EMA + RSI cross"), full: "the 9 EMA crosses above the 21 EMA, and RSI 14 crosses above its average while above 50" },
  B: {
    short: tt("EMA + RSI > 50 + volume"),
    full: "the 9 EMA crosses above the 21 EMA, RSI 14 crosses above its average and is above 50, the candle closes above both EMAs, and volume is above its 20-candle average",
  },
}

/** The backtest's variant names ("A · early · …") in words. */
const ruleWords = (name: string) => name.replace(/^A · early/, RULE.A.short).replace(/^B · strong/, RULE.B.short)

const PRESETS: { label: string; note: string; s: Setup }[] = [
  {
    label: tt("1h swing · tested"),
    note: tt("1-hour swing: EMA cross, RSI above 50, close above both EMAs, volume above average; NIFTY 1h trend up, stop ≥ 1.5%: the paper journal's swing setup"),
    s: { tf: "60", side: "long", rule: "B", ma: "sma9", window: 3, age: 3, mkt: true, minrisk: 1.5 },
  },
  {
    label: tt("15m intraday"),
    note: tt("EMA + RSI cross on 15-minute candles. Intraday: lost after costs in the backtest"),
    s: { tf: "15", side: "long", rule: "A", ma: "sma9", window: 3, age: 3, mkt: false, minrisk: 0 },
  },
]

interface Row {
  sym: string
  name: string
  side: string
  state: "confirmed" | "forming" | string
  status: string
  when: string
  exit_rule: string
  sig_time: string
  sig_day: string
  age: number
  price: number
  entry: number
  stop: number
  target: number | null
  risk_pct: number
  target_pct: number | null
  pnl: number | null
  rsi: number
  x_age: number
  /** the stock's last daily close above its 50-day EMA (null: not enough history) */
  d_up?: boolean | null
}
interface Scan {
  ok: boolean
  error?: string
  source: string
  now: string
  candles_to: string
  ltp_at: string
  last_candle: string
  stocks: number
  rows: Row[]
  log: { sym: string; side: string; sig_time: string; first_seen: string; price: number; status: string }[]
  refreshing: boolean
  stale: string[]
  nifty: { trend: Record<string, number>; price: number }
}

const qsOf = (s: Setup) =>
  new URLSearchParams({
    tf: s.tf,
    side: s.side,
    rule: s.rule,
    ma: s.ma,
    window: String(s.window),
    age: String(s.age),
    mkt: s.mkt ? "1" : "0",
    minrisk: String(s.minrisk),
  }).toString()

const KEY = "emascan-setup"
const marketHours = () => {
  const d = new Date()
  const m = d.getHours() * 60 + d.getMinutes()
  return d.getDay() >= 1 && d.getDay() <= 5 && m >= 555 && m <= 930
}

export function EmaScan() {
  const [s, setS] = useState<Setup>(() => {
    try {
      const saved = { ...PRESETS[0].s, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }
      return saved.tf === "15" || saved.tf === "60" ? saved : { ...saved, tf: "15" } // 5m dropped 15 Dec 2026
    } catch {
      return PRESETS[0].s
    }
  })
  const [scan, setScan] = useState<Scan>()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const [auto, setAuto] = useState(true)
  const [more, setMore] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const latest = useRef(s)
  latest.current = s

  const run = useCallback(async () => {
    setBusy(true)
    try {
      const d = await fetchJson<Scan>(`/api/emascan?${qsOf(latest.current)}`, {}, 60_000)
      if (!d.ok) throw new Error(d.error)
      setScan(d)
      setErr(undefined)
      void save(`emascan:${qsOf(latest.current)}`, d) // a reload shows it at once
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [])

  // on open and on a settings change: the scan saved in the browser for this setup at once; a new scan only when it is
  // older than 15 minutes
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(s))
    let gone = false
    const t = window.setTimeout(async () => {
      const saved = await loadSaved<Scan>(`emascan:${qsOf(latest.current)}`)
      if (gone) return
      if (saved) setScan(saved.value)
      if (age(saved) >= EVERY_MS) run()
    }, 300)
    return () => {
      gone = true
      window.clearTimeout(t)
    }
  }, [s, run])

  // a new scan every 15 minutes in market hours, in the background
  useEffect(() => {
    if (!auto) return
    const id = window.setInterval(() => marketHours() && run(), EVERY_MS)
    return () => window.clearInterval(id)
  }, [auto, run])

  const preset = PRESETS.find((p) => qsOf(p.s) === qsOf(s))
  // "stock in an uptrend": a buy only when the stock's daily close is above its 50-day EMA, a sell only below
  const rows = (scan?.rows ?? []).filter((r) => !s.up || r.d_up === (r.side !== "short"))
  const confirmed = rows.filter((r) => r.state === "confirmed").length

  return (
    <>
      <Hero
        bold={tt("EMA crossover,")}
        light={tt("with RSI.")}
        aside={
          scan && (
            <div className="mc-card flex items-center gap-2.5 px-3 py-2 text-xs">
              <Breath live={marketHours()} />
              <div>
                <p className="font-heading text-sm font-bold">{tt("NIFTY")} {scan.nifty.price.toLocaleString("en-IN")}</p>
                <p className="text-muted-foreground">
                  {tt("trend")}{" "}
                  {Object.entries(scan.nifty.trend)
                    .map(([k, v]) => `${k === "60" ? "1h" : k + "m"} ${v > 0 ? "up" : v < 0 ? "down" : "flat"}`)
                    .join(" · ")}
                </p>
              </div>
            </div>
          )
        }
      >
        {tt("Buy when the 9 EMA crosses above the 21 EMA and RSI 14 crosses above its average while above 50 (EMA + RSI cross); the stricter rule also wants a close above both EMAs and above-average volume (EMA + RSI > 50 + volume). Backtest 2020–26: the 15-minute intraday version lost after costs; the 1-hour swing buys (right, EMA 9/21) average a small gain a trade, compared there with NIFTY buy-and-hold.")}
      </Hero>

      <section className="mc-card mb-4 flex flex-col gap-3 px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                title={p.note}
                onClick={() => setS(p.s)}
                aria-pressed={preset === p}
                className={cn(
                  "font-heading rounded-full border border-[var(--outline)] px-3 py-1 text-xs font-semibold",
                  preset === p ? "bg-mustard text-[var(--on-mustard)] shadow-sm" : "bg-card hover:bg-accent",
                )}
              >
                {p.label}
              </button>
            ))}
            {!preset && (
              <span className="font-heading rounded-full border-2 border-dashed border-[var(--outline)] px-3 py-1 text-xs font-semibold">{tt("Custom")}</span>
            )}
          </div>
          <Segmented
            id="side"
            value={s.side}
            onChange={(side) => setS({ ...s, side })}
            options={
              [
                ["long", tt("Buy")],
                ["short", tt("Sell")],
                ["both", tt("Both")],
              ] as const
            }
          />
          <div className="ml-auto flex items-center gap-3">
            <button
              onClick={() => setMore(!more)}
              aria-expanded={more}
              className="font-heading flex items-center gap-1 text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2"
            >
              {more ? tt("Fewer settings") : tt("More settings")}
              <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", more && "rotate-180")} />
            </button>
            <label className="flex items-center gap-1.5 text-[0.7rem] text-muted-foreground">
              <Switch checked={auto} onCheckedChange={setAuto} /> {tt("Every 15 min")}
            </label>
            <button
              onClick={run}
              disabled={busy}
              className="font-heading flex items-center gap-1.5 rounded-full border border-[var(--outline)] bg-foreground px-3.5 py-1.5 text-xs font-bold text-background shadow-sm disabled:opacity-70"
            >
              <RefreshCw aria-hidden className={cn("size-3.5", busy && "animate-spin")} /> {tt("Scan")}
            </button>
          </div>
        </div>

        <p className="text-[0.75rem]">
          <b>{s.tf === "60" ? "1-hour" : `${s.tf}-minute`} {tt("candles:")}</b> {s.side === "short" ? tt("sell on the mirror image of this buy: ") : ""}{tt("buy when")}{" "}
          {RULE[s.rule].full}
          {s.side === "both" ? tt(" (a sell is the mirror image)") : ""}
          {s.mkt ? tt(", while NIFTY's trend agrees") : ""}
          {s.up ? tt(", only in a stock uptrend (daily close above its 50-day EMA; a sell: a downtrend)") : ""}
          {s.minrisk > 0 ? tt(", with the stop at least {0}% away", { 0: s.minrisk }) : ""}.
        </p>

        <AnimatePresence initial={false}>
          {more && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap items-end gap-x-3 gap-y-3 border-t-2 border-dashed border-border pt-3">
                <Segmented
                  id="tf"
                  label={tt("Candles")}
                  value={s.tf}
                  onChange={(tf) => setS({ ...s, tf })}
                  options={
                    [
                      ["15", "15m"],
                      ["60", "1h"],
                    ] as const
                  }
                />
                <Segmented
                  id="rule"
                  label={tt("Rule")}
                  value={s.rule}
                  onChange={(rule) => setS({ ...s, rule })}
                  options={
                    [
                      ["X", RULE.X.short],
                      ["A", RULE.A.short],
                      ["B", RULE.B.short],
                    ] as const
                  }
                />
                <Segmented
                  id="ma"
                  label={tt("RSI average")}
                  value={s.ma}
                  onChange={(ma) => setS({ ...s, ma })}
                  options={
                    [
                      ["sma9", tt("SMA 9")],
                      ["rma14", tt("RMA 14")],
                    ] as const
                  }
                />
                {(
                  [
                    ["window", tt("Crosses within"), 1, 5, "candles"],
                    ["age", tt("Keep signals"), 0, 30, "candles"],
                    ["minrisk", tt("Stop at least"), 0, 10, "%"],
                  ] as const
                ).map(([k, label, min, max, unit]) => (
                  <div key={k} className="space-y-1">
                    <label htmlFor={`ema-${k}`} className={FIELD_LABEL}>
                      {label}
                    </label>
                    <div className="flex items-center gap-1">
                      <Input
                        id={`ema-${k}`}
                        type="number"
                        min={min}
                        max={max}
                        step={k === "minrisk" ? 0.5 : 1}
                        value={s[k]}
                        onChange={(e) => {
                          const v = Number(e.target.value)
                          if (Number.isFinite(v)) setS({ ...s, [k]: Math.max(min, Math.min(max, v)) })
                        }}
                        className={cn(FIELD, "w-16 px-2 text-right font-medium tabular-nums")}
                      />
                      <span className="text-[0.7rem] text-muted-foreground">{unit}</span>
                    </div>
                  </div>
                ))}
                <label className="mb-1.5 flex items-center gap-1.5 text-xs" title={tt("NIFTY's EMA 9 above its EMA 21 on the same candle")}>
                  <Switch checked={s.mkt} onCheckedChange={(mkt) => setS({ ...s, mkt })} /> {tt("NIFTY trend agrees")}
                </label>
                <label
                  className="mb-1.5 flex items-center gap-1.5 text-xs"
                  title={tt("The stock's last daily close above its 50-day EMA (a sell: below). Backtest 2025–26: this made the 1-hour buys worse; NIFTY's trend helped.")}
                >
                  <Switch checked={!!s.up} onCheckedChange={(up) => setS({ ...s, up })} /> {tt("Stock in an uptrend")}
                </label>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {err && <div className="mc-card mb-4 border-dashed px-4 py-3 text-sm">{tt("The scan failed:")} {err}</div>}

      {!scan ? (
        <Stillness>{busy ? tt("Scanning every F&O stock…") : tt("No scan yet.")}</Stillness>
      ) : (
        <Stagger key={qsOf(s)} className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <motion.div variants={rise}>
              <Tile
                value={rows.length}
                label={tt("Signals listed")}
                note={tt("{0} on closed candles · {1} forming", { 0: confirmed, 1: rows.length - confirmed })}
              />
            </motion.div>
            <motion.div variants={rise}>
              <Tile value={scan.stocks} label={tt("Stocks scanned")} note={scan.stale.length ? tt("{0} stale", { 0: scan.stale.length }) : tt("all current")} />
            </motion.div>
            <motion.div variants={rise}>
              <Tile value={scan.candles_to} label={tt("Candles to")} note={tt("last full candle {0}", { 0: scan.last_candle })} />
            </motion.div>
            <motion.div variants={rise}>
              <Tile
                value={scan.ltp_at.slice(0, 5)}
                label={tt("Live prices at")}
                note={tt("{0} · scanned {1}{2}", { 0: scan.source, 1: scan.now, 2: scan.refreshing ? " · refreshing" : "" })}
              />
            </motion.div>
          </div>

          <div className="grid gap-4 xl:grid-cols-[1fr_24rem] [&>*]:min-w-0">
            <motion.div variants={rise}>
              <Panel eyebrow={preset ? preset.note : tt("Custom settings")} title={tt("Signals")}>
                {rows.length === 0 ? (
                  <Stillness>{tt("No stock meets these rules on the recent candles.")}</Stillness>
                ) : (
                  <div className="-mx-2 overflow-x-auto">
                    <Table>
                      <TableHeader className="[&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
                        <TableRow className="hover:bg-transparent">
                          {["", tt("Stock"), tt("Signal"), tt("Price"), tt("Entry · stop · target"), tt("Risk"), "RSI", tt("What to do")].map((h, i) => (
                            <TableHead key={i} className={cn("eyebrow h-7", (i === 3 || i === 4 || i === 5) && "text-right")}>
                              {h}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rows.map((r) => {
                          const id = `${r.sym}|${r.sig_day}|${r.sig_time}`
                          return (
                            <Fragment key={id}>
                              <TableRow
                                onClick={() => setOpen(open === id ? null : id)}
                                className="cursor-pointer text-xs hover:bg-row-hover [&>td]:py-1.5"
                              >
                                <TableCell className="w-6">
                                  <motion.span className="inline-block" animate={{ rotate: open === id ? 180 : 0 }}>
                                    <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
                                  </motion.span>
                                </TableCell>
                                <TableCell>
                                  <StockLink sym={r.sym} /> <span className="text-muted-foreground">{r.side === "long" ? "buy" : "sell"}</span>
                                  {r.d_up != null && (
                                    <span
                                      title={tt("Daily trend: the last daily close vs its 50-day EMA")}
                                      className={cn(
                                        "ml-1.5 rounded-full px-1.5 py-px text-[0.62rem] font-semibold ring-1",
                                        r.d_up ? "bg-gain/10 text-gain ring-gain/30" : "bg-loss/10 text-loss ring-loss/30",
                                      )}
                                    >
                                      {r.d_up ? tt("▲ uptrend") : tt("▼ downtrend")}
                                    </span>
                                  )}
                                  <p className="max-w-36 truncate text-[0.68rem] text-muted-foreground">{r.name}</p>
                                </TableCell>
                                <TableCell className="whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1">
                                    <span className={cn("size-1.5 rounded-full", r.state === "confirmed" ? "bg-olive" : "bg-mustard")} />
                                    {r.state === "confirmed" ? tt("closed candle") : "forming"}
                                  </span>
                                  <p className="text-[0.68rem] text-muted-foreground">
                                    {r.sig_time} · {r.age === 0 ? "latest" : tt("{0} bars ago", { 0: r.age })}
                                  </p>
                                </TableCell>
                                <TableCell className="text-right tabular-nums">
                                  {price(r.price)}
                                  {r.pnl != null && (
                                    <p>
                                      <Signed value={r.pnl}>{pct(r.pnl, 2)}</Signed>
                                    </p>
                                  )}
                                </TableCell>
                                <TableCell className="text-right tabular-nums">
                                  {price(r.entry)}
                                  <p className="text-[0.68rem] text-muted-foreground">
                                    {price(r.stop)} · {r.target != null ? price(r.target) : "trail"}
                                  </p>
                                </TableCell>
                                <TableCell className="text-right tabular-nums">{r.risk_pct.toFixed(2)}%</TableCell>
                                <TableCell className="tabular-nums">{r.rsi.toFixed(0)}</TableCell>
                                <TableCell className="max-w-64 text-xs whitespace-normal" title={r.exit_rule}>
                                  {r.when}
                                </TableCell>
                              </TableRow>
                              <AnimatePresence initial={false}>
                                {open === id && (
                                  <tr>
                                    <td colSpan={8} className="p-0">
                                      <motion.div
                                        initial={{ height: 0, opacity: 0 }}
                                        animate={{ height: "auto", opacity: 1 }}
                                        exit={{ height: 0, opacity: 0 }}
                                        transition={{ type: "spring", stiffness: 160, damping: 22 }}
                                        className="overflow-hidden"
                                      >
                                        <div className="px-2 py-3">
                                          <EmaChart sym={r.sym} s={s} />
                                          <p className="mt-1 text-[0.7rem] text-muted-foreground">{r.exit_rule}</p>
                                        </div>
                                      </motion.div>
                                    </td>
                                  </tr>
                                )}
                              </AnimatePresence>
                            </Fragment>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </Panel>
            </motion.div>

            <div className="flex flex-col gap-4">
              <motion.div variants={rise}>
                <Panel eyebrow={tt("This session")} title={tt("Signal log")} dot="tan">
                  {scan.log.length === 0 ? (
                    <Stillness>{tt("Nothing logged yet.")}</Stillness>
                  ) : (
                    <ul className="max-h-56 space-y-1 overflow-auto text-xs">
                      {scan.log.slice(0, 40).map((l, i) => (
                        <li key={i} className="flex justify-between gap-2 border-b border-border/50 pb-1">
                          <span>
                            <StockLink sym={l.sym} />{" "}
                            <span className="text-muted-foreground">
                              {l.side === "long" ? "buy" : "sell"} · {l.sig_time}
                            </span>
                          </span>
                          <span className="text-muted-foreground">
                            {l.status} {l.first_seen.slice(0, 5)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </motion.div>
              <motion.div variants={rise}>
                <SwingBacktest s={s} />
              </motion.div>
            </div>
          </div>
        </Stagger>
      )}
      <div className="mt-6">
        <RuleExplainer rule="ema" title={tt("Fast average crosses the slow one")}>
          {tt("When the 9-candle average crosses above the 21-candle average, an up-move may be starting. RSI has to agree (above its own average and over 50), and so does NIFTY. The stop sits under the last 5-candle low, and the trade ends when the averages cross back.")}
        </RuleExplainer>
      </div>
    </>
  )
}

interface Chart {
  ok: boolean
  error?: string
  t: string[]
  o: number[]
  h: number[]
  l: number[]
  c: number[]
  fast: (number | null)[]
  slow: (number | null)[]
  rsi: (number | null)[]
  ma: (number | null)[]
  marks: { i: number; side: string }[]
  plan?: { entry: number; stop: number; target: number | null }
}

function EmaChart({ sym, s }: { sym: string; s: Setup }) {
  const [d, setD] = useState<Chart>()
  useEffect(() => {
    fetchCached<Chart>(`/api/emascan/chart?${qsOf(s)}&sym=${encodeURIComponent(sym)}`)
      .then(setD)
      .catch((e) => setD({ ok: false, error: e instanceof Error ? e.message : String(e) } as Chart))
  }, [sym, s])
  if (!d) return <p className="py-6 text-center text-xs text-muted-foreground">{tt("Loading")} {sym}…</p>
  if (!d.ok) return <p className="py-6 text-center text-xs text-muted-foreground">{d.error}</p>
  return (
    <Ohlc
      t={d.t}
      o={d.o}
      h={d.h}
      l={d.l}
      c={d.c}
      lines={[
        { label: tt("EMA 9"), values: d.fast, stroke: "var(--line-red)" },
        { label: tt("EMA 21"), values: d.slow, dash: "5 3", stroke: "var(--line-blue)" },
      ]}
      levels={
        d.plan
          ? [
              ...(d.plan.target != null ? [{ label: "target", value: d.plan.target, stroke: "var(--gain)" }] : []),
              { label: "entry", value: d.plan.entry, stroke: "var(--foreground)", dash: "4 3" },
              { label: "stop", value: d.plan.stop, stroke: "var(--loss)" },
            ]
          : []
      }
      marks={d.marks.map((m) => ({ i: m.i, at: m.side === "long" ? ("low" as const) : ("high" as const) }))}
      rsi={{ values: d.rsi, ma: d.ma, guides: [30, 50, 70] }}
      height={260}
    />
  )
}

interface SwingBt {
  status: string
  period?: [string, string]
  variants?: Record<
    string,
    { name: string; strategy: string; filter: string; trades: number; win: number; avg: number; ci: [number, number]; years: Record<string, number> }
  >
  accounts?: Record<string, { final: number; cagr: number; dd: number }>
  nifty?: { final: number; cagr: number; dd: number }
}

/** The 1-hour swing account test: which rule and filter made money. */
function SwingBacktest({ s }: { s: Setup }) {
  const [open, setOpen] = useState(false)
  if (!open)
    return (
      <button
        onClick={() => setOpen(true)}
        aria-expanded={false}
        className="mc-card flex w-full items-center justify-between gap-3 p-4 text-left transition-transform hover:-translate-x-px hover:-translate-y-px"
      >
        <span className="space-y-1">
          <span className="eyebrow flex items-center gap-2">
            <span className="size-2 rounded-full bg-olive" aria-hidden />
            {tt("1-hour swing backtest")}
          </span>
          <span className="font-heading block text-lg leading-tight font-bold">{tt("1-hour buys, by rule and filter")}</span>
        </span>
        <span className="font-heading flex shrink-0 items-center gap-1 rounded-full border border-[var(--outline)] px-3 py-1 text-xs font-semibold">
          {tt("Show")} <ChevronDown aria-hidden className="size-3.5" />
        </span>
      </button>
    )
  return <SwingBacktestBody s={s} onClose={() => setOpen(false)} />
}

/** Fetched once when opened: the file only changes when runs/emarsi_swing.py is run again. */
function SwingBacktestBody({ s, onClose }: { s: Setup; onClose: () => void }) {
  const [b, setB] = useState<SwingBt>()
  useEffect(() => {
    let alive = true
    fetchCached<SwingBt>("/api/emascan/backtest", 24 * 3600_000, 30_000)
      .then((d) => alive && setB(d))
      .catch(() => alive && setB({ status: "error" } as SwingBt))
    return () => {
      alive = false
    }
  }, [])
  const filt = s.mkt && s.minrisk >= 1.5 ? "both" : s.mkt ? "market" : s.minrisk >= 1.5 ? "risk" : "none"
  const mine = `${s.rule}_${filt}`
  const rows = Object.entries(b?.variants ?? {}).sort((a, z) => z[1].avg - a[1].avg)
  return (
    <Panel
      eyebrow={b?.period ? tt("1-hour buys, {0}–{1}, after costs", { 0: b.period[0].slice(0, 4), 1: b.period[1].slice(0, 4) }) : tt("1-hour swing backtest")}
      title={tt("1-hour buys, by rule and filter")}
      nav={tt("Backtest")}
      dot="olive"
      aside={
        <button
          onClick={onClose}
          aria-expanded
          className="font-heading flex shrink-0 items-center gap-1 rounded-full border border-[var(--outline)] px-3 py-1 text-xs font-semibold hover:bg-accent"
        >
          {tt("Hide")} <ChevronDown aria-hidden className="size-3.5 rotate-180" />
        </button>
      }
    >
      {!b || b.status !== "ready" ? (
        <Stillness>
          {b?.status === "missing"
            ? tt("No backtest file (runs/emarsi_swing.json).")
            : b?.status === "error"
              ? tt("Could not load the backtest.")
              : tt("Loading…")}
        </Stillness>
      ) : (
        <>
          <ul className="space-y-1 text-xs">
            {rows.map(([k, v]) => {
              const acc = b.accounts?.[k]
              const yearsUp = Object.values(v.years).filter((y) => y > 0).length
              return (
                <li key={k} className={cn("rounded-md px-2 py-1", k === mine && s.tf === "60" && "bg-mustard/25 ring-2 ring-mustard")}>
                  <p className="flex justify-between gap-2">
                    <span className="font-heading font-semibold">{ruleWords(v.name)}</span>
                    <span className="tabular-nums">{pct(v.avg, 2)}</span>
                  </p>
                  <p className="flex justify-between gap-2 text-[0.68rem] text-muted-foreground tabular-nums">
                    <span>
                      {v.trades.toLocaleString("en-IN")} {tt("trades · CI")} {pct(v.ci[0], 2)}–{pct(v.ci[1], 2)} · {yearsUp}/{Object.keys(v.years).length}{" "}
                      {tt("years up")}
                    </span>
                    {acc && <span>{pct(acc.cagr, 1)}{tt("/yr")}</span>}
                  </p>
                </li>
              )
            })}
          </ul>
          {b.nifty && (
            <p className="text-[0.7rem] text-muted-foreground">
              {tt("NIFTY buy-and-hold over the same years:")} {pct(b.nifty.cagr, 1)}{tt("/yr, worst fall")} {pct(b.nifty.dd, 0)}.
            </p>
          )}
        </>
      )}
    </Panel>
  )
}
