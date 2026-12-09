import { useCallback, useEffect, useState } from "react";

import { Signed } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { rupees } from "@/components/picks/trade-log";
import { price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { autoStatus, setAuto, type AutoView } from "@/lib/orders";
import { cn } from "@/lib/utils";

/** Every Watchlist strategy, with the ones the order server can run automatically. */
const ALL: { key: string; label: string }[] = [
  { key: "monthly", label: "Monthly 5" },
  { key: "orb5", label: "ORB · RVOL 5" },
  { key: "orb2", label: "ORB · RVOL 2" },
  { key: "gfs15", label: "MTF Pullback" },
  { key: "srsi", label: "RSI Reversal" },
];

/**
 * Automatic trading of one strategy on the owner's Groww account (server: aitrader/autotrade.py). Shadow mode for now:
 * the order server decides and sizes every trade from the real balance and logs it, but sends no order.
 */
export function AutoTrading() {
  const [v, setV] = useState<AutoView>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    autoStatus()
      .then((x) => (x.ok ? setV(x) : setErr(x.error ?? "")))
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  async function choose(strategy: string | null, mode: string) {
    setBusy(true);
    try {
      const x = await setAuto(strategy, mode);
      if (x.ok) setV(x);
      else setErr(x.error ?? "");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (err)
    return (
      <Stillness>
        {tt("Automatic trading isn't answering: {0}", { 0: err })}
      </Stillness>
    );
  if (!v) return <Stillness>{tt("Loading…")}</Stillness>;
  const can = new Set(v.strategies.map((s) => s.key));
  const inUse = v.state.mode !== "off" ? v.state.strategy : null;
  const day = v.today;

  return (
    <Panel
      eyebrow={tt(
        "Your Groww account · shadow mode: decides and logs, sends nothing",
      )}
      title={tt("Automatic trading")}
      dot={inUse ? "mustard" : "olive"}
      nav={false}
      aside={
        <p className="max-w-md text-right text-[0.68rem] text-muted-foreground">
          {tt(
            "Each trading morning at 09:31 the order server runs the strategy in use, sizes its picks from your Groww cash the way the Watchlist book does (1% risk, up to 5× intraday over 5 slots), within your limits, and follows them with the book's exact rules until 15:14. Live orders come after you've reviewed some shadow days.",
          )}
        </p>
      }
    >
      <div className="mb-2 flex flex-wrap items-end gap-x-5 gap-y-3">
        <label className="flex flex-col gap-1.5">
          <span className="eyebrow">{tt("Strategy in use")}</span>
          <select
            value={inUse ?? ""}
            disabled={busy}
            onChange={(e) =>
              choose(e.target.value || null, e.target.value ? "shadow" : "off")
            }
            className="h-9 min-w-60 rounded-lg border border-border bg-card px-3 text-sm font-medium"
          >
            <option value="">{tt("None (off)")}</option>
            {ALL.map((s) => (
              <option key={s.key} value={s.key} disabled={!can.has(s.key)}>
                {s.label}
                {can.has(s.key) ? "" : ` · ${tt("not automatable yet")}`}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-1.5">
          <span className="eyebrow">{tt("Mode")}</span>
          <span className="flex items-center gap-2">
            <span
              className={cn(
                "rounded-full px-3 py-1.5 text-xs font-semibold",
                inUse
                  ? "bg-mustard text-[var(--on-mustard)]"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {inUse
                ? tt("Shadow: decides and logs, sends nothing")
                : tt("Off")}
            </span>
            <span
              className="cursor-not-allowed rounded-full border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground"
              title={tt(
                "Live orders are built after you've checked some shadow days.",
              )}
            >
              {tt("Live · not yet")}
            </span>
          </span>
        </div>
      </div>
      <p className="mb-4 text-[0.7rem] text-muted-foreground">
        {tt(
          "Live isn't switched on and can't be from here yet: it is built after you've reviewed a few shadow days. Until then nothing is ever sent to Groww automatically.",
        )}
      </p>

      {!day ? (
        <p className="text-xs text-muted-foreground">
          {inUse
            ? tt("Today's plan appears at 09:31 on a trading day.")
            : tt("Pick a strategy and Shadow to start.")}
        </p>
      ) : (
        <div className="text-xs">
          <p className="eyebrow mb-1.5">
            {tt(
              "{0} · {1} · planned {2} · your cash {3} · limits {4} an order, {5} entries a day",
              {
                0: day.day,
                1: day.label,
                2: day.planned_at,
                3: rupees(day.purse),
                4: rupees(day.caps.max_value),
                5: day.caps.max_per_day,
              },
            )}
          </p>
          {day.note && <p className="mb-2 text-muted-foreground">{day.note}</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="text-muted-foreground">
                <tr className="[&>th]:py-1 [&>th]:pr-3 [&>th]:font-medium">
                  <th>{tt("Stock")}</th>
                  <th className="text-right">{tt("Qty")}</th>
                  <th className="text-right">{tt("Value")}</th>
                  <th>{tt("Entry · stop")}</th>
                  <th>{tt("In")}</th>
                  <th>{tt("Out")}</th>
                  <th>{tt("State")}</th>
                  <th className="text-right">{tt("P&L")}</th>
                </tr>
              </thead>
              <tbody>
                {day.picks.map((p) => (
                  <tr
                    key={p.sym}
                    className="border-t border-border [&>td]:py-1.5 [&>td]:pr-3"
                  >
                    <td>
                      <b>{p.sym}</b>{" "}
                      <span
                        className={
                          p.side === "SHORT" ? "text-loss" : "text-gain"
                        }
                      >
                        {p.side === "SHORT" ? tt("Sell") : tt("Buy")}
                      </span>
                    </td>
                    <td className="text-right">{p.qty || "—"}</td>
                    <td className="text-right">
                      {p.value ? rupees(p.value) : "—"}
                    </td>
                    <td>
                      {price(p.entry)} ·{" "}
                      <span className="text-loss">{price(p.stop)}</span>
                    </td>
                    <td>{p.in_at ? `${p.in_at} @ ${price(p.fill)}` : "—"}</td>
                    <td>{p.out_at ? `${p.out_at} @ ${price(p.exit)}` : "—"}</td>
                    <td className="text-muted-foreground">
                      {p.skip
                        ? tt("skipped: {0}", { 0: p.skip })
                        : (p.why ?? p.status ?? p.state)}
                      {p.cut && !p.skip ? (
                        <span className="block text-[0.65rem]">
                          {tt("size cut by {0}", { 0: p.cut })}
                        </span>
                      ) : null}
                    </td>
                    <td className="text-right font-semibold">
                      {p.net != null ? (
                        <Signed value={p.net}>{rupees(p.net)}</Signed>
                      ) : p.open_pnl != null ? (
                        <Signed
                          value={p.open_pnl}
                        >{`${rupees(p.open_pnl)} ${tt("open")}`}</Signed>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {day.events.length > 0 && (
            <div className="mt-3">
              <p className="eyebrow mb-1">
                {tt("Would have sent (shadow, nothing was sent)")}
              </p>
              <ul className="space-y-0.5 text-muted-foreground">
                {day.events
                  .filter((e) => e.would_send)
                  .map((e, i) => (
                    <li key={i}>
                      <span className="tabular-nums">{e.at}</span>{" "}
                      {e.would_send}
                    </li>
                  ))}
              </ul>
            </div>
          )}
          {day.net != null && (
            <p className="mt-2 font-semibold">
              {tt("Closed trades today, after charges:")}{" "}
              <Signed value={day.net}>{rupees(day.net)}</Signed>
            </p>
          )}
        </div>
      )}
      {v.error && (
        <p className="mt-2 text-xs text-loss">
          {tt("Last run failed: {0}", { 0: v.error })}
        </p>
      )}
    </Panel>
  );
}
