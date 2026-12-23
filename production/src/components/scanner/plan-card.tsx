import {
  Activity,
  AlarmClockOff,
  Ban,
  Clock,
  Hourglass,
  Loader,
  OctagonX,
  Trophy,
  type LucideIcon,
} from "lucide-react"

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { outStep } from "@/lib/orb-second"
import type { Plan, PlanState } from "@/lib/scanner"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"
// aitrader/scanner.py STATES. Icon + words always; the dot colour is ornament, never the only cue.
export const STATE: Record<PlanState, { label: string; icon: LucideIcon; dot: string }> = {
  forming: { label: tt("Range forming"), icon: Loader, dot: "bg-tan" },
  wait: { label: tt("Waiting"), icon: Hourglass, dot: "bg-[#f59e0b]" },
  active: { label: tt("In trade"), icon: Activity, dot: "bg-[#2563eb]" },
  target: { label: tt("Target hit"), icon: Trophy, dot: "bg-gain" },
  stopped: { label: tt("Stopped out"), icon: OctagonX, dot: "bg-loss" },
  closed: { label: tt("Squared off 15:14"), icon: Clock, dot: "bg-muted-foreground" },
  late: { label: tt("Too late"), icon: AlarmClockOff, dot: "bg-muted-foreground" },
  skip: { label: tt("Skip"), icon: Ban, dot: "bg-muted-foreground" },
}

/** Where a plan of the ORB page stands, in words: the Ts it has reached, and where it ended. */
export function planLabel(p: Plan): string {
  const top = p.top ?? 0
  if (p.live?.breaking) return p.live.breaking === "up" ? tt("Breaking above now") : tt("Breaking below now")
  if (p.again) return p.again === "up" ? tt("Above its range again") : tt("Below its range again") // the first trade is over: a new break
  if (p.state === "active") return p.live?.stop_touched ? tt("At its stop now") : top ? tt("In trade · T{0} hit", { 0: top }) : tt("In trade")
  if (p.state === "target") return tt("T{0} hit, out at T{1}", { 0: top, 1: outStep(top) })
  if (p.state === "closed" && p.out_at !== "15:14") return tt("T{0} hit, out at entry", { 0: top })
  if (p.state === "closed" && top) return tt("T{0} hit, sold 15:14", { 0: top })
  return (STATE[p.state] ?? STATE.skip).label
}

/** The plan's target as a multiple of its risk: "2R", "2.5R". */
export function rMultiple(p: { entry: number; stop: number; target: number }) {
  const risk = Math.abs(p.entry - p.stop)
  return risk > 0 ? `${+(Math.abs(p.target - p.entry) / risk).toFixed(1)}R` : "—"
}

/** The index's futures volume over its range: busy / normal / quiet, with what the backtest says about each. */
export function FutVolume({ fut }: { fut: NonNullable<Plan["fut"]> }) {
  const look = {
    busy: {
      dot: "bg-gain",
      word: tt("Busy"),
      note: tt("busy days: break-even in the backtest (+0.01 to +0.04R after costs)"),
    },
    normal: {
      dot: "bg-slate-400",
      word: tt("Normal"),
      note: tt("a normal day: no edge after costs"),
    },
    quiet: {
      dot: "bg-loss",
      word: tt("Quiet: skip"),
      note: tt("quiet days lost in every test (60-min range −0.04 to −0.09R, 15-min −0.12 to −0.15R)"),
    },
  } as const
  const l = fut.label ? look[fut.label] : null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <p
          tabIndex={0}
          className={cn(
            "flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg px-2.5 py-1.5 text-[0.7rem] ring-1 outline-none",
            fut.label === "quiet"
              ? "bg-loss/10 text-muted-foreground ring-loss/40 [border-style:dashed]"
              : fut.label === "busy"
                ? "bg-gain/10 text-muted-foreground ring-gain/30"
                : "bg-slate-50 text-muted-foreground ring-slate-200 dark:bg-slate-900 dark:ring-slate-700",
          )}
        >
          {l && <span className={cn("size-1.5 shrink-0 rounded-full", l.dot)} />}
          {fut.forming ? (
            tt("Futures volume: measured once the range ends (10:15)")
          ) : fut.pending ? (
            tt("Futures volume: fetching…")
          ) : fut.error ? (
            tt("Futures volume: not available (Groww error), will retry")
          ) : fut.rvol == null ? (
            tt("Futures volume: not enough history")
          ) : (
            <>
              {tt("Futures volume")} <b className="tabular-nums text-foreground">{fut.rvol.toFixed(2)}×</b> {tt("usual by 10:15")}
              <span
                className={cn("ml-auto font-semibold", fut.label === "quiet" ? "text-loss" : fut.label === "busy" ? "text-gain" : "text-foreground")}
              >
                {l?.word}
              </span>
              {/* where today sits: quiet < 0.8×, normal, busy ≥ 1.3× (scale 0–2×) */}
              <span aria-hidden className="relative mt-0.5 flex h-1.5 w-full overflow-hidden rounded-full">
                <span className="h-full w-[40%] bg-loss/25" />
                <span className="h-full w-[25%] bg-slate-300/70 dark:bg-slate-600" />
                <span className="h-full w-[35%] bg-gain/30" />
                <span
                  className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card bg-foreground shadow"
                  style={{ left: `${Math.min(98, Math.max(2, (fut.rvol / 2) * 100))}%` }}
                />
              </span>
            </>
          )}
        </p>
      </TooltipTrigger>
      <TooltipContent className="max-w-72 text-xs leading-snug">
        <p>
          {tt(
            "Volume of the index's futures (all monthly contracts) from 09:15 to 10:15, against the same window over the last 20 sessions. Fixed once the range ends, so it is fetched once a day. Busy ≥ 1.3×, quiet < 0.8×.",
          )}
        </p>
        {l && (
          <p>
            {tt("This is")} {l.note}.
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
