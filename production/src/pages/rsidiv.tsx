import { AnimatePresence, motion } from "motion/react"
import { RuleExplainer } from "@/components/rule-diagram"
import { ChevronDown, RefreshCw } from "lucide-react"
import { Fragment, useEffect, useMemo, useState } from "react"

import { Ohlc } from "@/components/charts/ohlc"
import { Signed, Stagger, rise } from "@/components/dash/motion"
import { Panel, Stillness } from "@/components/dash/panel"
import { Hero } from "@/components/layout"
import { FIELD, FIELD_LABEL, Segmented, StockLink, Tile } from "@/components/mc"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { divKey, useBoard, type BoardRow, type DivState, type DivVariant } from "@/lib/board"
import { pct, price } from "@/lib/format"
import { cn } from "@/lib/utils"
import { CLOUD } from "@/lib/cloud"
import { fetchCached } from "@/lib/store"

import { tt } from "@/lib/i18n"
interface Variant {
  tf: "w" | "d"
  pivot: number
  first: boolean
  trail: boolean
}
// The best tested variant and the only one published (ROADMAP.md: weekly, swing 5, first low only, trailing exit,
// +8.3%/yr, worst −29%; per trade ≈ random). The other 95 board variants are no longer sent to the app.
const DEFAULT: Variant = { tf: "w", pivot: 5, first: true, trail: true }

const TABS: { k: Exclude<DivState, "none">; label: string; note: string }[] = [
  { k: "signal", label: tt("Buy now"), note: tt("the divergence triggered on the latest bar") },
  { k: "armed", label: tt("Armed"), note: tt("two lows found, waiting for RSI to trigger") },
  { k: "holding", label: tt("Holding"), note: tt("a trade from an earlier signal, still open") },
  { k: "closed", label: tt("Just closed"), note: tt("the trade ended on the latest bar") },
]

