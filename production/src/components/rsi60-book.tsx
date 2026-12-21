import { Panel } from "@/components/dash/panel";
import { StockLink } from "@/components/mc";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
  why?: "SL" | "target" | "15:10";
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
  days: { day: string; trades: number; net: number; equity: number; targets: number; sls: number }[];
  rules: { slots: number; slip: number; last_entry: string; square_off: string };
}

const inr = (v: number) => `${v >= 0 ? "+" : "−"}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const sign = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
const WHY: Record<string, string> = { SL: "text-loss", target: "text-gain", "15:10": "text-muted-foreground" };

function Stat({ label, value, cls }: { label: string; value: string; cls?: string }) {
  return (
    <div className="rounded-xl bg-muted/40 px-3 py-2">
      <p className="text-[0.65rem] text-muted-foreground uppercase">{label}</p>
      <p className={cn("text-base font-semibold tabular-nums", cls)}>{value}</p>
    </div>
  );
}

export function RecordBook({ book }: { book?: Book }) {
  if (!book) return null;
  if (book.error)
    return (
      <Panel eyebrow={tt("Paper")} title={tt("Record book: trading this board")} nav={false}>
        <p className="text-xs text-loss">{book.error}</p>
      </Panel>
    );
  const total = book.equity - book.capital;
  const slots = Array.from({ length: book.rules.slots }, (_, k) => book.open[k]);
  return (
    <Panel
      eyebrow={tt("Paper · since {0} · ₹{1} · {2} slots", {
        0: book.started ?? "—",
        1: book.capital.toLocaleString("en-IN"),
        2: book.rules.slots,
      })}
      title={tt("Record book: trading this board")}
      nav={false}
      aside={
        <div className="text-right tabular-nums">
          <p className="text-xl font-semibold">₹{Math.round(book.equity).toLocaleString("en-IN")}</p>
          <p className={cn("text-xs font-medium", sign(total))}>
            {inr(total)} ({((100 * total) / book.capital).toFixed(2)}%)
          </p>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        <Stat label={tt("Today")} value={inr(book.today.net + (book.today.final ? 0 : book.unrealised))} cls={sign(book.today.net + book.unrealised)} />
        <Stat label={tt("Booked")} value={inr(book.realised)} cls={sign(book.realised)} />
        <Stat label={tt("Open now")} value={inr(book.unrealised)} cls={sign(book.unrealised)} />
        <Stat label={tt("Trades")} value={String(book.trades)} />
        <Stat label={tt("Win rate")} value={book.win_rate == null ? "—" : `${Math.round(book.win_rate * 100)}%`} />
        <Stat label={tt("Avg R")} value={book.avg_r == null ? "—" : `${book.avg_r >= 0 ? "+" : ""}${book.avg_r.toFixed(2)}R`} cls={sign(book.avg_r ?? 0)} />
        <Stat label={tt("Charges")} value={`₹${Math.round(book.charges).toLocaleString("en-IN")}`} />
      </div>

      <div>
        <p className="eyebrow mb-2">{tt("The 5 slots now")}</p>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {slots.map((t, k) =>
            t ? (
              <div key={t.sym} className="rounded-xl border p-2.5 text-xs tabular-nums">
                <div className="flex items-center justify-between">
                  <StockLink sym={t.sym} />
                  <b className={sign(t.r_now ?? 0)}>
                    {(t.r_now ?? 0) >= 0 ? "+" : ""}
                    {(t.r_now ?? 0).toFixed(2)}R
                  </b>
                </div>
                <p className="text-muted-foreground">
                  {tt("{0} × {1} at {2}", { 0: t.qty, 1: price(t.entry), 2: t.in_at })}
                </p>
                <p>
                  {tt("SL")} <b className="text-loss">{price(t.sl)}</b> · {tt("Target")}{" "}
                  <b className="text-gain">{price(t.target)}</b>
                </p>
                <p className={cn("font-medium", sign(t.pnl_now ?? 0))}>
                  {tt("Now {0} · {1}", { 0: price(t.now ?? t.entry), 1: inr(t.pnl_now ?? 0) })}
                </p>
              </div>
            ) : (
              <div
                key={`free-${k}`}
                className="grid min-h-20 place-items-center rounded-xl border-2 border-dashed text-xs text-muted-foreground"
              >
                {tt("Free")}
              </div>
            ),
          )}
        </div>
      </div>

      {book.closed.length > 0 && (
        <div className="overflow-x-auto">
          <p className="eyebrow mb-1">{tt("Closed trades")}</p>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {["Day", "Stock", "In", "Out", "Exit", "Qty", "R", "Net"].map((h) => (
                  <TableHead key={h} className={cn("eyebrow h-7", ["Qty", "R", "Net"].includes(h) && "text-right")}>
                    {tt(h)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {book.closed.map((t) => (
                <TableRow key={`${t.day}-${t.sym}`} className="text-xs tabular-nums">
                  <TableCell className="whitespace-nowrap text-muted-foreground">{t.day.slice(5)}</TableCell>
                  <TableCell>
                    <StockLink sym={t.sym} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {t.in_at} · {price(t.entry)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {t.out_at} · {price(t.exit ?? 0)}
                  </TableCell>
                  <TableCell className={cn("font-medium", WHY[t.why ?? ""])}>{t.why}</TableCell>
                  <TableCell className="text-right">{t.qty}</TableCell>
                  <TableCell className={cn("text-right", sign(t.r ?? 0))}>
                    {(t.r ?? 0) >= 0 ? "+" : ""}
                    {(t.r ?? 0).toFixed(2)}
                  </TableCell>
                  <TableCell className={cn("text-right font-medium", sign(t.net ?? 0))} title={tt("Gross {0}, charges ₹{1}", { 0: inr(t.gross ?? 0), 1: (t.charges ?? 0).toFixed(2) })}>
                    {inr(t.net ?? 0)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {book.days.length > 0 && (
        <div className="space-y-1 text-xs tabular-nums">
          <p className="eyebrow">{tt("By day")}</p>
          {book.days.map((d) => (
            <div key={d.day} className="flex flex-wrap gap-x-4 border-b py-1 last:border-0">
              <span className="w-20 text-muted-foreground">{d.day}</span>
              <span>{tt("{0} trades · {1} targets · {2} SL", { 0: d.trades, 1: d.targets, 2: d.sls })}</span>
              <span className={cn("font-medium", sign(d.net))}>{inr(d.net)}</span>
              <span className="ml-auto">₹{Math.round(d.equity).toLocaleString("en-IN")}</span>
            </div>
          ))}
        </div>
      )}

      <p className="text-[0.7rem] text-muted-foreground">
        {tt(
          "Paper only. ₹2,00,000 in 5 slots, each a fifth of the book at the start of the day. The board's RSI 55 version: on each finished 5-minute candle the free slots take the passing stocks with the widest gap from the entry to the target, one trade a stock a day, at the board's entry, SL and 2R target. A slot is refilled only when its trade hits the SL or the target; no new trades after 15:00; anything open is squared off at 15:10. 0.05% slippage on each fill and Groww's intraday charges. Worked out again from the candles on every board. This rule's history favours the SL: a test, not a recommendation.",
        )}
      </p>
    </Panel>
  );
}
