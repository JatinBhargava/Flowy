import { Signed } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { rupees } from "@/components/picks/trade-log";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { dataOf, usePoll } from "@/lib/api";
import { tt } from "@/lib/i18n";
import type { Intraday5 } from "@/lib/picks";
import { cn } from "@/lib/utils";

/** GET /api/lab/exits (server/aitrader/lab.py exit_results): the exit tests on the ORB trades. */
interface ExitRow {
  name: string;
  group: string;
  live: boolean;
  trades: number;
  avg_r: number;
  train_r: number | null;
  test_r: number | null;
  end: number;
  max_dd: number;
  pos_years: string;
  win: number | null;
}
interface ExitResults {
  ok: boolean;
  error?: string;
  base: ExitRow;
  rows: ExitRow[];
  trades: number;
  capital: number;
  period: string;
  source: string;
}

const r2 = (x: number | null | undefined) =>
  x == null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(3)}R`;

/**
 * Every stop-loss and trailing variant tested on the same ORB trades, against the live exit, and what the Lab's
 * breakeven books have done live so far.
 */
export function ExitTests({
  live,
}: {
  live: { label: string; book?: Intraday5 }[];
}) {
  const r = usePoll<ExitResults>("/api/lab/exits", 3600_000);
  const d = dataOf(r);
  if (!d)
    return (
      <Stillness>
        {r.state === "offline" ? r.error : tt("Loading the exit tests…")}
      </Stillness>
    );
  if (!d.ok) return <Stillness>{d.error}</Stillness>;
  const rows = [d.base, ...d.rows];
  const max = Math.max(...rows.map((x) => x.end));
  const min = Math.min(...rows.map((x) => x.end), d.capital);

  return (
    <Panel
      eyebrow={tt("Backtest · {0} ORB · RVOL 5 trades, {1} · {2}", {
        0: d.trades.toLocaleString("en-IN"),
        1: d.period,
        2: d.source,
      })}
      title={tt("Stop-loss and trailing tests")}
      nav={tt("Exit tests")}
      dot="mustard"
      aside={
        <p className="max-w-md text-right text-[0.68rem] text-muted-foreground">
          {tt(
            "The same trades every time (the 5 loudest ORB stocks a day, ₹2L, 1% risk a trade); only the exit changes. Sorted by where ₹2L ended.",
          )}
        </p>
      }
    >
      {live.some((x) => x.book) && (
        <div className="mb-4 flex flex-wrap gap-2 text-xs">
          <span className="eyebrow self-center">{tt("Live in the Lab")}</span>
          {live.map(
            (x) =>
              x.book && (
                <span
                  key={x.label}
                  className="rounded-lg border border-border bg-card px-2.5 py-1.5 tabular-nums"
                >
                  {x.label}{" "}
                  <span className="text-muted-foreground">
                    {tt("breakeven effect")}
                  </span>{" "}
                  {x.book.effect == null ? (
                    "—"
                  ) : (
                    <Signed value={x.book.effect}>
                      {`${x.book.effect > 0 ? "+" : ""}${rupees(x.book.effect)}`}
                    </Signed>
                  )}
                  <span className="text-muted-foreground">
                    {" "}
                    · {tt("{0} days", { 0: x.book.days_traded })}
                  </span>
                </span>
              ),
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {[
                [tt("Exit")],
                [tt("₹2L became"), "w-[26%]"],
                [tt("vs live"), "text-right"],
                [
                  tt("Per trade"),
                  "text-right",
                  tt("Average profit in units of the risk taken"),
                ],
                [
                  tt("2020–23 / 2024–26"),
                  "text-right",
                  tt(
                    "Per trade in the first and the later years: a rule that only works in one is suspect",
                  ),
                ],
                [tt("Worst fall"), "text-right"],
                [tt("Years up"), "text-right"],
                [tt("Won"), "text-right"],
              ].map(([h, cls, title]) => (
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
            {rows.map((x) => {
              const diff = x.end - d.base.end;
              const w = (100 * (x.end - min)) / (max - min || 1);
              return (
                <TableRow
                  key={x.name}
                  className={cn("text-xs", x.live && "bg-muted/60 font-medium")}
                >
                  <TableCell className="min-w-64">
                    <span className="block">{x.name}</span>
                    <span className="block text-[0.65rem] text-muted-foreground">
                      {x.live ? tt("what the ORB portfolios use now") : x.group}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <span className="relative h-2 flex-1 rounded-full bg-muted">
                        <span
                          className={cn(
                            "absolute inset-y-0 left-0 rounded-full",
                            x.live
                              ? "bg-foreground"
                              : x.end >= d.base.end
                                ? "bg-gain"
                                : x.end < d.capital
                                  ? "bg-loss"
                                  : "bg-[#9aa4b2]",
                          )}
                          style={{ width: `${Math.max(2, w)}%` }}
                        />
                      </span>
                      <span className="w-20 text-right font-semibold tabular-nums">
                        {rupees(x.end)}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {x.live ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <Signed
                        value={diff}
                      >{`${diff > 0 ? "+" : ""}${rupees(diff)}`}</Signed>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r2(x.avg_r)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums text-muted-foreground">
                    {r2(x.train_r)} / {r2(x.test_r)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {`${x.max_dd.toFixed(0)}%`}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {x.pos_years}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {x.win == null ? "—" : `${x.win.toFixed(0)}%`}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="mt-3 text-[0.68rem] leading-relaxed text-muted-foreground">
        {tt(
          "What it shows: only moving the stop to breakeven at 1R matched the live exit; every trail and every partial booking ended lower, and tight trails turned the profit into a loss. Booking half at 1R wins more often but cuts the trades that make the money. The Lab's breakeven books are the live check of the one that matched.",
        )}
      </p>
    </Panel>
  );
}