export function RsiDiv() {
  const { board, error, loading, reload } = useBoard()
  // the board carries one rule on two timeframes (server: lean_board, BOARD_DIVS = w5ot, d5ot): weekly or daily candles
  const [tf, setTf] = useState<"w" | "d">(() => {
    try {
      return localStorage.getItem("rsidiv-tf") === "d" ? "d" : "w"
    } catch {
      return "w"
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem("rsidiv-tf", tf)
    } catch {
      /* not remembered */
    }
  }, [tf])
  const [pivot, setPivot] = useState<number>(() => {
    try {
      const p = Number(localStorage.getItem("rsidiv-pivot"))
      return [3, 5, 7].includes(p) ? p : 5
    } catch {
      return 5
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem("rsidiv-pivot", String(pivot))
    } catch {
      /* not remembered */
    }
  }, [pivot])
  const v = useMemo(() => ({ ...DEFAULT, tf, pivot }), [tf, pivot])
  const [tab, setTab] = useState<Exclude<DivState, "none">>("signal")
  const [q, setQ] = useState("")
  const [open, setOpen] = useState<string | null>(null)
  const key = divKey(v.tf, v.pivot, v.first, v.trail)

  const byState = useMemo(() => {
    const out: Record<string, { r: BoardRow; d: DivVariant }[]> = { signal: [], armed: [], holding: [], closed: [] }
    for (const r of board?.rows ?? []) {
      const d = r.rsidiv?.[key]
      if (d && d.state !== "none" && (!q || r.sym.includes(q))) out[d.state]?.push({ r, d })
    }
    out.signal.sort((a, b) => (b.d.score ?? 0) - (a.d.score ?? 0))
    out.armed.sort((a, b) => (b.d.score ?? 0) - (a.d.score ?? 0))
    out.holding.sort((a, b) => (b.d.ret ?? 0) - (a.d.ret ?? 0))
    return out
  }, [board, key, q])

  const list = byState[tab] ?? []

  return (
    <>
      <Hero bold={tt("Bullish divergence,")} light={tt("slowly.")}>
        {tt(
          "Price makes a lower low while RSI makes a higher one: selling is fading. Buy when RSI then turns up; exit by the chosen rule. Tested per trade, the roadmap's variant did about as well as a random entry in the same stock, so the roadmap says track it, don't lean on it.",
        )}
      </Hero>

      <section className="mc-card mb-4 flex flex-wrap items-end gap-x-3 gap-y-3 px-3.5 py-3">
        <p className="self-center text-sm">
          {tf === "w" && pivot === 5 ? (
            <span className="font-heading rounded-full bg-mustard px-3 py-1 text-xs font-semibold text-[var(--on-mustard)]">
              {tt("Roadmap variant")}
            </span>
          ) : (
            <button
              onClick={() => {
                setTf("w")
                setPivot(5)
              }}
              className="rounded-full border border-[var(--outline)] bg-card px-3 py-1 text-xs font-semibold hover:bg-accent"
              title={tt("Weekly, swing 5, first low only, trailing exit: the variant the roadmap tracks")}
            >
              {tt("Back to roadmap variant")}
            </button>
          )}{" "}
          <span className="text-muted-foreground">
            {tt("{0}, swing {1}, first low only, trailing exit", { 0: tf === "w" ? tt("Weekly") : tt("Daily"), 1: pivot })}
          </span>
        </p>
        <Segmented
          label={tt("Candles")}
          value={tf}
          onChange={setTf}
          options={[
            ["w", tt("Weekly")],
            ["d", tt("Daily")],
          ]}
        />
        <Segmented
          label={tt("Swing: bars each side of a low")}
          value={String(pivot) as "3" | "5" | "7"}
          onChange={(p) => setPivot(Number(p))}
          options={[
            ["3", "3"],
            ["5", "5"],
            ["7", "7"],
          ]}
        />
        <div className="w-28 space-y-1">
          <label htmlFor="rd-q" className={FIELD_LABEL}>
            {tt("Symbol")}
          </label>
          <Input id="rd-q" value={q} placeholder={tt("Search")} onChange={(e) => setQ(e.target.value.toUpperCase())} className={FIELD} />
        </div>
        <button
          onClick={reload}
          className="font-heading mb-0.5 ml-auto flex items-center gap-1.5 rounded-full border border-[var(--outline)] bg-foreground px-3.5 py-1.5 text-xs font-bold text-background shadow-sm"
        >
          <RefreshCw aria-hidden className={cn("size-3.5", loading && "animate-spin")} /> {tt("Reload board")}
        </button>
      </section>

      {error && <div className="mc-card mb-4 border-dashed px-4 py-3 text-sm">{error}</div>}

      {!board ? (
        <Stillness>{loading ? tt("Loading the daily board…") : tt("No board.")}</Stillness>
      ) : (
        <Stagger className="flex flex-col gap-6">
          {/* state tabs as tiles */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {TABS.map((t) => (
              <motion.button
                key={t.k}
                variants={rise}
                onClick={() => setTab(t.k)}
                aria-pressed={tab === t.k}
                className={cn("text-left transition-transform", tab === t.k && "-translate-x-0.5 -translate-y-0.5")}
              >
                <div className={cn("rounded-[1rem]", tab === t.k && "ring-4 ring-mustard")}>
                  <Tile value={byState[t.k].length} label={t.label} note={t.note} />
                </div>
              </motion.button>
            ))}
          </div>

          <div className="grid gap-4 [&>*]:min-w-0">
            <motion.div variants={rise}>
              <Panel
                eyebrow={`${key} · ${board.asof}${v.tf === "w" ? " · this week's bar is still forming" : ""}`}
                title={TABS.find((t) => t.k === tab)!.label}
                nav={tt("Board")}
              >
                {list.length === 0 ? (
                  <Stillness>{tt("Nothing in this state for this variant today.")}</Stillness>
                ) : (
                  <div className="-mx-2 overflow-x-auto">
                    <Table>
                      <TableHeader className="[&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
                        <TableRow className="hover:bg-transparent">
                          {[
                            "",
                            tt("Stock"),
                            tt("Close"),
                            tt("Day"),
                            tab === "holding" || tab === "closed" ? "Trade" : "Strength",
                            tt("What to do"),
                            tt("Buy · SL · target"),
                            tt("Sell below"),
                            tt("Past trades here"),
                          ].map((h, i) => (
                            <TableHead key={i} className={cn("eyebrow h-7", (i === 2 || i === 3) && "text-right")}>
                              {h}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {list.map(({ r, d }) => (
                          <Fragment key={r.sym}>
                            <TableRow
                              onClick={() => setOpen(open === r.sym ? null : r.sym)}
                              className="cursor-pointer text-xs hover:bg-row-hover [&>td]:py-1.5"
                            >
                              <TableCell className="w-6">
                                <motion.span className="inline-block" animate={{ rotate: open === r.sym ? 180 : 0 }}>
                                  <ChevronDown aria-hidden className="size-3.5 text-muted-foreground" />
                                </motion.span>
                              </TableCell>
                              <TableCell>
                                <StockLink sym={r.sym} />
                                <p className="max-w-40 truncate text-[0.68rem] text-muted-foreground">{r.name}</p>
                              </TableCell>
                              <TableCell className="text-right tabular-nums">{price(r.close)}</TableCell>
                              <TableCell className="text-right">
                                <Signed value={r.chg} className="justify-end">
                                  {pct(r.chg, 1)}
                                </Signed>
                              </TableCell>
                              <TableCell className="tabular-nums">
                                {tab === "holding" || tab === "closed" ? (
                                  <Signed value={d.ret}>{pct(d.ret, 1)}</Signed>
                                ) : (
                                  <span>
                                    <b className="font-heading">{d.score ?? "—"}</b> <span className="text-muted-foreground">{d.grade}</span>
                                  </span>
                                )}
                              </TableCell>
                              <TableCell className="max-w-72 text-xs whitespace-normal">{todo(d)}</TableCell>
                              <TableCell className="text-xs leading-snug tabular-nums">
                                {(() => {
                                  const pl = divPlan(d)
                                  if (!pl) return "—"
                                  const off = (x: number) => pct((x / pl.entry - 1) * 100, 1)
                                  return (
                                    <>
                                      <span className="block whitespace-nowrap">
                                        <span className="text-muted-foreground">{pl.label}</span> <b>{price(pl.entry)}</b>
                                      </span>
                                      <span className="block whitespace-nowrap text-loss">
                                        SL {price(pl.stop)} <span className="text-muted-foreground">{off(pl.stop)}</span>
                                      </span>
                                      <span className="block cursor-help whitespace-nowrap text-gain" title={pl.how}>
                                        T {price(pl.target)} <span className="text-muted-foreground">{off(pl.target)}</span>
                                      </span>
                                    </>
                                  )
                                })()}
                              </TableCell>
                              <TableCell className="tabular-nums">
                                {d.sell_below != null ? price(d.sell_below) : "—"}
                                <p className="text-[0.65rem] text-muted-foreground">{d.sell_for}</p>
                              </TableCell>
                              <TableCell className="text-muted-foreground tabular-nums">
                                {d.hist.n ? tt("{0} · {1}% won · avg {2}", { 0: d.hist.n, 1: d.hist.win, 2: pct(d.hist.avg, 1) }) : "none"}
                              </TableCell>
                            </TableRow>
                            <AnimatePresence initial={false}>
                              {open === r.sym && (
                                <tr>
                                  <td colSpan={9} className="p-0">
                                    <motion.div
                                      initial={{ height: 0, opacity: 0 }}
                                      animate={{ height: "auto", opacity: 1 }}
                                      exit={{ height: 0, opacity: 0 }}
                                      transition={{ type: "spring", stiffness: 160, damping: 22 }}
                                      className="overflow-hidden"
                                    >
                                      <div className="px-2 py-3">
                                        <DivChart sym={r.sym} v={v} d={d} />
                                      </div>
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
                )}
              </Panel>
            </motion.div>
          </div>
        </Stagger>
      )}
      <div className="mt-6">
        <RuleExplainer rule="rsidiv" title={tt("Lower low in price, higher low in RSI")}>
          {tt(
            "Two weekly lows a few weeks apart: the price makes the same or a lower low, but RSI makes a higher one, so the selling is weaker. Once a week closes with RSI back above 40, it buys at the next open and exits when a week closes below its 10-week average.",
          )}
        </RuleExplainer>
      </div>
    </>
  )
}

/**
 * Buy, stop-loss and target for one stock under the trailing rule (aitrader/rsi_div.py): buy at the next bar's open
 * (≈ today's close for a fresh signal), stop 10 % below the entry (the rule's starting stop; the trailing average takes
 * over later). The rule itself has no fixed target, so the target shown is the double bottom's measured move (neckline +
 * the depth from the low to the neckline), or +15 % (the fixed-exit version's target) when the lows are not known.
 */
export function divPlan(d: DivVariant) {
  const entry = d.state === "signal" || d.state === "armed" ? d.close : (d.entry ?? null)
  if (entry == null) return null
  const stop = d.stop ?? +(entry * 0.9).toFixed(2)
  const low = d.p1 && d.p2 ? Math.min(d.p1[1], d.p2[1]) : null
  const measured = d.neck != null && low != null ? +(d.neck + (d.neck - low)).toFixed(2) : null
  const useMeasured = measured != null && measured > entry
  return {
    entry,
    stop,
    target: useMeasured ? measured : +(entry * 1.15).toFixed(2),
    how: useMeasured
      ? tt("Measured move: neckline ₹{0} + its depth above the low ₹{1}", { 0: d.neck, 1: low })
      : tt("+15 %: the fixed-exit version's target (this rule trails instead)"),
    label: d.state === "signal" ? tt("Buy now") : d.state === "armed" ? tt("Buy if triggered") : tt("Bought"),
  }
}

/** The instruction for one stock, in words. */
function todo(d: DivVariant) {
  const bar = d.tf === "weekly" ? "week" : "day"
  if (d.state === "signal")
    return `Buy at the next ${bar}'s open. Lows ${d.p1?.[0]} ₹${d.p1?.[1]} → ${d.p2?.[0]} ₹${d.p2?.[1]}; RSI ${d.rsi1} → ${d.rsi2}.`
  if (d.state === "armed")
    return `Waiting for RSI to turn up${d.left != null ? ` (${d.left} ${bar}s left)` : ""}; cancelled below ₹${d.cancel}. RSI now ${d.rsi}.`
  if (d.state === "holding")
    return `Bought ${d.entry_day} at ₹${d.entry}; ${d.bars ?? "?"} of ${d.max_bars ?? "?"} ${bar}s.${d.stop ? ` Stop ₹${d.stop}.` : ""}`
  if (d.state === "closed") return `Closed: ${d.reason_text ?? d.reason}. In ₹${d.entry}, out ₹${d.exit}.`
  return ""
}

interface Detail {
  ok: boolean
  error?: string
  dates: string[]
  o: number[]
  h: number[]
  l: number[]
  c: number[]
  rsi: (number | null)[]
  sma10: (number | null)[]
  episodes: { p1: { i: number }; p2: { i: number }; neck: number; sig?: number; trade?: { in: number; out?: number } | null }[]
}

function DivChart({ sym, v, d }: { sym: string; v: Variant; d: DivVariant }) {
  const [data, setData] = useState<Detail>()
  useEffect(() => {
    const qs = new URLSearchParams({ sym, p: String(v.pivot), x: v.trail ? "trail" : "fixed", o: v.first ? "first" : "both", t: v.tf })
    // the website has no server to ask per stock: the daily job saves every board stock's chart in one bundle
    const get: Promise<Detail> = CLOUD
      ? fetchCached<{ ok?: boolean; charts?: Record<string, Detail> }>(
          `/api/rsidiv/details?v=${divKey(v.tf, v.pivot, v.first, v.trail)}`,
          6 * 3_600_000,
          60_000,
          (x) => !!x?.charts,
        ).then((b) => b.charts?.[sym] ?? ({ ok: false, error: tt("No chart saved for this stock today.") } as Detail))
      : fetchCached<Detail>(`/api/rsidiv/detail?${qs}`)
    get.then(setData).catch((e) => setData({ ok: false, error: e instanceof Error ? e.message : String(e) } as Detail))
  }, [sym, v])
  if (!data)
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        {tt("Loading")} {sym}…
      </p>
    )
  if (!data.ok) return <p className="py-6 text-center text-xs text-muted-foreground">{data.error}</p>
  const N = 90
  const a = Math.max(0, data.c.length - N)
  const sl = <T,>(x: T[]) => x.slice(a)
  const ep = data.episodes.at(-1)
  const marks = ep
    ? [
        { i: ep.p1.i - a, label: tt("low 1") },
        { i: ep.p2.i - a, label: tt("low 2") },
        ...(ep.sig != null ? [{ i: ep.sig - a, label: "signal", at: "high" as const }] : []),
      ].filter((m) => m.i >= 0)
    : []
  // the divergence itself: price's two lows joined (a lower or equal low) against RSI's two lows (a higher low)
  const trends = ep
    ? (() => {
        const i1 = ep.p1.i,
          i2 = ep.p2.i
        const r1 = data.rsi[i1],
          r2 = data.rsi[i2]
        const lower = data.l[i2] <= data.l[i1]
        return [
          {
            i1: i1 - a,
            v1: data.l[i1],
            i2: i2 - a,
            v2: data.l[i2],
            color: "var(--loss)",
            label: lower ? tt("price: lower low") : tt("price: similar low"),
            pane: "price" as const,
          },
          ...(r1 != null && r2 != null
            ? [{ i1: i1 - a, v1: r1, i2: i2 - a, v2: r2, color: "var(--gain)", label: tt("RSI: higher low"), pane: "rsi" as const }]
            : []),
        ]
      })()
    : []
  const pl = divPlan(d)
  const levels = [
    ...(ep ? [{ label: "neck", value: ep.neck, stroke: "var(--muted-foreground)", dash: "4 3" }] : []),
    ...(pl
      ? [
          { label: d.state === "signal" ? tt("buy") : tt("entry"), value: pl.entry, stroke: "var(--foreground)", dash: "4 3" },
          { label: tt("SL"), value: pl.stop, stroke: "var(--loss)" },
          { label: tt("target"), value: pl.target, stroke: "var(--gain)", dash: "6 3" },
        ]
      : []),
  ]
  return (
    <Ohlc
      t={sl(data.dates).map((x) => x.slice(2))}
      o={sl(data.o)}
      h={sl(data.h)}
      l={sl(data.l)}
      c={sl(data.c)}
      lines={[{ label: tt("10-bar average (the trailing exit)"), values: sl(data.sma10), dash: "5 3" }]}
      levels={levels}
      marks={marks}
      trends={trends}
      rsi={{ values: sl(data.rsi), guides: [30, 40, 60], share: 0.42, range: [15, 85] }}
      height={380}
    />
  )
}
