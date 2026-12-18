import { motion } from "motion/react"
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react"
import { useEffect, useMemo, useState } from "react"

import { Ohlc } from "@/components/charts/ohlc"
import { rise } from "@/components/dash/motion"
import { Panel } from "@/components/dash/panel"
import { Segmented } from "@/components/mc"
import { fromLow, rsiWords, type FromLow } from "@/lib/rsi"
import { cn } from "@/lib/utils"
import { fetchCached } from "@/lib/store"

import { CLOUD } from "@/lib/cloud"
import { tt } from "@/lib/i18n"
interface Candles {
  ok: boolean
  error?: string
  dates: string[]
  o: number[]
  h: number[]
  l: number[]
  c: number[]
  rsi: (number | null)[]
  sma10: (number | null)[]
}

/** Exponential moving average (the usual 2 / (n + 1) weight, seeded with the first close). */
function ema(c: number[], n: number): (number | null)[] {
  const k = 2 / (n + 1)
  let e: number | null = null
  return c.map((v, i) => {
    e = e == null ? v : v * k + e * (1 - k)
    return i >= n - 1 ? e : null // hide the warm-up bars
  })
}

/** Simple moving average over n bars. */
function sma(c: number[], n: number): (number | null)[] {
  let sum = 0
  return c.map((v, i) => {
    sum += v
    if (i >= n) sum -= c[i - n]
    return i >= n - 1 ? sum / n : null
  })
}

const RULE = { d: { lookback: 60, minRise: 3, count: 3, higherLows: true }, w: { lookback: 52, minRise: 3, count: 3, higherLows: true } }

/** Where RSI is heading, in words: the last lows, their direction, and the last few bars. */
function movement(rsi: (number | null)[], fl: FromLow | null, n = 5) {
  const vals = rsi.filter((v): v is number => v != null)
  if (vals.length < n + 1) return null
  const now = vals[vals.length - 1]
  const then = vals[vals.length - 1 - n]
  const change = now - then
  const dir: "up" | "down" | "flat" = change > 1.5 ? "up" : change < -1.5 ? "down" : "flat"
  let lowsTrend: string | null = null
  if (fl && fl.lows.length > 1) {
    const [a, b] = fl.lows.slice(-2)
    const slope = (b.v - a.v) / Math.max(1, b.i - a.i)
    lowsTrend = `${fl.higher ? "higher" : "not rising"} lows (${fl.lows.map((p) => p.v.toFixed(0)).join(" → ")}), the lows line climbing ${slope >= 0 ? "+" : ""}${slope.toFixed(2)} a bar`
  }
  return { now, change, dir, lowsTrend }
}

