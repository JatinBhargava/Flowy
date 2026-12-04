import { motion } from "motion/react"

/**
 * A sunburst dial, like a 1950s wall clock: one ray per few days of the phase.
 * Rays for days already passed are filled; the rest wait, faint.
 */
export function Dial({ progress, size = 156, label }: { progress: number; size?: number; label: string }) {
  const RAYS = 40
  const lit = Math.max(progress > 0 ? 1 : 0, Math.round(Math.min(1, progress) * RAYS))
  return (
    <svg viewBox="0 0 160 160" width={size} height={size} role="img" aria-label={label}>
      <circle cx={80} cy={80} r={46} fill="var(--card)" stroke="var(--muted-foreground)" strokeWidth={2} />
      {Array.from({ length: RAYS }, (_, i) => {
        const a = (i / RAYS) * Math.PI * 2 - Math.PI / 2
        const long = i % 5 === 0
        const r0 = 54
        const r1 = long ? 76 : 68
        const on = i < lit
        return (
          <motion.line
            key={i}
            x1={80 + Math.cos(a) * r0}
            y1={80 + Math.sin(a) * r0}
            x2={80 + Math.cos(a) * r1}
            y2={80 + Math.sin(a) * r1}
            stroke={on ? "var(--mustard)" : "var(--border)"}
            strokeWidth={long ? 4 : 3}
            strokeLinecap="round"
            initial={{ pathLength: 0, opacity: 0 }}
            animate={{ pathLength: 1, opacity: 1 }}
            transition={{ type: "spring", stiffness: 140, damping: 16, delay: 0.3 + i * 0.018 }}
          />
        )
      })}
      {/* a pointer travels round the rim to today */}
      <motion.path
        d="M80 36 L74.5 46 L85.5 46 Z"
        fill="var(--ink)"
        style={{ originX: "80px", originY: "80px" }}
        initial={{ rotate: 0 }}
        animate={{ rotate: Math.min(1, progress) * 360 }}
        transition={{ type: "spring", stiffness: 50, damping: 9, delay: 0.6 }}
      />
    </svg>
  )
}
