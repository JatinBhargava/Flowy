import { motion } from "motion/react";
import { useEffect, useState } from "react";

import { Signed, Stagger, rise } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { StockLink, Tile } from "@/components/mc";
import { EvidenceBadge, IndicesStrip, WhyList } from "@/components/picks/picks";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { dataOf, fetchJson, usePoll } from "@/lib/api";
import { pct, price } from "@/lib/format";
import {
  HORIZON,
  type Pick,
  type PickDay,
  type PicksResponse,
  type Portfolio,
  type Intraday5,
  type Gfs5,
} from "@/lib/picks";
import { cn } from "@/lib/utils";
import { FRESH_MS } from "@/lib/store";

/** Every pick of a day with all its reasons, past days, and how the picks did since. */
export function Picks() {
  const r = usePoll<PicksResponse>("/api/picks", FRESH_MS);
  const data = dataOf(r);
  const [day, setDay] = useState<string | null>(null);
  const [past, setPast] = useState<PickDay | null>(null);
  const [all, setAll] = useState<Partial<Record<"swing" | "long", boolean>>>(
    {},
  );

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
  const rec = data?.record;

  return (
    <>
      <Hero bold="The picks," light="explained.">
        Every day the server applies the project's rules to every stock and
        ranks what passes by how well each rule tested: a tested edge (ORB)
        outranks a thin one (GFS), which outranks a screen that was never
        backtested. It suggests; it never trades. Each pick is kept, so the
        record below shows what they did next against NIFTY.
      </Hero>

      {!data ? (
        <Stillness>
          {r.state === "offline" ? r.error : "Loading the picks…"}
        </Stillness>
      ) : (
        <Stagger className="flex flex-col gap-4">
          <motion.div
            variants={rise}
            className="flex flex-wrap items-center gap-2 text-xs"
          >
            <span className="eyebrow">Day</span>
            <span className="text-[0.7rem] text-muted-foreground">
              {shown
                ? `board ${shown.asof ?? "—"} · built ${shown.built ?? "—"}${shown.today_built ? ` · intraday ${shown.today_built}` : ""}`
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
                    "font-heading rounded-full border-2 border-[var(--outline)] px-2.5 py-0.5 font-semibold",
                    (day ?? data.picks?.date) === d
                      ? "bg-mustard text-[#2e2419]"
                      : "bg-card hover:bg-accent",
                  )}
                >
                  {d.slice(5)}
                </button>
              ))}
          </motion.div>

          <div className="grid items-start gap-4 xl:grid-cols-3">
            {(["today", "swing", "long"] as const).map((h) => {
              const list = shown?.[h] ?? [];
              return (
                <motion.div key={h} variants={rise}>
                  <Panel
                    eyebrow={HORIZON[h].sub}
                    title={
                      h === "today"
                        ? HORIZON[h].title
                        : `${HORIZON[h].title} · top 3 of ${list.length}`
                    }
                  >
                    {list.length === 0 ? (
                      <Stillness>{HORIZON[h].empty}</Stillness>
                    ) : h === "today" ? (
                      <div className="space-y-3">
                        {(["LONG", "SHORT"] as const).map((side) => {
                          const part = list
                            .filter((p) => (p.plan?.side ?? "LONG") === side)
                            .slice(0, 3);
                          return (
                            <div key={side}>
                              <p className="eyebrow mb-1.5">
                                {side === "LONG" ? "Top 3 buys" : "Top 3 sells"}
                              </p>
                              {part.length ? (
                                <PickList
                                  list={part}
                                  evidence={data.evidence}
                                />
                              ) : (
                                <p className="text-xs text-muted-foreground">
                                  No {side === "LONG" ? "buy" : "sell"} passes
                                  the rules today.
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <>
                        <PickList
                          list={all[h] ? list : list.slice(0, 3)}
                          evidence={data.evidence}
                        />
                        {list.length > 3 && (
                          <button
                            onClick={() =>
                              setAll((a) => ({ ...a, [h]: !a[h] }))
                            }
                            className="font-heading mt-2 text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2"
                          >
                            {all[h]
                              ? "Show the top 3"
                              : `Show all ${list.length}`}
                          </button>
                        )}
                      </>
                    )}
                  </Panel>
                </motion.div>
              );
            })}
          </div>

          <motion.div variants={rise}>
            <Portfolios data={data} />
          </motion.div>

          <IndicesStrip list={shown?.indices ?? []} full />

          {rec && (
            <motion.div variants={rise}>
              <Panel
                eyebrow="Top 3 short- and long-term picks of each saved day, close then vs the latest close"
                title="Track record"
                dot="olive"
              >
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {(["swing", "long"] as const).map((h) => (
                    <Tile
                      key={h}
                      value={
                        rec.summary[h].picks ? pct(rec.summary[h].avg, 1) : "—"
                      }
                      label={`${HORIZON[h].title}, avg since pick`}
                      note={
                        rec.summary[h].picks
                          ? `${rec.summary[h].picks} picks · ${rec.summary[h].won}% up · vs NIFTY ${pct(rec.summary[h].vs_nifty, 2)}`
                          : "fills from the next trading day"
                      }
                    />
                  ))}
                  <Tile
                    value={rec.summary.today.targets}
                    label="Intraday targets hit"
                    note={`of ${rec.summary.today.picks} finished ORB picks`}
                  />
                  <Tile
                    value={rec.summary.today.stops}
                    label="Intraday stops hit"
                    note="paper only"
                  />
                </div>
                {rec.rows.length === 0 ? (
                  <Stillness>
                    Nothing to compare yet: a pick needs at least one more daily
                    close.
                  </Stillness>
                ) : (
                  <div className="-mx-2 max-h-96 overflow-auto">
                    <Table>
                      <TableHeader className="sticky top-0 bg-card [&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
                        <TableRow className="hover:bg-transparent">
                          {[
                            "Picked",
                            "Horizon",
                            "Stock",
                            "Score",
                            "Close then",
                            "Now",
                            "Since",
                            "NIFTY",
                            "vs NIFTY",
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
                  A handful of days proves nothing either way. Judge the agent
                  after months, the same way the roadmap judges a strategy.
                </p>
              </Panel>
            </motion.div>
          )}
        </Stagger>
      )}
    </>
  );
}

function PickList({
  list,
  evidence,
}: {
  list: Pick[];
  evidence: PicksResponse["evidence"];
}) {
  return (
    <ol className="space-y-3">
      {list.map((p, i) => (
        <li
          key={p.sym}
          className="rounded-xl border border-border bg-card/60 p-2.5"
        >
          <p className="flex items-center gap-2">
            <span className="font-heading grid size-5 place-items-center rounded-full bg-foreground text-[0.6rem] font-bold text-background">
              {i + 1}
            </span>
            <StockLink sym={p.sym} />
            <EvidenceBadge e={p.evidence} evidence={evidence} />
            <span className="font-heading ml-auto text-sm font-bold tabular-nums">
              {p.score} pts
            </span>
          </p>
          <p className="mb-1 truncate pl-7 text-[0.68rem] text-muted-foreground">
            {p.name} · {price(p.close)}
          </p>
          <div className="pl-7">
            <WhyList p={p} />
            {p.plan?.exit_rule && (
              <p className="mt-1 text-[0.68rem] text-muted-foreground">
                {p.plan.exit_rule}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

const rupees = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;

/** The monthly 5-stock paper portfolio: the purse, this month, the holdings and the months so far. */
function PortfolioPanel({ p }: { p: Portfolio }) {
  return (
    <Panel
      eyebrow={`Paper only · started ${p.started} with ${rupees(p.capital)} · prices to ${p.asof ?? "—"}`}
      title="Monthly portfolio of 5"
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
          label="Purse now"
          note={`cash ${rupees(p.cash)}`}
        />
        <Tile
          value={<Signed value={p.ret}>{pct(p.ret, 1)}</Signed>}
          label="Since start"
          note={
            p.nifty_ret == null ? "NIFTY —" : `NIFTY ${pct(p.nifty_ret, 1)}`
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
          label={p.month ? `This month (${p.month.month})` : "This month"}
          note={
            p.month?.nifty_ret == null
              ? "NIFTY —"
              : `NIFTY ${pct(p.month.nifty_ret, 1)}`
          }
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] [&>*]:min-w-0">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {[
                "Stock",
                "Qty",
                "Bought",
                "Since",
                "Now",
                "Value",
                "Weight",
                "Return",
              ].map((h) => (
                <TableHead key={h} className="eyebrow h-7">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {p.positions.map((r) => (
              <TableRow key={r.sym} className="text-xs">
                <TableCell>
                  <StockLink sym={r.sym} />
                </TableCell>
                <TableCell className="tabular-nums">{r.qty}</TableCell>
                <TableCell className="tabular-nums">{price(r.entry)}</TableCell>
                <TableCell className="tabular-nums">
                  {r.since.slice(5)}
                </TableCell>
                <TableCell className="tabular-nums">{price(r.price)}</TableCell>
                <TableCell className="tabular-nums">
                  {rupees(r.value)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {r.weight == null ? "—" : `${r.weight.toFixed(0)}%`}
                </TableCell>
                <TableCell className="tabular-nums">
                  <Signed value={r.ret}>{pct(r.ret, 1)}</Signed>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="space-y-2 text-xs">
          <p className="eyebrow">Months closed</p>
          {p.months.length === 0 ? (
            <p className="text-muted-foreground">
              None yet: the first month closes at the first close of next month,
              when the 5 are re-picked and the purse is updated.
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
                      · NIFTY {m.nifty_ret == null ? "—" : pct(m.nifty_ret, 1)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {p.trades[0] && (
            <p className="text-muted-foreground">
              Last rebalance {p.trades[0].asof}: bought{" "}
              {p.trades[0].bought.map((b) => b.sym).join(", ") || "nothing"}
              {p.trades[0].sold.length
                ? `; sold ${p.trades[0].sold.map((x) => `${x.sym} (${pct(x.ret, 1)})`).join(", ")}`
                : ""}
              .
            </p>
          )}
          <p className="text-[0.68rem] text-muted-foreground">
            Backtest of this rule 2010–26: 45.8% a year vs 22.9% for the same
            stock list held equally and 10.4% for NIFTY, worst fall −59%. The
            list is today's NIFTY 500, so the backtest is flattered by
            survivorship; this live record is the honest test.
          </p>
        </div>
      </div>
    </Panel>
  );
}

/** The 5-a-day intraday paper portfolio: the purse, today's plans (live, not booked) and the last days' trades. */
function IntradayPanel({ p }: { p: Intraday5 }) {
  const day = p.recent[0];
  return (
    <Panel
      eyebrow={`Paper only · intraday, closed by 15:15 · ${p.started ? `started ${p.started}` : "starts on the next trading day"} with ${rupees(p.capital)}`}
      title={`Intraday portfolio of 5 · ${p.label ?? "ORB"}`}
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
          label="Purse now"
          note={`${p.days_traded} days booked`}
        />
        <Tile
          value={<Signed value={p.ret}>{pct(p.ret, 1)}</Signed>}
          label="Since start"
          note={`worst fall ${pct(p.max_dd, 1)}`}
        />
        <Tile
          value={p.trades}
          label="Trades"
          note={
            p.win == null ? "—" : `${p.win}% won · avg ${p.avg_r?.toFixed(2)}R`
          }
        />
        <Tile
          value={rupees(p.charges)}
          label="Charges paid"
          note="Groww intraday"
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="text-xs">
          <p className="eyebrow mb-1.5">
            Today{" "}
            {p.today
              ? `· ${p.today.day} as of ${p.today.as_of} · live, booked after the close`
              : ""}
          </p>
          {!p.today?.plans.length ? (
            <p className="text-muted-foreground">
              No plan yet: the 5 are chosen after the opening range (from 09:35
              on trading days).
            </p>
          ) : (
            <ul className="space-y-1">
              {p.today.plans.map((x) => (
                <li
                  key={x.symbol}
                  className="flex flex-wrap items-baseline gap-x-2"
                >
                  <StockLink sym={x.symbol} />
                  <span
                    className={cn(
                      "font-semibold",
                      x.side === "SHORT" ? "text-loss" : "text-gain",
                    )}
                  >
                    {x.side === "SHORT" ? "sell" : "buy"}
                  </span>
                  <span className="tabular-nums">
                    {price(x.entry)} · SL {price(x.stop)} · T {price(x.target)}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {x.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="text-xs">
          <p className="eyebrow mb-1.5">
            {day ? `Last booked day · ${day.day}` : "Booked days"}
          </p>
          {!day ? (
            <p className="text-muted-foreground">
              Nothing booked yet: the first day is settled after its close.
            </p>
          ) : (
            <>
              <ul className="space-y-1 tabular-nums">
                {day.trades.map((t) => (
                  <li key={t.sym} className="flex justify-between gap-2">
                    <span>
                      <b>{t.sym}</b> {t.side === "SHORT" ? "sell" : "buy"}{" "}
                      {t.qty} @ {price(t.entry)} → {price(t.exit)} · {t.why}
                    </span>
                    <Signed value={t.net}>{rupees(t.net)}</Signed>
                  </li>
                ))}
                {day.trades.length === 0 && (
                  <li className="text-muted-foreground">
                    No trade triggered ({day.candidates} candidates).
                  </li>
                )}
              </ul>
              <p className="mt-1.5 border-t border-border pt-1.5">
                Day <Signed value={day.net}>{rupees(day.net)}</Signed> · purse{" "}
                {rupees(day.equity)}
              </p>
              {p.recent.length > 1 && (
                <p className="mt-1 text-muted-foreground">
                  Before:{" "}
                  {p.recent.slice(1, 6).map((d) => (
                    <span key={d.day} className="mr-2">
                      {d.day.slice(5)}{" "}
                      <Signed value={d.net}>{rupees(d.net)}</Signed>
                    </span>
                  ))}
                </p>
              )}
            </>
          )}
        </div>
      </div>
      <p className="mt-2 text-[0.68rem] text-muted-foreground">
        Backtest of these rules ({p.label}), Groww 5-minute candles, charges and
        slippage: {p.backtest}.
      </p>
    </Panel>
  );
}

type Book = "monthly" | "orb5" | "orb2" | "gfs15";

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
      label: "Monthly 5",
      kind: "held a month",
      value: data.portfolio?.value,
      ret: data.portfolio?.ret,
      ok: !!data.portfolio,
    },
    {
      k: "orb5",
      label: "ORB · RVOL 5",
      kind: "intraday",
      value: data.intraday?.equity,
      ret: data.intraday?.ret,
      ok: !!data.intraday,
    },
    {
      k: "orb2",
      label: "ORB · RVOL 2",
      kind: "intraday",
      value: data.intraday_rvol2?.equity,
      ret: data.intraday_rvol2?.ret,
      ok: !!data.intraday_rvol2,
    },
    {
      k: "gfs15",
      label: "GFS 15m",
      kind: "swing, days–weeks",
      value: data.gfs15?.value,
      ret: data.gfs15?.ret,
      ok: !!data.gfs15,
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <div
        role="tablist"
        aria-label="Paper portfolios"
        className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4"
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
                ? "bg-mustard text-[#2e2419]"
                : "bg-card hover:bg-accent",
            )}
          >
            <span className="min-w-0">
              <span className="font-heading block truncate text-sm font-bold">
                {t.label}
              </span>
              <span className="block text-[0.65rem] opacity-75">
                {t.kind} · ₹2L paper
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
        <IntradayPanel p={data.intraday_rvol2} />
      )}
      {book === "gfs15" && data.gfs15 && <GfsPanel p={data.gfs15} />}
      {!tabs.find((t) => t.k === book)?.ok && (
        <Stillness>
          This portfolio starts when the server's agent first runs it.
        </Stillness>
      )}
    </div>
  );
}

/** The GFS 15m swing book: open positions with their stop, and the last closed trades. */
function GfsPanel({ p }: { p: Gfs5 }) {
  return (
    <Panel
      eyebrow={`Paper only · swing, held days to weeks · ${p.started ? `started ${p.started}` : "starts on the next trading day"} with ${rupees(p.capital)}${p.asof ? ` · board ${p.asof}` : ""}`}
      title="GFS 15m portfolio of 5"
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
          label="Purse now"
          note={`cash ${rupees(p.cash)}`}
        />
        <Tile
          value={<Signed value={p.ret}>{pct(p.ret, 1)}</Signed>}
          label="Since start"
          note={`realised ${rupees(p.realised)}`}
        />
        <Tile
          value={`${p.positions.length}/5`}
          label="Slots used"
          note={
            p.skipped
              ? `${p.skipped} signals skipped (full)`
              : "no signal skipped"
          }
        />
        <Tile
          value={p.trades}
          label="Closed trades"
          note={p.win == null ? "—" : `${p.win}% won`}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] [&>*]:min-w-0">
        {p.positions.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No open position. A buy comes when a stock's monthly and weekly RSI
            are above 60, its daily RSI is 35–45 and the 15-minute RSI crosses
            above its average (the GFS 15m board's "Buy now").
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {[
                  "Stock",
                  "Qty",
                  "Bought",
                  "On",
                  "Now",
                  "Return",
                  "Stop 20%",
                ].map((h) => (
                  <TableHead key={h} className="eyebrow h-7">
                    {h}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {p.positions.map((r) => (
                <TableRow key={r.sym} className="text-xs">
                  <TableCell>
                    <StockLink sym={r.sym} />
                  </TableCell>
                  <TableCell className="tabular-nums">{r.qty}</TableCell>
                  <TableCell className="tabular-nums">
                    {price(r.entry)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {r.since.slice(5)} {r.at?.slice(-5)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {price(r.price)}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    <Signed value={r.ret}>{pct(r.ret, 1)}</Signed>
                  </TableCell>
                  <TableCell className="tabular-nums text-loss">
                    {price(r.stop)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="space-y-1.5 text-xs">
          <p className="eyebrow">Closed</p>
          {p.closed.length === 0 ? (
            <p className="text-muted-foreground">
              None yet. A position is sold after a daily close with RSI above 60
              (the next morning), or at its 20% stop.
            </p>
          ) : (
            <ul className="space-y-1 tabular-nums">
              {p.closed.map((c) => (
                <li key={c.sym + c.out} className="flex justify-between gap-2">
                  <span>
                    <b>{c.sym}</b> {price(c.entry)} → {price(c.exit)} · {c.why}
                  </span>
                  <Signed value={c.pnl}>{rupees(c.pnl)}</Signed>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[0.68rem] text-muted-foreground">
            Backtest, F&amp;O 2020–26, ₹2L in 5 slots: ₹7.03L with the 20% stop
            (20% a year), ₹8.26L with no stop; today's F&amp;O list and a bull
            market flatter it. Average hold about 6 weeks; 80% of trades won,
            but the losers averaged −11%.
          </p>
        </div>
      </div>
    </Panel>
  );
}
