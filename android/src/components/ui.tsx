import type { ReactNode } from "react";
import { Pressable, RefreshControl, ScrollView, Text, type TextProps, type TextStyle, View, type ViewProps } from "react-native";
import { useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/lib/theme";

/** Text in the app's ink; `soft` grey, `b` bold, numbers always the same width. */
export function T({ s = 13, b, soft, c, style, ...p }: TextProps & { s?: number; b?: boolean; soft?: boolean; c?: string }) {
  const th = useTheme();
  const base: TextStyle = { fontSize: s, lineHeight: Math.round(s * 1.4), color: c ?? (soft ? th.soft : th.ink), fontWeight: b ? "600" : "400", fontVariant: ["tabular-nums"] };
  return <Text maxFontSizeMultiplier={1.4} style={[base, style]} {...p} />;
}

export function Card({ style, ...p }: ViewProps) {
  const th = useTheme();
  return <View style={[{ backgroundColor: th.card, borderRadius: 14, borderWidth: 1, borderColor: th.border, overflow: "hidden" }, style]} {...p} />;
}

export const Line = () => <View style={{ height: 1, backgroundColor: useTheme().border }} />;
export const Dot = ({ c, size = 7 }: { c: string; size?: number }) => <View style={{ width: size, height: size, borderRadius: size, backgroundColor: c }} />;

export function Fact({ label, children, c }: { label: string; children: ReactNode; c?: string }) {
  return (
    <View style={{ minWidth: 0 }}>
      <T s={11} soft>{label}</T>
      <T b c={c}>{children}</T>
    </View>
  );
}

export function Seg<V extends string>({ value, options, onChange, label }: { value: V; options: readonly (readonly [V, string])[]; onChange: (v: V) => void; label: string }) {
  const th = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: "row", alignSelf: "flex-start", backgroundColor: th.muted, borderRadius: 999, padding: 3 }}>
      {options.map(([v, text]) => {
        const on = v === value;
        return (
          <Pressable key={v} accessibilityRole="radio" aria-checked={on} hitSlop={{ top: 6, bottom: 6 }} onPress={() => onChange(v)}
            style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: on ? th.card : "transparent" }}>
            <T b={on} soft={!on}>{text}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Button({ text, onPress, quiet, busy }: { text: string; onPress: () => void; quiet?: boolean; busy?: boolean }) {
  const th = useTheme();
  return (
    <Pressable accessibilityRole="button" disabled={busy} onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed || busy ? 0.6 : 1, backgroundColor: quiet ? th.card : th.ink, borderWidth: 1, borderColor: quiet ? th.border : th.ink, borderRadius: 999, paddingVertical: 13, paddingHorizontal: 22, alignItems: "center" })}>
      <T s={15} b c={quiet ? th.ink : th.onInk}>{text}</T>
    </Pressable>
  );
}

/** A tab's page: its title, a line under it, and pull down to read again. */
export function Screen({ title, sub, refresh, children }: { title: string; sub?: string; refresh?: () => Promise<unknown>; children: ReactNode }) {
  const th = useTheme();
  const top = useSafeAreaInsets().top;
  const [busy, setBusy] = useState(false);
  const pull = async () => {
    setBusy(true);
    await refresh?.();
    setBusy(false);
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: th.paper }} contentContainerStyle={{ padding: 14, paddingTop: top + 14, paddingBottom: 28, gap: 12 }}
      refreshControl={refresh ? <RefreshControl refreshing={busy} onRefresh={pull} tintColor={th.soft} colors={[th.gain]} /> : undefined}>
      <View>
        <T s={24} b accessibilityRole="header">{title}</T>
        {sub ? <T s={12} soft>{sub}</T> : null}
      </View>
      {children}
    </ScrollView>
  );
}

export const Note = ({ children }: { children: ReactNode }) => (
  <Card style={{ padding: 16 }}><T soft>{children}</T></Card>
);
