import { motion } from "motion/react";
import { useEffect, useState } from "react";

import { Signed, Stagger, rise } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { StockLink, Tile } from "@/components/mc";
import { HorizonCard, IndicesStrip } from "@/components/picks/picks";
import { TradeLog, dayShort, rupees } from "@/components/picks/trade-log";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { dataOf, fetchJson, usePoll } from "@/lib/api";
import { LivePrices, useLastPrices } from "@/lib/pulse";
import { pct, price } from "@/lib/format";
import {
  HORIZON,
  type PickDay,
  type PicksResponse,
  type Portfolio,
  type Intraday5,
  type Gfs5,
  type BookOrder,
} from "@/lib/picks";
import { cn } from "@/lib/utils";
import { FRESH_MS } from "@/lib/store";

import { tt } from "@/lib/i18n";
/** Every pick of a day with all its reasons, past days, and how the picks did since. */
export function Picks() {
  const r = usePoll<PicksResponse>("/api/picks", FRESH_MS);
  const data = dataOf(r);
  const [day, setDay] = useState<string | null>(null);
  const [past, setPast] = useState<PickDay | null>(null);

  useEffect(() => {
    if (!day || day === data?.picks?.date) {
      setPast(null);
      return;
    }
    fetchJson<{ ok: boolean; picks: PickDay }>(
      `/api/picks?day=${day}`,
      {},
      20_000,
    )
      .then((d) => setPast(d.picks))
      .catch(() => setPast(null));
  }, [day, data?.picks?.date]);

  const shown = past ?? data?.picks;
  // today's open positions: their price and P&L move with the droplet's 20-second live prices (not on a past day)
  const live = useLastPrices(!past);
  const rec = data?.record;

  return (
    <LivePrices.Provider value={past ? null : live}>
      <Hero bold={tt("The watchlist,")} light={tt("explained.")}>
        {tt(
          "Every day the server applies the project's rules to every stock and ranks what passes by how well each rule tested: a tested edge (ORB) outranks a thin one (MTF pullback), which outranks a screen that was never backtested. It suggests; it never trades. Each pick is kept, so the record below shows what they did next against NIFTY.",
        )}
      </Hero>

      {!data ? (
        <Stillness>
          {r.state === "offline" ? r.error : tt("Loading the picks…")}
        </Stillness>
      ) : (
        <Stagger className="flex flex-col gap-6">
          <motion.div
            variants={rise}
            className="flex flex-wrap items-center gap-2 text-xs"
          >
            <span className="eyebrow">{tt("Day")}</span>
            <span className="text-[0.7rem] text-muted-foreground">
              {shown
                ? tt("board {0} · built {1}{2}", {
                    0: shown.asof ?? "—",
                    1: shown.built ?? "—",
                    2: shown.today_built
                      ? ` · intraday ${shown.today_built}`
                      : "",
                  })
                : ""}
            </span>
            {data.days
              .slice()
              .reverse()
              .map((d) => (
                <button
                  key={d}
                  onClick={() => setDay(d)}
                  className={cn(
                    "font-heading rounded-full border border-[var(--outline)] px-2.5 py-0.5 font-semibold",
                    (day ?? data.picks?.date) === d
                      ? "bg-mustard text-[var(--on-mustard)]"
                      : "bg-card hover:bg-accent",
                  )}
                >
                  {d.slice(5)}
                </button>
              ))}
          </motion.div>

          <div
            data-nav={tt("Today's picks")}
            className="grid items-start gap-4 lg:grid-cols-3"
          >
            {(["today", "swing", "long"] as const).map((h, i) => (
              <HorizonCard
                key={h}
                h={h}
                i={i}
                list={shown?.[h] ?? []}
                evidence={data.evidence}
                more={Infinity}
              />
            ))}
          </div>

          <motion.div variants={rise} data-nav={tt("Paper portfolios")}>
            <Portfolios data={data} />
          </motion.div>

          <div data-nav={tt("Market & sectors")}>
            <IndicesStrip list={shown?.indices ?? []} full />
          </div>

          {rec && (
            <motion.div variants={rise}>
              <Panel
                eyebrow={tt(
                  "Top 3 short- and long-term picks of each saved day, close then vs the latest close",
                )}
                title={tt("Track record")}
                dot="olive"
              >
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {(["swing", "long"] as const).map((h) => (
                    <Tile
                      key={h}
                      value={
                        rec.summary[h].picks ? pct(rec.summary[h].avg, 1) : "—"
                      }
                      label={tt("{0}, avg since pick", { 0: HORIZON[h].title })}
                      note={
                        rec.summary[h].picks
                          ? tt("{0} picks · {1}% up · vs NIFTY {2}", {
                              0: rec.summary[h].picks,
                              1: rec.summary[h].won,
                              2: pct(rec.summary[h].vs_nifty, 2),
                            })
                          : tt("fills from the next trading day")
                      }
                    />
                  ))}
                  <Tile
                    value={rec.summary.today.targets}
                    label={tt("Intraday targets hit")}
                    note={tt("of {0} finished ORB picks", {
                      0: rec.summary.today.picks,
                    })}
                  />
                  <Tile
                    value={rec.summary.today.stops}
                    label={tt("Intraday stops hit")}
                    note={tt("paper only")}
                  />
                </div>
                {rec.rows.length === 0 ? (
                  <Stillness>
                    {tt(
                      "Nothing to compare yet: a pick needs at least one more daily close.",
                    )}
                  </Stillness>
                ) : (
                  <div className="-mx-2 max-h-96 overflow-auto">
                    <Table>
                      <TableHeader className="sticky top-0 bg-card [&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
                        <TableRow className="hover:bg-transparent">
                          {[
                            tt("Picked"),
                            tt("Horizon"),
                            tt("Stock"),
                            tt("Score"),
                            tt("Close then"),
                            tt("Now"),
                            tt("Since"),
                            "NIFTY",
                            tt("vs NIFTY"),
                          ].map((x) => (
                            <TableHead key={x} className="eyebrow h-7">
                              {x}
                            </TableHead>
                          ))}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rec.rows
                          .slice()
                          .reverse()
                          .map((x) => (
                            <TableRow
                              key={x.day + x.horizon + x.sym}
                              className="text-xs [&>td]:py-1"
                            >
                              <TableCell className="tabular-nums">
                                {x.day}
                              </TableCell>
                              <TableCell>{HORIZON[x.horizon].title}</TableCell>
                              <TableCell>
                                <StockLink sym={x.sym} />
                              </TableCell>
                              <TableCell className="tabular-nums">
                                {x.score}
                              </TableCell>
                              <TableCell className="tabular-nums">
                                {price(x.from)}
                              </TableCell>
                              <TableCell className="tabular-nums">
                                {price(x.now)}
                              </TableCell>
                              <TableCell>
                                <Signed value={x.ret}>{pct(x.ret, 2)}</Signed>
                              </TableCell>
                              <TableCell className="tabular-nums text-muted-foreground">
                                {pct(x.nifty, 2)}
                              </TableCell>
                              <TableCell>
                                <Signed value={x.vs_nifty}>
                                  {pct(x.vs_nifty, 2)}
                                </Signed>
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
                <p className="text-[0.7rem] text-muted-foreground">
                  {tt(
                    "A handful of days proves nothing either way. Judge the agent after months, the same way the roadmap judges a strategy.",
                  )}
                </p>
              </Panel>
            </motion.div>
          )}
        </Stagger>
      )}
    </LivePrices.Provider>
  );
}

/** A plan's state on the trade table: running, waiting, or how it ended. */
const PLAN_TONE: Record<string, "win" | "loss" | "flat" | "open" | "wait"> = {
  active: "open",
  target: "win",
  stopped: "loss",
  closed: "flat",
};

/** The monthly 5-stock paper portfolio: the purse, this month, the holdings and the months so far. */
function PortfolioPanel({ p }: { p: Portfolio }) {
  return (
    <Panel
      eyebrow={tt("Paper only · started {0} with {1} · prices to {2}", {
        0: p.started,
        1: rupees(p.capital),
        2: p.asof ?? "—",
      })}
      title={tt("Monthly portfolio of 5")}
      dot="olive"
      aside={
        <p className="max-w-md text-right text-[0.68rem] text-muted-foreground">
          {p.rule}
        </p>
      }
    >
      <div className="mb-3 grid gap-3 sm:grid-cols-3">
        <Tile
          value={rupees(p.value)}
          label={tt("Purse now")}
          note={tt("cash {0}", { 0: rupees(p.cash) })}
        />
        <Tile
          value={<Signed value={p.ret}>{pct(p.ret, 1)}</Signed>}
          label={tt("Since start")}
          note={
            p.nifty_ret == null
              ? tt("NIFTY —")
              : tt("NIFTY {0}", { 0: pct(p.nifty_ret, 1) })
          }
        />
        <Tile
          value={
            p.month ? (
              <Signed value={p.month.ret}>{pct(p.month.ret, 1)}</Signed>
            ) : (
              "—"
            )
          }
          label={
            p.month
              ? tt("This month ({0})", { 0: p.month.month })
              : tt("This month")
          }
          note={
            p.month?.nifty_ret == null
              ? tt("NIFTY —")
              : tt("NIFTY {0}", { 0: pct(p.month.nifty_ret, 1) })
          }
        />
      </div>
      <TradeLog
        caption={tt("Holding now · bought at the day's close")}
        rows={p.positions.map((r) => ({
          key: r.sym,
          sym: r.sym,
          qty: r.qty,
          inPx: r.entry,
          inDay: r.since,
          inAt: "close",
          now: r.price,
          value: r.value,
          ret: r.ret,
          pnl: r.qty * (r.price - r.entry),
        }))}
        cols={["qty", "now", "value", "held", "ret", "pnl"]}
        empty={tt("No holding yet.")}
      />
      <div className="mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr] [&>*]:min-w-0">
        <TradeLog
          caption={tt("Sold at a rebalance · at the day's close")}
          rows={p.trades.flatMap((t) =>
            t.sold.map((x) => ({
              key: `${t.asof}|${x.sym}`,
              sym: x.sym,
              qty: x.qty,
              inPx: x.entry,
              inDay: x.since,
              inAt: "close",
              outPx: x.exit,
              outDay: x.out ?? t.asof,
              outAt: "close",
              why: tt("monthly rebalance"),
              state: x.ret > 0 ? ("win" as const) : ("loss" as const),
              ret: x.ret,
              pnl:
                x.pnl ?? x.qty * (x.exit * (1 - 0.002) - x.entry * (1 + 0.002)),
            })),
          )}
          cols={["qty", "exit", "held", "why", "ret", "pnl"]}
          empty={tt(
            "Nothing sold yet: the first rebalance is at the first close of next month.",
          )}
        />
        <div className="space-y-2 text-xs">
          <p className="eyebrow">{tt("Months closed")}</p>
          {p.months.length === 0 ? (
            <p className="text-muted-foreground">
              {tt(
                "None yet: the first month closes at the first close of next month, when the 5 are re-picked and the purse is updated.",
              )}
            </p>
          ) : (
            <ul className="space-y-1 tabular-nums">
              {p.months.map((m) => (
                <li key={m.month} className="flex justify-between gap-2">
                  <span className="font-semibold">{m.month}</span>
                  <span>
                    {rupees(m.start_value)} → {rupees(m.end_value)}
                  </span>
                  <span>
                    <Signed value={m.ret}>{pct(m.ret, 1)}</Signed>
                    <span className="text-muted-foreground">
                      {" "}
                      {tt("· NIFTY")}{" "}
                      {m.nifty_ret == null ? "—" : pct(m.nifty_ret, 1)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {p.trades[0] && (
            <p className="text-muted-foreground">
              {tt("Last rebalance")} {p.trades[0].asof}
              {tt(": bought")}{" "}
              {p.trades[0].bought.map((b) => b.sym).join(", ") || "nothing"}
              {p.trades[0].sold.length
                ? tt("; sold {0}", {
                    0: p.trades[0].sold
                      .map((x) => `${x.sym} (${pct(x.ret, 1)})`)
                      .join(", "),
                  })
                : ""}
              .
            </p>
          )}
          <p className="text-[0.68rem] text-muted-foreground">
            {tt(
              "Backtest of this rule 2010–26: 45.8% a year vs 22.9% for the same stock list held equally and 10.4% for NIFTY, worst fall −59%. The list is today's NIFTY 500, so the backtest is flattered by survivorship; this live record is the honest test.",
            )}
          </p>
        </div>
      </div>
    </Panel>
  );
}

/** The 5-a-day intraday paper portfolio: the purse, today's plans (live, not booked) and the last days' trades. */
export function IntradayPanel({
  p,
  empty,
  be = false,
  title,
  source,
  orderBook = false,
}: {
  p: Intraday5;
  /** show the order book (ORB · RVOL ≥ 2), empty until its first fill */
  orderBook?: boolean;
  empty?: string;
  /** replaces "), Groww 5-minute candles, charges and slippage:" for a book tested on other data */
  source?: string;
  title?: string;
  /** the breakeven book: show when 1R was reached and what the same trade made without the breakeven */
  be?: boolean;
}) {
  // one booked day at a time: the latest by default, or the day picked above the table
  const [sel, setSel] = useState<string>();
  const shown = p.recent.find((d) => d.day === sel) ?? p.recent[0];
  return (
    <Panel
      eyebrow={tt("Paper only · intraday, closed the same day · {0} with {1}", {
        0: p.started
          ? `started ${p.started}`
          : "starts on the next trading day",
        1: rupees(p.capital),
      })}
      title={
        title ?? tt("Intraday portfolio of 5 · {0}", { 0: p.label ?? "ORB" })
      }
      dot="mustard"
      aside={
        <p className="max-w-md text-right text-[0.68rem] text-muted-foreground">
          {p.rule}
        </p>
      }
    >
      <div className="mb-3 grid gap-3 sm:grid-cols-4">
        <Tile
          value={rupees(p.equity)}
          label={tt("Purse now")}
          note={tt("{0} days booked", { 0: p.days_traded })}
        />
        <Tile
          value={<Signed value={p.ret}>{pct(p.ret, 1)}</Signed>}
          label={tt("Since start")}
          note={tt("worst fall {0}", { 0: pct(p.max_dd, 1) })}
        />
        <Tile
          value={p.trades}
          label={tt("Trades")}
          note={
            p.win == null
              ? "—"
              : tt("{0}% won · avg {1}R", { 0: p.win, 1: p.avg_r?.toFixed(2) })
          }
        />
        <Tile
          value={rupees(p.charges)}
          label={tt("Charges paid")}
          note={tt("Groww intraday")}
        />
      </div>
      <div className="flex flex-col gap-5">
        <TradeLog
          caption={
            p.today
              ? tt("Today · {0} as of {1} · live, booked after the close", {
                  0: p.today.day,
                  1: p.today.as_of,
                })
              : tt("Today")
          }
          rows={(p.today?.plans ?? []).map((x) => ({
            key: x.symbol,
            sym: x.symbol,
            side: x.side === "SHORT" ? "SHORT" : "LONG",
            inPx: x.entry,
            inDay: p.today?.day,
            stop: x.stop,
            target: x.target,
            why: x.status,
            state: PLAN_TONE[x.state] ?? "wait",
            beAt: x.be_at,
            now: x.price,
          }))}
          cols={be ? ["be", "now", "levels", "why"] : ["now", "levels", "why"]}
          showDay={false}
          empty={
            empty ??
            tt(
              "No plan yet: the 5 are chosen after the opening range (from 09:35 on trading days).",
            )
          }
        />
        {(p.today?.late?.length ?? 0) > 0 && (
          <div className="flex flex-col gap-2">
            <p className="eyebrow">
              {tt("Late movers · loud only after 09:30 · not traded")}
            </p>
            <ul className="flex flex-col gap-1 text-xs tabular-nums">
              {p.today!.late!.map((x) => (
                <li key={x.symbol} className="flex justify-between gap-3">
                  <StockLink sym={x.symbol} />
                  <span className="truncate text-muted-foreground">
                    {tt("RVOL now {0}", { 0: x.rvol.toFixed(1) })} · {x.status}
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[0.68rem] text-muted-foreground">
              {tt(
                "The 5 are ranked by the opening range's volume, as the backtests and real orders rank. These stocks passed only on volume that came after 09:30, usually after their breakout.",
              )}
            </p>
          </div>
        )}
        {(orderBook || p.orders) && <OrderBook rows={p.orders ?? []} />}
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="eyebrow">{tt("Booked trades by day")}</p>
            {p.recent.length > 0 && (
              <div
                role="tablist"
                aria-label={tt("Booked day")}
                className="flex flex-wrap gap-1.5"
              >
                {p.recent.map((d) => {
                  const on = d.day === shown?.day;
                  return (
                    <button
                      key={d.day}
                      role="tab"
                      aria-selected={on}
                      onClick={() => setSel(d.day)}
                      title={tt("{0} trades · purse after {1}", {
                        0: d.trades.length,
                        1: rupees(d.equity),
                      })}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-xs tabular-nums transition-colors",
                        on
                          ? "border-transparent bg-mustard text-[var(--on-mustard)]"
                          : "border-border bg-card hover:bg-accent",
                      )}
                    >
                      <span className={on ? "" : "text-muted-foreground"}>
                        {dayShort(d.day)}
                      </span>{" "}
                      <span
                        className={cn(
                          "font-semibold",
                          !on &&
                            (d.net > 0
                              ? "text-gain"
                              : d.net < 0
                                ? "text-loss"
                                : ""),
                        )}
                      >
                        {rupees(d.net)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <TradeLog
            rows={(shown?.trades ?? []).map((t) => ({
              key: `${shown!.day}|${t.sym}`,
              sym: t.sym,
              side: t.side,
              qty: t.qty,
              inPx: t.entry,
              inDay: shown!.day,
              inAt: t.in_at,
              outPx: t.exit,
              outDay: shown!.day,
              outAt: t.out_at,
              stop: t.stop,
              target: t.target,
              why: t.why,
              r: t.r,
              charges: t.charges,
              pnl: t.net,
              beAt: t.be_at,
              basePnl: t.base_net,
              baseWhy: t.base_why,
              baseOutAt: t.base_out_at,
              effect: t.effect,
            }))}
            cols={
              be
                ? [
                    "qty",
                    "exit",
                    "held",
                    "be",
                    "levels",
                    "why",
                    "charges",
                    "pnl",
                    "base",
                    "effect",
                  ]
                : [
                    "qty",
                    "exit",
                    "held",
                    "levels",
                    "why",
                    "r",
                    "charges",
                    "pnl",
                  ]
            }
            showDay={false}
            total={
              shown && shown.trades.length
                ? {
                    label: tt(
                      "{0} · {1} trades · purse after {2} · {3} candidates",
                      {
                        0: dayShort(shown.day),
                        1: shown.trades.length,
                        2: rupees(shown.equity),
                        3: shown.candidates,
                      },
                    ),
                    charges: shown.trades.reduce((a, t) => a + t.charges, 0),
                    pnl: shown.net,
                    base: be
                      ? shown.trades.reduce((a, t) => a + (t.base_net ?? 0), 0)
                      : null,
                    effect: be
                      ? shown.trades.reduce((a, t) => a + (t.effect ?? 0), 0)
                      : null,
                  }
                : undefined
            }
            empty={
              shown
                ? tt("No trade triggered on {0} ({1} candidates).", {
                    0: dayShort(shown.day),
                    1: shown.candidates,
                  })
                : tt(
                    "Nothing booked yet: the first day is settled after its close.",
                  )
            }
          />
        </div>
      </div>
      <p className="mt-2 text-[0.68rem] text-muted-foreground">
        {tt("Backtest of these rules (")}
        {p.label}
        {source ?? tt("), Groww 5-minute candles, charges and slippage:")}{" "}
        {p.backtest}.
      </p>
    </Panel>
  );
}

/** The book's order book: each entry and exit as it happened today, written to the database on every run. */
function OrderBook({ rows }: { rows: BookOrder[] }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="eyebrow">
        {rows.length
          ? tt("Order book · {0}", { 0: dayShort(rows[0].day) })
          : tt("Order book")}
      </p>
      <Table className="tabular-nums text-xs">
        <TableHeader>
          <TableRow>
            <TableHead>{tt("Time")}</TableHead>
            <TableHead>{tt("Stock")}</TableHead>
            <TableHead>{tt("Order")}</TableHead>
            <TableHead className="text-right">{tt("Qty")}</TableHead>
            <TableHead className="text-right">{tt("Price")}</TableHead>
            <TableHead className="text-right">{tt("Stop")}</TableHead>
            <TableHead>{tt("Why")}</TableHead>
            <TableHead className="text-right">{tt("P&L")}</TableHead>
            <TableHead className="text-right">{tt("Seen at")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={9} className="text-muted-foreground">
                {tt("No entry yet today: each fill shows here from the morning on.")}
              </TableCell>
            </TableRow>
          )}
          {rows.map((o) => (
            <TableRow key={`${o.day}|${o.sym}|${o.kind}`}>
              <TableCell>{o.at}</TableCell>
              <TableCell>
                <StockLink sym={o.sym} />
              </TableCell>
              <TableCell
                className={cn(
                  "font-semibold",
                  o.side === "BUY" ? "text-gain" : "text-loss",
                )}
              >
                {o.side} · {o.kind === "ENTRY" ? tt("entry") : tt("exit")}
              </TableCell>
              <TableCell className="text-right">{o.qty}</TableCell>
              <TableCell className="text-right">{price(o.price)}</TableCell>
              <TableCell className="text-right">{price(o.stop)}</TableCell>
              <TableCell className="text-muted-foreground">
                {o.kind === "ENTRY"
                  ? tt("RVOL {0}", { 0: o.rvol ?? "—" })
                  : o.reason}
              </TableCell>
              <TableCell className="text-right">
                {o.net == null ? (
                  "—"
                ) : (
                  <Signed value={o.net}>{rupees(o.net)}</Signed>
                )}
              </TableCell>
              <TableCell className="text-right text-muted-foreground">
                {o.seen_at.slice(11, 16)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** The Rotation book's day: each swap with both scores, and the best waiting stocks at the latest check. */
function RotationDay({ p }: { p: Intraday5 }) {
  const swaps = p.swaps ?? [];
  const bench = p.bench ?? [];
  return (
    <Panel
      eyebrow={tt("Every 15 minutes, 09:45–11:30 · at most 3 swaps a day")}
      title={tt("Swaps and the bench")}
      dot="mustard"
    >
      <div className="grid gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <p className="eyebrow">{tt("Swaps")}</p>
          {swaps.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {tt(
                "No swap yet: a waiting stock must score 40 or more and 15 points above the weakest slot.",
              )}
            </p>
          ) : (
            <ul className="flex flex-col gap-1 text-xs tabular-nums">
              {swaps.map((s) => (
                <li key={`${s.at}|${s.in}`}>
                  <span className="font-semibold">{s.at}</span>{" "}
                  {s.out ? (
                    <>
                      <span className="text-loss">{s.out}</span> (
                      {s.out_score}) →{" "}
                    </>
                  ) : (
                    tt("empty slot → ")
                  )}
                  <span className="text-gain">{s.in}</span> ({s.in_score})
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <p className="eyebrow">
            {bench.length
              ? tt("Bench at {0} · not broken out yet", { 0: bench[0].at })
              : tt("Bench")}
          </p>
          {bench.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {tt("Scored from the 09:45 check on.")}
            </p>
          ) : (
            <ul className="flex flex-col gap-1 text-xs tabular-nums">
              {bench.map((b) => (
                <li key={b.symbol} className="flex justify-between gap-3">
                  <StockLink sym={b.symbol} />
                  <span className="text-muted-foreground">
                    {tt("score {0} · RVOL {1}", { 0: b.score, 1: b.rvol })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** The Gap-up sell book's watch list: judged at a close, sold at the next open if the stock gaps up. */
function GapWatchPanel({ p }: { p: Intraday5 }) {
  const w = p.watch;
  const rows = w?.rows ?? [];
  return (
    <Panel
      eyebrow={
        w
          ? tt("Judged at the close of {0} · built {1}", {
              0: w.from,
              1: w.built ?? "—",
            })
          : tt("Built after each close")
      }
      title={tt("Watch list for the next open")}
      dot="mustard"
    >
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {tt(
            "No stock closed weak (lowest 30% of its day) on 2× its volume with ATR 1.5–6%: nothing to sell at the next open.",
          )}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs tabular-nums">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">{tt("Stock")}</th>
                <th className="py-1 pr-3 text-right font-medium">
                  {tt("Close")}
                </th>
                <th className="py-1 pr-3 text-right font-medium">
                  {tt("Sell at 09:15 if it opens above")}
                </th>
                <th className="py-1 pr-3 text-right font-medium">
                  {tt("Closed at % of day's range")}
                </th>
                <th className="py-1 pr-3 text-right font-medium">
                  {tt("Volume × avg")}
                </th>
                <th className="py-1 text-right font-medium">ATR %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.symbol} className="border-t border-border/60">
                  <td className="py-1 pr-3">
                    <StockLink sym={r.symbol} />
                    {i >= 5 && (
                      <span className="ml-1 text-muted-foreground">
                        {tt("(traded only if fewer than 5 above it gap up)")}
                      </span>
                    )}
                  </td>
                  <td className="py-1 pr-3 text-right">{price(r.close)}</td>
                  <td className="py-1 pr-3 text-right font-semibold">
                    {price(r.trigger)}
                  </td>
                  <td className="py-1 pr-3 text-right">
                    {Math.round(100 * r.clv)}%
                  </td>
                  <td className="py-1 pr-3 text-right">{r.rvol.toFixed(1)}×</td>
                  <td className="py-1 text-right">{r.atr_pct.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

type Book =
  | "monthly"
  | "orb5"
  | "orb2"
  | "orb2rot"
  | "gapsell"
  | "gfs15"
  | "srsi";

/** The paper portfolios in one row of tabs: pick one, see its panel. */
function Portfolios({ data }: { data: PicksResponse }) {
  const [book, setBook] = useState<Book>(
    () => (localStorage.getItem("picks:book") as Book) || "monthly",
  );
  useEffect(() => localStorage.setItem("picks:book", book), [book]);
  const tabs: {
    k: Book;
    label: string;
    kind: string;
    value?: number;
    ret?: number;
    ok: boolean;
  }[] = [
    {
      k: "monthly",
      label: tt("Monthly 5"),
      kind: tt("held a month"),
      value: data.portfolio?.value,
      ret: data.portfolio?.ret,
      ok: !!data.portfolio,
    },
    {
      k: "orb5",
      label: tt("ORB · RVOL 5"),
      kind: "intraday",
      value: data.intraday?.equity,
      ret: data.intraday?.ret,
      ok: !!data.intraday,
    },
    {
      k: "orb2",
      label: tt("ORB · RVOL 2"),
      kind: "intraday",
      value: data.intraday_rvol2?.equity,
      ret: data.intraday_rvol2?.ret,
      ok: !!data.intraday_rvol2,
    },
    {
      k: "orb2rot",
      label: tt("ORB · RVOL 2 · Rotation"),
      kind: "intraday",
      value: data.intraday_rot?.equity,
      ret: data.intraday_rot?.ret,
      ok: !!data.intraday_rot,
    },
    {
      k: "gapsell",
      label: tt("Gap-up sell"),
      kind: tt("intraday, sells at the open"),
      value: data.gapsell?.equity,
      ret: data.gapsell?.ret,
      ok: !!data.gapsell,
    },
    {
      k: "gfs15",
      label: tt("MTF Pullback"),
      kind: tt("swing, days–weeks"),
      value: data.gfs15?.value,
      ret: data.gfs15?.ret,
      ok: !!data.gfs15,
    },
    {
      k: "srsi",
      label: tt("RSI Reversal"),
      kind: "intraday",
      value: data.srsi?.equity,
      ret: data.srsi?.ret,
      ok: !!data.srsi,
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <div
        role="tablist"
        aria-label={tt("Paper portfolios")}
        className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7"
      >
        {tabs.map((t) => (
          <button
            key={t.k}
            role="tab"
            aria-selected={book === t.k}
            onClick={() => setBook(t.k)}
            className={cn(
              "mc-card-sm flex items-center justify-between gap-2 px-3 py-2 text-left transition-colors",
              book === t.k
                ? "bg-mustard text-[var(--on-mustard)]"
                : "bg-card hover:bg-accent",
            )}
          >
            <span className="min-w-0">
              <span className="font-heading block truncate text-sm font-bold">
                {t.label}
              </span>
              <span className="block text-[0.65rem] opacity-75">
                {t.kind} {tt("· ₹2L paper")}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className="font-heading block text-sm font-bold">
                {t.value == null ? "—" : rupees(t.value)}
              </span>
              {t.ret != null && (
                <span className="block text-[0.65rem]">{pct(t.ret, 1)}</span>
              )}
            </span>
          </button>
        ))}
      </div>
      {book === "monthly" && data.portfolio && (
        <PortfolioPanel p={data.portfolio} />
      )}
      {book === "orb5" && data.intraday && <IntradayPanel p={data.intraday} />}
      {book === "orb2" && data.intraday_rvol2 && (
        <IntradayPanel p={data.intraday_rvol2} orderBook />
      )}
      {book === "orb2rot" && data.intraday_rot && (
        <>
          <IntradayPanel p={data.intraday_rot} orderBook />
          <RotationDay p={data.intraday_rot} />
        </>
      )}
      {book === "gapsell" && data.gapsell && (
        <>
          <IntradayPanel
            p={data.gapsell}
            orderBook
            empty={tt(
              "No trade yet: a stock on the watch list is sold at 09:15 only if it opens more than 0.3% above its last close.",
            )}
          />
          <GapWatchPanel p={data.gapsell} />
        </>
      )}
      {book === "gfs15" && data.gfs15 && <GfsPanel p={data.gfs15} />}
      {book === "srsi" && data.srsi && (
        <IntradayPanel
          p={data.srsi}
          empty={tt(
            "No buy yet today: a signal needs the 5-minute and then the 15-minute RSI to turn up inside 30–40, in a stock with weekly and monthly RSI above 50. Many days have none.",
          )}
        />
      )}
      {!tabs.find((t) => t.k === book)?.ok && (
        <Stillness>
          {tt("This portfolio starts when the server's agent first runs it.")}
        </Stillness>
      )}
    </div>
  );
}

/** The MTF Pullback swing book: open positions with their stop, and the last closed trades. */
function GfsPanel({ p }: { p: Gfs5 }) {
  return (
    <Panel
      eyebrow={tt("Paper only · swing, held days to weeks · {0} with {1}{2}", {
        0: p.started
          ? `started ${p.started}`
          : "starts on the next trading day",
        1: rupees(p.capital),
        2: p.asof ? ` · board ${p.asof}` : "",
      })}
      title={tt("MTF Pullback portfolio of 5")}
      dot="olive"
      aside={
        <p className="max-w-md text-right text-[0.68rem] text-muted-foreground">
          {p.rule}
        </p>
      }
    >
      <div className="mb-3 grid gap-3 sm:grid-cols-4">
        <Tile
          value={rupees(p.value)}
          label={tt("Purse now")}
          note={tt("cash {0}", { 0: rupees(p.cash) })}
        />
        <Tile
          value={<Signed value={p.ret}>{pct(p.ret, 1)}</Signed>}
          label={tt("Since start")}
          note={tt("realised {0}", { 0: rupees(p.realised) })}
        />
        <Tile
          value={`${p.positions.length}/5`}
          label={tt("Slots used")}
          note={
            p.skipped
              ? tt("{0} signals skipped (full)", { 0: p.skipped })
              : tt("no signal skipped")
          }
        />
        <Tile
          value={p.trades}
          label={tt("Closed trades")}
          note={p.win == null ? "—" : tt("{0}% won", { 0: p.win })}
        />
      </div>
      <TradeLog
        caption={tt("Holding now")}
        rows={p.positions.map((r) => ({
          key: r.sym,
          sym: r.sym,
          qty: r.qty,
          inPx: r.entry,
          inDay: r.since,
          inAt: r.at?.slice(-5),
          now: r.price,
          value: r.value,
          stop: r.stop,
          ret: r.ret,
          pnl: r.qty * (r.price - r.entry),
        }))}
        cols={["qty", "now", "value", "held", "levels", "ret", "pnl"]}
        empty={tt(
          "No open position. A buy comes when a stock's monthly and weekly RSI are above 60, its daily RSI is 35–45 and the 15-minute RSI crosses above its average (the MTF Pullback board's \"Buy now\").",
        )}
      />
      <div className="mt-5 space-y-2">
        <TradeLog
          caption={tt("Closed trades")}
          rows={p.closed.map((c) => ({
            key: c.sym + c.out,
            sym: c.sym,
            qty: c.qty,
            inPx: c.entry,
            inDay: c.since,
            inAt: c.at?.slice(-5),
            outPx: c.exit,
            outDay: c.out.slice(0, 10),
            outAt: c.out.slice(11, 16),
            why: c.why,
            ret: c.ret,
            pnl: c.pnl,
          }))}
          cols={["qty", "exit", "held", "why", "ret", "pnl"]}
          empty={tt(
            "None yet. A position is sold after a daily close with RSI above 60 (the next morning), or at its 20% stop.",
          )}
        />
        <p className="text-[0.68rem] text-muted-foreground">
          {tt(
            "Backtest, F&O 2020–26, ₹2L in 5 slots: ₹7.03L with the 20% stop (20% a year), ₹8.26L with no stop; today's F&O list and a bull market flatter it. Average hold about 6 weeks; 80% of trades won, but the losers averaged −11%.",
          )}
        </p>
      </div>
    </Panel>
  );
}
