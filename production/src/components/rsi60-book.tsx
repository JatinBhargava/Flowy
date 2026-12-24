import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { StockLink } from "@/components/mc";
import { price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/*
 * The RSI 60 record book (server: aitrader/rsi60_book.py, the board's "book"). The user (21 Dec 2026): trade this board
 * on paper, 5 stocks, a slot refilled only when its trade ends, ₹2,00,000. The RSI 55 version, widest target delta
 * first; the board's entry, SL and 2R target; 15:10 square-off; slippage and Groww's charges. Paper only.
 */

export interface BookTrade {
  day: string;
  sym: string;
  in_at: string;
  entry: number;
  sl: number;
  target: number;
  qty: number;
  delta: number;
  exit?: number;
  out_at?: string;
  why?: "SL" | "target" | "15:10" | "breakeven";
  r?: number;
  gross?: number;
  charges?: number;
  net?: number;
  now?: number;
  r_now?: number;
  pnl_now?: number;
}

export interface Book {
  /** switched off on the server (config.PAPER_BOOKS) */
  off?: boolean;
  error?: string;
  capital: number;
  started: string | null;
  equity: number;
  realised: number;
  unrealised: number;
  trades: number;
  win_rate: number | null;
  avg_r: number | null;
  charges: number;
  today: { day: string; net: number; final: boolean };
  open: BookTrade[];
  closed: BookTrade[];
  days: { day: string; trades: number; net: number; equity: number; targets: number; sls: number; breakevens?: number }[];
  rules: { slots: number; slip: number; last_entry: string; square_off: string };
}

const inr = (v: number) => `${v >= 0 ? "+" : "−"}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const sign = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
const rr = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}R`;
const WHY: Record<string, string> = {
  SL: "bg-loss/15 text-loss",
  target: "bg-gain/15 text-gain",
  "15:10": "bg-muted text-muted-foreground",
  breakeven: "bg-mustard/25 text-foreground",
};
const SHUT = "rsi60:book-shut";
const H3 = "px-4 pt-3 pb-2 font-heading text-sm font-semibold";

function Stat({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("text-sm font-semibold tabular-nums", cls)}>{value}</dd>
    </div>
  );
}

