import { useEffect, useState } from "react"

import { Marquee } from "@/components/ui/marquee"
import { dataOf, usePoll } from "@/lib/api"
import { tt } from "@/lib/i18n"
import { useIndexIntraday } from "@/lib/indices"
import type { IndexView, PicksResponse } from "@/lib/picks"
import { FRESH_MS, fetchCached } from "@/lib/store"
import { cn } from "@/lib/utils"

/*
 * The ticker tape above the nav (Magic UI Marquee): NIFTY with a mini intraday chart, the other indices, how many F&O
 * stocks rose / fell, the top gainers and losers (/api/movers) and the sector indices. Pauses on hover; still under
 * reduced motion. Data comes from the same saved answers as the pages, re-checked every 15 minutes.
 */

interface Mover {
  sym: string
  price: number | null
  chg: number
}
interface Movers {
  ok?: boolean
  up?: number
  down?: number
  gainers?: Mover[]
  losers?: Mover[]
}

const fmt = (v: number, d = 2) => v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })

function useMovers() {
  const [m, setM] = useState<Movers>()
  useEffect(() => {
    let alive = true
    const get = () =>
      fetchCached<Movers>("/api/movers", FRESH_MS, 60_000, (v) => !!v?.ok)
        .then((v) => alive && v?.ok && setM(v))
        .catch(() => {})
    void get()
    const id = window.setInterval(get, FRESH_MS)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [])
  return m
}

function Chg({ v }: { v: number | null | undefined }) {
  if (v == null) return <span className="text-white/40">—</span>
  const up = v > 0,
    flat = Math.abs(v) < 0.005
  return (
    <span className={cn("tabular-nums", flat ? "text-white/60" : up ? "text-[#7fe0a0]" : "text-[#ff9a7a]")}>
      {flat ? "■" : up ? "▲" : "▼"} {fmt(Math.abs(v))}%
    </span>
  )
}

function Spark({ closes }: { closes: number[] }) {
  if (closes.length < 6) return null
  const lo = Math.min(...closes),
    hi = Math.max(...closes),
    span = hi - lo || 1
  const pts = closes.map((c, i) => `${((i / (closes.length - 1)) * 56).toFixed(1)},${(14 - ((c - lo) / span) * 12).toFixed(1)}`).join(" ")
  const up = closes[closes.length - 1] >= closes[0]
  return (
    <svg width="56" height="16" viewBox="0 0 56 16" aria-hidden className="shrink-0">
      <polyline points={pts} fill="none" stroke={up ? "#7fe0a0" : "#ff9a7a"} strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}

const Item = ({ children }: { children: React.ReactNode }) => <span className="flex items-center gap-2 px-1 whitespace-nowrap">{children}</span>
const Sep = () => (
  <span aria-hidden className="text-white/20">
    |
  </span>
)

export function TickerTape() {
  const picks = dataOf(usePoll<PicksResponse>("/api/picks", FRESH_MS))
  const idx = dataOf(useIndexIntraday())
  const mv = useMovers()
  const indices: IndexView[] = picks?.picks?.indices ?? []
  const market = indices.filter((v) => v.kind === "market")
  const sectors = indices.filter((v) => v.kind === "sector")
  const nifty = idx?.orb?.find((o) => o.symbol === "NIFTY 50") as { candles?: { c: number }[] } | undefined
  const closes = (nifty?.candles ?? []).map((c) => c.c)
  if (!market.length && !mv?.gainers?.length) return <div className="h-9 bg-[#0b0b0c]" aria-hidden />

  return (
    <div className="bg-[#0b0b0c] text-[0.78rem] text-white/85" role="region" aria-label={tt("Market ticker")}>
      <Marquee pauseOnHover repeat={3} className="h-9 items-center p-0 [--duration:70s] [--gap:2rem]">
        {market.map((v) => (
          <Item key={v.name}>
            <b className="font-semibold text-white">{v.name}</b>
            <span className="tabular-nums">{fmt(v.close)}</span>
            <Chg v={v.chg} />
            {v.name === "NIFTY 50" && <Spark closes={closes} />}
          </Item>
        ))}
        {mv?.up != null && (
          <Item>
            <Sep />
            <span className="text-white/60">{tt("F&O breadth")}</span>
            <span className="text-[#7fe0a0] tabular-nums">▲ {mv.up}</span>
            <span className="text-[#ff9a7a] tabular-nums">▼ {mv.down}</span>
          </Item>
        )}
        {(mv?.gainers ?? []).length > 0 && (
          <Item>
            <Sep />
            <span className="text-white/60">{tt("Top gainers")}</span>
          </Item>
        )}
        {(mv?.gainers ?? []).map((g) => (
          <Item key={`g${g.sym}`}>
            <b className="font-semibold text-white">{g.sym}</b>
            {g.price != null && <span className="tabular-nums">{fmt(g.price)}</span>}
            <Chg v={g.chg} />
          </Item>
        ))}
        {(mv?.losers ?? []).length > 0 && (
          <Item>
            <Sep />
            <span className="text-white/60">{tt("Top losers")}</span>
          </Item>
        )}
        {(mv?.losers ?? []).map((g) => (
          <Item key={`l${g.sym}`}>
            <b className="font-semibold text-white">{g.sym}</b>
            {g.price != null && <span className="tabular-nums">{fmt(g.price)}</span>}
            <Chg v={g.chg} />
          </Item>
        ))}
        {sectors.length > 0 && (
          <Item>
            <Sep />
            <span className="text-white/60">{tt("Sectors")}</span>
          </Item>
        )}
        {sectors.map((s) => (
          <Item key={s.name}>
            <b className="font-semibold text-white">{s.name.replace(/^NIFTY /, "")}</b>
            <Chg v={s.chg} />
          </Item>
        ))}
      </Marquee>
    </div>
  )
}
