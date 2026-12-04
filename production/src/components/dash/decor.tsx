import { motion } from "motion/react"

import { cn } from "@/lib/utils"

/* Mid-century ornaments. Decorative only: aria-hidden, never carry data. */

/** Atomic starburst: long and short rays alternating, a dot at the centre. */
export function Starburst({
  size = 48,
  rays = 12,
  color = "var(--mustard)",
  spin = true,
  className,
}: {
  size?: number
  rays?: number
  color?: string
  spin?: boolean
  className?: string
}) {
  const lines = Array.from({ length: rays * 2 }, (_, i) => {
    const a = (i / (rays * 2)) * Math.PI * 2
    const r = i % 2 === 0 ? 48 : 30
    return { x: 50 + Math.cos(a) * r, y: 50 + Math.sin(a) * r }
  })
  return (
    <motion.svg
      aria-hidden
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={cn("shrink-0", className)}
      animate={spin ? { rotate: 360 } : undefined}
      transition={spin ? { duration: 60, repeat: Infinity, ease: "linear" } : undefined}
    >
      {lines.map((p, i) => (
        <line key={i} x1={50} y1={50} x2={p.x} y2={p.y} stroke={color} strokeWidth={i % 2 === 0 ? 4 : 3} strokeLinecap="round" />
      ))}
      {lines
        .filter((_, i) => i % 2 === 0)
        .map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={4.5} fill={color} />
        ))}
      <circle cx={50} cy={50} r={9} fill={color} />
    </motion.svg>
  )
}

/** The boomerang: a soft, swept kidney shape. */
export function Boomerang({ className, color = "var(--olive)" }: { className?: string; color?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 200 120" className={className}>
      <path
        d="M10 92 C 30 30, 80 6, 112 18 C 140 28, 150 52, 190 44 C 176 82, 132 112, 94 104 C 66 98, 52 74, 10 92 Z"
        fill={color}
      />
    </svg>
  )
}

/** Large, quiet shapes behind the page, like a wallpaper print seen from close up. */
export function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <motion.div
        className="absolute -top-40 -right-32 size-[30rem] rounded-full bg-mustard/25"
        initial={{ scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 40, damping: 14 }}
      />
      <motion.div
        className="absolute top-[38rem] -left-28 size-[22rem] rounded-full border-[28px] border-olive/15"
        initial={{ scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 40, damping: 14, delay: 0.2 }}
      />
      <motion.div
        className="absolute right-[8%] bottom-[-6rem] w-[26rem] opacity-[0.14]"
        initial={{ x: 80, rotate: -20, opacity: 0 }}
        animate={{ x: 0, rotate: -8, opacity: 0.14 }}
        transition={{ type: "spring", stiffness: 30, damping: 12, delay: 0.4 }}
      >
        <Boomerang color="var(--tan)" className="w-full" />
      </motion.div>
    </div>
  )
}
