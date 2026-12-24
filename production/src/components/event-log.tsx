import { Fragment, useEffect, useState } from "react";

import { tt } from "@/lib/i18n";
import { type EventLogView, eventLog, type LoggedEvent } from "@/lib/orders";
import { cn } from "@/lib/utils";

/** A line about what the event says, from its data (a stock, a side, a slot…). */
function about(e: LoggedEvent): string {
  const d = e.data ?? {};
  const bits = [d.sym, d.side, d.what, d.slot, d.since && `since ${d.since}`, d.status, d.key, d.range].filter(Boolean);
  return bits.map(String).join(" · ");
}

/**
 * The owner's event log (user, 24 Dec 2026: "make event log tool ... only for me to see whole event logs"): every event
 * of a day from every bus on the server, who finished it and who gave up, with filters. Refreshes every 15 s on today.
 */
export function EventLog() {
  const [v, setV] = useState<EventLogView>();
  const [err, setErr] = useState("");
  const [day, setDay] = useState("");
  const [bus, setBus] = useState("");
  const [topic, setTopic] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      eventLog({ day, bus, topic, q })
        .then((r) => {
          if (!alive) return;
          if (!r.ok) throw new Error(r.error ?? "refused");
          setV(r);
          setErr("");
        })
        .catch((e: Error) => alive && setErr(e.message));
    }, q ? 300 : 0);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [day, bus, topic, q, tick]);
  const today = !day || day === v?.days[0];
  useEffect(() => {
    if (!today) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 15_000);
    return () => window.clearInterval(id);
  }, [today]);

  if (err && !v) return <p className="text-sm text-loss">{err}</p>;
  if (!v) return <p className="text-sm text-muted-foreground">{tt("loading…")}</p>;
  const sel = "h-11 rounded-lg border border-border bg-background px-2 text-base";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <select id="ev-day" aria-label={tt("Day")} className={sel} value={day || v.day} onChange={(e) => setDay(e.target.value)}>
          {v.days.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select id="ev-bus" aria-label={tt("Bus")} className={sel} value={bus} onChange={(e) => setBus(e.target.value)}>
          <option value="">{tt("Every bus")}</option>
          {v.buses.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <input id="ev-q" type="search" placeholder={tt("Search: a stock, an id…")} className={cn(sel, "w-56")} value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" onClick={() => setTick((n) => n + 1)} className="min-h-11 rounded-full border border-border px-4 text-sm font-medium hover:bg-muted">{tt("Refresh")}</button>
        {today && <span className="text-xs text-muted-foreground">{tt("Today: refreshes every 15 s")}</span>}
      </div>

      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={tt("Topic")}>
        {[["", tt("All"), Object.values(v.topics).reduce((a, b) => a + b, 0)] as const, ...Object.entries(v.topics).sort((a, b) => b[1] - a[1]).map(([t, n]) => [t, t, n] as const)].map(([t, label, n]) => (
          <button key={t || "all"} type="button" role="radio" aria-checked={topic === t} onClick={() => setTopic(t)}
            className={cn("min-h-9 rounded-full border px-3 text-sm", topic === t ? "border-foreground bg-foreground text-background" : "border-border hover:bg-muted")}>
            {label} <span className="tabular-nums opacity-70">{n}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {Object.entries(v.listeners).map(([n, c]) => (
          <span key={n}>
            <b className="font-semibold">{n}</b> <span className="text-gain">✓ {c.done ?? 0}</span>
            {!!c.failed && <span className="text-loss"> ✗ {c.failed}</span>}
          </span>
        ))}
      </div>

      <div className="mc-card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr><th className="px-3 py-2 font-medium">{tt("Time")}</th><th className="px-3 py-2 font-medium">{tt("Topic")}</th><th className="px-3 py-2 font-medium">{tt("What")}</th><th className="px-3 py-2 font-medium">{tt("Handled by")}</th></tr>
          </thead>
          <tbody>
            {v.events.map((e) => (
              <Fragment key={e.id}>
                <tr onClick={() => setOpen(open === e.id ? undefined : e.id)} className={cn("cursor-pointer border-t border-border hover:bg-muted/50", e.failed.length && "bg-loss/5")}>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{e.at.slice(11, 19)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{e.topic}{e.scope === "owner" && <span className="ml-1 text-xs text-muted-foreground">({tt("owner")})</span>}</td>
                  <td className="px-3 py-2">{about(e)}</td>
                  <td className="px-3 py-2">
                    {e.done.map((n) => <span key={n} className="mr-2 text-gain">✓ {n}</span>)}
                    {e.failed.map((f) => <span key={f.by} className="mr-2 text-loss" title={f.why}>✗ {f.by}</span>)}
                    {!e.done.length && !e.failed.length && <span className="text-muted-foreground">{tt("no listener")}</span>}
                  </td>
                </tr>
                {open === e.id && (
                  <tr className="border-t border-border bg-muted/30">
                    <td colSpan={4} className="px-3 py-2">
                      <code className="block text-xs break-all">{e.id}</code>
                      {e.failed.map((f) => <p key={f.by} className="text-xs text-loss">{f.by}: {f.why}</p>)}
                      <pre className="mt-1 overflow-x-auto text-xs">{JSON.stringify(e.data, null, 1)}</pre>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{tt("{0} of {1} shown, newest first.", { 0: Math.min(v.events.length, v.total), 1: v.total })}</p>
    </div>
  );
}
