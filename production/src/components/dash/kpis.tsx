import { motion } from "motion/react"

import type { Journal } from "@/lib/api"
import { pct } from "@/lib/format"
import { CountUp, Signed, rise } from "./motion"

/** Headline numbers from the paper journal: closed trades only, except where it says open. */
export function Kpis({ journal }: { journal?: Journal }) {
  const closed = journal?.trades.filter((t) => t.status === "closed" && t.net != null) ?? []
  const open = journal?.trades.filter((t) => t.status === "open") ?? []
  const wins = closed.filter((t) => (t.net ?? 0) > 0).length
  const total = closed.reduce((s, t) => s + (t.net ?? 0), 0)
  const avg = closed.length ? total / closed.length : null
  const openAvg = open.length ? open.reduce((s, t) => s + (t.net ?? 0), 0) / open.length : null

  const tiles = [
    {
      label: "Closed paper trades",
      value: <CountUp value={closed.length} format={(v) => Math.round(v).toString()} />,
      note: `${open.length} still open`,
    },
    {
      label: "Won",
      value: closed.length ? <CountUp value={(wins / closed.length) * 100} format={(v) => `${Math.round(v)}%`} /> : "—",
      note: closed.length ? `${wins} of ${closed.length}` : "nothing closed yet",
    },
    {
      label: "Average, after charges",
      value: avg == null ? "—" : <Signed value={avg}><CountUp value={avg} format={(v) => pct(v)} /></Signed>,
      note: "per closed trade",
    },
    {
      label: "Open, marked now",
      value: openAvg == null ? "—" : <Signed value={openAvg}><CountUp value={openAvg} format={(v) => pct(v)} /></Signed>,
      note: open.length ? `average of ${open.length}` : "no open positions",
    },
  ]

  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {tiles.map((t, i) => (
        <motion.div
          key={t.label}
          variants={rise}
          whileHover={{ x: -1, y: -1, boxShadow: "6px 6px 0 0 var(--outline)" }}
          className="mc-card relative flex flex-col gap-1 overflow-hidden px-4 py-3"
        >
          <Shape kind={i} />
          <p className="eyebrow relative">{t.label}</p>
          <p className="font-heading relative text-3xl leading-none font-semibold tracking-tight tabular-nums">{t.value}</p>
          <p className="relative text-xs text-muted-foreground">{t.note}</p>
        </motion.div>
      ))}
    </div>
  )
}

/** One geometric shape per tile, tucked into the corner: circle, half-moon, quarter, triangle. */
function Shape({ kind }: { kind: number }) {
  const common = "pointer-events-none absolute"
  const spring = { type: "spring", stiffness: 90, damping: 11, delay: 0.5 + kind * 0.1 } as const
  const shapes = [
    <motion.div key={0} className={`${common} -top-5 -right-5 size-14 rounded-full bg-mustard/70`} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring} />,
    <motion.div key={1} className={`${common} -top-7 right-3 h-14 w-14 rounded-b-full bg-olive/45`} initial={{ y: -40 }} animate={{ y: 0 }} transition={spring} />,
    <motion.div key={2} className={`${common} -top-0 -right-0 size-12 rounded-bl-[3rem] bg-tan/80`} initial={{ scale: 0, originX: 1, originY: 0 }} animate={{ scale: 1 }} transition={spring} />,
    <motion.div
      key={3}
      className={`${common} top-2.5 right-2.5 size-0 border-x-[15px] border-b-[26px] border-x-transparent border-b-mustard/60`}
      initial={{ rotate: -90, opacity: 0 }}
      animate={{ rotate: 0, opacity: 1 }}
      transition={spring}
    />,
  ]
  return <span aria-hidden>{shapes[kind % shapes.length]}</span>
}
