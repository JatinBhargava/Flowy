import { useCallback, useEffect, useMemo, useState } from "react";

import { Signed } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { AutoTrading } from "@/components/me/auto-trading";
import { RealOrders } from "@/components/me/real-orders";
import { Segmented, StockLink, Tile } from "@/components/mc";
import { rupees } from "@/components/picks/trade-log";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useBoard } from "@/lib/board";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import {
  account,
  deleteHolding,
  listHoldings,
  listOrders,
  PERSONAL,
  placeOrder,
  resetAccount,
  saveHolding,
  START_CASH,
  type Holding,
  type PaperOrder,
} from "@/lib/me";
import { fetchCached, FRESH_MS } from "@/lib/store";
import { ORDERS_AVAILABLE, orderStatus, REAL_ORDERS_PAGE } from "@/lib/orders";
import { cn } from "@/lib/utils";

interface Quote {
  px: number;
  at: string; // "live 14:35" or "close 08 Dec"
}

/** The last price Flowy has for each stock: the live board for F&O stocks, else the daily board's close. */
function useQuotes() {
  const { board } = useBoard();
  const [live, setLive] = useState<
    { sym: string; price: number; time: string }[]
  >([]);
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    fetchCached<{ rows?: { sym: string; price: number; time: string }[] }>(
      "/api/srsi/live",
      FRESH_MS,
      60_000,
    )
      .then((d) => setLive(d.rows ?? []))
      .catch(() => {});
    fetchCached<Record<string, string>>("/api/symbols", 24 * 3600_000, 30_000)
      .then(setNames)
      .catch(() => {});
  }, []);
  return useMemo(() => {
    const q = new Map<string, Quote>();
    for (const r of board?.rows ?? [])
      if (r.close)
        q.set(r.sym, {
          px: r.close,
          at: `${tt("close")} ${r.day?.slice(5) ?? ""}`,
        });
    for (const r of live)
      if (r.price) q.set(r.sym, { px: r.price, at: `${tt("live")} ${r.time}` });
    return { q, names };
  }, [board, live, names]);
}

function Th({
  children,
  right,
}: {
  children: React.ReactNode;
  right?: boolean;
}) {
  return (
    <TableHead
      className={cn("eyebrow h-7 whitespace-nowrap", right && "text-right")}
    >
      {children}
    </TableHead>
  );
}

export function Me() {
  const [tab, setTab] = useState<"paper" | "holdings" | "real">("paper");
  // the Real orders tab only for the owner: the order service answers 403 for everyone else
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    if (!REAL_ORDERS_PAGE || !PERSONAL || !ORDERS_AVAILABLE) return;
    orderStatus()
      .then((s) => setOwner(!!s.ok))
      .catch(() => setOwner(false));
  }, []);
  const { q, names } = useQuotes();
  if (!PERSONAL && !REAL_ORDERS_PAGE)
    return (
      <Hero bold={tt("Your orders,")} light={tt("paused.")}>
        {tt(
          "The real orders page is switched off for now. Your paper account and holdings live on the website: sign in there with Google.",
        )}
      </Hero>
    );
  if (!PERSONAL)
    return (
      <>
        <Hero bold={tt("Your orders,")} light={tt("for real.")}>
          {tt(
            "On this computer, My portfolio sends real orders to your own Groww account, one at a time, after a preview. Your paper account and holdings live on the website: sign in there with Google.",
          )}
        </Hero>
        <RealOrders />
      </>
    );
  return (
    <>
      <Hero bold={tt("Your portfolio,")} light={tt("on paper.")}>
        {tt(
          "Your own paper account (₹2,00,000 to start, bought and sold at the last price Flowy has) and the holdings you track. Only you can see them. Nothing here places a real order.",
        )}
      </Hero>
      <div className="mb-4">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            ["paper", tt("Paper account")],
            ["holdings", tt("My holdings")],
            ...(owner ? ([["real", tt("Real orders")]] as const) : []),
          ]}
        />
      </div>
      <datalist id="me-syms">
        {[...q.keys()].sort().map((s) => (
          <option key={s} value={s}>
            {names[s] ?? ""}
          </option>
        ))}
      </datalist>
      {tab === "paper" ? (
        <PaperAccount q={q} names={names} />
      ) : tab === "real" && owner ? (
        <div className="flex flex-col gap-4">
          <AutoTrading />
          <details className="mc-card px-4 py-3">
            <summary className="cursor-pointer text-sm font-semibold">
              {tt("Place an order by hand")}
            </summary>
            <div className="mt-3">
              <RealOrders />
            </div>
          </details>
        </div>
      ) : (
        <MyHoldings q={q} />
      )}
    </>
  );
}

