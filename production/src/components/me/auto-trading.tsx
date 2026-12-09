import { useCallback, useEffect, useState } from "react";

import { Signed } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { Segmented } from "@/components/mc";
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
      <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {ALL.map((s) => {
          const ok = can.has(s.key);
          const on = inUse === s.key;
          return (
            <button
              key={s.key}
              disabled={!ok || busy}
              onClick={() => choose(s.key, on ? "off" : "shadow")}
              title={ok ? "" : tt("Not automatable yet")}
              className={cn(
                "mc-card-sm flex flex-col items-start gap-0.5 px-3 py-2 text-left transition-colors",
                on
                  ? "bg-mustard text-[var(--on-mustard)]"
                  : ok
                    ? "bg-card hover:bg-accent"
                    : "cursor-not-allowed bg-card opacity-50",
              )}
            >
              <span className="font-heading text-sm font-bold">{s.label}</span>
              <span className="text-[0.65rem] opacity-80">
                {on
                  ? tt("In use · shadow")
                  : ok
                    ? tt("Tap to use")
                    : tt("Not automatable yet")}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mb-4">
        <Segmented
          label={tt("Mode")}
          value={v.state.mode === "shadow" ? "shadow" : "off"}
          onChange={(m) =>
            m !== "live" && choose(v.state.strategy ?? (inUse || null), m)
          }
          options={[
            ["off", tt("Off")],
            ["shadow", tt("Shadow")],
            [
              "live",
              tt("Live (after review)"),
              <span className="block max-w-56 text-xs whitespace-normal">
                {tt(
                  "Live orders are built after you've checked some shadow days.",
                )}
              </span>,
            ],
          ]}
        />
      </div>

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
