import { motion } from "motion/react";
import { useEffect, useState } from "react";

import { Signed, Stagger, rise } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { StockLink, Tile } from "@/components/mc";
import { HorizonCard, IndicesStrip } from "@/components/picks/picks";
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
  type PickDay,
  type PicksResponse,
  type Portfolio,
  type Intraday5,
  type Gfs5,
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
  const rec = data?.record;

  return (
    <>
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

          <div className="grid items-start gap-4 lg:grid-cols-3">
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

          <motion.div variants={rise}>
            <Portfolios data={data} />
          </motion.div>

          <IndicesStrip list={shown?.indices ?? []} full />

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
    </>
  );
}

const rupees = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;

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
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] [&>*]:min-w-0">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {[
                tt("Stock"),
                tt("Qty"),
                tt("Bought"),
                tt("Since"),
                tt("Now"),
                tt("Value"),
                tt("Weight"),
                tt("Return"),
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
function IntradayPanel({ p, empty }: { p: Intraday5; empty?: string }) {
  const day = p.recent[0];
  return (
    <Panel
      eyebrow={tt("Paper only · intraday, closed by 15:15 · {0} with {1}", {
        0: p.started
          ? `started ${p.started}`
          : "starts on the next trading day",
        1: rupees(p.capital),
      })}
      title={tt("Intraday portfolio of 5 · {0}", { 0: p.label ?? "ORB" })}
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
      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="text-xs">
          <p className="eyebrow mb-1.5">
            {tt("Today")}{" "}
            {p.today
              ? tt("· {0} as of {1} · live, booked after the close", {
                  0: p.today.day,
                  1: p.today.as_of,
                })
              : ""}
          </p>
          {!p.today?.plans.length ? (
            <p className="text-muted-foreground">
              {empty ??
                tt(
                  "No plan yet: the 5 are chosen after the opening range (from 09:35 on trading days).",
                )}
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
                    {price(x.entry)} {tt("· SL")} {price(x.stop)} · T{" "}
                    {price(x.target)}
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
            {day
              ? tt("Last booked day · {0}", { 0: day.day })
              : tt("Booked days")}
          </p>
          {!day ? (
            <p className="text-muted-foreground">
              {tt(
                "Nothing booked yet: the first day is settled after its close.",
              )}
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
                    {tt("No trade triggered (")}
                    {day.candidates} {tt("candidates).")}
                  </li>
                )}
              </ul>
              <p className="mt-1.5 border-t border-border pt-1.5">
                {tt("Day")} <Signed value={day.net}>{rupees(day.net)}</Signed>{" "}
                {tt("· purse")} {rupees(day.equity)}
              </p>
              {p.recent.length > 1 && (
                <p className="mt-1 text-muted-foreground">
                  {tt("Before:")}{" "}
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
        {tt("Backtest of these rules (")}
        {p.label}
        {tt("), Groww 5-minute candles, charges and slippage:")} {p.backtest}.
      </p>
    </Panel>
  );
}

type Book = "monthly" | "orb5" | "orb2" | "gfs15" | "srsi";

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
        className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5"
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
        <IntradayPanel p={data.intraday_rvol2} />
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
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] [&>*]:min-w-0">
        {p.positions.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {tt(
              "No open position. A buy comes when a stock's monthly and weekly RSI are above 60, its daily RSI is 35–45 and the 15-minute RSI crosses above its average (the MTF Pullback board's \"Buy now\").",
            )}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {[
                  tt("Stock"),
                  tt("Qty"),
                  tt("Bought"),
                  tt("On"),
                  tt("Now"),
                  tt("Return"),
                  tt("Stop 20%"),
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
          <p className="eyebrow">{tt("Closed")}</p>
          {p.closed.length === 0 ? (
            <p className="text-muted-foreground">
              {tt(
                "None yet. A position is sold after a daily close with RSI above 60 (the next morning), or at its 20% stop.",
              )}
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
            {tt(
              "Backtest, F&O 2020–26, ₹2L in 5 slots: ₹7.03L with the 20% stop (20% a year), ₹8.26L with no stop; today's F&O list and a bull market flatter it. Average hold about 6 weeks; 80% of trades won, but the losers averaged −11%.",
            )}
          </p>
        </div>
      </div>
    </Panel>
  );
}
