import { RefreshCw, Search } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { Signed, Stagger } from "@/components/dash/motion"
import { Panel } from "@/components/dash/panel"
import { Hero } from "@/components/layout"
import { Pager, Segmented, StockLink } from "@/components/mc"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { fetchJson } from "@/lib/api"
import { CLOUD } from "@/lib/cloud"
import { pct, price } from "@/lib/format"
import { FRESH_MS, age, load, save } from "@/lib/store"
import { cn } from "@/lib/utils"

/*
 * Smoothed RSI board (server: aitrader/srsi.py, /api/srsi/live). The user's rules: RSI 14 crossing its smoothed MA
 * (RMA 14), first on 5-minute then on 15-minute candles, in 30–40 to buy and 60–70 to sell. Watch only: backtested on
 * 222 F&O stocks 2020–26 with no tradeable edge (runs/srsi_study.py). Every filter here works on the loaded data, so
 * switching is instant; the data itself is re-downloaded at most every 15 minutes.
 */

type Side = "buy" | "sell"
interface Sig {
  side: Side
  w: 15 | 60 // 15 = the 5-minute cross inside the same 15-minute candle; 60 = up to an hour before
  at: string
  at5: string
  rsi5: number | null
  rsi15: number | null
  entry: number
  ret: number
}
interface Row {
  sym: string
  name: string
  time: string
  day: string
  price: number
  chg: number | null
  rsi5: number | null
  ma5: number | null
  rsi15: number | null
  ma15: number | null
  signals: Sig[]
  pending: { side: Side; at5: string; rsi5: number | null; mins: number }[]
  zone: Side | null
}
interface Live {
  ok?: boolean
  loading?: boolean
  error?: string
  as_of?: string
  computed?: string
  source?: string
  rows?: Row[]
  missing?: string[]
}

const KEY = "srsi:live"
const URL = "/api/srsi/live"
const good = (d: Live) => !!d?.ok && Array.isArray(d.rows)

