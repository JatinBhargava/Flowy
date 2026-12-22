import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { Fact, OpenButton } from "@/components/board";
import { pct } from "@/lib/format";
import { tt } from "@/lib/i18n";
import type { Plan } from "@/lib/scanner";
import { cn } from "@/lib/utils";
import { FutVolume, STATE, rMultiple } from "./plan-card";

const pts = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** NIFTY, BANK NIFTY and FIN NIFTY on their own 60-minute range: for reference. Downloaded only once opened. */
export function IndexPlans({ plans, open, onOpen, loading, note, error }: { plans: Plan[]; open: boolean; onOpen: (v: boolean) => void; loading: boolean; note?: string; error?: string }) {
  const [sel, setSel] = useState<string | null>(null);
  return (
    <section aria-label={tt("NIFTY, BANK NIFTY, FIN NIFTY")} className="mc-card overflow-hidden">
      <button
        type="button"
        onClick={() => onOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-heading text-sm font-semibold">{tt("NIFTY, BANK NIFTY, FIN NIFTY")}</span>
          <span className="block text-[0.7rem] text-muted-foreground">{tt("For reference · 60-min range · backtest: no edge after costs")}</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open &&
        (loading || error ? (
          <p className="border-t px-4 py-3 text-xs text-muted-foreground">{loading ? tt("Downloading the index candles…") : error}</p>
        ) : (
          <>
            <ul className="divide-y border-t">
              {plans.map((p) => {
                const on = sel === p.symbol;
                const toggle = () => setSel(on ? null : p.symbol);
                const st = STATE[p.state] ?? STATE.skip;
                return (
                  <li key={p.symbol} className="tabular-nums">
                    <div onClick={toggle} className="flex cursor-pointer items-center gap-2 py-2 pr-2 pl-4 hover:bg-muted/40">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-heading text-[0.8rem] font-semibold">{p.symbol}</p>
                        <p className="flex items-center gap-1.5 text-[0.7rem] text-muted-foreground">
                          <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", st.dot)} />
                          <span className="truncate">{p.side === "SHORT" ? tt("Sell") : tt("Buy")} · {st.label}</span>
                        </p>
                      </div>
                      <div className="text-right text-[0.8rem]">
                        <p className="font-medium">{pts(p.price)}</p>
                        <p className={cn("text-[0.7rem]", p.chg_pct >= 0 ? "text-gain" : "text-loss")}>{pct(p.chg_pct, 1)}</p>
                      </div>
                      <OpenButton sym={p.symbol} open={on} toggle={toggle} />
                    </div>
                    {on && (
                      <div className="space-y-2.5 border-t bg-muted/40 px-4 py-3 text-xs">
                        <p>{p.status}</p>
                        <dl className="grid grid-cols-3 gap-2">
                          <Fact label={p.side === "SHORT" ? tt("Sell below") : tt("Buy above")}>{pts(p.entry)}</Fact>
                          <Fact label={tt("Stop")} cls="text-loss">{pts(p.stop)}</Fact>
                          <Fact label={`${tt("Target")} ${rMultiple(p)}`} cls="text-gain">{pts(p.target)}</Fact>
                          <Fact label={tt("Range low")}>{pts(p.or_low)}</Fact>
                          <Fact label={tt("Range high")}>{pts(p.or_high)}</Fact>
                          <Fact label="ATR">{p.atr_pct.toFixed(2)}%</Fact>
                        </dl>
                        {p.fut && <FutVolume fut={p.fut} />}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="border-t px-4 py-3 text-[0.7rem] leading-relaxed text-muted-foreground">
              {tt("Tested on NIFTY / BANK 2020–26 and FIN 2025–26 as futures: the 60-minute range was the best of 53 versions (+0.05 to +0.10R a trade before costs) but −0.07 to +0.01R after costs and negative every year since 2023. The stock edge needs RVOL ≥ 5, which an index doesn't have. Levels are index points.")}
              {note && ` ${note}`}
            </p>
          </>
        ))}
    </section>
  );
}
