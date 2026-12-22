import type { Plan } from "@/lib/scanner"
import { cn } from "@/lib/utils"

import { tt } from "@/lib/i18n"

const SHOWN = 5 // the latest breakout times

/** Which stocks broke their range at which time, newest first: the last few 5-minute candles that had a breakout
 *  (the candle's start, as on the cards), and above them the ones the 20-second price pulse shows breaking out now,
 *  before the next scan confirms the candle. Within the page's filters; a stock takes you to its card. */
export function BreakoutTimes({ plans, onPick }: { plans: Plan[]; onPick: (sym: string) => void }) {
  const byTime = new Map<string, Plan[]>()
  for (const p of plans) {
    if (!p.break_at) continue
    byTime.set(p.break_at, [...(byTime.get(p.break_at) ?? []), p])
  }
  const times = [...byTime.keys()].sort().reverse().slice(0, SHOWN)
  const now = plans.filter((p) => !p.break_at && p.live?.breaking)
  const chip = (p: Plan, up: boolean) => (
    <button
      key={p.symbol}
      type="button"
      onClick={() => onPick(p.symbol)}
      className={cn(
        "rounded-full px-2 py-1 text-[0.7rem] font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
        up ? "bg-gain/10 text-gain" : "bg-loss/10 text-loss",
      )}
      title={up ? tt("broke above its range") : tt("broke below its range")}
    >
      {up ? "↑" : "↓"} {p.symbol}
    </button>
  )
  return (
    <section data-nav="" className="mc-card flex flex-col gap-2.5 px-4 py-3" aria-label={tt("Breakouts by time")}>
      <h2 className="font-heading text-sm font-semibold">{tt("Breakouts by time")}</h2>
      {!times.length && !now.length ? (
        <p className="text-xs text-muted-foreground">{tt("No breakout yet.")}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {now.length > 0 && (
            <li className="flex flex-col gap-1">
              <span className="flex items-center gap-1.5 text-[0.7rem] font-medium text-blue-700 dark:text-blue-300">
                <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-blue-600" />
                {tt("Now (live, candle not closed)")}
              </span>
              <div className="flex flex-wrap gap-1">{now.map((p) => chip(p, p.live?.breaking === "up"))}</div>
            </li>
          )}
          {times.map((t) => (
            <li key={t} className="flex flex-col gap-1">
              <span className="text-[0.7rem] font-medium text-muted-foreground tabular-nums">
                {t} · {byTime.get(t)!.length}
              </span>
              <div className="flex flex-wrap gap-1">{byTime.get(t)!.map((p) => chip(p, p.side === "LONG"))}</div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
