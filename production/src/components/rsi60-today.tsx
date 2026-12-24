import { Check, Flag, X } from "lucide-react";
import { useState } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** One signal of the day (server: rsi60.py _signals()): its time, entry, what came first, when, the price it ended at, its target, and the
 *  highest price on the way, the closest it came to the target (boards saved before 24 Dec 2026: the target only for open ones, no best). */
export type DaySignal = [at: string, entry: number, hit: "target" | "sl" | null, hitAt: string | null, exit: number, target?: number, best?: number];

/** How close a signal came to its target: the highest price on the way and how much of the way that was (user, 24 Dec 2026:
 *  "add closest reached to target in signal card for every signal"). Null once it reached it, or without the figures. */
function closest([, entry, hit, , , target, best]: DaySignal): { best: number; part: number } | null {
  if (best == null || target == null || !(target > entry)) return null
  return { best, part: hit === "target" ? 100 : Math.min(100, Math.max(0, Math.round((100 * (best - entry)) / (target - entry)))) }
}

/** The closest a signal came to its target, as the app shows it: the price, a bar from the entry to the target filled that
 *  far, and the flag with how much of the way. Green reached, blue still running, faint stopped out first. */
function Reach({ s }: { s: DaySignal }) {
  const near = closest(s)
  if (!near) return <>—</>
  const tone = s[2] === "target" ? UP : s[2] === "sl" ? "opacity-60" : "text-sky-300 dark:text-sky-700"
  return (
    <span className={cn("inline-flex items-center gap-1.5", tone)} aria-label={tt("Closest {0} · {1}% of the way", { 0: price(near.best), 1: near.part })}>
      <span className="opacity-90 max-sm:hidden">{price(near.best).replace("₹", "")}</span>
      <span aria-hidden className="relative h-1 w-10 overflow-hidden rounded-full bg-current/20">
        <span className="absolute inset-y-0 left-0 rounded-full bg-current" style={{ width: `${near.part}%` }} />
      </span>
      <span aria-hidden className="inline-flex items-center gap-0.5 font-semibold">
        <Flag className="size-2.5" strokeWidth={2.5} fill={s[2] === "target" ? "currentColor" : "none"} />
        {near.part}%
      </span>
    </span>
  )
}

const SHOWN = 8;
/** profit and loss on the box, which is dark on the light page and light on the dark one */
const UP = "text-green-400 dark:text-green-700";
const DOWN = "text-red-400 dark:text-red-700";

/** A signal's profit or loss a share, in ₹ and % (user, 23 Dec 2026: "profit and loss also in each result"). */
function Made({ entry, exit }: { entry: number; exit: number }) {
  const v = Math.round((exit - entry) * 100) / 100;
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return (
    <span className={cn("font-semibold whitespace-nowrap", v > 0 ? UP : v < 0 ? DOWN : "")}>
      {sign}
      {price(Math.abs(v)).replace("₹", "")} <span className="font-normal">{sign}{Math.abs((100 * v) / entry).toFixed(2)}%</span>
    </span>
  );
}

/**
 * How often the stock's signals reached the target and the SL today (user, 23 Dec 2026: "last target hit at today and
 * total times it when tap of win/loss some icon"): the two counts beside the name; hover or a tap gives the times.
 */
export function TodayHits({ sym, list, now, over }: { sym: string; list?: DaySignal[]; /** the live price, for a signal still open */ now: number; /** the session has ended */ over: boolean }) {
  const [open, setOpen] = useState(false);
  if (!list?.length) return null;
  const by = (k: "target" | "sl") => list.filter((x) => x[2] === k).map((x) => x[3] ?? "").sort();
  const won = by("target");
  const lost = by("sl");
  const latest = [...list].reverse();
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={tt("Results today of {0}: target {1}, SL {2}", { 0: sym, 1: won.length, 2: lost.length })}
          // as LevelsDot: the row opens on a click, this only shows its box
          onPointerDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
          className="-my-2 inline-flex h-8 shrink-0 cursor-help items-center gap-1 rounded-md px-0.5 text-[0.7rem] font-semibold tabular-nums"
        >
          <span className={cn("inline-flex items-center", won.length ? "text-gain" : "text-muted-foreground")}>
            <Check aria-hidden className="size-3" strokeWidth={3} />
            {won.length}
          </span>
          <span className={cn("inline-flex items-center", lost.length ? "text-loss" : "text-muted-foreground")}>
            <X aria-hidden className="size-3" strokeWidth={3} />
            {lost.length}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start" collisionPadding={8} className="max-w-[calc(100vw-1rem)] max-sm:px-2" onClick={(e) => e.stopPropagation()}>
        <p className="font-semibold">
          {won.length > 1
            ? tt("Target hit {0} times today, last at {1}", { 0: won.length, 1: won.at(-1)! })
            : won.length
              ? tt("Target hit once today, at {0}", { 0: won[0] })
              : tt("Target not hit today")}
        </p>
        <p className="opacity-75">
          {lost.length > 1
            ? tt("SL hit {0} times, last at {1}", { 0: lost.length, 1: lost.at(-1)! })
            : lost.length
              ? tt("SL hit once, at {0}", { 0: lost[0] })
              : tt("SL not hit")}
        </p>
        <table className="tabular-nums">
          <thead className="opacity-75">
            <tr>
              <th className="pr-2 sm:pr-3 text-left font-normal">{tt("Signal")}</th>
              <th className="pr-2 sm:pr-3 text-right font-normal">{tt("Entry")}</th>
              <th className="pr-2 sm:pr-3 text-left font-normal">{tt("Result")}</th>
              <th className="pr-2 text-right font-normal sm:pr-3">{tt("Target / SL")}</th>
              <th className="pr-2 text-right font-normal sm:pr-3">{tt("Closest to target")}</th>
              <th className="text-right font-normal">{tt("P&L a share, ₹")}</th>
            </tr>
          </thead>
          <tbody>
            {latest.slice(0, SHOWN).map((s) => {
              const [at, entry, hit, hitAt, exit, target] = s
              return (
              <tr key={at}>
                <td className="pr-2 sm:pr-3">{at}</td>
                <td className="pr-2 text-right sm:pr-3">{price(entry).replace("₹", "")}</td>
                <td className={cn("pr-2 sm:pr-3", hit === "target" ? "font-semibold" : "opacity-75")}>
                  {hit === "target"
                    ? tt("Target {0}", { 0: hitAt ?? "" })
                    : hit === "sl"
                      ? tt("SL {0}", { 0: hitAt ?? "" })
                      : over
                        ? tt("neither by the close")
                        : tt("still open")}
                </td>
                {/* the target or SL that was hit, or the target an open one waits for (user, 23 Dec 2026: "add target or sl
                    whatever was hit every time", "price hit or target for open so make it comman name") */}
                <td className={cn("pr-2 text-right sm:pr-3", !hit && "opacity-75")}>
                  {hit ? price(exit).replace("₹", "") : target != null ? price(target).replace("₹", "") : "—"}
                </td>
                <td className="pr-2 text-right whitespace-nowrap sm:pr-3"><Reach s={s} /></td>
                <td className="text-right"><Made entry={entry} exit={hit || over ? exit : now} /></td>
              </tr>
              )
            })}
          </tbody>
        </table>
        <p className="opacity-75">{tt("Before charges.")}</p>
        {latest.length > SHOWN && <p className="opacity-75">{tt("{0} earlier", { 0: latest.length - SHOWN })}</p>}
      </TooltipContent>
    </Tooltip>
  );
}
