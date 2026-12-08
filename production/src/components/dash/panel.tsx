import type { ReactNode } from "react"
import { motion } from "motion/react"

import { cn } from "@/lib/utils"
import { rise } from "./motion"

type Dot = "mustard" | "olive" | "tan"
const DOT: Record<Dot, string> = { mustard: "bg-mustard", olive: "bg-olive", tan: "bg-tan" }

export function Panel({
  eyebrow,
  title,
  aside,
  children,
  className,
  dot = "mustard",
}: {
  dot?: Dot
  eyebrow?: string
  title: string
  aside?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <motion.section
      variants={rise}
      whileHover={{ x: -1, y: -1, boxShadow: "0 14px 32px -20px rgba(0,0,0,0.28)" }}
      transition={{ type: "spring", stiffness: 400, damping: 22 }}
      className={cn("mc-card flex flex-col gap-4 p-5", className)}
    >
      <header className="-mx-5 flex flex-col gap-3 border-b border-border px-5 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          {eyebrow && (
            <p className="eyebrow flex items-center gap-2">
              <span className={cn("size-2 rounded-full ring-2 ring-[var(--outline)]", DOT[dot])} />
              {eyebrow}
            </p>
          )}
          <h2 className="font-heading text-lg leading-tight font-semibold tracking-tight">
            {title}
          </h2>
        </div>
        {aside}
      </header>
      {children}
    </motion.section>
  )
}

/** Quiet empty state: a sentence, not an illustration. */
export function Stillness({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-20 flex-1 items-center justify-center rounded-xl border-2 border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
      <p className="max-w-xs leading-relaxed">{children}</p>
    </div>
  )
}
