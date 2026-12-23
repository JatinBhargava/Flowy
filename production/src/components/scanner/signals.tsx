import { ArrowDown, ArrowUp, Check } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { CELL, Fact, OpenButton, SUB, TH, rowCls } from "@/components/board";
import { StockLink } from "@/components/mc";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { stepsShown } from "@/lib/orb-second";
import { madeOf, moneyAt, riskOf, type Plan } from "@/lib/scanner";
import { cn } from "@/lib/utils";
import { STATE, planLabel } from "./plan-card";

/*
 * The ORB page's signals: one row a stock instead of a card, a side table and chips that repeated each other. First the
 * day's trades, then the stocks that also pass but aren't traded. A tap opens the plan, the money and the reasons.
 */

export type OrbSort = "rvol" | "atr" | "risk" | "r" | "break" | "symbol";
export const ORB_SORTS: [OrbSort, string][] = [
  ["rvol", "RVOL"],
  ["atr", "ATR"],
  ["risk", "Stop distance"],
  ["r", "Result"],
  ["break", "Broke out"],
  ["symbol", "Stock"],
];

export function sortPlans(plans: Plan[], by: OrbSort, desc: boolean): Plan[] {
  const val = (p: Plan) => (by === "rvol" ? p.rvol : by === "atr" ? p.atr_pct : by === "r" ? madeOf(p) : by === "risk" ? riskOf(p) : by === "break" ? p.break_at : p.symbol);
  return [...plans].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; // no value: always last
    const c = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
    return desc ? -c : c;
  });
}

