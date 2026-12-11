import { useContext } from "react";

import { Signed } from "@/components/dash/motion";
import { StockLink } from "@/components/mc";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { LivePrices } from "@/lib/pulse";
import { cn } from "@/lib/utils";

/**
 * One table for every paper portfolio on the Watchlist: each row a trade (or an open position / today's plan) with when
 * it was entered and exited, how long it was held, how it ended and what it made. Columns a book doesn't have stay hidden.
 */
export interface LogRow {
  key: string;
  sym: string;
  side?: "LONG" | "SHORT";
  qty?: number | null;
  inPx: number | null;
  inDay?: string | null; // YYYY-MM-DD
  inAt?: string | null; // HH:MM, or "close"
  outPx?: number | null; // null: still open
  outDay?: string | null;
  outAt?: string | null;
  now?: number | null; // last price of an open position
  why?: string | null; // how it ended (or the plan's status)
  state?: Tone;
  stop?: number | null;
  target?: number | null;
  ret?: number | null; // %
  r?: number | null;
  charges?: number | null;
  pnl?: number | null; // ₹, after charges
  value?: number | null; // ₹, an open position at the last price
  beAt?: string | null; // breakeven book: when the trade first reached 1R (its stop moved to the entry)
  basePnl?: number | null; // breakeven book: the same trade's net with the live exit
  baseWhy?: string | null;
  baseOutAt?: string | null;
  effect?: number | null; // ₹: net − basePnl
}
type Tone = "win" | "loss" | "flat" | "open" | "wait";
export type Col =
  | "be"
  | "base"
  | "effect"
  | "qty"
  | "exit"
  | "held"
  | "why"
  | "levels"
  | "ret"
  | "r"
  | "charges"
  | "pnl"
  | "now"
  | "value";

const MON = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
export const dayShort = (d?: string | null) =>
  d ? `${d.slice(8, 10)} ${MON[+d.slice(5, 7) - 1] ?? ""}` : "";
