import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { StockLink } from "@/components/mc";
import type { Bucket } from "@/lib/bucket";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import type { Pulse } from "@/lib/scanner";
import { cn } from "@/lib/utils";

/*
 * The next session's stocks to watch, from closing data (user, 23 Dec 2026: "tomorrow pick at morning, based on market
 * close data"; server: aitrader/rsi60.py picks()). Ready after the 16:30 job, there in the morning, kept through the
 * session. A small card like My bucket; the box puts a stock in it.
 */
export interface Picks {
  for: string;
  asof: string | null;
  of: number;
  rows: {
    sym: string;
    name: string;
    close: number;
    rsi_m: number;
    rsi_w: number;
    rsi_d: number;
    /** the normal day's range (ATR 14) in % of the close: the list's order */
    range_pct: number;
    /** monthly, weekly and daily RSI all stay above 60 while the price is above this */
    above: number;
  }[];
}

const SHUT = "rsi60:picks-shut";
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export function MorningPicks({ picks, session, bucket, pulse }: { picks?: Picks; session?: string; bucket: Bucket; pulse?: Pulse }) {
  const [shut, setShutState] = useState(() => localStorage.getItem(SHUT) === "1");
  const setShut = (v: boolean) => {
    setShutState(v);
    localStorage.setItem(SHUT, v ? "1" : "0");
  };
  if (!picks?.rows.length) return null;
  const today = picks.for === session; // the session has begun: prices live beside the close
  return (
    <section aria-label={tt("Picks from the close")} className="mc-card mb-6 overflow-hidden">
      <button
        type="button"
        onClick={() => setShut(!shut)}
        aria-expanded={!shut}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-heading text-sm font-semibold">
            {today ? tt("Today's picks") : tt("Next session's picks")}
          </span>
          <span className="block text-[0.7rem] text-muted-foreground">
            {tt("From the {0} close · top {1} of {2} · a watchlist, not a forecast", {
              0: picks.asof ? day(picks.asof) : "—",
              1: picks.rows.length,
              2: picks.of,
            })}
          </span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !shut && "rotate-180")} />
      </button>
      {!shut && (
        <div className="border-t px-3 py-3">
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {picks.rows.map((x) => {
              const now = today && pulse?.day === picks.for ? pulse.px?.[x.sym]?.[0] : undefined;
              const chg = now != null ? 100 * (now / x.close - 1) : null;
              const on = bucket.has(x.sym);
              return (
                <li key={x.sym} className={cn("rounded-xl border p-2.5 text-xs tabular-nums", on && "bg-muted/50")}>
                  <div className="flex items-start gap-2">
                    <label className="-m-1.5 grid size-8 shrink-0 cursor-pointer place-items-center">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => bucket.toggle(x.sym, x.name, now ?? x.close)}
                        aria-label={tt("{0} in my bucket", { 0: x.sym })}
                        className="size-4 cursor-pointer accent-[var(--foreground)]"
                      />
                    </label>
                    <span className="min-w-0 flex-1 truncate">
                      <StockLink sym={x.sym} className="text-[0.8rem]" />
                    </span>
                    <span className="text-right">
                      <span className="block font-medium">{price(now ?? x.close)}</span>
                      {chg != null && <span className={cn("block text-[0.65rem]", chg >= 0 ? "text-gain" : "text-loss")}>{pct(chg)}</span>}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[0.7rem] text-muted-foreground">
                    <span className={cn(now != null && now <= x.above && "text-loss")}>{tt("Stay above {0}", { 0: price(x.above) })}</span>
                  </p>
                  <p className="text-[0.7rem] text-muted-foreground">
                    {tt("Usual day {0}%", { 0: x.range_pct.toFixed(1) })} · RSI {x.rsi_m.toFixed(0)}·{x.rsi_w.toFixed(0)}·{x.rsi_d.toFixed(0)}
                  </p>
                </li>
              );
            })}
          </ul>
          <p className="mt-2.5 px-1 text-[0.7rem] leading-relaxed text-muted-foreground">
            {tt("Monthly, weekly and daily RSI were all above 60 at the close; the stocks that usually move most in a day come first. Wait for the 5-minute RSI to pass in the list below: that gives the entry, SL and target.")}
          </p>
        </div>
      )}
    </section>
  );
}
