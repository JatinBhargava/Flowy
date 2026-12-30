import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";

import { CELL, SUB, TH } from "@/components/board";
import { ClaudeMark } from "@/components/claude-mark";
import { pct } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { candle, dmy, type IndexOption, type IndexSignal, istDay, optionLabel, outcome, pts, swing, tone } from "@/lib/index-signal";
import { cn } from "@/lib/utils";

/** The option planner, filled in with a signal's option at its latest premium (pages/option-plan.tsx). */
const planLink = (o: IndexOption) => {
  const px = o.now ?? o.premium;
  return `/option-plan?${new URLSearchParams({ u: o.under, k: o.kind, s: String(o.strike), l: String(o.lot), x: o.expiry, ...(px != null && { p: String(px) }) })}`;
};

/** An index's last signals, newest first; `sub` is the small line under Buy / Sell. */
export function SignalTable<S extends IndexSignal>({ signals, tf, price, sub }: { signals: S[]; tf: string; price: number; sub: (s: S) => ReactNode }) {
  const date = istDay();
  if (!signals.length) return <p className="px-4 pb-3 text-xs text-muted-foreground">{swing(tf) ? tt("No signal in the candles kept here.") : tt("No signal in the last month.")}</p>;
  return (
    <table className="w-full text-xs max-sm:[&_:is(td,th)]:px-0.5 max-sm:[&_:is(td,th):first-child]:pl-3 max-sm:[&_:is(td,th):last-child]:pr-3">
      <thead>
        <tr className="border-b">
          <th className={cn(TH, "pl-4 text-left")}>{tt("When")}</th>
          <th className={cn(TH, "text-left")}>{tt("Signal")}</th>
          <th className={cn(TH, "text-right")}>{tt("Entry")}</th>
          <th className={cn(TH, "text-right")}>{tt("Target / SL")}</th>
          <th className={cn(TH, "text-right max-sm:hidden")}>{tt("Move since")}</th>
          <th className={cn(TH, "pr-4 text-right")}>{tt("Result")}</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {signals.map((s) => {
          const o = outcome(s, price);
          const since = pct(100 * (price / s.price - 1)); // the index itself, to now (user: "bring back since then %")
          return (
          <Fragment key={`${s.day}${s.at}`}>
          <tr className={cn(s.today && s.option && "border-b-0!")}>
            <td className="py-1.5 pr-2 pl-4 sm:whitespace-nowrap"><span className="whitespace-nowrap">{s.day === date ? tt("today") : dmy(s.day)}</span>{tf !== "1440" && <span className={SUB}>{candle(s.at, tf)}</span>}</td>
            <td className={cn("px-2 py-1.5 font-medium", s.side === "buy" ? "text-gain" : "text-loss")}>{s.side === "buy" ? tt("Buy") : tt("Sell")}{s.claude && <ClaudeMark v={s.claude} className="ml-1.5" />}<span className={cn(SUB, "font-normal sm:whitespace-nowrap")}>{sub(s)}</span></td>
            <td className={CELL}>
              {pts(s.price)}
              <span className={cn(SUB, "sm:hidden")}>{tt("{0} since", { 0: since })}</span>
            </td>
            <td className={CELL}>
              {s.sl == null ? "—" : <><span className="text-gain">{pts(s.target!)}</span><span className={cn(SUB, "text-loss")}>{pts(s.sl)}</span></>}
            </td>
            <td className={cn(CELL, "max-sm:hidden")}>{since}</td>
            <td className={cn(CELL, "pr-4", swing(tf) && "max-sm:whitespace-normal")}>
              <span className={cn("font-medium", o.cls)}>{o.word}</span>
              {o.gain != null && <span className={cn(SUB, tone(o.gain))}>{pct(o.gain)}</span>}
            </td>
          </tr>
          {/* the option on a line of its own, so it never widens the columns (a long contract name pushed Result out of the card) */}
          {s.today && s.option && (
            <tr>
              <td colSpan={6} className="pt-0 pr-4 pb-2 pl-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span aria-label={tt("Option: buy {0}", { 0: optionLabel(s.option) })} title={tt("lot {0}", { 0: s.option.lot })}
                    className="flex w-fit max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md bg-muted px-2 py-1 text-[0.7rem] text-foreground">
                    <span className="text-muted-foreground">{tt("Option to buy")}</span>
                    <span className={cn("font-semibold", s.side === "buy" ? "text-gain" : "text-loss")}>{s.option.kind}</span>
                    <span className="font-medium tabular-nums">{s.option.under} {s.option.strike} · {optionLabel(s.option).split(" · ")[1]}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {tt("lot {0}", { 0: s.option.lot })}
                      {s.option.premium != null && ` · ₹${s.option.premium}${s.option.now != null ? ` → ₹${s.option.now}` : ""}`}
                    </span>
                  </span>
                  <Link to={planLink(s.option)} aria-label={tt("Plan {0}: SL, target and lots", { 0: optionLabel(s.option) })}
                    className="rounded-md py-1 text-[0.7rem] font-medium underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:px-1 pointer-coarse:py-2.5">
                    {tt("Plan")}
                  </Link>
                </div>
              </td>
            </tr>
          )}
          </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
