import { useEffect, useState } from "react";

import { EventLog } from "@/components/event-log";
import { Hero } from "@/components/layout";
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

const word = (v: number | string | undefined) =>
  v === undefined ? "—" : typeof v === "number" ? v.toLocaleString("en-IN") : v === "no table yet" ? tt("no table yet") : tt("error");

/**
 * The clean-up batch, the owner only (user, 24 Dec 2026: "for clean create a batch system also which i can manual also
 * only for me on website and app with customization like day and other important thing"): what each kind keeps, the
 * nightly run, a preview of what would go now, and Run now. Everyone else gets the order service's refusal.
 */
export function Cleanup() {
  const [tab, setTab] = useState<"clean" | "events">("clean");
  return (
    <>
      <div className="mb-4 flex gap-2" role="tablist">
        {([["clean", tt("Data clean-up")], ["events", tt("Event log")]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn("min-h-11 rounded-full border px-4 text-sm font-medium", tab === k ? "border-foreground bg-foreground text-background" : "border-border hover:bg-muted")}>
            {label}
          </button>
        ))}
      </div>
      {tab === "clean" ? <CleanupBatch /> : <><Hero bold={tt("Event log,")} light={tt("only for you.")}>{tt("Every event on the server, newest first: what happened, which parts handled it, and which gave up and why.")}</Hero><EventLog /></>}
    </>
  );
}

function CleanupBatch() {
  const [v, setV] = useState<CleanupView>();
  const [s, setS] = useState<CleanupSettings>();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "preview" | "run">("");
  const [sure, setSure] = useState(false);
  const [said, setSaid] = useState("");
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
      setSaid(tt("Settings saved."));
      await load();
    } catch (e) {
      setSaid((e as Error).message);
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
      const n = Object.values(r.run.result).reduce<number>((a, x) => a + (typeof x === "number" ? x : 0), 0);
      setSaid(dry ? tt("{0} would go now.", { 0: n.toLocaleString("en-IN") }) : tt("Done: {0} deleted.", { 0: n.toLocaleString("en-IN") }));
      await load();
    } catch (e) {
      setSaid((e as Error).message);
    }
    setBusy("");
  };
  const total = Object.entries(v.preview).reduce((a, [k, x]) => a + (s.on[k] && typeof x === "number" ? x : 0), 0);

  return (
    <>
      <Hero bold={tt("Data clean-up,")} light={tt("only for you.")}>
        {tt("Each kind of data is kept as long as you set, then goes: every weekday after the close, or now with Run now. Preview counts what would go and deletes nothing. The record book, picks, watchlists, paper accounts and real orders are never touched.")}
      </Hero>

      <section className="mc-card mb-4 flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input id="cl-nightly" type="checkbox" className="size-5 accent-[var(--color-primary)]" checked={s.nightly} onChange={(e) => set({ nightly: e.target.checked })} />
          {tt("Run every weekday after the close")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          {tt("at")}
          <input id="cl-at" type="time" min="15:45" className="h-11 rounded-lg border border-border bg-background px-2 text-base" value={s.at} onChange={(e) => set({ at: e.target.value })} />
        </label>
        <span className="text-sm text-muted-foreground">{tt("Never before 15:45: not in market hours.")}</span>
      </section>

      <div className="mc-card mb-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">{tt("Kind")}</th>
              <th className="px-2 py-2 font-medium">{tt("On")}</th>
              <th className="px-2 py-2 font-medium">{tt("Keep (days)")}</th>
              <th className="px-4 py-2 text-right font-medium">{tt("Would go now")}</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(v.kinds).map(([k, lim]) => (
              <tr key={k} className={cn("border-t border-border", !s.on[k] && "opacity-55")}>
                <td className="px-4 py-2.5">
                  <span className="font-medium">{tt(KINDS[k]?.[0] ?? k)}</span>
                  <span className="block text-xs text-muted-foreground">{tt(KINDS[k]?.[1] ?? "")}</span>
                </td>
                <td className="px-2 py-2.5">
                  <input id={`cl-on-${k}`} type="checkbox" aria-label={tt("Clean {0}", { 0: tt(KINDS[k]?.[0] ?? k) })} className="size-5" checked={!!s.on[k]} onChange={(e) => set({ on: { ...s.on, [k]: e.target.checked } })} />
                </td>
                <td className="px-2 py-2.5">
                  <input id={`cl-keep-${k}`} type="number" inputMode="numeric" min={lim.least} max={lim.most} aria-label={tt("Days to keep {0}", { 0: tt(KINDS[k]?.[0] ?? k) })}
                    className="h-11 w-24 rounded-lg border border-border bg-background px-2 text-base tabular-nums" value={s.keep[k] ?? ""}
                    onChange={(e) => set({ keep: { ...s.keep, [k]: Number(e.target.value) } })} />
                  <span className="ml-2 text-xs text-muted-foreground">{lim.least}–{lim.most}</span>
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">{s.on[k] ? word(v.preview[k]) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="mc-card mb-4 px-4 py-3">
        <label className="flex flex-wrap items-center gap-2 text-sm">
          {tt("Scan times kept on past days")}
          <input id="cl-times" className="h-11 w-48 rounded-lg border border-border bg-background px-2 text-base" value={times} onChange={(e) => { setTimes(e.target.value); setSure(false); }} placeholder="09:30, 09:45" />
          <span className="text-muted-foreground">{tt("and the day's last scan, always")}</span>
        </label>
      </section>

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <button type="button" disabled={!!busy} onClick={() => void save()} className="min-h-11 rounded-full border border-border px-5 text-sm font-medium hover:bg-muted disabled:opacity-50">
          {busy === "save" ? tt("Saving…") : tt("Save settings")}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void go(true)} className="min-h-11 rounded-full border border-border px-5 text-sm font-medium hover:bg-muted disabled:opacity-50">
          {busy === "preview" ? tt("Counting…") : tt("Preview")}
        </button>
        <button type="button" disabled={!!busy} onClick={() => void go(false)}
          className={cn("min-h-11 rounded-full px-5 text-sm font-semibold text-white disabled:opacity-50", sure ? "bg-loss" : "bg-[#0b0b0c] dark:bg-white dark:text-[#0b0b0c]")}>
          {busy === "run" ? tt("Cleaning…") : sure ? tt("Yes, delete {0} now", { 0: total.toLocaleString("en-IN") }) : tt("Run now")}
        </button>
        <span role="status" className="text-sm text-muted-foreground">{said}</span>
      </div>

      <h2 className="mb-2 text-base font-semibold">{tt("Last runs")}</h2>
      {v.runs.length ? (
        <ul className="mc-card divide-y divide-border">
          {v.runs.map((r: CleanupRun) => (
            <li key={r.at + r.by} className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
              <span className="tabular-nums">{r.at.replace("T", " ").slice(0, 16)}</span>
              <span className="text-muted-foreground">{r.by === "owner" ? (r.dry ? tt("you, preview") : tt("you")) : tt("nightly")}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">
                {Object.entries(r.result).map(([k, x]) => `${tt(KINDS[k]?.[0] ?? k)} ${word(x)}`).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{tt("No run yet.")}</p>
      )}
    </>
  );
}
