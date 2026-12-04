import { motion } from "motion/react"
import { ArrowDown, ArrowUp, X } from "lucide-react"
import { useEffect, useState } from "react"
import { Link } from "react-router"

import { Ohlc } from "@/components/charts/ohlc"
import { Signed } from "@/components/dash/motion"
import { pct, price } from "@/lib/format"
import { planMoney, type Plan, type Row } from "@/lib/scanner"
import { cn } from "@/lib/utils"
import { Candles } from "./candles"
import { STATE, rMultiple } from "./plan-card"
import { fetchCached } from "@/lib/store"

const rs = (v: number) => `${v < -0.5 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`

/** The selected trade, large: today's candles with the plan drawn on them, the ticket and the money. */
export function TradeChart({
  plan,
  row,
  orMinutes,
  onClose,
  eyebrow,
}: {
  plan?: Plan
  row?: Row
  orMinutes: number
  onClose?: () => void
  eyebrow?: string
}) {
  const sym = plan?.symbol ?? row?.symbol ?? ""
  return (
    <motion.section
      key={sym}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 160, damping: 20 }}
      className="mc-card flex min-w-0 flex-col gap-3 p-4"
      aria-label={`${sym} chart`}
    >
      {plan ? (
        <PlanView plan={plan} orMinutes={orMinutes} onClose={onClose} eyebrow={eyebrow} />
      ) : row && onClose ? (
        <RowView row={row} onClose={onClose} />
      ) : null}
    </motion.section>
  )
}

function Close({ onClose }: { onClose: () => void }) {
  return (
    <button
      onClick={onClose}
      aria-label="Close the chart"
      className="grid size-7 shrink-0 place-items-center rounded-full border-2 border-[var(--outline)] bg-card hover:bg-accent"
    >
      <X aria-hidden className="size-3.5" />
    </button>
  )
}

interface RsiSeries {
  ok: boolean
  t: string[]
  rsi: (number | null)[]
  ma: (number | null)[]
}