export function RecordBook({ book }: { book?: Book }) {
  // closed (user, 21 Dec 2026: "make it closable"): one line instead of the whole book; remembered in the browser
  const [shut, setShutState] = useState(() => localStorage.getItem(SHUT) === "1");
  const setShut = (v: boolean) => {
    setShutState(v);
    localStorage.setItem(SHUT, v ? "1" : "0");
  };
  if (!book) return null;
  if (book.error)
    return (
      <section className="mc-card mt-5 p-4">
        <h2 className="font-heading text-base font-semibold">{tt("Record book: trading this board")}</h2>
        <p className="mt-1 text-xs text-loss">{book.error}</p>
      </section>
    );
  const total = book.equity - book.capital;
  const today = book.today.net + (book.today.final ? 0 : book.unrealised);
  const free = Math.max(0, book.rules.slots - book.open.length);
  return (
    <section aria-label={tt("Record book: trading this board")} className="mc-card mt-5 overflow-hidden">
      <button
        type="button"
        onClick={() => setShut(!shut)}
        aria-expanded={!shut}
        title={shut ? tt("Open the record book") : tt("Close the record book")}
        className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-heading text-base leading-tight font-semibold">{tt("Record book: trading this board")}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {tt("Paper · since {0} · ₹{1} · {2} slots", {
              0: book.started ?? "—",
              1: book.capital.toLocaleString("en-IN"),
              2: book.rules.slots,
            })}
          </span>
        </span>
        <span className="text-right tabular-nums">
          <span className="block text-base leading-tight font-semibold">₹{Math.round(book.equity).toLocaleString("en-IN")}</span>
          <span className={cn("block text-xs font-medium", sign(total))}>
            {inr(total)} ({((100 * total) / book.capital).toFixed(2)}%)
          </span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-150", !shut && "rotate-180")} />
      </button>
      {!shut && (
        <div className="divide-y border-t">
          <dl className="flex flex-wrap gap-x-8 gap-y-3 px-4 py-3">
            <Stat label={tt("Today")} value={inr(today)} cls={sign(today)} />
            <Stat label={tt("Booked")} value={inr(book.realised)} cls={sign(book.realised)} />
            <Stat label={tt("Open now")} value={inr(book.unrealised)} cls={sign(book.unrealised)} />
            <Stat label={tt("Trades")} value={String(book.trades)} />
            <Stat label={tt("Win rate")} value={book.win_rate == null ? "—" : `${Math.round(book.win_rate * 100)}%`} />
            <Stat label={tt("Avg R")} value={book.avg_r == null ? "—" : rr(book.avg_r)} cls={sign(book.avg_r ?? 0)} />
            <Stat label={tt("Charges")} value={`₹${Math.round(book.charges).toLocaleString("en-IN")}`} />
          </dl>

          <section>
            <h3 className={H3}>{tt("The 5 slots now")}</h3>
            {book.open.length > 0 && (
              <ul className="divide-y border-t">
                {book.open.map((t) => (
                  <li key={t.sym} className="flex items-center justify-between gap-4 px-4 py-2 text-xs tabular-nums">
                    <div className="min-w-0">
                      <StockLink sym={t.sym} className="text-[0.85rem]" />
                      <p className="text-muted-foreground">{tt("{0} × {1} at {2}", { 0: t.qty, 1: price(t.entry), 2: t.in_at })}</p>
                    </div>
                    <p className="ml-auto text-right">
                      <span className="block text-loss">{tt("SL")} {price(t.sl)}</span>
                      <span className="block text-gain">{tt("Target")} {price(t.target)}</span>
                    </p>
                    <p className={cn("w-20 text-right", sign(t.pnl_now ?? 0))}>
                      <span className="block text-[0.85rem] font-semibold">{inr(t.pnl_now ?? 0)}</span>
                      {rr(t.r_now ?? 0)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {free > 0 && <p className="px-4 pb-3 text-xs text-muted-foreground">{tt("{0} of {1} slots free", { 0: free, 1: book.rules.slots })}</p>}
          </section>

          {book.closed.length > 0 && (
            <section>
              <h3 className={H3}>
                {tt("Closed trades")} <span className="font-normal text-muted-foreground">{book.trades}</span>
              </h3>
              <div className="max-h-[24rem] overflow-auto border-t">
                <table className="w-full text-xs tabular-nums">
                  <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th className="px-4 py-2 text-left font-medium">{tt("Day")}</th>
                      <th className="px-4 py-2 text-left font-medium">{tt("Stock")}</th>
                      <th className="px-4 py-2 text-left font-medium">{tt("Time")}</th>
                      <th className="px-4 py-2 text-right font-medium">{tt("Entry → exit")}</th>
                      <th className="px-4 py-2 text-left font-medium">{tt("Exit")}</th>
                      <th className="px-4 py-2 text-right font-medium">{tt("Qty")}</th>
                      <th className="px-4 py-2 text-right font-medium">R</th>
                      <th className="px-4 py-2 text-right font-medium">{tt("Net")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {book.closed.map((t) => (
                      <tr key={`${t.day}-${t.sym}-${t.in_at}`} className="border-b last:border-0 hover:bg-muted/40">
                        <td className="px-4 py-1.5 whitespace-nowrap text-muted-foreground">{t.day.slice(5)}</td>
                        <td className="px-4 py-1.5">
                          <StockLink sym={t.sym} />
                        </td>
                        <td className="px-4 py-1.5 whitespace-nowrap">
                          {t.in_at} → {t.out_at}
                        </td>
                        <td className="px-4 py-1.5 text-right whitespace-nowrap">
                          {price(t.entry)} → {price(t.exit ?? 0)}
                        </td>
                        <td className="px-4 py-1.5">
                          <span className={cn("rounded-full px-1.5 py-0.5 text-[0.65rem] font-semibold", WHY[t.why ?? ""])}>
                            {t.why}
                          </span>
                        </td>
                        <td className="px-4 py-1.5 text-right">{t.qty}</td>
                        <td className={cn("px-4 py-1.5 text-right", sign(t.r ?? 0))}>{rr(t.r ?? 0)}</td>
                        <td
                          className={cn("px-4 py-1.5 text-right font-medium whitespace-nowrap", sign(t.net ?? 0))}
                          title={tt("Gross {0}, charges ₹{1}", { 0: inr(t.gross ?? 0), 1: (t.charges ?? 0).toFixed(2) })}
                        >
                          {inr(t.net ?? 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {book.days.length > 0 && (
            <section>
              <h3 className={H3}>{tt("By day")}</h3>
              <div className="overflow-x-auto border-t">
                <table className="w-full text-xs tabular-nums">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th className="px-4 py-2 text-left font-medium">{tt("Day")}</th>
                      <th className="px-4 py-2 text-right font-medium">{tt("Trades")}</th>
                      <th className="px-4 py-2 text-right font-medium">{tt("Targets")}</th>
                      <th className="px-4 py-2 text-right font-medium">SL</th>
                      <th className="px-4 py-2 text-right font-medium">{tt("Breakeven")}</th>
                      <th className="px-4 py-2 text-right font-medium">{tt("Net")}</th>
                      <th className="px-4 py-2 text-right font-medium">{tt("Equity")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {book.days.map((d) => (
                      <tr key={d.day} className="border-b last:border-0">
                        <td className="px-4 py-1.5 whitespace-nowrap">{d.day}</td>
                        <td className="px-4 py-1.5 text-right">{d.trades}</td>
                        <td className="px-4 py-1.5 text-right text-gain">{d.targets}</td>
                        <td className="px-4 py-1.5 text-right text-loss">{d.sls}</td>
                        <td className="px-4 py-1.5 text-right">{d.breakevens ?? 0}</td>
                        <td className={cn("px-4 py-1.5 text-right font-medium", sign(d.net))}>{inr(d.net)}</td>
                        <td className="px-4 py-1.5 text-right">₹{Math.round(d.equity).toLocaleString("en-IN")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
              {tt("How it works")}
              <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180" />
            </summary>
            <p className="max-w-[80ch] px-4 pb-4 text-xs leading-relaxed text-muted-foreground">
            {tt(
              "Paper only. ₹2,00,000 in 5 slots, each a fifth of the book at the start of the day. The board's RSI 55 version: on each finished 5-minute candle the free slots take the passing stocks with the widest gap from the entry to the target, only gaps of at least 1.5% (the SL at least 0.75% away), at the board's entry, SL and 2R target. A stock is traded at most twice a day: a second time only on a new signal (its RSI dropped out and passed again after the first trade closed). The 1R rule: once a trade reaches +1R its SL moves to the entry (from the next candle). A slot is refilled only when its trade ends at the SL, breakeven or the target; no new trades after 15:00; anything open is squared off at 15:10. 0.05% slippage on each fill and Groww's intraday charges. Worked out again from the candles on every board. This rule's history favours the SL: a test, not a recommendation.",
            )}
            </p>
          </details>
        </div>
      )}
    </section>
  );
}
