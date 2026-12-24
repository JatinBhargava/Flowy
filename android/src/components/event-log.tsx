import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";

import { Button, Chip, Chips, Dot, Fold, SIDE, T } from "@/components/ui";
import { tt } from "@/lib/i18n";
import { type EventLogView, eventLog, type LoggedEvent } from "@/lib/orders";
import { type Theme, useTheme } from "@/lib/theme";

/** Each topic's name and dot: signals green, market events blue, orders amber, the rest quiet (the website's colours, in the app's theme). */
const TOPIC: Record<string, [string, keyof Theme]> = {
  "signal.on": ["Signal on", "gain"],
  "signal.off": ["Signal off", "soft"],
  "level.hit": ["Level hit", "gain"],
  "breakout.started": ["Breakout", "blue"],
  "range.formed": ["Range formed", "soft"],
  "candle.closed": ["Candle closed", "blue"],
  "board.updated": ["Board saved", "soft"],
  "order.update": ["Order update", "amber"],
};
const topicName = (t: string) => tt(TOPIC[t]?.[0] ?? t);
const about = (e: LoggedEvent) => {
  const d = e.data ?? {};
  const key = typeof d.key === "string" ? d.key.replace(/^POST /, "").replace(/\?.*$/, "") : undefined;
  return [d.sym, d.side, d.what, d.slot && `${tt("candle")} ${d.slot}`, d.since && `${tt("since")} ${d.since}`, d.status, key, d.range].filter(Boolean).map(String).join(" · ");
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
    <Fold label={tt("Event log")} end={<T s={12} soft>{v ? tt("{0} today", { 0: v.total }) : tt("only for you")}</T>}>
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
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {Object.entries(v.listeners).map(([name, c]) => (
                  <View key={name} style={{ flexDirection: "row", gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: th.muted }}>
                    <T s={12} b>{name}</T>
                    <T s={12} c={th.gain}>✓ {c.done ?? 0}</T>
                    {!!c.failed && <T s={12} c={th.loss}>✗ {c.failed}</T>}
                  </View>
                ))}
              </View>
              <View style={{ marginHorizontal: -SIDE }}>
                <Chips>
                  <Chip role="radio" on={!topic} text={`${tt("All")} ${Object.values(v.topics).reduce((a, b) => a + b, 0)}`} onPress={() => { setTopic(""); void load(""); }} />
                  {Object.entries(v.topics).sort((a, b) => b[1] - a[1]).map(([t, n]) => (
                    <Chip key={t} role="radio" on={topic === t} text={`${topicName(t)} ${n}`} onPress={() => { setTopic(t); void load(t); }} />
                  ))}
                </Chips>
              </View>
              <View>
                {v.events.map((e) => {
                  const isOpen = open === e.id;
                  return (
                    <View key={e.id} style={{ borderTopWidth: 1, borderColor: th.border }}>
                      <Pressable accessibilityRole="button" aria-expanded={isOpen} onPress={() => setOpen(isOpen ? undefined : e.id)}
                        style={({ pressed }) => ({ paddingVertical: 10, gap: 4, opacity: pressed ? 0.6 : 1 })}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <Dot c={th[TOPIC[e.topic]?.[1] ?? "soft"]} />
                          <T b style={{ flex: 1 }} numberOfLines={1}>{topicName(e.topic)}{e.scope === "owner" ? <T s={12} soft>{`  ${tt("owner")}`}</T> : null}</T>
                          <T s={12} soft>{e.at.slice(11, 19)}</T>
                        </View>
                        {!!about(e) && <T s={12} c={th.quiet} numberOfLines={isOpen ? undefined : 1} style={{ paddingLeft: 15 }}>{about(e)}</T>}
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingLeft: 15 }}>
                          {e.done.map((d) => <T key={d} s={12} c={th.gain}>✓ {d}</T>)}
                          {e.failed.map((f) => <T key={f.by} s={12} b c={th.loss}>✗ {f.by}</T>)}
                          {!e.done.length && !e.failed.length && <T s={12} soft>{tt("no listener")}</T>}
                        </View>
                      </Pressable>
                      {isOpen && (
                        <View style={{ marginLeft: 15, marginBottom: 10, padding: 10, gap: 6, borderRadius: 12, backgroundColor: th.muted }}>
                          <T s={12} soft selectable>{e.id}</T>
                          {e.failed.map((f) => <T key={f.by} s={12} c={th.loss} selectable>{f.by}: {f.why}</T>)}
                          <T s={12} selectable style={{ fontFamily: "monospace" }}>{JSON.stringify(e.data, null, 1)}</T>
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
              <T s={12} soft>{tt("{0} of {1} shown, newest first.", { 0: Math.min(v.events.length, v.total), 1: v.total })}</T>
            </>
          )}
          <Button quiet busy={busy} text={tt("Refresh")} onPress={() => void load()} />
        </View>
      )}
    </Fold>
  );
}
