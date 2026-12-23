import { useState } from "react";

import { CELL, Fact, TH, useWide } from "@/components/board";
import { Ohlc } from "@/components/charts/ohlc";
import { Segmented } from "@/components/mc";
import { dataOf, usePoll } from "@/lib/api";
import { pct } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/*
 * The RSI 60 page's index tab (user, 23 Dec 2026): NIFTY 50 and BANK NIFTY, a buy when RSI 14 crosses above its smoothed
 * line while under 30, a sell when it crosses below while over 70 (server: aitrader/index_rsi.py). Watch only.
 */
type Side = "buy" | "sell";
type Tf = "5" | "15";
interface Frame {
  at: string;
  rsi: number;
  ma: number;
  /** newest first, from about the last month */
  signals: { side: Side; day: string; at: string; price: number; rsi: number; today: boolean }[];
  chart: { t: string[]; o: number[]; h: number[]; l: number[]; c: number[]; rsi: (number | null)[]; ma: (number | null)[]; marks: [number, Side][] };
}
interface IndexRow {
  name: string;
  day: string;
  price: number;
  chg: number | null;
  tf: Partial<Record<Tf, Frame>>;
  /** the backtest: signals, average % to 15:15, ± 95 % */
  test: Record<Tf, Record<Side, [number, number, number]>>;
}
interface Answer {
  ok: boolean;
  error?: string;
  low: number;
  high: number;
  rows?: IndexRow[];
}

const pts = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tone = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
const dm = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

function IndexCard({ x, tf, low, high }: { x: IndexRow; tf: Tf; low: number; high: number }) {
  const wide = useWide();
  const f = x.tf[tf];
  if (!f) return null;
  const now = f.signals.find((s) => s.today);
  const [state, dot] = now
    ? [now.side === "buy" ? tt("Buy signal at {0}", { 0: now.at }) : tt("Sell signal at {0}", { 0: now.at }), now.side === "buy" ? "bg-gain" : "bg-loss"]
    : f.rsi < low && f.rsi <= f.ma
      ? [tt("RSI below 30: a buy comes if it crosses above its line now"), "bg-mustard"]
      : f.rsi > high && f.rsi >= f.ma
        ? [tt("RSI above 70: a sell comes if it crosses below its line now"), "bg-mustard"]
        : [tt("No signal today"), "bg-muted-foreground/40"];
  const c = f.chart;
  const t = x.test[tf];
  return (
    <section data-nav="" aria-label={x.name} className="mc-card min-w-0 overflow-hidden tabular-nums">
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h2 className="font-heading text-base leading-tight font-semibold">{x.name}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dot)} />
            <span className={cn(now && "font-medium text-foreground")}>{state}</span>
          </p>
        </div>
        <div className="text-right">
          <p className="font-semibold">{pts(x.price)}</p>
          {x.chg != null && <p className={cn("text-xs font-medium", tone(x.chg))}>{pct(x.chg)}</p>}
        </div>
      </div>
      <dl className="flex gap-6 px-4 pt-3 text-xs">
        <Fact label={tt("RSI 14")} cls={f.rsi < low ? "text-gain" : f.rsi > high ? "text-loss" : ""}>{f.rsi.toFixed(1)}</Fact>
        <Fact label={tt("Smoothed")}>{f.ma.toFixed(1)}</Fact>
        <Fact label={dm(x.day)}>{tt("candles to {0}", { 0: f.at })}</Fact>
      </dl>
      <div className="px-3 pt-3">
        <Ohlc
          t={c.t}
          o={c.o}
          h={c.h}
          l={c.l}
          c={c.c}
          marks={c.marks.map(([i, side]) => ({ i, label: side === "buy" ? tt("Buy") : tt("Sell"), at: side === "buy" ? "low" : "high" }))}
          rsi={{ values: c.rsi, ma: c.ma, guides: [low, high], share: 0.45 }}
          height={330}
          width={wide ? 640 : 400}
        />
      </div>
      <div className="mt-3 border-t">
        <h3 className="px-4 pt-3 pb-1 text-xs font-medium">{tt("Last signals")}</h3>
        {f.signals.length ? (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b">
                <th className={cn(TH, "pl-4 text-left")}>{tt("When")}</th>
                <th className={cn(TH, "text-left")}>{tt("Signal")}</th>
                <th className={cn(TH, "text-right")}>{tt("Price")}</th>
                <th className={cn(TH, "text-right")}>RSI</th>
                <th className={cn(TH, "pr-4 text-right")}>{tt("Move since")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {f.signals.map((s) => (
                <tr key={`${s.day}${s.at}`}>
                  <td className="py-1.5 pr-2 pl-4 whitespace-nowrap">{s.today ? tt("today") : dm(s.day)} {s.at}</td>
                  <td className={cn("px-2 py-1.5 font-medium", s.side === "buy" ? "text-gain" : "text-loss")}>{s.side === "buy" ? tt("Buy") : tt("Sell")}</td>
                  <td className={CELL}>{pts(s.price)}</td>
                  <td className={CELL}>{s.rsi.toFixed(1)}</td>
                  <td className={cn(CELL, "pr-4")}>{pct(100 * (x.price / s.price - 1))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-4 pb-3 text-xs text-muted-foreground">{tt("No signal in the last month.")}</p>
        )}
      </div>
      <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        {tt("Tested on 2020–26 at this setting: {0} buys averaged {1} and {2} sells {3} by 15:15, before charges. No reliable profit, so use it as information only.", {
          0: t.buy[0], 1: pct(t.buy[1]), 2: t.sell[0], 3: pct(t.sell[1]),
        })}
      </p>
    </section>
  );
}

export function IndexRsi() {
  const got = usePoll<Answer>("/api/rsi60/index", 60_000);
  const v = dataOf(got);
  const [tf, setTfState] = useState<Tf>(() => (localStorage.getItem("rsi60:index-tf") === "15" ? "15" : "5"));
  const setTf = (x: Tf) => {
    setTfState(x);
    localStorage.setItem("rsi60:index-tf", x);
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <Segmented<Tf> value={tf} onChange={setTf} label={tt("Candles")} options={[["5", tt("{0} min", { 0: 5 })], ["15", tt("{0} min", { 0: 15 })]]} />
        <p className="max-w-[75ch] text-xs leading-relaxed text-muted-foreground">
          {tt("Buy: RSI 14 crosses above its smoothed line while below 30. Sell: it crosses below the line while above 70. Read when a candle finishes; updated every 5 minutes.")}
        </p>
      </div>
      {v?.rows?.length ? (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          {v.rows.map((x) => <IndexCard key={x.name} x={x} tf={tf} low={v.low} high={v.high} />)}
        </div>
      ) : (
        <p role="status" className="mc-card px-4 py-6 text-sm text-muted-foreground">
          {got.state === "loading" ? tt("Loading…") : got.state === "offline" ? tt("The index board could not be loaded. Trying again every minute.") : tt("No index candles yet: they come with the next update in market hours.")}
        </p>
      )}
    </div>
  );
}
