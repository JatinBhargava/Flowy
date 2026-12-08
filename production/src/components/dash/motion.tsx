import { animate, motion, useInView, useReducedMotion, type Variants } from "motion/react"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react"

import { cn } from "@/lib/utils"
import { signColor } from "@/lib/format"

/* Mid-century motion: confident springs with a little bounce, like a sprung cabinet door. */
export const EASE = [0.22, 0.61, 0.36, 1] as const

export const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08, delayChildren: 0.15 } },
}

export const SPRING = { type: "spring", stiffness: 120, damping: 14, mass: 0.9 } as const

export const rise: Variants = {
  hidden: { opacity: 0, y: 36, rotate: -0.6 },
  show: { opacity: 1, y: 0, rotate: 0, transition: SPRING },
}

export function Stagger({ children, className, nav }: { children: ReactNode; className?: string; nav?: string }) {
  return (
    <motion.div variants={stagger} initial="hidden" animate="show" className={className} data-nav={nav}>
      {children}
    </motion.div>
  )
}

export function Rise({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div variants={rise} className={className}>
      {children}
    </motion.div>
  )
}

/** Counts from the previous value to the new one when it scrolls into view. */
export function CountUp({
  value,
  format,
  className,
}: {
  value: number
  format: (v: number) => string
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const inView = useInView(ref, { once: true })
  const reduce = useReducedMotion()
  const current = useRef(reduce ? value : 0) // what is on screen now, so a restart resumes from there
  const [shown, setShown] = useState(current.current)

  useEffect(() => {
    if (!inView) return
    if (reduce) {
      setShown(value)
      return
    }
    const ctl = animate(current.current, value, {
      duration: 1.4,
      ease: EASE,
      onUpdate: (v) => {
        current.current = v
        setShown(v)
      },
    })
    return () => ctl.stop()
  }, [value, inView, reduce])

  return (
    <span ref={ref} className={className}>
      {format(shown)}
    </span>
  )
}

/** A signed number in ink, with a small coloured arrow carrying the direction. */
export function Signed({ value, children, className }: { value: number | null | undefined; children: ReactNode; className?: string }) {
  const v = value == null || Math.abs(value) < 0.005 ? 0 : value // matches what pct() prints at 2 digits
  const Icon = v === 0 ? Minus : v > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span className={cn("inline-flex items-center gap-1 tabular-nums", className)}>
      <Icon aria-hidden className={cn("size-3.5 shrink-0", signColor(v))} strokeWidth={2.25} />
      {children}
    </span>
  )
}

/** Breathing dot for live status. */
export function Breath({ live }: { live: boolean }) {
  return (
    <span className="relative inline-flex size-2.5">
      {live && (
        <motion.span
          className="absolute inset-0 rounded-full bg-gain"
          animate={{ scale: [1, 2.2], opacity: [0.45, 0] }}
          transition={{ duration: 2.6, repeat: Infinity, ease: "easeOut" }}
        />
      )}
      <span className={cn("relative size-2.5 rounded-full", live ? "bg-gain" : "bg-muted-foreground/50")} />
    </span>
  )
}
