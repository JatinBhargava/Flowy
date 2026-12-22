import { ChevronDown, X } from "lucide-react";
import { useState } from "react";

import { Panel } from "@/components/dash/panel";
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

function Stat({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className="min-w-20">
      <p className="text-[0.65rem] text-muted-foreground uppercase">{label}</p>
      <p className={cn("text-sm font-semibold tabular-nums", cls)}>{value}</p>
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
      <Panel className="mt-6" eyebrow={tt("Paper")} title={tt("Record book: trading this board")} nav={false}>
        <p className="text-xs text-loss">{book.error}</p>
      </Panel>
    );
  const total = book.equity - book.capital;
  const today = book.today.net + (book.today.final ? 0 : book.unrealised);
  const slots = Array.from({ length: book.rules.slots }, (_, k) => book.open[k]);
  const toggle = (
    <button
      type="button"
      onClick={() => setShut(!shut)}
      aria-expanded={!shut}
      aria-label={shut ? tt("Open the record book") : tt("Close the record book")}
      title={shut ? tt("Open the record book") : tt("Close the record book")}
      className="grid size-8 shrink-0 place-items-center rounded-full border text-muted-foreground hover:bg-muted hover:text-foreground"
    >
      {shut ? <ChevronDown className="size-4" /> : <X className="size-4" />}
    </button>
  );
  return (
    <Panel
      className="mt-6"
      eyebrow={tt("Paper · since {0} · ₹{1} · {2} slots", {
        0: book.started ?? "—",
        1: book.capital.toLocaleString("en-IN"),
        2: book.rules.slots,
      })}
      title={tt("Record book: trading this board")}
      nav={false}
      aside={
        <div className="flex items-start gap-3">
          <div className="text-right tabular-nums">
            <p className="text-xl leading-tight font-semibold">₹{Math.round(book.equity).toLocaleString("en-IN")}</p>
            <p className={cn("text-xs font-medium", sign(total))}>
              {inr(total)} ({((100 * total) / book.capital).toFixed(2)}%)
            </p>
          </div>
          {toggle}
        </div>
      }
    >
      {shut ? (
        <button
          type="button"
          onClick={() => setShut(false)}
          className="flex flex-wrap items-center gap-x-4 gap-y-1 text-left text-xs tabular-nums text-muted-foreground hover:text-foreground"
        >
          <span>
            {tt("Today")} <b className={sign(today)}>{inr(today)}</b>
          </span>
          <span>{tt("{0} open", { 0: book.open.length })}</span>
          <span>{tt("{0} trades", { 0: book.trades })}</span>
          {book.win_rate != null && <span>{tt("win {0}%", { 0: Math.round(book.win_rate * 100) })}</span>}
          <span className="font-medium text-gain">{tt("Open the record book →")}</span>
        </button>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-6 gap-y-3 rounded-xl bg-muted/40 px-4 py-3">
            <Stat label={tt("Today")} value={inr(today)} cls={sign(today)} />
            <Stat label={tt("Booked")} value={inr(book.realised)} cls={sign(book.realised)} />
            <Stat label={tt("Open now")} value={inr(book.unrealised)} cls={sign(book.unrealised)} />
            <Stat label={tt("Trades")} value={String(book.trades)} />
            <Stat label={tt("Win rate")} value={book.win_rate == null ? "—" : `${Math.round(book.win_rate * 100)}%`} />
            <Stat label={tt("Avg R")} value={book.avg_r == null ? "—" : rr(book.avg_r)} cls={sign(book.avg_r ?? 0)} />
            <Stat label={tt("Charges")} value={`₹${Math.round(book.charges).toLocaleString("en-IN")}`} />
          </div>

          <section className="space-y-2">
            <p className="eyebrow">{tt("The 5 slots now")}</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {slots.map((t, k) =>
                t ? (
                  <div key={t.sym} className="space-y-0.5 rounded-xl border p-2.5 text-xs tabular-nums">
                    <div className="flex items-center justify-between gap-2">
                      <StockLink sym={t.sym} />
                      <b className={sign(t.r_now ?? 0)}>{rr(t.r_now ?? 0)}</b>
                    </div>
                    <p className="text-muted-foreground">
                      {tt("{0} × {1} at {2}", { 0: t.qty, 1: price(t.entry), 2: t.in_at })}
                    </p>
                    <p className="flex justify-between gap-2">
                      <span className="text-loss">{price(t.sl)}</span>
                      <span className="text-gain">{price(t.target)}</span>
                    </p>
                    <p className={cn("font-medium", sign(t.pnl_now ?? 0))}>{inr(t.pnl_now ?? 0)}</p>
                  </div>
                ) : (
                  <div
                    key={`free-${k}`}
                    className="grid min-h-[5.5rem] place-items-center rounded-xl border-2 border-dashed text-xs text-muted-foreground"
                  >
                    {tt("Free")}
                  </div>
                ),
              )}
            </div>
          </section>

          {book.closed.length > 0 && (
            <section className="space-y-2">
              <p className="eyebrow">
                {tt("Closed trades")} <span className="normal-case">({book.trades})</span>
              </p>
              <div className="max-h-[26rem] overflow-auto rounded-xl border">
                <table className="w-full text-xs tabular-nums">
                  <thead className="sticky top-0 z-10 bg-card text-[0.65rem] text-muted-foreground uppercase">
                    <tr className="border-b">
                      <th className="px-3 py-2 text-left font-medium">{tt("Day")}</th>
                      <th className="px-3 py-2 text-left font-medium">{tt("Stock")}</th>
                      <th className="px-3 py-2 text-left font-medium">{tt("Time")}</th>
                      <th className="px-3 py-2 text-right font-medium">{tt("Entry → exit")}</th>
                      <th className="px-3 py-2 text-left font-medium">{tt("Exit")}</th>
                      <th className="px-3 py-2 text-right font-medium">{tt("Qty")}</th>
                      <th className="px-3 py-2 text-right font-medium">R</th>
                      <th className="px-3 py-2 text-right font-medium">{tt("Net")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {book.closed.map((t) => (
                      <tr key={`${t.day}-${t.sym}`} className="border-b last:border-0 hover:bg-muted/40">
                        <td className="px-3 py-1.5 whitespace-nowrap text-muted-foreground">{t.day.slice(5)}</td>
                        <td className="px-3 py-1.5">
                          <StockLink sym={t.sym} />
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          {t.in_at} → {t.out_at}
                        </td>
                        <td className="px-3 py-1.5 text-right whitespace-nowrap">
                          {price(t.entry)} → {price(t.exit ?? 0)}
                        </td>
                        <td className="px-3 py-1.5">
                          <span className={cn("rounded-full px-1.5 py-0.5 text-[0.65rem] font-semibold", WHY[t.why ?? ""])}>
                            {t.why}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 text-right">{t.qty}</td>
                        <td className={cn("px-3 py-1.5 text-right", sign(t.r ?? 0))}>{rr(t.r ?? 0)}</td>
                        <td
                          className={cn("px-3 py-1.5 text-right font-medium whitespace-nowrap", sign(t.net ?? 0))}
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
            <section className="space-y-2">
              <p className="eyebrow">{tt("By day")}</p>
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-xs tabular-nums">
                  <thead className="text-[0.65rem] text-muted-foreground uppercase">
                    <tr className="border-b">
                      <th className="px-3 py-2 text-left font-medium">{tt("Day")}</th>
                      <th className="px-3 py-2 text-right font-medium">{tt("Trades")}</th>
                      <th className="px-3 py-2 text-right font-medium">{tt("Targets")}</th>
                      <th className="px-3 py-2 text-right font-medium">SL</th>
                      <th className="px-3 py-2 text-right font-medium">{tt("Breakeven")}</th>
                      <th className="px-3 py-2 text-right font-medium">{tt("Net")}</th>
                      <th className="px-3 py-2 text-right font-medium">{tt("Equity")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {book.days.map((d) => (
                      <tr key={d.day} className="border-b last:border-0">
                        <td className="px-3 py-1.5 whitespace-nowrap">{d.day}</td>
                        <td className="px-3 py-1.5 text-right">{d.trades}</td>
                        <td className="px-3 py-1.5 text-right text-gain">{d.targets}</td>
                        <td className="px-3 py-1.5 text-right text-loss">{d.sls}</td>
                        <td className="px-3 py-1.5 text-right">{d.breakevens ?? 0}</td>
                        <td className={cn("px-3 py-1.5 text-right font-medium", sign(d.net))}>{inr(d.net)}</td>
                        <td className="px-3 py-1.5 text-right">₹{Math.round(d.equity).toLocaleString("en-IN")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <p className="text-[0.7rem] text-muted-foreground">
            {tt(
              "Paper only. ₹2,00,000 in 5 slots, each a fifth of the book at the start of the day. The board's RSI 55 version: on each finished 5-minute candle the free slots take the passing stocks with the widest gap from the entry to the target, only gaps of at least 1.5% (the SL at least 0.75% away), at the board's entry, SL and 2R target. A stock is traded at most twice a day: a second time only on a new signal (its RSI dropped out and passed again after the first trade closed). The 1R rule: once a trade reaches +1R its SL moves to the entry (from the next candle). A slot is refilled only when its trade ends at the SL, breakeven or the target; no new trades after 15:00; anything open is squared off at 15:10. 0.05% slippage on each fill and Groww's intraday charges. Worked out again from the candles on every board. This rule's history favours the SL: a test, not a recommendation.",
            )}
          </p>
        </>
      )}
    </Panel>
  );
}