function PaperAccount({
  q,
  names,
}: {
  q: Map<string, Quote>;
  names: Record<string, string>;
}) {
  const [orders, setOrders] = useState<PaperOrder[]>();
  const [err, setErr] = useState<string>();
  const [sym, setSym] = useState("");
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [qty, setQty] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    listOrders()
      .then(setOrders)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);
  useEffect(load, [load]);

  const acc = useMemo(() => account(orders ?? []), [orders]);
  const S = sym.trim().toUpperCase();
  const quote = q.get(S);
  const n = Math.floor(Number(qty));
  const held = acc.positions.find((p) => p.sym === S)?.qty ?? 0;
  const invested = acc.positions.reduce(
    (a, p) => a + p.qty * (q.get(p.sym)?.px ?? p.avg),
    0,
  );
  const total = acc.cash + invested;

  async function submit() {
    if (!quote || !(n > 0)) return;
    setBusy(true);
    setErr(undefined);
    try {
      await placeOrder({ sym: S, side, qty: n, price: quote.px });
      setQty("");
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile
          value={rupees(total)}
          label={tt("Account value")}
          note={tt("cash + positions at the last price")}
        />
        <Tile
          value={
            <Signed value={total - START_CASH}>
              {pct((100 * (total - START_CASH)) / START_CASH, 1)}
            </Signed>
          }
          label={tt("Since start")}
          note={rupees(total - START_CASH)}
        />
        <Tile
          value={rupees(acc.cash)}
          label={tt("Cash")}
          note={tt("of ₹2,00,000")}
        />
        <Tile
          value={<Signed value={acc.realised}>{rupees(acc.realised)}</Signed>}
          label={tt("Booked")}
          note={tt("from sells")}
        />
      </div>

      <Panel
        eyebrow={tt("Paper only · at the last price Flowy has")}
        title={tt("Place a paper order")}
        nav={false}
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs">
            <span className="eyebrow">{tt("Stock")}</span>
            <Input
              list="me-syms"
              value={sym}
              onChange={(e) => setSym(e.target.value)}
              placeholder="RELIANCE"
              className="w-44 uppercase"
            />
          </label>
          <Segmented
            label={tt("Side")}
            value={side}
            onChange={setSide}
            options={[
              ["BUY", tt("Buy")],
              ["SELL", tt("Sell")],
            ]}
          />
          <label className="flex flex-col gap-1 text-xs">
            <span className="eyebrow">{tt("Quantity")}</span>
            <Input
              inputMode="numeric"
              value={qty}
              onChange={(e) => setQty(e.target.value.replace(/\D/g, ""))}
              className="w-28"
            />
          </label>
          <button
            onClick={submit}
            disabled={busy || !quote || !(n > 0)}
            className={cn(
              "rounded-full px-5 py-2 text-sm font-semibold disabled:opacity-50",
              side === "BUY"
                ? "bg-[#15803d] text-white"
                : "bg-[#c2410c] text-white",
            )}
          >
            {busy
              ? tt("Placing…")
              : side === "BUY"
                ? tt("Buy on paper")
                : tt("Sell on paper")}
          </button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {!S
            ? tt(
                "Pick a stock: F&O stocks use the live price, the rest the last daily close.",
              )
            : !quote
              ? tt("No price for {0} on Flowy's boards.", { 0: S })
              : tt("{0} {1} · last price {2} ({3}){4}", {
                  0: S,
                  1: names[S] ?? "",
                  2: price(quote.px),
                  3: quote.at,
                  4:
                    n > 0
                      ? ` · ${side === "BUY" ? tt("cost") : tt("proceeds")} ${rupees(n * quote.px)}${side === "SELL" ? ` · ${tt("you hold {0}", { 0: held })}` : ""}`
                      : "",
                })}
        </p>
        {err && <p className="mt-2 text-xs text-loss">{err}</p>}
      </Panel>

      <Panel
        eyebrow={tt("Open positions")}
        title={tt("What you hold on paper")}
        nav={false}
      >
        {!orders ? (
          <Stillness>{tt("Loading your account…")}</Stillness>
        ) : !acc.positions.length ? (
          <p className="text-xs text-muted-foreground">
            {tt("No open position yet: place a paper buy above.")}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Th>{tt("Stock")}</Th>
                <Th right>{tt("Qty")}</Th>
                <Th right>{tt("Avg")}</Th>
                <Th right>{tt("Now")}</Th>
                <Th right>{tt("Value")}</Th>
                <Th right>{tt("P&L")}</Th>
                <Th>{""}</Th>
              </TableRow>
            </TableHeader>
            <TableBody>
              {acc.positions.map((p) => {
                const now = q.get(p.sym)?.px;
                const pl = now == null ? null : (now - p.avg) * p.qty;
                return (
                  <TableRow key={p.sym} className="text-xs">
                    <TableCell>
                      <StockLink sym={p.sym} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.qty}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {price(p.avg)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {price(now)}
                      <span className="block text-[0.65rem] text-muted-foreground">
                        {q.get(p.sym)?.at}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {rupees(p.qty * (now ?? p.avg))}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {pl == null ? (
                        "—"
                      ) : (
                        <Signed
                          value={pl}
                        >{`${rupees(pl)} · ${pct((100 * (now! - p.avg)) / p.avg, 1)}`}</Signed>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <button
                        onClick={() => {
                          setSym(p.sym);
                          setSide("SELL");
                          setQty(String(p.qty));
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className="rounded-full border border-border px-2.5 py-0.5 text-[0.7rem] hover:bg-accent"
                      >
                        {tt("Sell")}
                      </button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>

      <Panel
        eyebrow={tt("Every paper order, newest first")}
        title={tt("Order history")}
        nav={false}
      >
        {!orders?.length ? (
          <p className="text-xs text-muted-foreground">
            {tt("No orders yet.")}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Th>{tt("When")}</Th>
                <Th>{tt("Stock")}</Th>
                <Th>{tt("Side")}</Th>
                <Th right>{tt("Qty")}</Th>
                <Th right>{tt("Price")}</Th>
                <Th right>{tt("Value")}</Th>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...orders].reverse().map((o) => (
                <TableRow key={o.id} className="text-xs">
                  <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                    {new Date(o.placed_at).toLocaleString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </TableCell>
                  <TableCell>
                    <StockLink sym={o.sym} />
                  </TableCell>
                  <TableCell
                    className={cn(
                      "font-semibold",
                      o.side === "BUY" ? "text-gain" : "text-loss",
                    )}
                  >
                    {o.side === "BUY" ? tt("Buy") : tt("Sell")}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {o.qty}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {price(o.price)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {rupees(o.qty * o.price)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {!!orders?.length && (
          <button
            onClick={async () => {
              if (
                !confirm(
                  tt(
                    "Start the paper account again with ₹2,00,000? Every paper order is deleted.",
                  ),
                )
              )
                return;
              await resetAccount().catch((e) => setErr(String(e.message ?? e)));
              load();
            }}
            className="mt-3 text-xs text-muted-foreground underline underline-offset-2 hover:text-loss"
          >
            {tt("Reset the paper account")}
          </button>
        )}
      </Panel>
    </div>
  );
}

function MyHoldings({ q }: { q: Map<string, Quote> }) {
  const [rows, setRows] = useState<Holding[]>();
  const [err, setErr] = useState<string>();
  const [f, setF] = useState({ sym: "", qty: "", avg: "", date: "" });
  const load = useCallback(() => {
    listHoldings()
      .then(setRows)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);
  useEffect(load, [load]);
  const total = (rows ?? []).reduce(
    (a, h) => {
      const now = q.get(h.sym)?.px ?? h.avg;
      return { cost: a.cost + h.qty * h.avg, value: a.value + h.qty * now };
    },
    { cost: 0, value: 0 },
  );

  async function add() {
    const sym = f.sym.trim().toUpperCase();
    if (!sym || !(Number(f.qty) > 0) || !(Number(f.avg) > 0)) return;
    setErr(undefined);
    try {
      await saveHolding({
        sym,
        qty: Number(f.qty),
        avg: Number(f.avg),
        buy_date: f.date || null,
      });
      setF({ sym: "", qty: "", avg: "", date: "" });
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile
          value={rupees(total.value)}
          label={tt("Value now")}
          note={tt("at the last price Flowy has")}
        />
        <Tile
          value={rupees(total.cost)}
          label={tt("Cost")}
          note={tt("quantity × average price")}
        />
        <Tile
          value={
            <Signed value={total.value - total.cost}>
              {rupees(total.value - total.cost)}
            </Signed>
          }
          label={tt("P&L")}
          note={
            total.cost
              ? pct((100 * (total.value - total.cost)) / total.cost, 1)
              : "—"
          }
        />
      </div>
      <Panel
        eyebrow={tt("Only you can see these · saved to your account")}
        title={tt("Holdings you track")}
        nav={false}
        aside={
          <p className="max-w-sm text-right text-[0.68rem] text-muted-foreground">
            {tt(
              "Type in what you hold. Adding a stock you already have replaces its row.",
            )}
          </p>
        }
      >
        <div className="mb-3 flex flex-wrap items-end gap-3">
          {(
            [
              ["sym", tt("Stock"), "w-36 uppercase", "RELIANCE"],
              ["qty", tt("Quantity"), "w-24", ""],
              ["avg", tt("Average price"), "w-28", ""],
            ] as const
          ).map(([k, label, cls, ph]) => (
            <label key={k} className="flex flex-col gap-1 text-xs">
              <span className="eyebrow">{label}</span>
              <Input
                list={k === "sym" ? "me-syms" : undefined}
                inputMode={k === "sym" ? undefined : "decimal"}
                value={f[k]}
                placeholder={ph}
                onChange={(e) => setF({ ...f, [k]: e.target.value })}
                className={cls}
              />
            </label>
          ))}
          <label className="flex flex-col gap-1 text-xs">
            <span className="eyebrow">{tt("Bought on")}</span>
            <Input
              type="date"
              value={f.date}
              onChange={(e) => setF({ ...f, date: e.target.value })}
              className="w-40"
            />
          </label>
          <button
            onClick={add}
            className="rounded-full bg-foreground px-5 py-2 text-sm font-semibold text-background"
          >
            {tt("Save")}
          </button>
        </div>
        {err && <p className="mb-2 text-xs text-loss">{err}</p>}
        {!rows ? (
          <Stillness>{tt("Loading your holdings…")}</Stillness>
        ) : !rows.length ? (
          <p className="text-xs text-muted-foreground">
            {tt("Nothing saved yet.")}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <Th>{tt("Stock")}</Th>
                <Th right>{tt("Qty")}</Th>
                <Th right>{tt("Avg")}</Th>
                <Th right>{tt("Now")}</Th>
                <Th right>{tt("Value")}</Th>
                <Th right>{tt("P&L")}</Th>
                <Th>{tt("Bought on")}</Th>
                <Th>{""}</Th>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((h) => {
                const now = q.get(h.sym)?.px;
                const pl = now == null ? null : (now - h.avg) * h.qty;
                return (
                  <TableRow key={h.id} className="text-xs">
                    <TableCell>
                      <StockLink sym={h.sym} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {h.qty}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {price(h.avg)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {price(now)}
                      <span className="block text-[0.65rem] text-muted-foreground">
                        {q.get(h.sym)?.at}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {now == null ? "—" : rupees(h.qty * now)}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">
                      {pl == null ? (
                        "—"
                      ) : (
                        <Signed
                          value={pl}
                        >{`${rupees(pl)} · ${pct((100 * (now! - h.avg)) / h.avg, 1)}`}</Signed>
                      )}
                    </TableCell>
                    <TableCell className="tabular-nums text-muted-foreground">
                      {h.buy_date ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <button
                        onClick={async () => {
                          await deleteHolding(h.id).catch((e) =>
                            setErr(String(e.message ?? e)),
                          );
                          load();
                        }}
                        className="text-[0.7rem] text-muted-foreground underline underline-offset-2 hover:text-loss"
                      >
                        {tt("Remove")}
                      </button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}
