import { useCallback, useEffect, useState } from "react";

import { Signed } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { rupees } from "@/components/picks/trade-log";
import { price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { autoStatus, setAuto, type AutoView } from "@/lib/orders";
import { cn } from "@/lib/utils";

/** Every Watchlist strategy; the order server says which ones it can run automatically. */
const ALL: { key: string; label: string }[] = [
  { key: "monthly", label: "Monthly 5" },
  { key: "orb5", label: "ORB · RVOL 5" },
  { key: "orb2", label: "ORB · RVOL 2" },
  { key: "gfs15", label: "MTF Pullback" },
  { key: "srsi", label: "RSI Reversal" },
];
const MODE_LABEL: Record<string, string> = {
  off: "Off",
  shadow: "Shadow",
  live: "Live",
};

/**
 * Automatic trading of one strategy on the owner's Groww account (server: aitrader/autotrade.py). Shadow decides and
 * logs without sending; Live sends real orders. Switching on (or changing the strategy) only outside market hours;
 * switching off any time.
 */
export function AutoTrading() {
  const [v, setV] = useState<AutoView>();
  const [err, setErr] = useState<string>();
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [strategy, setStrategy] = useState<string>("");
  const load = useCallback(() => {
    autoStatus()
      .then((x) => {
        if (!x.ok) return setErr(x.error ?? "");
        setV(x);
        setErr(undefined);
      })
      .catch((e) => setErr(String(e.message ?? e)));
  }, []);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [load]);
  const saved = v?.state.strategy ?? "";
  useEffect(() => {
    setStrategy(saved);
  }, [saved]);

  async function choose(mode: string) {
    const label = ALL.find((s) => s.key === strategy)?.label ?? strategy;
    if (
      mode === "live" &&
      !confirm(
        tt(
          "Switch to LIVE? From the next trading morning Flowy places real orders on your Groww account for {0}, within your limits.",
          { 0: label },
        ),
      )
    )
      return;
    setBusy(true);
    setMsg(undefined);
    try {
      const x = await setAuto(strategy || null, mode);
      if (x.ok) setV(x);
      else setMsg(x.error ?? "");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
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
  const mode = v.state.mode;
  const locked = !!v.market_hours;
  const day = v.today;
  const live = mode === "live";

  return (
    <Panel
      eyebrow={
        live
          ? tt("LIVE · real orders on your Groww account")
          : tt("Your Groww account · automatic trading")
      }
      title={tt("Automatic trading")}
      dot={live ? "tan" : mode === "shadow" ? "mustard" : "olive"}
      nav={false}
      aside={
        <p className="max-w-md text-right text-[0.68rem] text-muted-foreground">
          {tt(
            "At 09:31 on trading days the order server runs the strategy in use, sizes its picks from your Groww cash the way the Watchlist book does (1% risk, up to 5× intraday over 5 slots) within your limits, places a stop-entry on each side, then the stop-loss and the 2R lock, and squares off at 15:14. Shadow does all of it without sending anything.",
          )}
        </p>
      }
    >
      <div className="mb-2 flex flex-wrap items-end gap-x-5 gap-y-3">
        <label className="flex flex-col gap-1.5">
          <span className="eyebrow">{tt("Strategy")}</span>
          <select
            value={strategy}
            disabled={busy || locked}
            onChange={(e) => setStrategy(e.target.value)}
            className="h-9 min-w-60 rounded-lg border border-border bg-card px-3 text-sm font-medium disabled:opacity-60"
          >
            <option value="">{tt("Choose…")}</option>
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
          <div className="flex h-9 items-center rounded-full bg-[#eceff3] p-0.5 dark:bg-white/[0.06]">
            {(["off", "shadow", "live"] as const).map((m) => {
              const on = mode === m;
              const blocked = m !== "off" && (locked || !strategy);
              return (
                <button
                  key={m}
                  disabled={busy || on || blocked}
                  onClick={() => choose(m)}
                  title={
                    blocked
                      ? locked
                        ? tt(
                            "Only outside market hours (before 09:05 or after 15:40)",
                          )
                        : tt("Choose a strategy first")
                      : ""
                  }
                  className={cn(
                    "h-8 rounded-full px-4 text-xs font-semibold transition-colors disabled:cursor-not-allowed",
                    on
                      ? m === "live"
                        ? "bg-[#c2410c] text-white"
                        : m === "shadow"
                          ? "bg-mustard text-[var(--on-mustard)]"
                          : "bg-white text-foreground shadow-sm dark:bg-white/[0.12]"
                      : blocked
                        ? "text-muted-foreground/50"
                        : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {tt(MODE_LABEL[m])}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <p className="mb-1 text-[0.7rem] text-muted-foreground">
        {live
          ? tt(
              "Live: real orders are placed on trading days. Switch Off any time: waiting entries are cancelled and open trades are still closed properly.",
            )
          : mode === "shadow"
            ? tt(
                "Shadow: every decision is made and logged; nothing is sent to Groww.",
              )
            : tt("Off: nothing runs.")}{" "}
        {locked
          ? tt(
              "Market hours: only Off can be chosen now; switching on or changing the strategy waits until after 15:40.",
            )
          : tt(
              "Outside market hours: you can switch on or change the strategy now.",
            )}
      </p>
      {msg && <p className="mb-2 text-xs text-loss">{msg}</p>}

      {!day ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {mode !== "off"
            ? tt("Today's plan appears at 09:31 on a trading day.")
            : tt("Choose a strategy and a mode to start.")}
        </p>
      ) : (
        <div className="mt-3 text-xs">
          <p className="eyebrow mb-1.5">
            {tt(
              "{0} · {1} · {2} · planned {3} · your cash {4} · limits {5} an order, {6} entries a day, stop after {7} loss",
              {
                0: day.day,
                1: day.label,
                2: tt(MODE_LABEL[day.mode ?? "shadow"]),
                3: day.planned_at,
                4: rupees(day.purse),
                5:
                  day.caps.max_value == null
                    ? tt("no limit")
                    : rupees(day.caps.max_value),
                6: day.caps.max_per_day ?? tt("up to 5"),
                7: rupees(day.caps.max_day_loss ?? 0),
              },
            )}
          </p>
          {day.halted && (
            <p className="mb-2 font-semibold text-loss">
              {tt("Daily loss limit reached at {0}: no new entries today.", {
                0: day.halted,
              })}
            </p>
          )}
          {day.note && <p className="mb-2 text-muted-foreground">{day.note}</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="text-muted-foreground">
                <tr className="[&>th]:py-1 [&>th]:pr-3 [&>th]:font-medium">
                  <th>{tt("Stock")}</th>
                  <th>{tt("Buy above · sell below")}</th>
                  <th className="text-right">{tt("Qty")}</th>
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
                      <b>{p.sym}</b>
                      {p.side && (
                        <span
                          className={cn(
                            "ml-1",
                            p.side === "SHORT" ? "text-loss" : "text-gain",
                          )}
                        >
                          {p.side === "SHORT" ? tt("Sell") : tt("Buy")}
                        </span>
                      )}
                      <span className="block text-[0.65rem] text-muted-foreground">
                        RVOL {p.rvol}
                      </span>
                    </td>
                    <td>
                      {price(p.sides?.LONG.entry)} ({p.sides?.LONG.qty ?? 0}) ·{" "}
                      {price(p.sides?.SHORT.entry)} ({p.sides?.SHORT.qty ?? 0})
                    </td>
                    <td className="text-right">{p.qty ?? "—"}</td>
                    <td>{p.in_at ? `${p.in_at} @ ${price(p.fill)}` : "—"}</td>
                    <td>{p.out_at ? `${p.out_at} @ ${price(p.exit)}` : "—"}</td>
                    <td className="text-muted-foreground">
                      {p.skip
                        ? tt("skipped: {0}", { 0: p.skip })
                        : (p.why ?? p.status ?? p.state)}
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
            <details className="mt-3" open={live}>
              <summary className="eyebrow cursor-pointer">
                {day.mode === "live"
                  ? tt("Orders sent and Groww's replies ({0})", {
                      0: day.events.length,
                    })
                  : tt(
                      "What it would have sent ({0}, shadow: nothing was sent)",
                      { 0: day.events.length },
                    )}
              </summary>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {day.events.map((e, i) => (
                  <li key={i}>
                    <span className="tabular-nums">{e.at}</span>{" "}
                    <b className="text-foreground">{e.sym}</b> {e.event}
                    {e.sent ? (
                      <span className="block pl-14 text-[0.68rem]">
                        {e.sent}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="mt-2 font-semibold">
            {tt("Closed trades today, after charges:")}{" "}
            <Signed value={day.net ?? 0}>{rupees(day.net ?? 0)}</Signed>
          </p>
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