const rs = (v: number) => `${v < -0.5 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const tone = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
/** T1, T2, T3 with their prices; the ones reached in green with a tick, then the next ones. */
function Steps({ p, stack }: { p: Plan; stack?: boolean }) {
  if (Number.isNaN(p.entry)) return <>—</>;
  return (
    <span className={cn("tabular-nums", stack ? "flex flex-col" : "flex flex-wrap gap-x-3")}>
      {stepsShown(p.entry, p.side !== "SHORT", p.top).map((s) => (
        <span key={s.n} className={cn("inline-flex items-center gap-1 whitespace-nowrap", stack && "justify-end", s.hit ? "font-medium text-gain" : "text-muted-foreground")}>
          {s.hit && <Check aria-label={tt("reached")} className="size-3" strokeWidth={3} />}T{s.n} <span className={s.hit ? "" : "text-foreground"}>{price(s.price)}</span>
        </span>
      ))}
    </span>
  );
}
/** The stop has moved from where it started. */
const moved = (p: Plan) => p.stop0 != null && p.stop !== p.stop0;

function Side({ long }: { long: boolean }) {
  const Icon = long ? ArrowUp : ArrowDown;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-medium", long ? "text-gain" : "text-loss")}>
      <Icon aria-hidden className="size-3" strokeWidth={2.5} />
      {long ? tt("Buy") : tt("Sell")}
    </span>
  );
}

/** Where the plan stands: a dot and the words; a live breakout before its candle has closed comes first. */
function State({ p }: { p: Plan }) {
  const st = STATE[p.state] ?? STATE.skip;
  const now = p.live?.breaking;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[0.7rem] text-muted-foreground" title={p.status}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", now ? "bg-[#2563eb]" : st.dot)} />
      <span className="truncate">{planLabel(p)}</span>
    </span>
  );
}

function PlanDetails({ p, phone }: { p: Plan; phone?: boolean }) {
  const long = p.side !== "SHORT";
  const at = moneyAt(p);
  const steps = Number.isNaN(p.entry) ? [] : stepsShown(p.entry, long, p.top);
  const colour = p.or_color === "red" || p.or_color === "green" ? p.or_color : null;
  const agrees = colour === (long ? "green" : "red");
  const trend = p.ema_state === "bull" ? tt("▲ Bull") : p.ema_state === "bear" ? tt("▼ Bear") : p.ema_state === "mixed" ? tt("◆ Mixed") : "—";
  return (
    <div className="space-y-3 text-xs tabular-nums">
      <p>{p.status}</p>
      {p.live && (p.live.breaking || p.state === "active") && (
        <p className="font-medium">
          {p.live.breaking
            ? tt("Breaking out {0} now (candle not closed) · {1}", { 0: p.live.breaking === "up" ? tt("above") : tt("below"), 1: p.live.at })
            : tt("Now {0} from entry · {1}", { 0: pct(madeOf(p) ?? 0, 1), 1: p.live.at })}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 md:grid-cols-6">
        {phone && <Fact label={tt("RVOL · ATR")}>{p.rvol?.toFixed(1) ?? "—"}× · {p.atr_pct.toFixed(1)}%</Fact>}
        <Fact label={p.rng && p.rng !== "OR" ? tt("Range 09:30–{0}", { 0: p.rng.slice(-5) }) : tt("Opening range")}>
          {Number.isNaN(p.or_low) ? "—" : `${price(p.or_low)} – ${price(p.or_high)}`}
        </Fact>
        <Fact label={tt("Gap")} title={tt("Today's open against yesterday's close")}>{p.gap_pct != null ? pct(p.gap_pct, 1) : "—"}</Fact>
        {p.listed_at && <Fact label={tt("Joined the list")} title={tt("When its RVOL first reached the scan's bar, at a 5-minute close")}>{p.listed_at}</Fact>}
        {phone && p.break_at && <Fact label={tt("Broke out")}>{p.break_at}{p.break_rvol != null && ` · ${p.break_rvol.toFixed(1)}×`}</Fact>}
        <Fact label={tt("Trend (EMA)")} title={tt("Trend on 15-minute candles: EMA 9 vs 21 and RSI 14 (bull: EMA 9 above and RSI over 50; bear: below and under 50)")}>
          {trend}{p.ema_rsi != null && tt(", RSI {0}", { 0: Math.round(p.ema_rsi) })}
        </Fact>
        {colour && (
          <Fact label={tt("Range colour")}>
            {tt(colour)} · {agrees ? tt("fits the trade") : tt("against the trade")}
          </Fact>
        )}
        {p.lot ? <Fact label={tt("F&O lot")}>{p.lot}</Fact> : null}
        {moved(p) && <Fact label={tt("First stop")}>{price(p.stop0!)}</Fact>}
        {p.qty > 0 && (
          <>
        <Fact label={tt("Quantity")}>{p.qty.toLocaleString("en-IN")} · {rs(p.entry * p.qty)}</Fact>
        {steps.map((s) => (
          <Fact key={s.n} label={tt("Net at T{0}", { 0: s.n })} cls={tone(at(s.price).net)}>{rs(at(s.price).net)}</Fact>
        ))}
        <Fact label={tt("Net at stop")} cls={tone(at(p.stop).net)}>{rs(at(p.stop).net)}</Fact>
        <Fact label={tt("Charges")}>~{rs(at(p.target).cost)}</Fact>
          </>
        )}
      </dl>
      {colour && (
        <p className="max-w-[75ch] leading-relaxed text-muted-foreground">
          {tt("Backtest 2020–26 (RVOL ≥ 5, the older stop and target), colour of the first 15 minutes: sells after a red range did best, after a green one about nothing; buys after a red range lose.")}
          {p.rng && p.rng !== "OR" && tt(" Here the colour is the 09:30–{0} candle's: not tested that way.", { 0: p.rng.slice(-5) })}
        </p>
      )}
    </div>
  );
}

export interface Group {
  key: string;
  title?: string;
  note?: string;
  rows: Plan[];
}
interface ListProps {
  groups: Group[];
  openSym: string | null;
  setOpenSym: (v: string | null) => void;
}

function GroupHead({ g }: { g: Group }): ReactNode {
  return (
    <>
      <span className="font-medium text-foreground">{g.title}</span>
      {g.note && <span className="text-muted-foreground"> · {g.note}</span>}
    </>
  );
}

export function PlanList({ groups, openSym, setOpenSym }: ListProps) {
  return (
    <>
      {groups.map((g) => (
        <Fragment key={g.key}>
          {g.title && <p className="border-t bg-muted/40 px-4 py-2 text-xs"><GroupHead g={g} /></p>}
          <ul className="divide-y border-t">
            {g.rows.map((p) => {
              const open = openSym === p.symbol;
              const toggle = () => setOpenSym(open ? null : p.symbol);
              const r = madeOf(p);
              return (
                <li key={p.symbol} id={`orb-${p.symbol}`} className="scroll-mt-24 tabular-nums">
                  <div onClick={toggle} className="flex cursor-pointer items-center gap-2 py-2.5 pr-2 pl-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 text-xs">
                            <StockLink sym={p.symbol} className="text-[0.85rem]" /> <Side long={p.side !== "SHORT"} />
                          </p>
                          <State p={p} />
                        </div>
                        <div className="text-right">
                          <p className="text-[0.85rem] font-semibold">{price(p.price)}</p>
                          <p className="text-[0.7rem] font-medium">
                            <span className={tone(p.chg_pct)}>{pct(p.chg_pct, 1)}</span>
                            {r != null && <span className={tone(r)}> · {pct(r, 1)}</span>}
                          </p>
                        </div>
                      </div>
                      <dl className="grid grid-cols-3 gap-x-3 text-[0.7rem] text-muted-foreground">
                        <div><dt>{p.side !== "SHORT" ? tt("Buy above") : tt("Sell below")}</dt><dd className="text-foreground">{price(p.entry)}</dd></div>
                        <div><dt>{moved(p) ? tt("Stop now") : tt("Stop")}</dt><dd className="text-loss">{price(p.stop)}</dd></div>
                        <div><dt>{tt("Stop from entry")}</dt><dd className="text-foreground">{riskOf(p) != null ? `${riskOf(p)!.toFixed(1)}%` : "—"}</dd></div>
                      </dl>
                      <div className="text-[0.7rem]"><Steps p={p} /></div>
                    </div>
                    <OpenButton sym={p.symbol} open={open} toggle={toggle} />
                  </div>
                  {open && <div className="border-t bg-muted/40 px-4 py-3"><PlanDetails p={p} phone /></div>}
                </li>
              );
            })}
          </ul>
        </Fragment>
      ))}
    </>
  );
}

export function PlanTable({ groups, openSym, setOpenSym, sort, desc, tapSort }: ListProps & { sort: OrbSort; desc: boolean; tapSort: (v: OrbSort) => void }) {
  const head = (key: OrbSort, label: string) => {
    const Arrow = desc ? ArrowDown : ArrowUp;
    return (
      <button
        type="button"
        onClick={() => tapSort(key)}
        title={tt("Sort by this column")}
        className={cn("inline-flex items-center gap-0.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", sort === key && "font-semibold text-foreground")}
      >
        {label}
        {sort === key && <Arrow className="size-3" />}
      </button>
    );
  };
  const by = (...k: OrbSort[]) => (k.includes(sort) ? (desc ? "descending" : "ascending") : "none") as "ascending" | "descending" | "none";
  return (
    <Table className="border-t">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className={cn(TH, "pl-4")} aria-sort={by("symbol")}>{head("symbol", tt("Stock"))}</TableHead>
          <TableHead className={TH}>{tt("Side")}</TableHead>
          <TableHead className={cn(TH, "text-right")}>{tt("Now")}</TableHead>
          <TableHead className={cn(TH, "text-right")} aria-sort={by("rvol", "atr")}>
            {head("rvol", "RVOL")} · {head("atr", "ATR")}
          </TableHead>
          <TableHead className={cn(TH, "text-right")} aria-sort={by("break")}>{head("break", tt("Broke out"))}</TableHead>
          <TableHead className={cn(TH, "text-right")}>{tt("Entry")}</TableHead>
          <TableHead className={cn(TH, "text-right")} aria-sort={by("risk")}>{head("risk", tt("Stop"))}</TableHead>
          <TableHead className={cn(TH, "text-right")} title={tt("T1 is 1% from the breakout price, T2 2% and so on")}>{tt("Targets")}</TableHead>
          <TableHead className={cn(TH, "text-right")} aria-sort={by("r")}>{head("r", tt("Result"))}</TableHead>
          <TableHead className="w-10 p-0"><span className="sr-only">{tt("Details")}</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.map((g) => (
          <Fragment key={g.key}>
            {g.title && (
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableCell colSpan={10} className="px-4 py-2 text-xs whitespace-normal"><GroupHead g={g} /></TableCell>
              </TableRow>
            )}
            {g.rows.map((p) => {
              const open = openSym === p.symbol;
              const toggle = () => setOpenSym(open ? null : p.symbol);
              const r = madeOf(p);
              const risk = riskOf(p);
              return (
                <Fragment key={p.symbol}>
                  <TableRow id={`orb-${p.symbol}`} onClick={toggle} className={cn(rowCls(open), "scroll-mt-24")}>
                    <TableCell className="px-2 py-2 pl-4">
                      <StockLink sym={p.symbol} className="text-[0.85rem]" />
                      <State p={p} />
                    </TableCell>
                    <TableCell className="px-2 py-2"><Side long={p.side !== "SHORT"} /></TableCell>
                    <TableCell className={CELL}>
                      <span className="text-[0.85rem] font-semibold">{price(p.price)}</span>
                      <span className={cn(SUB, "font-medium", tone(p.chg_pct))}>{pct(p.chg_pct, 1)}</span>
                    </TableCell>
                    <TableCell className={CELL}>
                      <span className="font-medium">{p.rvol != null ? `${p.rvol.toFixed(1)}×` : "—"}</span>
                      <span className={cn(SUB, "text-muted-foreground")}>{p.atr_pct.toFixed(1)}%</span>
                    </TableCell>
                    <TableCell className={CELL}>
                      {p.break_at ?? <span className="text-muted-foreground">—</span>}
                      {p.break_at && p.break_rvol != null && <span className={cn(SUB, "text-muted-foreground")}>{p.break_rvol.toFixed(1)}×</span>}
                    </TableCell>
                    <TableCell className={CELL}>
                      {price(p.entry)}
                      {p.qty > 0 && <span className={cn(SUB, "text-muted-foreground")}>{tt("qty {0}", { 0: p.qty.toLocaleString("en-IN") })}</span>}
                    </TableCell>
                    <TableCell className={cn(CELL, "text-loss")}>
                      {price(p.stop)}
                      {moved(p) ? <span className={cn(SUB, "text-muted-foreground")}>{tt("was {0}", { 0: price(p.stop0!) })}</span> : risk != null && <span className={SUB}>{tt("risk {0}%", { 0: risk.toFixed(1) })}</span>}
                    </TableCell>
                    <TableCell className={cn(CELL, "text-[0.7rem] leading-snug")}><Steps p={p} stack /></TableCell>
                    <TableCell className={cn(CELL, "text-[0.85rem] font-semibold", r != null ? tone(r) : "text-muted-foreground")}>
                      {r != null ? pct(r, 1) : "—"}
                    </TableCell>
                    <TableCell className="p-0 pr-2"><OpenButton sym={p.symbol} open={open} toggle={toggle} /></TableCell>
                  </TableRow>
                  {open && (
                    <TableRow className="bg-muted/60 hover:bg-muted/60">
                      <TableCell colSpan={10} className="px-4 pt-1 pb-4 whitespace-normal"><PlanDetails p={p} /></TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </Fragment>
        ))}
      </TableBody>
    </Table>
  );
}
