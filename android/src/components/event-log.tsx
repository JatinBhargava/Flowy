import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";

import { Button, Chip, Chips, Fold, Rule, T } from "@/components/ui";
import { tt } from "@/lib/i18n";
import { type EventLogView, eventLog, type LoggedEvent } from "@/lib/orders";
import { useTheme } from "@/lib/theme";

const about = (e: LoggedEvent) => {
  const d = e.data ?? {};
  return [d.sym, d.side, d.what, d.slot, d.since && `since ${d.since}`, d.status, d.key].filter(Boolean).map(String).join(" · ");
};

/**
 * The owner's event log in Account (user, 24 Dec 2026: "make event log tool and made part of this only, only for me to
 * see whole event logs"): today's events of every bus on the server, newest first, who handled each and who gave up.
 * A tap on one shows its id, its data and any failure. The website has the same with more filters.
 */
export function EventLogPart() {
  const th = useTheme();
  const [v, setV] = useState<EventLogView>();
  const [topic, setTopic] = useState("");
  const [open, setOpen] = useState<string>();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (t = topic) => {
    setBusy(true);
    try {
      const r = await eventLog({ topic: t });
      if (!r.ok) throw new Error(r.error);
      setV(r);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  }, [topic]);
  const [shown, setShown] = useState(false);

  return (
    <Fold label={tt("Event log")} end={<T s={12} soft>{v ? `${v.total}` : tt("only for you")}</T>}>
      {!shown ? (
        <View style={{ gap: 10, paddingBottom: 8 }}>
          <T soft>{tt("Every event on the server, newest first: what happened, which parts handled it, and which gave up and why.")}</T>
          <Button text={tt("Show the events")} onPress={() => { setShown(true); void load(); }} />
        </View>
      ) : (
        <View style={{ gap: 10, paddingBottom: 8 }}>
          {!!err && <T s={12} c={th.loss}>{err}</T>}
          {v && (
            <>
              <T s={12} soft>{v.day} · {Object.entries(v.listeners).map(([n, c]) => `${n} ✓${c.done ?? 0}${c.failed ? ` ✗${c.failed}` : ""}`).join("  ")}</T>
              <Chips>
                <Chip role="radio" on={!topic} text={`${tt("All")} ${Object.values(v.topics).reduce((a, b) => a + b, 0)}`} onPress={() => { setTopic(""); void load(""); }} />
                {Object.entries(v.topics).sort((a, b) => b[1] - a[1]).map(([t, n]) => (
                  <Chip key={t} role="radio" on={topic === t} text={`${t} ${n}`} onPress={() => { setTopic(t); void load(t); }} />
                ))}
              </Chips>
              {v.events.map((e, i) => (
                <View key={e.id}>
                  {i > 0 && <Rule />}
                  <Pressable accessibilityRole="button" aria-expanded={open === e.id} onPress={() => setOpen(open === e.id ? undefined : e.id)} style={({ pressed }) => ({ paddingVertical: 8, gap: 2, opacity: pressed ? 0.6 : 1 })}>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <T s={12} soft style={{ width: 62 }}>{e.at.slice(11, 19)}</T>
                      <T s={14} b style={{ flex: 1 }} numberOfLines={1}>{e.topic}{e.scope === "owner" ? ` (${tt("owner")})` : ""}</T>
                      <T s={12} c={e.failed.length ? th.loss : th.gain}>{e.failed.length ? `✗ ${e.failed.length}` : `✓ ${e.done.length}`}</T>
                    </View>
                    {!!about(e) && <T s={12} soft numberOfLines={1} style={{ paddingLeft: 70 }}>{about(e)}</T>}
                  </Pressable>
                  {open === e.id && (
                    <View style={{ paddingLeft: 70, paddingBottom: 8, gap: 4 }}>
                      <T s={12} soft>{e.id}</T>
                      <T s={12}>{tt("Handled by")}: {e.done.join(", ") || tt("no listener")}</T>
                      {e.failed.map((f) => <T key={f.by} s={12} c={th.loss}>✗ {f.by}: {f.why}</T>)}
                      <T s={12} soft>{JSON.stringify(e.data)}</T>
                    </View>
                  )}
                </View>
              ))}
              <T s={12} soft>{tt("{0} of {1} shown, newest first.", { 0: Math.min(v.events.length, v.total), 1: v.total })}</T>
            </>
          )}
          <Button quiet busy={busy} text={tt("Refresh")} onPress={() => void load()} />
        </View>
      )}
    </Fold>
  );
}
