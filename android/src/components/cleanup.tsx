import { useState } from "react";
import { View } from "react-native";

import { Button, Choice, Fold, NumberBox, T, Toggle } from "@/components/ui";
import { tt } from "@/lib/i18n";
import { type CleanupSettings, type CleanupView, cleanupRun, cleanupSave, cleanupView } from "@/lib/orders";
import { useTheme } from "@/lib/theme";

/** What each kind is (server: aitrader/cleanup.py KINDS), the website's words (production/src/pages/cleanup.tsx). */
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
const TIMES = [["16:00", "16:00"], ["16:45", "16:45"], ["18:00", "18:00"], ["21:00", "21:00"]] as const;
const n = (x?: number | string) => (typeof x === "number" ? x.toLocaleString("en-IN") : x === undefined ? "—" : x === "no table yet" ? tt("no table yet") : tt("error"));

/**
 * The clean-up batch in Account, the owner only (user, 24 Dec 2026: "for clean create a batch system also which i can
 * manual also only for me on website and app with customization like day and other important thing"): the nightly run,
 * days to keep for each kind, a preview of what would go, and Run now (a second tap confirms).
 */
export function CleanupPart() {
  const th = useTheme();
  const [v, setV] = useState<CleanupView>();
  const [s, setS] = useState<CleanupSettings>();
  const [busy, setBusy] = useState("");
  const [said, setSaid] = useState("");
  const [sure, setSure] = useState(false);

  const load = async () => {
    setBusy("load");
    try {
      const r = await cleanupView();
      if (!r.ok) throw new Error(r.error);
      setV(r);
      setS(r.settings);
    } catch (e) {
      setSaid((e as Error).message);
    }
    setBusy("");
  };
  const set = (part: Partial<CleanupSettings>) => {
    if (s) setS({ ...s, ...part });
    setSure(false);
  };
  const save = async () => {
    if (!s) return;
    setBusy("save");
    try {
      const r = await cleanupSave(s);
      if (!r.ok) throw new Error(r.error);
      setS(r.settings);
      setSaid(tt("Settings saved."));
    } catch (e) {
      setSaid((e as Error).message);
    }
    setBusy("");
  };
  const go = async (dry: boolean) => {
    if (!s) return;
    if (!dry && !sure) return setSure(true);
    setSure(false);
    setBusy(dry ? "preview" : "run");
    try {
      await cleanupSave(s);
      const r = await cleanupRun(dry);
      if (!r.ok) throw new Error(r.error);
      const total = Object.values(r.run.result).reduce<number>((a, x) => a + (typeof x === "number" ? x : 0), 0);
      setSaid(dry ? tt("{0} would go now.", { 0: total.toLocaleString("en-IN") }) : tt("Done: {0} deleted.", { 0: total.toLocaleString("en-IN") }));
      const fresh = await cleanupView();
      if (fresh.ok) setV(fresh);
    } catch (e) {
      setSaid((e as Error).message);
    }
    setBusy("");
  };
  const total = v && s ? Object.entries(v.preview).reduce((a, [k, x]) => a + (s.on[k] && typeof x === "number" ? x : 0), 0) : 0;

  const last = v?.runs.find((r) => !r.dry);
  const sum = (r: Record<string, number | string>) => Object.values(r).reduce<number>((a, x) => a + (typeof x === "number" ? x : 0), 0);

  return (
    <View>
      <Fold label={tt("Data clean-up")} end={<T s={12} soft>{v ? tt("{0} would go now.", { 0: total.toLocaleString("en-IN") }) : tt("only for you")}</T>}>
        {!v || !s ? (
          <View style={{ gap: 12, paddingBottom: 8 }}>
            <T soft>{tt("Each kind of data is kept as long as you set, then goes: every weekday after the close, or now with Run now. Preview counts what would go and deletes nothing. The record book, picks, watchlists, paper accounts and real orders are never touched.")}</T>
            <Button text={busy ? tt("loading…") : tt("Open the settings")} busy={!!busy} onPress={() => void load()} />
            {!!said && <T s={12} c={th.loss}>{said}</T>}
          </View>
        ) : (
          <View style={{ gap: 14, paddingBottom: 8 }}>
            {/* the three figures that matter, then the switches */}
            <View style={{ flexDirection: "row", borderRadius: 14, backgroundColor: th.muted, paddingVertical: 12 }}>
              {([
                [total.toLocaleString("en-IN"), tt("Would go now")],
                [s.nightly ? s.at : tt("Off"), tt("Every weekday")],
                [last ? sum(last.result).toLocaleString("en-IN") : "—", tt("Last run")],
              ] as const).map(([value, label], i) => (
                <View key={label} style={{ flex: 1, paddingHorizontal: 12, borderLeftWidth: i ? 1 : 0, borderColor: th.border }}>
                  <T s={22} b>{value}</T>
                  <T s={12} soft numberOfLines={1}>{label}</T>
                </View>
              ))}
            </View>

            <Toggle label={tt("Run every weekday after the close")} note={tt("Never before 15:45: not in market hours.")} value={s.nightly} onChange={(nightly) => set({ nightly })} />
            {s.nightly && <Choice<string> value={s.at} onChange={(at) => set({ at })} options={TIMES} />}

            <View style={{ gap: 4 }}>
              {Object.entries(v.kinds).map(([k, lim]) => {
                const on = !!s.on[k];
                const x = v.preview[k];
                const many = on && typeof x === "number" && x > 0;
                return (
                  <View key={k} style={{ gap: 6, paddingVertical: 8, borderTopWidth: 1, borderColor: th.border }}>
                    <Toggle label={tt(KINDS[k]?.[0] ?? k)} note={tt(KINDS[k]?.[1] ?? "")} value={on} onChange={(o) => set({ on: { ...s.on, [k]: o } })} />
                    {on && (
                      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
                        <NumberBox label={tt("Keep (days)")} value={s.keep[k]} unit={`${lim.least}–${lim.most}`}
                          onChange={(d) => set({ keep: { ...s.keep, [k]: Math.min(lim.most, Math.max(lim.least, Math.round(d) || lim.least)) } })} />
                        <View style={{ alignItems: "flex-end", minWidth: 92, paddingBottom: 6 }}>
                          <T s={12} soft>{tt("Would go now")}</T>
                          <View style={{ marginTop: 4, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999, backgroundColor: many ? th.brandBg : th.muted }}>
                            <T s={14} b={many} c={typeof x === "string" ? th.loss : many ? th.brand : th.soft}>{n(x)}</T>
                          </View>
                        </View>
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
            <T s={12} soft>{tt("Scan times kept on past days")}: {s.scan_times.join(", ")} {tt("and the day's last scan, always")}</T>

            <View style={{ flexDirection: "row", gap: 10 }}>
              <View style={{ flex: 1 }}><Button quiet text={busy === "save" ? tt("Saving…") : tt("Save settings")} busy={!!busy} onPress={() => void save()} /></View>
              <View style={{ flex: 1 }}><Button quiet text={busy === "preview" ? tt("Counting…") : tt("Preview")} busy={!!busy} onPress={() => void go(true)} /></View>
            </View>
            <Button text={busy === "run" ? tt("Cleaning…") : sure ? tt("Yes, delete {0} now", { 0: total.toLocaleString("en-IN") }) : tt("Run now")} busy={!!busy || (!sure && total === 0)} onPress={() => void go(false)} />
            {sure && <Button quiet text={tt("Cancel")} onPress={() => setSure(false)} />}
            {!!said && <T s={12} soft accessibilityLiveRegion="polite" style={{ textAlign: "center" }}>{said}</T>}

            <View style={{ gap: 2, marginTop: 4 }}>
              <T b>{tt("Last runs")}</T>
              {v.runs.length ? v.runs.slice(0, 5).map((r) => {
                const went = Object.entries(r.result).filter(([, x]) => x !== 0);
                return (
                  <View key={r.at + r.by} style={{ paddingVertical: 8, gap: 4, borderTopWidth: 1, borderColor: th.border }}>
                    <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                      <T s={12} soft style={{ flex: 1 }}>{r.at.replace("T", " ").slice(5, 16)}</T>
                      <T s={12} b c={r.by === "owner" ? th.brand : th.quiet}>{r.by === "owner" ? (r.dry ? tt("you, preview") : tt("you")) : tt("nightly")}</T>
                    </View>
                    <T s={12}>{went.length ? went.map(([k, x]) => `${tt(KINDS[k]?.[0] ?? k)} ${n(x)}`).join(" · ") : tt("nothing to delete")}</T>
                  </View>
                );
              }) : <T s={12} soft>{tt("No run yet.")}</T>}
            </View>
          </View>
        )}
      </Fold>
    </View>
  );
}
