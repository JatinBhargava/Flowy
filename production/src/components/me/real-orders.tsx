import { useCallback, useEffect, useState } from "react";

import { Panel, Stillness } from "@/components/dash/panel";
import { Segmented } from "@/components/mc";
import { rupees } from "@/components/picks/trade-log";
import { Input } from "@/components/ui/input";
import { price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import {
  orderStatus,
  placeOrder,
  previewOrder,
  type Placed,
  type Preview,
  type Status,
} from "@/lib/orders";
import { cn } from "@/lib/utils";

const describe = (o: {
  side: string;
  qty: number;
  sym: string;
  product: string;
  order_type: string;
  price: number | null;
}) =>
  `${o.side} ${o.qty} ${o.sym} · ${o.product === "CNC" ? tt("delivery") : tt("intraday")} · ${
    o.order_type === "LIMIT" ? `${tt("limit")} ${price(o.price)}` : tt("market")
  }`;

/**
 * Real orders to the owner's own Groww account, from the app on this computer only (server: aitrader/live_orders.py).
 * Preview first; the order goes only when "Place" is pressed within 60 seconds of the preview.
 */
export function RealOrders() {
  const [st, setSt] = useState<Status>();
  const [err, setErr] = useState<string>();
  const [f, setF] = useState({
    sym: "",
    side: "BUY",
    qty: "",
    product: "CNC",
    order_type: "MARKET",
    price: "",
  });
  const [pv, setPv] = useState<Preview>();
  const [left, setLeft] = useState(0);
  const [res, setRes] = useState<Placed>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    orderStatus()
      .then(setSt)
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (!pv?.ok) return;
    setLeft(pv.expires_in ?? 60);
    const t = window.setInterval(
      () => setLeft((s) => (s > 0 ? s - 1 : 0)),
      1000,
    );
    return () => window.clearInterval(t);
  }, [pv]);

  async function preview() {
    setBusy(true);
    setRes(undefined);
    setPv(undefined);
    try {
      setPv(
        await previewOrder({
          sym: f.sym.trim().toUpperCase(),
          side: f.side as "BUY" | "SELL",
          qty: Number(f.qty),
          product: f.product as "CNC" | "MIS",
          order_type: f.order_type as "MARKET" | "LIMIT",
          price: f.order_type === "LIMIT" ? Number(f.price) : null,
        }),
      );
    } catch (e) {
      setPv({ ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function place() {
    if (!pv?.code) return;
    setBusy(true);
    try {
      setRes(await placeOrder(pv.code));
      setPv(undefined);
      load();
    } catch (e) {
      setRes({ ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  if (err)
    return (
      <Stillness>
        {tt("The order service isn't answering: {0}", { 0: err })}
      </Stillness>
    );
  if (!st) return <Stillness>{tt("Loading…")}</Stillness>;
  const on = st.settings.enabled;
  const list = (st.groww_orders?.order_list ?? []) as Record<string, unknown>[];

  return (
    <Panel
      eyebrow={tt("Real money · your own Groww account · owner only")}
      title={tt("Real orders")}
      dot={on ? "tan" : "olive"}
      nav={false}
      aside={
        <p className="max-w-md text-right text-[0.68rem] text-muted-foreground">
          {on
            ? tt(
                "Switched on. Up to {0} an order, {1} orders a day ({2} placed today). NSE stocks only, market hours only.",
                {
                  0:
                    st.settings.max_value == null
                      ? tt("no limit")
                      : rupees(st.settings.max_value),
                  1: st.settings.max_per_day ?? tt("no limit"),
                  2: st.placed_today,
                },
              )
            : tt(
                "Switched off. To use it, set FLOWY_REAL_ORDERS=on in the order server's settings (server/.env) and restart it. Groww needs that server's static IP registered for API orders.",
              )}
        </p>
      }
    >
      <div
        className={cn(
          "flex flex-wrap items-end gap-3",
          !on && "pointer-events-none opacity-50",
        )}
      >
        <label className="flex flex-col gap-1 text-xs">
          <span className="eyebrow">{tt("Stock")}</span>
          <Input
            value={f.sym}
            onChange={(e) => setF({ ...f, sym: e.target.value })}
            placeholder="RELIANCE"
            className="w-36 uppercase"
          />
        </label>
        <Segmented
          label={tt("Side")}
          value={f.side}
          onChange={(v) => setF({ ...f, side: v })}
          options={[
            ["BUY", tt("Buy")],
            ["SELL", tt("Sell")],
          ]}
        />
        <label className="flex flex-col gap-1 text-xs">
          <span className="eyebrow">{tt("Quantity")}</span>
          <Input
            inputMode="numeric"
            value={f.qty}
            onChange={(e) =>
              setF({ ...f, qty: e.target.value.replace(/\D/g, "") })
            }
            className="w-24"
          />
        </label>
        <Segmented
          label={tt("Product")}
          value={f.product}
          onChange={(v) => setF({ ...f, product: v })}
          options={[
            ["CNC", tt("Delivery")],
            ["MIS", tt("Intraday")],
          ]}
        />
        <Segmented
          label={tt("Type")}
          value={f.order_type}
          onChange={(v) => setF({ ...f, order_type: v })}
          options={[
            ["MARKET", tt("Market")],
            ["LIMIT", tt("Limit")],
          ]}
        />
        {f.order_type === "LIMIT" && (
          <label className="flex flex-col gap-1 text-xs">
            <span className="eyebrow">{tt("Limit price")}</span>
            <Input
              inputMode="decimal"
              value={f.price}
              onChange={(e) => setF({ ...f, price: e.target.value })}
              className="w-28"
            />
          </label>
        )}
        <button
          onClick={preview}
          disabled={busy || !on}
          className="rounded-full bg-foreground px-5 py-2 text-sm font-semibold text-background disabled:opacity-50"
        >
          {tt("Preview")}
        </button>
      </div>

      {pv && !pv.ok && <p className="mt-3 text-xs text-loss">{pv.error}</p>}
      {pv?.ok && pv.order && (
        <div className="mt-4 rounded-xl border-2 border-[#c2410c]/50 bg-[#fdecec]/60 p-4 dark:bg-[#c2410c]/10">
          <p className="eyebrow mb-1">
            {tt("Check before you place it: this is a real order")}
          </p>
          <p className="font-heading text-lg font-bold">{describe(pv.order)}</p>
          <p className="text-sm text-muted-foreground">
            {tt("Last price {0} · about {1}", {
              0: price(pv.order.ltp),
              1: rupees(pv.order.value),
            })}
          </p>
          <div className="mt-3 flex items-center gap-3">
            <button
              onClick={place}
              disabled={busy || left === 0}
              className={cn(
                "rounded-full px-5 py-2 text-sm font-bold text-white disabled:opacity-50",
                pv.order.side === "BUY" ? "bg-[#15803d]" : "bg-[#c2410c]",
              )}
            >
              {left === 0
                ? tt("Preview expired")
                : tt("Place real order on Groww ({0}s)", { 0: left })}
            </button>
            <button
              onClick={() => setPv(undefined)}
              className="text-sm text-muted-foreground underline underline-offset-2"
            >
              {tt("Cancel")}
            </button>
          </div>
        </div>
      )}
      {res && (
        <p className={cn("mt-3 text-sm", res.ok ? "text-gain" : "text-loss")}>
          {res.ok
            ? tt("Sent to Groww: {0} · reference {1} · Groww order {2} ({3})", {
                0: res.order ? describe(res.order) : "",
                1: res.ref ?? "",
                2: String(res.groww?.groww_order_id ?? "—"),
                3: String(res.groww?.order_status ?? "—"),
              })
            : res.error}
        </p>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-2 [&>*]:min-w-0">
        <div className="text-xs">
          <p className="eyebrow mb-1.5">{tt("Today on Groww")}</p>
          {st.groww_error ? (
            <p className="text-loss">{st.groww_error}</p>
          ) : !list.length ? (
            <p className="text-muted-foreground">
              {on ? tt("No orders on Groww today.") : "—"}
            </p>
          ) : (
            <ul className="space-y-1 tabular-nums">
              {list.map((o, i) => (
                <li
                  key={String(o.groww_order_id ?? i)}
                  className="flex justify-between gap-2"
                >
                  <span>
                    <b>{String(o.trading_symbol ?? "")}</b>{" "}
                    {String(o.transaction_type ?? "")}{" "}
                    {String(o.quantity ?? "")}
                    {o.price ? ` @ ${price(Number(o.price))}` : ""}
                  </span>
                  <span className="text-muted-foreground">
                    {String(o.order_status ?? "")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="text-xs">
          <p className="eyebrow mb-1.5">
            {tt("Today's log on the order server")}
          </p>
          {!st.log.length ? (
            <p className="text-muted-foreground">{tt("Nothing yet.")}</p>
          ) : (
            <ul className="space-y-1 tabular-nums">
              {st.log.map((r, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span>
                    <span className="text-muted-foreground">
                      {r.at.slice(11, 16)}
                    </span>{" "}
                    {r.order ? describe(r.order) : ""}
                  </span>
                  <span
                    className={cn(
                      r.kind === "placed"
                        ? "text-gain"
                        : r.kind === "failed"
                          ? "text-loss"
                          : "text-muted-foreground",
                    )}
                  >
                    {r.kind === "placed"
                      ? tt("sent")
                      : r.kind === "failed"
                        ? tt("failed")
                        : tt("previewed")}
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
