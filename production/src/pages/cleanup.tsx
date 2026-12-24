import { useEffect, useState } from "react";

import { EventLog } from "@/components/event-log";
import { Hero } from "@/components/layout";
import { FIELD, Segmented, Tile } from "@/components/mc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { tt } from "@/lib/i18n";
import { type CleanupRun, type CleanupSettings, type CleanupView, cleanupRun, cleanupSave, cleanupView } from "@/lib/orders";
import { cn } from "@/lib/utils";

/** What each kind is, in words (server: aitrader/cleanup.py KINDS). */
const KINDS: Record<string, [string, string]> = {
  stock_pages: ["Stock pages", "One stock's candles and analysis: gone after this many days without a rebuild"],
  day_history: ["Day history", "Past days' picks, Breakouts days and Claude's picks"],
  events: ["Events", "Signals, breakouts, levels and orders kept for checking"],
  alert_deliveries: ["Alert deliveries", "Which alert went to whom, and when"],
  telegram_codes: ["Telegram codes", "One-time codes to link a chat"],
  scans: ["Breakouts scan files", "From this many days back, only the scan times below and the day's last stay"],
  orb_live: ["Feed recordings", "The live feed recording test's files"],
  event_logs: ["Event logs", "The event bus's daily logs on the server"],
  failed_events: ["Failed events", "Events a part of the server gave up on"],
};
const name = (k: string) => tt(KINDS[k]?.[0] ?? k);
const num = (v: number | string | undefined) =>
  v === undefined ? "—" : typeof v === "number" ? v.toLocaleString("en-IN") : v === "no table yet" ? tt("no table yet") : tt("error");
const sum = (r: Record<string, number | string>) => Object.values(r).reduce<number>((a, x) => a + (typeof x === "number" ? x : 0), 0);
const when = (iso: string) => iso.replace("T", " ").slice(5, 16);

/**
 * The owner's server tools (user, 24 Dec 2026: "for clean create a batch system also which i can manual also only for me
 * on website and app with customization like day and other important thing"; "make event log tool ... only for me"): the
 * clean-up batch and the event log, side by side. Everyone else gets the order service's refusal.
 */
export function Cleanup() {
  // #events opens the log (a link or a bookmark straight to it)
  const [tab, setTabState] = useState<"clean" | "events">(() => (window.location.hash === "#events" ? "events" : "clean"));
  const setTab = (t: "clean" | "events") => {
    setTabState(t);
    window.history.replaceState(null, "", t === "events" ? "#events" : window.location.pathname);
  };
  return (
    <>
      <div className="mb-5">
        <Segmented value={tab} onChange={setTab} options={[["clean", tt("Data clean-up")], ["events", tt("Event log")]]} />
      </div>
      {tab === "clean" ? (
        <CleanupBatch />
      ) : (
        <>
          <Hero bold={tt("Event log,")} light={tt("only for you.")}>
            {tt("Every event on the server, newest first: what happened, which parts handled it, and which gave up and why.")}
          </Hero>
          <EventLog />
        </>
      )}
    </>
  );
}