/** 5-minute RSI 14 (and its average) for the plan's candles, from the server's longer history so it is warm from 09:15. */
function usePlanRsi(plan: Plan) {
  const [rsi, setRsi] = useState<{ values: (number | null)[]; ma: (number | null)[] } | null>(null)
  const key = plan.symbol + (plan.candles?.length ?? 0)
  useEffect(() => {
    let alive = true
    const url = plan.is_index
      ? `/api/index/chart?name=${encodeURIComponent(plan.symbol)}&tf=5`
      : `/api/emascan/chart?sym=${encodeURIComponent(plan.symbol)}&tf=5`
    fetchCached<RsiSeries>(url)
      .then((d) => {
        if (!alive || !d.ok || !d.t.length) return
        // labels look like "03 Dec 15:25": keep the chart's last day, keyed by clock time
        const day = d.t[d.t.length - 1].slice(0, 6)
        const r = new Map<string, number | null>()
        const m = new Map<string, number | null>()
        d.t.forEach((t, i) => {
          if (t.startsWith(day)) {
            r.set(t.slice(7), d.rsi[i])
            m.set(t.slice(7), d.ma?.[i] ?? null)
          }
        })
        const c = plan.candles ?? []
        setRsi({ values: c.map((k) => r.get(k.t) ?? null), ma: c.map((k) => m.get(k.t) ?? null) })
      })
      .catch(() => alive && setRsi(null))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return rsi
}

function Toggle({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) {
  return (
    <button
      onClick={() => set(!on)}
      aria-pressed={on}
      className={cn(
        "font-heading rounded-full border-2 border-[var(--outline)] px-2.5 py-0.5 text-xs font-semibold",
        on ? "bg-mustard text-[#2e2419]" : "bg-card text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  )
}

function PlanView({ plan, orMinutes, onClose, eyebrow }: { plan: Plan; orMinutes: number; onClose?: () => void; eyebrow?: string }) {
  const [ema, setEma] = useState(true)
  const [showRsi, setShowRsi] = useState(true)
  const rsi = usePlanRsi(plan)
  const st = STATE[plan.state] ?? STATE.skip
  const long = plan.side !== "SHORT"
  const ix = !!plan.is_index
  const m = planMoney(plan)
  const px = (v: number | null | undefined) => (v == null ? "—" : ix ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : price(v))
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{eyebrow ?? `Selected trade · today's 5-minute candles${ix ? " · index, for reference" : ""}`}</p>
          <h2 className="font-heading flex flex-wrap items-center gap-2 text-2xl leading-tight font-bold tracking-tight">
            {plan.symbol}
            <span className="flex items-center gap-0.5 rounded-full border-2 border-[var(--outline)] bg-mustard px-2 py-0.5 text-[0.65rem] font-semibold tracking-[0.12em] text-[#2e2419]">
              {long ? <ArrowUp aria-hidden className="size-3" strokeWidth={3} /> : <ArrowDown aria-hidden className="size-3" strokeWidth={3} />}
              {long ? "LONG" : "SHORT"}
            </span>
            <span className="flex items-center gap-1 rounded-full border-2 border-[var(--outline)] px-2 py-0.5 text-xs font-medium">
              <span className={cn("size-1.5 rounded-full", st.dot)} />
              <st.icon aria-hidden className="size-3" /> {st.label}
            </span>
          </h2>
          <p className="mt-1 text-sm">{plan.status}</p>
        </div>
        <div className="flex items-center gap-3">
          <Toggle on={ema} set={setEma} label="EMA 9/21" />
          <Toggle on={showRsi} set={setShowRsi} label="RSI" />
          {!ix && (
            <Link
              to={`/analysis?sym=${encodeURIComponent(plan.symbol)}`}
              className="font-heading text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2"
            >
              Full analysis
            </Link>
          )}
          {onClose && <Close onClose={onClose} />}
        </div>
      </header>

      <Candles
        plan={plan}
        orMinutes={orMinutes}
        width={1200}
        height={showRsi && rsi ? 430 : 330}
        showEma={ema && (plan.candles ?? []).some((k) => k.e9 != null)}
        rsi={showRsi && rsi ? rsi : undefined}
      />

      <dl className="grid grid-cols-3 gap-2 text-sm sm:grid-cols-6">
        {[
          [long ? "Buy above" : "Sell below", px(plan.entry)],
          ["Stop", px(plan.stop)],
          [`Target ${rMultiple(plan)}`, px(plan.target)],
          ["Opening range", `${px(plan.or_low)} – ${px(plan.or_high)}`],
          ["Price now", px(plan.price)],
          ["Day", pct(plan.chg_pct, 2)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-muted/60 px-2.5 py-1.5">
            <dt className="eyebrow !text-[0.55rem]">{k}</dt>
            <dd className="font-heading font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      {ix ? (
        <p className="text-xs text-muted-foreground">
          An index has no volume, so no RVOL: this is the scanner's plan on its opening range for reference, not the tested ORB rule. Trade it through
          futures or options. ATR {plan.atr_pct.toFixed(2)}%.
        </p>
      ) : (
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums">
          <span>
            {plan.qty.toLocaleString("en-IN")} shares · position {rs(m.value)} · risk {rs(plan.max_loss)}
          </span>
          <span>
            At target, after charges <Signed value={m.win.net}>{rs(m.win.net)}</Signed>
          </span>
          <span>
            At stop, after charges <Signed value={m.loss.net}>{rs(m.loss.net)}</Signed>
          </span>
          <span className="text-muted-foreground">
            charges ~{rs(m.win.cost)} · RVOL {plan.rvol?.toFixed(1) ?? "—"}× · ATR {plan.atr_pct.toFixed(1)}% · gap {pct(plan.gap_pct, 1)}
          </span>
        </p>
      )}
    </>
  )
}

interface C5 {
  ok: boolean
  error?: string
  t: string[]
  o: number[]
  h: number[]
  l: number[]
  c: number[]
}

/** A stock from "who is in play" with no plan: its last session's candles and opening range only. */
function RowView({ row, onClose }: { row: Row; onClose: () => void }) {
  const [d, setD] = useState<C5>()
  useEffect(() => {
    setD(undefined)
    fetchCached<C5>(`/api/emascan/chart?sym=${encodeURIComponent(row.symbol)}&tf=5`)
      .then(setD)
      .catch((e) => setD({ ok: false, error: e instanceof Error ? e.message : String(e) } as C5))
  }, [row.symbol])
  // keep the last session only ("03 Dec 15:15" → "03 Dec")
  const day = d?.ok && d.t.length ? d.t[d.t.length - 1].slice(0, 6) : null
  const a = d?.ok && day ? d.t.findIndex((x) => x.startsWith(day)) : 0
  const sl = <T,>(x: T[]) => x.slice(Math.max(0, a))
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">
            {row.passed
              ? "Selected stock · passes the rules but is below the day's top by volume: no plan"
              : "Selected stock · not a plan: it did not pass the rules"}
          </p>
          <h2 className="font-heading text-2xl leading-tight font-bold tracking-tight">{row.symbol}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {row.passed ? "Passes the rules" : row.why || "Filtered out"} · RVOL {row.rvol?.toFixed(1) ?? "—"}× · ATR {row.atr_pct?.toFixed(1) ?? "—"}
            % · day {pct(row.chg_pct, 1)}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link
            to={`/analysis?sym=${encodeURIComponent(row.symbol)}`}
            className="font-heading text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2"
          >
            Full analysis
          </Link>
          <Close onClose={onClose} />
        </div>
      </header>
      {!d ? (
        <p className="py-14 text-center text-xs text-muted-foreground">Loading {row.symbol}'s candles…</p>
      ) : !d.ok ? (
        <p className="py-14 text-center text-xs text-muted-foreground">{d.error}</p>
      ) : (
        <Ohlc
          t={sl(d.t).map((x) => x.slice(7))}
          o={sl(d.o)}
          h={sl(d.h)}
          l={sl(d.l)}
          c={sl(d.c)}
          levels={[
            ...(row.or_high != null ? [{ label: "OR high", value: row.or_high, stroke: "var(--mustard-ink)", dash: "4 3" }] : []),
            ...(row.or_low != null ? [{ label: "OR low", value: row.or_low, stroke: "var(--mustard-ink)", dash: "4 3" }] : []),
          ]}
          height={300}
          width={1200}
        />
      )}
    </>
  )
}
