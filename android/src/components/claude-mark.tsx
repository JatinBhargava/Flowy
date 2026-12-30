import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { Rule, Sheet, T } from "@/components/ui";
import type { ClaudeRead } from "@/lib/boards";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

/**
 * Claude's reading of an index signal, as a symbol beside it (user, 30 Dec 2026: "add it's point there as symbol when hover then
 * show whole analysis"; server: aitrader/index_claude.py; the website's components/claude-mark.tsx). A tap opens the whole of it.
 */
export function ClaudeMark({ v, name }: { v: ClaudeRead; name: string }) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  const word = { agrees: tt("Agrees"), mixed: tt("Mixed"), against: tt("Against") }[v.verdict];
  const c = { agrees: th.gain, mixed: th.soft, against: th.loss }[v.verdict];
  const sure = { low: tt("low confidence"), medium: tt("medium confidence"), high: tt("high confidence") }[v.confidence];
  const area = { chart: tt("Chart"), market: tt("Market"), news: tt("News"), levels: tt("Levels"), past: tt("Past signals") };
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={tt("Claude's analysis: {0}", { 0: word })} onPress={() => setOpen(true)} hitSlop={12}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12, borderWidth: 1, borderColor: th.border, backgroundColor: pressed ? th.muted : th.card })}>
        <Ionicons name="sparkles" size={12} color="#c15f3c" /><T s={12} b c={c}>{word}</T>
      </Pressable>
      <Sheet open={open} title={tt("Claude's analysis: {0}", { 0: word })} sub={`${name} · ${sure} · ${tt("read at {0}", { 0: v.at })}`} onClose={() => setOpen(false)}>
        <T b>{v.summary}</T>
        <View style={{ gap: 4 }}><T s={12} b soft>{tt("Why it came now")}</T><T>{v.why}</T></View>
        <View style={{ gap: 12 }}>
          {v.points.map((p) => (
            <View key={p.text} style={{ flexDirection: "row", gap: 10 }}>
              <T b c={p.side === "for" ? th.gain : p.side === "against" ? th.loss : th.soft} accessibilityLabel={p.side === "for" ? tt("for the signal") : p.side === "against" ? tt("against the signal") : tt("neutral")} style={{ width: 12 }}>{p.side === "for" ? "+" : p.side === "against" ? "−" : "·"}</T>
              <View style={{ flex: 1, gap: 4 }}>
                <T><T b>{area[p.area]}:</T> {p.text}</T>
                {p.refs.map((x) => <T key={x.url} s={12} soft accessibilityRole="link" numberOfLines={2} onPress={() => void Linking.openURL(x.url)} style={{ textDecorationLine: "underline" }}>{x.title}</T>)}
              </View>
            </View>
          ))}
        </View>
        <View style={{ gap: 4 }}><T s={12} b soft>{tt("Watch")}</T><T>{v.watch}</T></View>
        <Rule />
        <T s={12} soft>{tt("Written by Claude from the chart, the markets and {0} headlines when the signal came. It can be wrong, and it does not change the signal.", { 0: v.headlines })}</T>
      </Sheet>
    </>
  );
}
