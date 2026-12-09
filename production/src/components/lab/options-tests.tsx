import { useState } from "react";

import { Panel, Stillness } from "@/components/dash/panel";
import { Signed } from "@/components/dash/motion";
import { Segmented } from "@/components/mc";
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
import { cn } from "@/lib/utils";

/** GET /api/lab/options (server/aitrader/lab.py options_results ← runs/nifty_oi_orb.py). */
interface Row {
  range: number;
  exit: "A" | "B";
  group: string;
  name: string;
  trades: number;
  win?: number;
  net_avg_pts?: number;
  ci?: [number, number];
  train_avg?: number | null;
  test_avg?: number | null;
  rupees_1lot?: number;
  worst_rupees?: number;
  years_pos?: string;
}
interface Res {
  ok: boolean;
  error?: string;
  built?: string;
  rows: Row[];
  lot: number;
  period: string;
  source: string;
  exits: Record<"A" | "B", string>;
}

const pts = (x?: number | null) =>
  x == null ? "—" : `${x > 0 ? "+" : ""}${x.toFixed(1)}`;

/** The user's NIFTY options rules (VWAP, ORB, OI, RVOL, delta, IV, liquidity): every variant, for one range and exit. */
export function OptionsTests() {
  const r = usePoll<Res>("/api/lab/options", 3600_000);
  const d = dataOf(r);
  const [range, setRange] = useState<"15" | "30" | "60">("15");
  const [exit, setExit] = useState<"A" | "B">("A");
  if (!d)
    return (
      <Stillness>
        {r.state === "offline" ? r.error : tt("Loading the options tests…")}
      </Stillness>
    );
  if (!d.ok) return <Stillness>{d.error}</Stillness>;
  const rows = d.rows.filter((x) => x.range === +range && x.exit === exit);
  const vals = rows.map((x) => x.rupees_1lot ?? 0);
  const lo = Math.min(0, ...vals),
    hi = Math.max(0, ...vals);
  const span = hi - lo || 1;
  let lastGroup = "";

  return (
    <Panel
      eyebrow={tt("Backtest · NIFTY options · {0} · {1}", {
        0: d.period,
        1: d.source,
      })}
      title={tt("Options ORB with open interest: every variant")}
      nav={tt("Options tests")}
      dot="olive"
      aside={
        <p className="max-w-md text-right text-[0.68rem] text-muted-foreground">
          {tt(
            "Your call / put rules, then the same with each condition alone and with each one left out, so you can see what every condition adds. 1 lot of 75, one trade a day.",
          )}
        </p>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-x-5 gap-y-3">
        <Segmented
          label={tt("Opening range")}
          value={range}
          onChange={setRange}
          options={[
            ["15", tt("15 min")],
            ["30", tt("30 min")],
            ["60", tt("60 min")],
          ]}
        />
        <Segmented
          label={tt("Exit")}
          value={exit}
          onChange={setExit}
          options={[
            [
              "A",
              tt("Spot stop"),
              <span className="block max-w-56 text-xs whitespace-normal">
                {d.exits.A}
              </span>,
            ],
            [
              "B",
              tt("−30% / +60%"),
              <span className="block max-w-56 text-xs whitespace-normal">
                {d.exits.B}
              </span>,
            ],
          ]}
        />
      </div>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {[
                [tt("Variant")],
                [tt("Trades"), "text-right"],
                [tt("Won"), "text-right"],
                [
                  tt("Per trade"),
                  "text-right",
                  tt(
                    "Average profit a trade in NIFTY option points, after charges and slippage",
                  ),
                ],
                [
                  tt("Likely range"),
                  "text-right",
                  tt(
                    "95% of resampled histories fall inside: if it includes 0, the result may be luck",
                  ),
                ],
                [tt("2020–23 / 2024–26"), "text-right"],
                [tt("1 lot, 7 years"), "w-[22%]"],
                [tt("Worst fall"), "text-right"],
                [tt("Years up"), "text-right"],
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
            {rows.flatMap((x) => {
              const head =
                x.group !== lastGroup ? (
                  <TableRow
                    key={`g-${x.group}`}
                    className="hover:bg-transparent"
                  >
                    <TableCell
                      colSpan={9}
                      className="eyebrow pt-3 pb-1 text-muted-foreground"
                    >
                      {x.group}
                    </TableCell>
                  </TableRow>
                ) : null;
              lastGroup = x.group;
              const full = x.name === "All your conditions";
              const v = x.rupees_1lot ?? 0;
              const z = (100 * (0 - lo)) / span;
              const w = (100 * Math.abs(v)) / span;
              const row = (
                <TableRow
                  key={x.name}
                  className={cn("text-xs", full && "bg-muted/60 font-medium")}
                >
                  <TableCell className="min-w-64">{x.name}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {x.trades}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {x.win == null ? "—" : `${x.win.toFixed(0)}%`}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {x.net_avg_pts == null ? (
                      "—"
                    ) : (
                      <Signed value={x.net_avg_pts}>
                        {pts(x.net_avg_pts)}
                      </Signed>
                    )}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums text-muted-foreground">
                    {x.ci ? `${pts(x.ci[0])} … ${pts(x.ci[1])}` : "—"}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums text-muted-foreground">
                    {pts(x.train_avg)} / {pts(x.test_avg)}
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <span className="relative h-2 flex-1 rounded-full bg-muted">
                        <span
                          className="absolute inset-y-0 w-px bg-foreground/40"
                          style={{ left: `${z}%` }}
                        />
                        <span
                          className={cn(
                            "absolute inset-y-0 rounded-full",
                            v >= 0 ? "bg-gain" : "bg-loss",
                          )}
                          style={{
                            left: `${v >= 0 ? z : z - w}%`,
                            width: `${Math.max(1, w)}%`,
                          }}
                        />
                      </span>
                      <span className="w-20 text-right font-semibold tabular-nums">
                        {x.rupees_1lot == null ? (
                          "—"
                        ) : (
                          <Signed value={v}>{rupees(v)}</Signed>
                        )}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {x.worst_rupees == null ? "—" : rupees(x.worst_rupees)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {x.years_pos ?? "—"}
                  </TableCell>
                </TableRow>
              );
              return head ? [head, row] : [row];
            })}
          </TableBody>
        </Table>
      </div>
      <p className="mt-3 text-[0.68rem] leading-relaxed text-muted-foreground">
        {tt(
          "Not testable from history: the bid-ask spread (no quotes are kept), so liquidity is the volume traded in the entry minute. Theta is in the real premiums. Choices the rules leave open: the nearby strike is the one with the most OI among the 3 above (calls) or below (puts), OI is compared with the end of the range, IV is elevated above 1.25 × its recent median, the nearest weekly expiry, never on expiry day.",
        )}
      </p>
    </Panel>
  );
}