export const rupees = (v: number) =>
  `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;

function stamp(day?: string | null, at?: string | null, showDay = true) {
  const t = at === "close" ? tt("close") : at;
  if (!day && !t) return "—";
  return [showDay ? dayShort(day) : "", t].filter(Boolean).join(" · ");
}

/** "35 min", "2 h 10 min", "6 days": from entry to exit (or to now for an open position). */
export function held(
  inDay?: string | null,
  inAt?: string | null,
  outDay?: string | null,
  outAt?: string | null,
) {
  if (!inDay) return "—";
  const end = outDay ?? new Date().toISOString().slice(0, 10);
  const days = Math.round((Date.parse(end) - Date.parse(inDay)) / 86_400_000);
  const hm = (x?: string | null) =>
    x && /^\d\d:\d\d$/.test(x) ? +x.slice(0, 2) * 60 + +x.slice(3) : null;
  if (days === 0) {
    const a = hm(inAt),
      b = hm(outAt);
    if (a == null || b == null) return outDay ? tt("same day") : tt("today");
    const m = Math.max(0, b - a);
    return m < 60
      ? tt("{0} min", { 0: m })
      : tt("{0} h {1} min", { 0: Math.floor(m / 60), 1: m % 60 });
  }
  return days === 1 ? tt("1 day") : tt("{0} days", { 0: days });
}

const TONE: Record<Tone, string> = {
  win: "bg-[#e7f6ec] text-gain dark:bg-gain/15",
  loss: "bg-[#fdecec] text-loss dark:bg-loss/15",
  flat: "bg-muted text-muted-foreground",
  open: "bg-[#e8f1ff] text-[#1d4ed8] dark:bg-[#1d4ed8]/20 dark:text-[#93b4ff]",
  wait: "bg-[#fff4dc] text-[#9a6700] dark:bg-[#9a6700]/20 dark:text-[#f0c060]",
};

/** The tone of a finished trade from its why and its P&L. */
export function toneOf(why?: string | null, pnl?: number | null): Tone {
  const w = (why ?? "").toLowerCase();
  if (w.includes("target")) return "win";
  if (w.includes("stop")) return "loss";
  if (pnl == null) return "flat";
  return pnl > 0 ? "win" : pnl < 0 ? "loss" : "flat";
}

export function TradeLog({
  rows: given,
  cols,
  showDay = true,
  empty,
  caption,
  total,
}: {
  rows: LogRow[];
  cols: Col[];
  showDay?: boolean;
  empty?: string;
  caption?: string;
  /** a last row: what the table adds up to (its label spans the columns before Charges / Net P&L) */
  total?: {
    label: string;
    charges?: number | null;
    pnl?: number | null;
    base?: number | null;
    effect?: number | null;
  };
}) {
  // an open position (no exit yet) shows today's live price and its P&L on it, when the page provides them
  const live = useContext(LivePrices);
  const rows = live
    ? given.map((r) => {
        const px = r.outPx == null ? live[r.sym] : undefined;
        if (px == null || r.inPx == null) return r;
        const sign = r.side === "SHORT" ? -1 : 1;
        return {
          ...r,
          now: px,
          ret: sign * (px / r.inPx - 1) * 100,
          pnl: r.qty != null ? sign * r.qty * (px - r.inPx) : r.pnl,
        };
      })
    : given;
  const has = (c: Col) => cols.includes(c);
  if (!rows.length)
    return (
      <div>
        {caption && <p className="eyebrow mb-1.5">{caption}</p>}
        <p className="text-xs text-muted-foreground">
          {empty ?? tt("Nothing yet.")}
        </p>
      </div>
    );
  const head: [string, string?, string?][] = [
    [tt("Stock")],
    ...(has("qty") ? ([[tt("Qty"), "text-right"]] as [string, string][]) : []),
    [
      tt("In"),
      "",
      tt(
        "When it was bought (or shorted): the 5-minute candle it happened in, or the day's close",
      ),
    ],
    [tt("Entry"), "text-right"],
    ...(has("now") ? ([[tt("Now"), "text-right"]] as [string, string][]) : []),
    ...(has("value")
      ? ([[tt("Value"), "text-right"]] as [string, string][])
      : []),
    ...(has("exit")
      ? ([
          [
            tt("Out"),
            "",
            tt(
              "When it was sold (or covered): the 5-minute candle it happened in, or the day's close",
            ),
          ],
          [tt("Exit"), "text-right"],
        ] as [string, string, string?][])
      : []),
    ...(has("held") ? ([[tt("Held")]] as [string][]) : []),
    ...(has("be")
      ? ([
          [
            tt("1R reached"),
            "",
            tt(
              "When the trade was first 1R in profit: from the next candle its stop sat at the entry price",
            ),
          ],
        ] as [string, string, string][])
      : []),
    ...(has("levels") ? ([[tt("SL · target")]] as [string][]) : []),
    ...(has("why") ? ([[tt("Result")]] as [string][]) : []),
    ...(has("ret")
      ? ([[tt("Return"), "text-right"]] as [string, string][])
      : []),
    ...(has("r")
      ? ([
          [
            "R",
            "text-right",
            tt("Profit in units of the risk taken (entry to stop)"),
          ],
        ] as [string, string, string][])
      : []),
    ...(has("charges")
      ? ([[tt("Charges"), "text-right"]] as [string, string][])
      : []),
    ...(has("pnl")
      ? ([[tt("Net P&L"), "text-right", tt("After charges and slippage")]] as [
          string,
          string,
          string,
        ][])
      : []),
    ...(has("base")
      ? ([
          [
            tt("Without BE"),
            "text-right",
            tt(
              "The same trade with the live exit (no breakeven): its net P&L and how it ended",
            ),
          ],
        ] as [string, string, string][])
      : []),
    ...(has("effect")
      ? ([
          [
            tt("Effect"),
            "text-right",
            tt("What the breakeven changed: net with it minus net without it"),
          ],
        ] as [string, string, string][])
      : []),
  ];
  const tail = (["charges", "pnl", "base", "effect"] as Col[]).filter(
    has,
  ).length;
  return (
    <div className="overflow-x-auto">
      {caption && <p className="eyebrow mb-1.5">{caption}</p>}
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {head.map(([h, cls, title]) => (
              <TableHead
                key={h}
                title={title}
                className={cn("eyebrow h-7 whitespace-nowrap", cls)}
              >
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key} className="text-xs">
              <TableCell className="whitespace-nowrap">
                <StockLink sym={r.sym} />
                {r.side && (
                  <span
                    className={cn(
                      "ml-1.5 text-[0.65rem] font-semibold",
                      r.side === "SHORT" ? "text-loss" : "text-gain",
                    )}
                  >
                    {r.side === "SHORT" ? tt("Sell") : tt("Buy")}
                  </span>
                )}
              </TableCell>
              {has("qty") && (
                <TableCell className="text-right tabular-nums">
                  {r.qty ?? "—"}
                </TableCell>
              )}
              <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                {stamp(r.inDay, r.inAt, showDay)}
              </TableCell>
              <TableCell className="text-right font-medium whitespace-nowrap tabular-nums">
                {price(r.inPx)}
              </TableCell>
              {has("now") && (
                <TableCell className="text-right tabular-nums">
                  {price(r.now)}
                </TableCell>
              )}
              {has("value") && (
                <TableCell className="text-right tabular-nums">
                  {r.value == null ? "—" : rupees(r.value)}
                </TableCell>
              )}
              {has("exit") && (
                <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                  {r.outPx == null
                    ? tt("open")
                    : stamp(r.outDay, r.outAt, showDay)}
                </TableCell>
              )}
              {has("exit") && (
                <TableCell className="text-right font-medium whitespace-nowrap tabular-nums">
                  {r.outPx == null ? "—" : price(r.outPx)}
                </TableCell>
              )}
              {has("held") && (
                <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                  {held(
                    r.inDay,
                    r.inAt,
                    r.outPx == null ? null : (r.outDay ?? r.inDay),
                    r.outAt,
                  )}
                </TableCell>
              )}
              {has("be") && (
                <TableCell className="whitespace-nowrap tabular-nums">
                  {r.beAt ? (
                    <span className="rounded-full bg-[#e8f1ff] px-2 py-0.5 text-[0.68rem] font-medium text-[#1d4ed8] dark:bg-[#1d4ed8]/20 dark:text-[#93b4ff]">
                      {r.beAt}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
              )}
              {has("levels") && (
                <TableCell className="whitespace-nowrap tabular-nums">
                  <span className="text-loss">{price(r.stop)}</span>
                  {r.target != null && (
                    <>
                      <span className="text-muted-foreground"> · </span>
                      <span className="text-gain">{price(r.target)}</span>
                    </>
                  )}
                </TableCell>
              )}
              {has("why") && (
                <TableCell className="whitespace-nowrap">
                  {r.why ? (
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[0.68rem] font-medium",
                        TONE[r.state ?? toneOf(r.why, r.pnl)],
                      )}
                    >
                      {r.why}
                    </span>
                  ) : (
                    "—"
                  )}
                </TableCell>
              )}
              {has("ret") && (
                <TableCell className="text-right tabular-nums">
                  {r.ret == null ? (
                    "—"
                  ) : (
                    <Signed value={r.ret}>{pct(r.ret, 1)}</Signed>
                  )}
                </TableCell>
              )}
              {has("r") && (
                <TableCell className="text-right tabular-nums">
                  {r.r == null ? (
                    "—"
                  ) : (
                    <Signed
                      value={r.r}
                    >{`${r.r > 0 ? "+" : ""}${r.r.toFixed(2)}R`}</Signed>
                  )}
                </TableCell>
              )}
              {has("charges") && (
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {r.charges == null ? "—" : rupees(r.charges)}
                </TableCell>
              )}
              {has("pnl") && (
                <TableCell className="text-right font-semibold tabular-nums">
                  {r.pnl == null ? (
                    "—"
                  ) : (
                    <Signed value={r.pnl}>{rupees(r.pnl)}</Signed>
                  )}
                </TableCell>
              )}
              {has("base") && (
                <TableCell className="text-right whitespace-nowrap tabular-nums">
                  {r.basePnl == null ? (
                    "—"
                  ) : (
                    <>
                      <span className="block">
                        <Signed value={r.basePnl}>{rupees(r.basePnl)}</Signed>
                      </span>
                      <span className="block text-[0.68rem] text-muted-foreground">
                        {[
                          r.baseWhy,
                          r.baseOutAt && !r.baseWhy?.includes(r.baseOutAt)
                            ? r.baseOutAt
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </>
                  )}
                </TableCell>
              )}
              {has("effect") && (
                <TableCell className="text-right font-semibold tabular-nums">
                  {r.effect == null ? (
                    "—"
                  ) : Math.abs(r.effect) < 1 ? (
                    <span className="text-muted-foreground">{tt("same")}</span>
                  ) : (
                    <Signed
                      value={r.effect}
                    >{`${r.effect > 0 ? "+" : ""}${rupees(r.effect)}`}</Signed>
                  )}
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
        {total && (
          <TableFooter>
            <TableRow className="text-xs hover:bg-transparent">
              <TableCell colSpan={head.length - tail} className="font-medium">
                {total.label}
              </TableCell>
              {has("charges") && (
                <TableCell className="text-right tabular-nums text-muted-foreground">
                  {total.charges == null ? "" : rupees(total.charges)}
                </TableCell>
              )}
              {has("pnl") && (
                <TableCell className="text-right font-semibold tabular-nums">
                  {total.pnl == null ? (
                    ""
                  ) : (
                    <Signed value={total.pnl}>{rupees(total.pnl)}</Signed>
                  )}
                </TableCell>
              )}
              {has("base") && (
                <TableCell className="text-right tabular-nums">
                  {total.base == null ? (
                    ""
                  ) : (
                    <Signed value={total.base}>{rupees(total.base)}</Signed>
                  )}
                </TableCell>
              )}
              {has("effect") && (
                <TableCell className="text-right font-semibold tabular-nums">
                  {total.effect == null ? (
                    ""
                  ) : (
                    <Signed
                      value={total.effect}
                    >{`${total.effect > 0 ? "+" : ""}${rupees(total.effect)}`}</Signed>
                  )}
                </TableCell>
              )}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </div>
  );
}