function CleanupBatch() {
  const [v, setV] = useState<CleanupView>();
  const [s, setS] = useState<CleanupSettings>();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "preview" | "run">("");
  const [sure, setSure] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const [times, setTimes] = useState("");

  const load = () =>
    cleanupView()
      .then((r) => {
        if (!r.ok) throw new Error(r.error ?? "refused");
        setV(r);
        setS(r.settings);
        setTimes(r.settings.scan_times.join(", "));
      })
      .catch((e: Error) => setErr(e.message));
  useEffect(() => void load(), []);

  if (err)
    return (
      <Hero bold={tt("Data clean-up,")} light={tt("for the owner.")}>
        {tt("Only the owner can open this page.")} <span className="text-muted-foreground">({err})</span>
      </Hero>
    );
  if (!v || !s) return <Hero bold={tt("Data clean-up,")} light={tt("loading…")} />;

  const set = (part: Partial<CleanupSettings>) => {
    setS({ ...s, ...part });
    setSure(false);
  };
  const withTimes = (): CleanupSettings => ({ ...s, scan_times: times.split(/[\s,]+/).filter(Boolean) });
  const save = async () => {
    setBusy("save");
    try {
      const r = await cleanupSave(withTimes());
      if (!r.ok) throw new Error(r.error);
      setS(r.settings);
      setTimes(r.settings.scan_times.join(", "));
      setSaid({ text: tt("Settings saved.") });
      await load();
    } catch (e) {
      setSaid({ text: (e as Error).message, bad: true });
    }
    setBusy("");
  };
  const go = async (dry: boolean) => {
    if (!dry && !sure) return setSure(true);
    setBusy(dry ? "preview" : "run");
    setSure(false);
    try {
      await cleanupSave(withTimes());
      const r = await cleanupRun(dry);
      if (!r.ok) throw new Error(r.error);
      const n = sum(r.run.result).toLocaleString("en-IN");
      setSaid({ text: dry ? tt("{0} would go now.", { 0: n }) : tt("Done: {0} deleted.", { 0: n }) });
      await load();
    } catch (e) {
      setSaid({ text: (e as Error).message, bad: true });
    }
    setBusy("");
  };
  const total = Object.entries(v.preview).reduce((a, [k, x]) => a + (s.on[k] && typeof x === "number" ? x : 0), 0);
  const last = v.runs.find((r) => !r.dry);

  return (
    <>
      <Hero bold={tt("Data clean-up,")} light={tt("only for you.")}>
        {tt("Each kind of data is kept as long as you set, then goes: every weekday after the close, or now with Run now. Preview counts what would go and deletes nothing. The record book, picks, watchlists, paper accounts and real orders are never touched.")}
      </Hero>

      <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
        <Tile value={total.toLocaleString("en-IN")} label={tt("Would go now")} note={tt("with these settings")} />
        <Tile value={s.nightly ? s.at : tt("Off")} label={tt("Every weekday")} note={s.nightly ? tt("after the close") : tt("only when you run it")} />
        <Tile value={last ? sum(last.result).toLocaleString("en-IN") : "—"} label={tt("Last run")} note={last ? `${when(last.at)} · ${last.by === "owner" ? tt("you") : tt("nightly")}` : tt("No run yet.")} />
      </div>

      <section className="mc-card mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3.5">
        <label className="flex items-center gap-2.5 text-sm font-medium">
          <Switch id="cl-nightly" checked={s.nightly} onCheckedChange={(nightly) => set({ nightly })} />
          {tt("Run every weekday after the close")}
        </label>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          {tt("at")}
          <input id="cl-at" type="time" min="15:45" className={cn(FIELD, "w-28 px-2 text-sm tabular-nums text-foreground")} value={s.at} onChange={(e) => set({ at: e.target.value })} />
        </label>
        <span className="text-xs text-muted-foreground">{tt("Never before 15:45: not in market hours.")}</span>
      </section>

      <section className="mc-card mb-4 overflow-hidden">
        <div className="hidden grid-cols-[1fr_11rem_7rem] gap-4 border-b border-border px-4 py-2.5 text-xs font-medium text-muted-foreground sm:grid">
          <span>{tt("Kind")}</span>
          <span>{tt("Keep (days)")}</span>
          <span className="text-right">{tt("Would go now")}</span>
        </div>
        <ul>
          {Object.entries(v.kinds).map(([k, lim]) => {
            const on = !!s.on[k];
            const n = v.preview[k];
            return (
              <li key={k} className="grid grid-cols-[auto_1fr] items-start gap-x-3 gap-y-2.5 border-b border-border/70 px-4 py-3 sm:grid-cols-[auto_1fr_11rem_7rem] sm:items-center sm:gap-x-4">
                <Switch id={`cl-on-${k}`} size="sm" className="mt-1 sm:mt-0" checked={on} aria-label={tt("Clean {0}", { 0: name(k) })}
                  onCheckedChange={(x) => set({ on: { ...s.on, [k]: x } })} />
                <label htmlFor={`cl-on-${k}`} className={cn("min-w-0 text-sm", !on && "opacity-50")}>
                  <span className="block font-medium">{name(k)}</span>
                  <span className="block text-xs text-muted-foreground">{tt(KINDS[k]?.[1] ?? "")}</span>
                </label>
                <span className={cn("col-start-2 flex items-center gap-2 whitespace-nowrap sm:col-start-auto", !on && "opacity-50")}>
                  <input id={`cl-keep-${k}`} type="number" inputMode="numeric" min={lim.least} max={lim.most} disabled={!on}
                    aria-label={tt("Days to keep {0}", { 0: name(k) })} className={cn(FIELD, "w-20 px-2 text-sm tabular-nums")}
                    value={s.keep[k] ?? ""} onChange={(e) => set({ keep: { ...s.keep, [k]: Number(e.target.value) } })} />
                  <span className="text-xs text-muted-foreground tabular-nums">{lim.least}–{lim.most} {tt("days")}</span>
                  <span className={cn("ml-auto text-sm tabular-nums sm:hidden", !on || !n ? "text-muted-foreground" : typeof n === "number" ? "font-semibold" : "text-loss")}>
                    {on ? num(n) : "—"}
                  </span>
                </span>
                <span className={cn("hidden text-right text-sm tabular-nums sm:block", !on || !n ? "text-muted-foreground" : typeof n === "number" ? "font-semibold" : "text-loss")}>
                  {on ? num(n) : "—"}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/40 px-4 py-3 text-sm">
          <label htmlFor="cl-times" className="text-muted-foreground">{tt("Scan times kept on past days")}</label>
          <input id="cl-times" className={cn(FIELD, "w-40 px-2 text-sm tabular-nums")} value={times} placeholder="09:30, 09:45"
            onChange={(e) => { setTimes(e.target.value); setSure(false); }} />
          <span className="text-xs text-muted-foreground">{tt("and the day's last scan, always")}</span>
        </div>
      </section>

      <div className="mb-8 flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={!!busy} onClick={() => void save()}>{busy === "save" ? tt("Saving…") : tt("Save settings")}</Button>
        <Button variant="secondary" disabled={!!busy} onClick={() => void go(true)}>{busy === "preview" ? tt("Counting…") : tt("Preview")}</Button>
        {sure ? (
          <>
            <Button variant="destructive" disabled={!!busy} onClick={() => void go(false)}>{tt("Yes, delete {0} now", { 0: total.toLocaleString("en-IN") })}</Button>
            <Button variant="ghost" onClick={() => setSure(false)}>{tt("Cancel")}</Button>
          </>
        ) : (
          <Button disabled={!!busy || total === 0} onClick={() => void go(false)}>{busy === "run" ? tt("Cleaning…") : tt("Run now")}</Button>
        )}
        {said && <span role="status" className={cn("ml-1 text-sm", said.bad ? "text-loss" : "text-muted-foreground")}>{said.text}</span>}
      </div>

      <h2 className="mb-2.5 text-sm font-semibold">{tt("Last runs")}</h2>
      {v.runs.length ? (
        <ul className="mc-card divide-y divide-border">
          {v.runs.map((r: CleanupRun) => {
            const went = Object.entries(r.result).filter(([, x]) => x !== 0);
            return (
              <li key={r.at + r.by} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 text-sm">
                <span className="w-24 tabular-nums text-muted-foreground">{when(r.at)}</span>
                <Badge variant={r.by === "owner" ? "secondary" : "outline"}>{r.by === "owner" ? (r.dry ? tt("you, preview") : tt("you")) : tt("nightly")}</Badge>
                <span className="min-w-0 flex-1">
                  {went.length ? (
                    <span className="flex flex-wrap gap-1.5">
                      {went.map(([k, x]) => (
                        <span key={k} className={cn("rounded-md bg-muted px-1.5 py-0.5 text-xs tabular-nums", typeof x === "string" && "text-loss")}>
                          {name(k)} <b className="font-semibold">{num(x)}</b>
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{tt("nothing to delete")}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{tt("No run yet.")}</p>
      )}
    </>
  );
}