/** The stock's daily or weekly candles with RSI, its last three lows and where RSI is moving. */
export function StockChart({ sym }: { sym: string }) {
  const [tf, setTf] = useState<"d" | "w">("d")
  const [bars, setBars] = useState<"60" | "120" | "250">("120")
  const [data, setData] = useState<Candles>()

  useEffect(() => {
    let alive = true
    setData(undefined)
    const qs = new URLSearchParams({ sym, ...(tf === "d" ? { t: "d" } : {}) })
    // /api/candles (18 Dec 2026; was the RSI-Divergence detail): the website falls back to the old saved copy until the
    // daily job has saved the new one
    fetchCached<Candles>(`/api/candles?${qs}`)
      .catch(() => (CLOUD ? fetchCached<Candles>(`/api/rsidiv/detail?${qs}`) : Promise.reject(new Error("no candles"))))
      .then((d) => alive && setData(d))
      .catch((e) => alive && setData({ ok: false, error: e instanceof Error ? e.message : String(e) } as Candles))
    return () => {
      alive = false
    }
  }, [sym, tf])

  const n = Number(bars)
  const view = useMemo(() => {
    if (!data?.ok) return null
    const a = Math.max(0, data.c.length - n)
    const sl = <T,>(x: T[]) => x.slice(a)
    const rsi = sl(data.rsi)
    const fl = fromLow(rsi, RULE[tf])
    // averages from the whole history, then cut to the bars shown, so they are right from the first visible bar
    const lines = { e9: sl(ema(data.c, 9)), e21: sl(ema(data.c, 21)), m20: sl(sma(data.c, 20)) }
    return { a, sl, rsi, fl, mv: movement(rsi, fl), lines }
  }, [data, n, tf])

  const unit = tf === "d" ? "day" : "week"
  const mv = view?.mv
  const Arrow = mv?.dir === "up" ? ArrowUpRight : mv?.dir === "down" ? ArrowDownRight : ArrowRight

  return (
    <motion.div variants={rise}>
      <Panel
        eyebrow={tt("{0} · {1} candles · RSI 14 with its last 3 lows", { 0: sym, 1: tf === "d" ? "daily" : "weekly" })}
        title={tt("Chart, RSI lows and where RSI is moving")}
        dot="mustard"
        aside={
          <div className="flex flex-wrap items-end gap-2">
            <Segmented
              id={`sc-tf-${sym}`}
              label={tt("Candles")}
              value={tf}
              onChange={setTf}
              options={
                [
                  ["d", tt("Daily")],
                  ["w", tt("Weekly")],
                ] as const
              }
            />
            <Segmented
              id={`sc-n-${sym}`}
              label={tt("Bars")}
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
          </div>
        }
      >
        {mv && view && (
          <div className="grid gap-2 sm:grid-cols-3">
            <div className={cn("rounded-xl px-3 py-2", view.fl?.rising ? "bg-gain/15 ring-1 ring-gain" : "bg-muted/60")}>
              <p className="eyebrow !text-[0.55rem]">{tt("RSI now")}</p>
              <p className="font-heading flex items-center gap-1.5 text-xl font-bold tabular-nums">
                {mv.now.toFixed(1)}
                <Arrow
                  aria-hidden
                  className={cn("size-5", mv.dir === "up" ? "text-gain" : mv.dir === "down" ? "text-loss" : "text-muted-foreground")}
                />
              </p>
              <p className="text-[0.7rem] text-muted-foreground">{rsiWords(mv.now)}</p>
            </div>
            <div className="rounded-xl bg-muted/60 px-3 py-2">
              <p className="eyebrow !text-[0.55rem]">{tt("Last 5")} {unit}s</p>
              <p className="font-heading text-xl font-bold tabular-nums">
                {mv.change >= 0 ? "+" : ""}
                {mv.change.toFixed(1)} {tt("points")}
              </p>
              <p className="text-[0.7rem] text-muted-foreground">
                {mv.dir === "up" ? tt("moving up") : mv.dir === "down" ? tt("moving down") : tt("moving sideways")}
              </p>
            </div>
            <div className="rounded-xl bg-muted/60 px-3 py-2">
              <p className="eyebrow !text-[0.55rem]">{tt("From its lows")}</p>
              <p className="font-heading text-base leading-tight font-bold">
                {view.fl?.rising
                  ? tt("↗ Rising from its lows")
                  : view.fl && view.fl.rise > 0
                    ? tt("Above its last low, not counted as rising")
                    : tt("At or near its last low")}
              </p>
              <p className="text-[0.7rem] text-muted-foreground">
                {view.fl ? tt("+{0} above the last low ({1} {2}s ago)", { 0: view.fl.rise.toFixed(1), 1: view.fl.bars, 2: unit }) : tt("no low in the window")}
              </p>
            </div>
          </div>
        )}

        {!data ? (
          <p className="py-16 text-center text-xs text-muted-foreground">{tt("Loading")} {tf === "d" ? "daily" : "weekly"} {tt("candles…")}</p>
        ) : !data.ok || !view ? (
          <p className="py-16 text-center text-xs text-muted-foreground">{data.error ?? tt("No candles.")}</p>
        ) : (
          <Ohlc
            t={view.sl(data.dates).map((d) => d.slice(2))}
            o={view.sl(data.o)}
            h={view.sl(data.h)}
            l={view.sl(data.l)}
            c={view.sl(data.c)}
            lines={[
              { label: tt("EMA 9"), values: view.lines.e9, stroke: "var(--line-red)" },
              { label: tt("EMA 21"), values: view.lines.e21, stroke: "var(--line-blue)", dash: "5 3" },
              { label: tf === "d" ? "20-day average" : "20-week average", values: view.lines.m20, stroke: "var(--line-green)", dash: "8 3 2 3" },
            ]}
            rsi={{ values: view.rsi, guides: [30, 50, 70], fromLow: RULE[tf] }}
            height={400}
            width={1300}
          />
        )}

        <p className="text-xs leading-relaxed text-muted-foreground">
          {mv?.lowsTrend ? tt("RSI has made {0}. ", { 0: mv.lowsTrend }) : ""}
          {tt("Numbered dots: the last 3 RSI lows (each lower than the 2 bars either side). Dashed line: joins them, teal when each low is higher than the one before. Dotted line: that direction carried on to today. Solid line: from the latest low to RSI now, teal when RSI is at least 3 points up and did not fall on the latest bar. Hover any candle for its values in words.")}
        </p>
      </Panel>
    </motion.div>
  )
}
