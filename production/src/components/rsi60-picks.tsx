import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { StockLink } from "@/components/mc";
import { TickBox } from "@/components/tick-box";
import type { Bucket } from "@/lib/bucket";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import type { Pulse } from "@/lib/scanner";
import { cn } from "@/lib/utils";

/*
 * The next session's stocks to watch, from closing data (user, 23 Dec 2026: "tomorrow pick at morning, based on market
 * close data"; server: aitrader/rsi60.py picks()). Ready after the 16:30 job, there in the morning, kept through the
 * session. Rows like My bucket's, not boxes in a box; the tick puts a stock in it.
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

/** box · stock · RSI · usual day · stay above · price; a phone keeps the box, the stock (its level under it) and the price */
const GRID =
  "grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-2 px-2 pr-4 @xl:grid-cols-[2.25rem_minmax(0,1fr)_4.75rem_4rem_6rem_6rem] @xl:gap-x-3";

function PickRow({ x, now, live, bucket }: { x: Picks["rows"][number]; now?: number; live: boolean; bucket: Bucket }) {
  const at = now ?? x.close;
  const chg = now != null ? 100 * (now / x.close - 1) : null;
  const room = 100 * (1 - x.above / at); // how far it can fall before one of the three RSI is back at 60
  const broke = at <= x.above;
  const on = bucket.has(x.sym);
  const roomText = broke ? tt("{0}% below", { 0: Math.abs(room).toFixed(1) }) : tt("{0}% room", { 0: room.toFixed(1) });
  return (
    <li className={cn(GRID, "py-1 tabular-nums transition-colors hover:bg-muted/40", on && "bg-muted/60")}>
      <TickBox on={on} toggle={() => bucket.toggle(x.sym, x.name, at)} label={tt("{0} in my bucket", { 0: x.sym })} />
      <div className="min-w-0">
        <StockLink sym={x.sym} className="text-[0.85rem]" />
        <p className="truncate text-[0.7rem] text-muted-foreground @max-xl:hidden">{x.name}</p>
        <p className={cn("truncate text-[0.7rem] @xl:hidden", broke ? "text-loss" : "text-muted-foreground")}>
          {tt("Stay above {0}", { 0: price(x.above) })} · {roomText}
        </p>
      </div>
      <p className="text-right text-xs text-muted-foreground @max-xl:hidden">
        {x.rsi_m.toFixed(0)}·{x.rsi_w.toFixed(0)}·{x.rsi_d.toFixed(0)}
      </p>
      <p className="text-right text-xs @max-xl:hidden">{x.range_pct.toFixed(1)}%</p>
      <div className={cn("text-right @max-xl:hidden", broke && "text-loss")}>
        <p className="text-xs">{price(x.above)}</p>
        <p className={cn("text-[0.7rem]", !broke && "text-muted-foreground")}>{roomText}</p>
      </div>
      <div className="text-right">
        <p className="text-[0.85rem] font-semibold">{price(at)}</p>
        {chg != null && <p className={cn("text-[0.7rem] font-medium", chg >= 0 ? "text-gain" : "text-loss")}>{pct(chg)}</p>}
        {live && now == null && <p className="text-[0.7rem] text-muted-foreground">{tt("Close price")}</p>}
      </div>
    </li>
  );
}

export function MorningPicks({ picks, session, bucket, pulse }: { picks?: Picks; session?: string; bucket: Bucket; pulse?: Pulse }) {
  const [shut, setShutState] = useState(() => localStorage.getItem(SHUT) === "1");
  const setShut = (v: boolean) => {
    setShutState(v);
    localStorage.setItem(SHUT, v ? "1" : "0");
  };
  if (!picks?.rows.length) return null;
  const today = picks.for === session; // the session has begun
  const live = today && pulse?.day === picks.for; // its prices are in
  const half = Math.ceil(picks.rows.length / 2);
  return (
    <section aria-label={tt("Picks from the close")} className="mc-card @container overflow-hidden">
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
        <div className="border-t">
          {/* two short columns on a laptop, read down the first and then the second; one on a phone */}
          <div className="@5xl:grid @5xl:grid-cols-2 @5xl:divide-x">
            {[picks.rows.slice(0, half), picks.rows.slice(half)].map((rows, i) => (
              <div key={i} className={cn("min-w-0", i > 0 && "@max-5xl:border-t")}>
                <div aria-hidden className={cn(GRID, "pt-2.5 pb-1 text-[0.7rem] text-muted-foreground @max-xl:hidden", i > 0 && "@max-5xl:hidden")}>
                  <span />
                  <span>{tt("Stock")}</span>
                  <span className="text-right">RSI M·W·D</span>
                  <span className="text-right">{tt("Usual day")}</span>
                  <span className="text-right">{tt("Stay above")}</span>
                  <span className="text-right">{live ? tt("Now") : tt("Close price")}</span>
                </div>
                <ul className="divide-y">
                  {rows.map((x) => (
                    <PickRow key={x.sym} x={x} now={live ? pulse?.px?.[x.sym]?.[0] : undefined} live={live} bucket={bucket} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="border-t px-4 py-3 text-[0.75rem] leading-relaxed text-muted-foreground">
            {tt("Monthly, weekly and daily RSI were all above 60 at the close; the stocks that usually move most in a day come first. Wait for the 5-minute RSI to pass in the signals list: that gives the entry, SL and target.")}
          </p>
        </div>
      )}
    </section>
  );
}
