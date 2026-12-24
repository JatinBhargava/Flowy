import { ChevronDown, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { FIELD, Segmented } from "@/components/mc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { tt } from "@/lib/i18n";
import { type EventLogView, eventLog, type LoggedEvent } from "@/lib/orders";
import { cn } from "@/lib/utils";

/** Each topic's name and dot, from the site's own colours: signals green, market events blue, orders orange, the rest quiet. */
const TOPIC: Record<string, [string, string]> = {
  "signal.on": ["Signal on", "var(--gain)"],
  "signal.off": ["Signal off", "var(--tan)"],
  "level.hit": ["Level hit", "var(--mustard-ink)"],
  "breakout.started": ["Breakout", "var(--line-blue)"],
  "range.formed": ["Range formed", "var(--tan)"],
  "candle.closed": ["Candle closed", "var(--line-blue)"],
  "board.updated": ["Board saved", "var(--tan)"],
  "order.update": ["Order update", "var(--loss)"],
};
const topicName = (t: string) => tt(TOPIC[t]?.[0] ?? t);

/** A line about what the event says, from its data (a stock, a side, a slot…). */
function about(e: LoggedEvent): string {
  const d = e.data ?? {};
  const key = typeof d.key === "string" ? d.key.replace(/^POST /, "").replace(/\?.*$/, "") : undefined;
  const bits = [d.sym, d.side, d.what, d.slot && `${tt("candle")} ${d.slot}`, d.since && `${tt("since")} ${d.since}`, d.status, key, d.range];
  return bits.filter(Boolean).map(String).join(" · ");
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
  const all = Object.values(v.topics).reduce((a, b) => a + b, 0);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <select id="ev-day" aria-label={tt("Day")} className={cn(FIELD, "px-2 text-sm tabular-nums")} value={day || v.day} onChange={(e) => setDay(e.target.value)}>
          {v.days.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <Segmented value={bus} onChange={setBus} options={[["", tt("Every bus")], ...v.buses.map((b) => [b, b] as const)]} />
        <input id="ev-q" type="search" placeholder={tt("Search: a stock, an id…")} className={cn(FIELD, "w-56 px-2.5 text-sm")} value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          {today && (
            <>
              <span aria-hidden className="size-1.5 rounded-full bg-[var(--olive)] shadow-[0_0_0_3px_color-mix(in_oklab,var(--olive)_18%,transparent)]" />
              {tt("Today: refreshes every 15 s")}
            </>
          )}
          <Button variant="ghost" size="icon-sm" aria-label={tt("Refresh")} onClick={() => setTick((n) => n + 1)}><RefreshCw /></Button>
        </span>
      </div>

      <Segmented value={topic} onChange={setTopic}
        options={[["", <>{tt("All")} <span className="tabular-nums opacity-60">{all}</span></>],
          ...Object.entries(v.topics).sort((a, b) => b[1] - a[1]).map(([t, n]) => [t, <>{topicName(t)} <span className="tabular-nums opacity-60">{n}</span></>] as const)]} />

      <div className="flex flex-wrap gap-2">
        {Object.entries(v.listeners).map(([n, c]) => (
          <span key={n} className="mc-card-sm inline-flex items-center gap-2 px-2.5 py-1.5 text-xs">
            <span className="font-medium">{n}</span>
            <span className="text-gain tabular-nums">✓ {c.done ?? 0}</span>
            {!!c.failed && <span className="text-loss tabular-nums">✗ {c.failed}</span>}
          </span>
        ))}
      </div>

      <div className="mc-card overflow-hidden">
        <div className="hidden grid-cols-[5.5rem_12rem_1fr_minmax(12rem,auto)_1rem] gap-3 border-b border-border px-4 py-2.5 text-xs font-medium text-muted-foreground md:grid">
          <span>{tt("Time")}</span>
          <span>{tt("Topic")}</span>
          <span>{tt("What")}</span>
          <span>{tt("Handled by")}</span>
        </div>
        <ul>
          {v.events.map((e) => {
            const isOpen = open === e.id;
            return (
              <li key={e.id} className="border-b border-border/60 last:border-0">
                <button type="button" onClick={() => setOpen(isOpen ? undefined : e.id)} aria-expanded={isOpen}
                  className={cn("grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-left text-sm transition-colors hover:bg-[var(--row-hover)] md:grid-cols-[5.5rem_12rem_1fr_minmax(12rem,auto)_1rem]",
                    isOpen && "bg-[var(--row-hover)]")}>
                  <span className="order-1 flex items-center gap-2 md:contents">
                    <span className="tabular-nums text-muted-foreground">{e.at.slice(11, 19)}</span>
                    <span className="inline-flex items-center gap-2 font-medium whitespace-nowrap">
                      <span aria-hidden className="size-2 rounded-full" style={{ background: TOPIC[e.topic]?.[1] ?? "var(--tan)" }} />
                      {topicName(e.topic)}
                      {e.scope === "owner" && <Badge variant="outline">{tt("owner")}</Badge>}
                    </span>
                  </span>
                  <ChevronDown aria-hidden className={cn("order-2 size-3.5 justify-self-end text-muted-foreground transition-transform md:order-5", isOpen && "rotate-180")} />
                  <span className="order-3 col-span-2 min-w-0 truncate md:col-span-1">{about(e) || <span className="text-muted-foreground">—</span>}</span>
                  <span className="order-4 col-span-2 flex flex-wrap items-center gap-1.5 md:col-span-1">
                    {e.done.map((n) => <Badge key={n} variant="secondary">✓ {n}</Badge>)}
                    {e.failed.map((f) => <Badge key={f.by} variant="destructive" title={f.why}>✗ {f.by}</Badge>)}
                    {!e.done.length && !e.failed.length && <span className="text-xs text-muted-foreground">{tt("no listener")}</span>}
                  </span>
                </button>
                {isOpen && (
                  <div className="bg-muted/40 px-4 py-3">
                    <code className="block text-xs break-all text-muted-foreground">{e.id}</code>
                    {e.failed.map((f) => <p key={f.by} className="mt-1 text-xs text-loss">{f.by}: {f.why}</p>)}
                    <pre className="mt-2 overflow-x-auto rounded-lg bg-card p-3 text-xs leading-relaxed ring-1 ring-border">{JSON.stringify(e.data, null, 2)}</pre>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {!v.events.length && <p className="px-4 py-6 text-center text-sm text-muted-foreground">{tt("No event matches.")}</p>}
      </div>
      <p className="text-xs text-muted-foreground">{tt("{0} of {1} shown, newest first.", { 0: Math.min(v.events.length, v.total), 1: v.total })}</p>
    </div>
  );
}