/** The board from the browser's store at once, refreshed when older than 15 minutes; "still building" answers are retried. */
function useLive() {
  const [data, setData] = useState<Live>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const timer = useRef<number>(undefined)

  const fetchNow = useCallback(async (force = false, tries = 0) => {
    setBusy(true)
    try {
      const d = await fetchJson<Live>(force && !CLOUD ? `${URL}?force=1` : URL, {}, 60_000)
      if (good(d)) {
        setData(d)
        setError(undefined)
        void save(KEY, d)
      } else if (d?.loading && tries < 30) {
        timer.current = window.setTimeout(() => void fetchNow(false, tries + 1), 10_000) // the server is downloading candles
        return
      } else setError(d?.error ?? "No data yet")
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(false)
  }, [])

  useEffect(() => {
    let alive = true
    let id: number | undefined
    void (async () => {
      const s = await load<Live>(KEY)
      if (!alive) return
      if (s && good(s.value)) setData(s.value)
      if (!s || age(s) >= FRESH_MS) void fetchNow()
      id = window.setInterval(() => void fetchNow(), FRESH_MS)
    })()
    return () => {
      alive = false
      window.clearInterval(id)
      window.clearTimeout(timer.current)
    }
  }, [fetchNow])

  return { data, busy, error, refresh: () => void fetchNow(true) }
}

type Show = "signals" | "waiting" | "zone" | "all"
type Win = "strict" | "hour"
type SideF = "both" | Side

const sideOk = (f: SideF, s: Side) => f === "both" || f === s

/** What the row shows under the filters: its latest signal, else a waiting 5-minute cross, else the zone. */
function view(r: Row, win: Win, side: SideF) {
  const sigs = r.signals.filter((s) => sideOk(side, s.side) && (win === "hour" || s.w === 15))
  const sig = sigs.length ? sigs[sigs.length - 1] : undefined
  const wait = r.pending.filter((p) => sideOk(side, p.side)).sort((a, b) => a.mins - b.mins)[0]
  const zone = r.zone && sideOk(side, r.zone) ? r.zone : null
  return { sig, sigs, wait, zone }
}

function RsiCell({ rsi, ma }: { rsi: number | null; ma: number | null }) {
  if (rsi == null) return <span className="text-muted-foreground">—</span>
  const above = ma != null && rsi > ma
  return (
    <span className="tabular-nums" title={ma != null ? `RSI ${rsi} vs its smoothed MA ${ma}` : undefined}>
      <b className={cn(rsi <= 40 ? "text-gain" : rsi >= 60 ? "text-loss" : "")}>{rsi.toFixed(1)}</b>
      <span className="text-muted-foreground">
        {" "}
        {above ? "▲" : "▼"} MA {ma?.toFixed(1) ?? "—"}
      </span>
    </span>
  )
}

function StateBadge({ v }: { v: ReturnType<typeof view> }) {
  const base = "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.7rem] font-semibold whitespace-nowrap"
  if (v.sig)
    return (
      <span
        className={cn(base, v.sig.side === "buy" ? "bg-gain/15 text-gain" : "bg-loss/15 text-loss")}
        title={`5-min cross ${v.sig.at5} (RSI ${v.sig.rsi5}), 15-min cross completed ${v.sig.at} (RSI ${v.sig.rsi15})`}
      >
        {v.sig.side === "buy" ? "Buy signal" : "Sell signal"} · {v.sig.at}
        {v.sigs.length > 1 && <span className="font-normal opacity-80">+{v.sigs.length - 1}</span>}
      </span>
    )
  if (v.wait)
    return (
      <span
        className={cn(base, "bg-mustard/25 text-foreground")}
        title="The 5-minute RSI crossed in the band; the 15-minute cross has not followed yet"
      >
        {v.wait.side === "buy" ? "Buy" : "Sell"}: 5-min crossed {v.wait.at5} · waiting
      </span>
    )
  if (v.zone) return <span className={cn(base, "bg-muted text-foreground")}>In the {v.zone === "buy" ? "buy (30–40)" : "sell (60–70)"} zone</span>
  return <span className="text-xs text-muted-foreground">—</span>
}

export function Srsi() {
  const { data, busy, error, refresh } = useLive()
  const [q, setQ] = useState("")
  const [side, setSide] = useState<SideF>("both")
  const [win, setWin] = useState<Win>("strict")
  const [show, setShow] = useState<Show>("signals")
  const [page, setPage] = useState(1)
  const SIZE = 25

  const rows = useMemo(() => data?.rows ?? [], [data])
  const views = useMemo(() => rows.map((r) => ({ r, v: view(r, win, side) })), [rows, win, side])
  const counts = useMemo(
    () => ({
      signals: views.filter((x) => x.v.sig).length,
      waiting: views.filter((x) => !x.v.sig && x.v.wait).length,
      zone: views.filter((x) => !x.v.sig && !x.v.wait && x.v.zone).length,
      all: views.length,
    }),
    [views],
  )
  const list = useMemo(() => {
    const needle = q.trim().toUpperCase()
    const rank = (x: (typeof views)[number]) => (x.v.sig ? 0 : x.v.wait ? 1 : x.v.zone ? 2 : 3)
    return views
      .filter(({ r }) => !needle || r.sym.includes(needle) || r.name.toUpperCase().includes(needle))
      .filter(({ v }) =>
        show === "signals" ? !!v.sig : show === "waiting" ? !v.sig && !!v.wait : show === "zone" ? !v.sig && !v.wait && !!v.zone : true,
      )
      .sort((a, b) => rank(a) - rank(b) || (b.v.sig?.at ?? "").localeCompare(a.v.sig?.at ?? "") || a.r.sym.localeCompare(b.r.sym))
  }, [views, q, show])
  useEffect(() => setPage(1), [q, side, win, show])
  const shown = list.slice((page - 1) * SIZE, page * SIZE)
  const day = rows[0]?.day

  return (
    <>
      <Hero
        bold="Smoothed RSI,"
        light="watched."
        aside={
          <button
            onClick={refresh}
            disabled={busy}
            className="font-heading flex items-center gap-2 rounded-full border-2 border-[var(--outline)] bg-card px-4 py-2 text-sm font-semibold shadow-[3px_3px_0_0_var(--outline)] disabled:opacity-60"
          >
            <RefreshCw aria-hidden className={cn("size-4", busy && "animate-spin")} /> Refresh
          </button>
        }
      >
        RSI crossing its smoothed average, first on 5-minute then on 15-minute candles. Watch only: in testing it had no edge after charges.
      </Hero>

      <Stagger className="flex flex-col gap-6">
        <div className="grid gap-4 md:grid-cols-3">
          <Panel eyebrow="Buy signal" title="Dip turning up" dot="olive">
            <ol className="flex list-decimal flex-col gap-1 pl-4 text-sm leading-relaxed">
              <li>5-minute RSI is between 30 and 40 and crosses above its smoothed average (RMA 14). The candle closes.</li>
              <li>Then the 15-minute RSI, also 30–40, crosses above its smoothed average.</li>
              <li>The signal is when that 15-minute candle closes.</li>
            </ol>
          </Panel>
          <Panel eyebrow="Sell signal" title="Rise turning down" dot="tan">
            <ol className="flex list-decimal flex-col gap-1 pl-4 text-sm leading-relaxed">
              <li>5-minute RSI is between 60 and 70 and crosses below its smoothed average. The candle closes.</li>
              <li>Then the 15-minute RSI, also 60–70, crosses below its smoothed average.</li>
              <li>The signal is when that 15-minute candle closes.</li>
            </ol>
          </Panel>
          <Panel eyebrow="Tested 2020–26 · 222 F&O stocks" title="What it did" dot="mustard">
            <ul className="flex flex-col gap-1.5 text-sm leading-relaxed">
              <li>
                <b>Intraday buy</b>: beat a random entry by 0.12% a trade, but charges (0.10%) took it all. ₹2L → ₹1.26L.
              </li>
              <li>
                <b>Hold to the sell signal</b>: ₹2L → ₹5.11L, but random buys held as long did better (−0.46% a trade).
              </li>
              <li>
                <b>Short on the sell signal</b>: lost in all 7 years.
              </li>
            </ul>
          </Panel>
        </div>

        <section className="mc-card flex flex-col gap-4 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-52 flex-1">
              <Search aria-hidden className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a stock" className="pl-9" />
            </div>
            <Segmented
              label="Side"
              value={side}
              onChange={setSide}
              options={[
                ["both", "Buy & sell"],
                ["buy", "Buy"],
                ["sell", "Sell"],
              ]}
            />
            <Segmented
              label="5-min cross"
              value={win}
              onChange={setWin}
              options={[
                ["strict", "Same 15 min"],
                ["hour", "Within 1 hour"],
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label="Show"
              value={show}
              onChange={setShow}
              options={[
                ["signals", `Signals today (${counts.signals})`],
                ["waiting", `Waiting for 15-min (${counts.waiting})`],
                ["zone", `In the zone (${counts.zone})`],
                ["all", `All (${counts.all})`],
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {data?.rows
                ? `${day ?? ""} · candles to ${rows[0]?.time ?? "—"} · ${data.computed ? `built ${data.computed}` : ""}${data.missing?.length ? ` · ${data.missing.length} without data` : ""}`
                : busy
                  ? "Loading… the first load downloads today's candles (1–3 minutes)"
                  : (error ?? "")}
            </p>
          </div>

          {list.length === 0 ? (
            <p className="rounded-xl border-2 border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
              {!data?.rows
                ? busy
                  ? "Loading the board…"
                  : (error ?? "No data")
                : show === "signals"
                  ? "No signal today with these filters. Signals need both crosses inside the band, which is rare: try “Within 1 hour” or “Waiting for 15-min”."
                  : "Nothing matches these filters."}
            </p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Stock</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead className="text-right">Today</TableHead>
                    <TableHead>RSI 5-min</TableHead>
                    <TableHead>RSI 15-min</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead className="text-right">Since signal</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map(({ r, v }) => (
                    <TableRow key={r.sym}>
                      <TableCell>
                        <StockLink sym={r.sym} />
                        <span className="block max-w-56 truncate text-[0.7rem] text-muted-foreground">{r.name}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{price(r.price)}</TableCell>
                      <TableCell className="text-right">
                        <Signed value={r.chg}>{pct(r.chg, 2)}</Signed>
                      </TableCell>
                      <TableCell>
                        <RsiCell rsi={r.rsi5} ma={r.ma5} />
                      </TableCell>
                      <TableCell>
                        <RsiCell rsi={r.rsi15} ma={r.ma15} />
                      </TableCell>
                      <TableCell>
                        <StateBadge v={v} />
                      </TableCell>
                      <TableCell className="text-right">
                        {v.sig ? (
                          <span title={`From ${price(v.sig.entry)}, the open after the signal`}>
                            <Signed value={v.sig.ret}>{pct(v.sig.ret, 2)}</Signed>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <Pager page={page} size={SIZE} total={list.length} onPage={setPage} what="stocks" />
            </>
          )}
        </section>

        <p className="text-xs leading-relaxed text-muted-foreground">
          “Since signal” is the move from the open right after the signal to the last price, in the signal's direction. Updates every 15 minutes in
          market hours. Paper research only: nothing here is advice or places an order.
        </p>
      </Stagger>
    </>
  )
}
