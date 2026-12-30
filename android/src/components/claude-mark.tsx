import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { Rule, Sheet, T } from "@/components/ui";
import type { ClaudeRead } from "@/lib/boards";
import { dm } from "@/lib/format";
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
  const area = { chart: tt("Chart"), market: tt("Market"), shares: tt("Big shares"), options: tt("Options"), news: tt("News"), levels: tt("Levels"), past: tt("Past signals") };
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
        <Depth v={v} />
        <View style={{ gap: 4 }}><T s={12} b soft>{tt("Watch")}</T><T>{v.watch}</T></View>
        <Rule />
        <T s={12} soft>{tt("Written by Claude from the chart, the markets and {0} headlines when the signal came. It can be wrong, and it does not change the signal.", { 0: v.headlines })}</T>
      </Sheet>
    </>
  );
}

const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%`;
const num = (x: number) => x.toLocaleString("en-IN");

/** The numbers Claude was given: the biggest shares, the option's Greeks, open interest, who holds the futures. */
function Depth({ v }: { v: ClaudeRead }) {
  const th = useTheme();
  const tone = (x: number) => (x > 0 ? th.gain : x < 0 ? th.loss : undefined);
  const o = v.options, m = o?.mine, h = v.held;
  const facts: [string, string][] = [];
  if (m) facts.push([`${num(m.strike)} ${m.kind}`, tt("₹{0} · delta {1} · loses ₹{2} a day to time · volatility {3}%", { 0: num(m.px), 1: m.delta.toFixed(2), 2: Math.abs(m.theta).toFixed(1), 3: m.iv })]);
  if (o?.pcr != null) facts.push([tt("Open interest"), tt("puts to calls {0} · most calls at {1} · most puts at {2}", { 0: o.pcr, 1: o.calls[0] ? num(o.calls[0]) : "—", 2: o.puts[0] ? num(o.puts[0]) : "—" })]);
  if (h?.fii != null) facts.push([tt("FII index futures"), tt("{0}% long, {1}% short at the close of {2}", { 0: h.fii, 1: 100 - h.fii, 2: dm(h.day) })]);
  const cell = { flex: 1, textAlign: "right" } as const;
  return (
    <>
      {v.shares && (
        <View style={{ gap: 6 }}>
          <T s={12} b soft>{tt("Biggest shares at the signal")}</T>
          <View style={{ flexDirection: "row", gap: 8 }}><T s={12} soft style={{ flex: 2 }}>{tt("Share (weight)")}</T><T s={12} soft style={cell}>{tt("Since open")}</T><T s={12} soft style={cell}>{tt("15 min")}</T><T s={12} soft style={cell}>EMA 21</T></View>
          {v.shares.rows.map((r) => (
            <View key={r.sym} accessible style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <View style={{ flex: 2 }}><T s={14} b>{r.sym} <T s={12} soft>{`${r.w.toFixed(1)}%`}</T></T></View>
              <T s={14} c={tone(r.day)} style={cell}>{signed(r.day)}</T><T s={14} c={tone(r.m15)} style={cell}>{signed(r.m15)}</T><T s={14} style={cell}>{r.above ? tt("above") : tt("below")}</T>
            </View>
          ))}
          <T s={12} soft>{tt("Together they moved the index about {0} since the open.", { 0: signed(v.shares.pull) })}</T>
        </View>
      )}
      {facts.map(([k, x]) => <T key={k}><T b>{k}:</T> {x}</T>)}
    </>
  );
}
