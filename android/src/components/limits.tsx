import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { Chip, Sheet, SIDE, T } from "@/components/ui";
import { useBoards } from "@/lib/boards";
import { tt } from "@/lib/i18n";
import { RANGE } from "@/lib/levels";
import { useTheme } from "@/lib/theme";

function Step({ icon, label, off, onPress }: { icon: "remove" | "add"; label: string; off: boolean; onPress: () => void }) {
  const th = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} aria-disabled={off} disabled={off} onPress={onPress}
      style={({ pressed }) => ({ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: th.brandBg, opacity: off ? 0.35 : pressed ? 0.6 : 1 })}>
      <Ionicons name={icon} size={22} color={th.brand} />
    </Pressable>
  );
}

/** One limit: − and + by 1, or type it (kept when the keyboard's Done is tapped or the box is left). */
function Limit({ title, note, c, value, range: [min, max], onChange }: { title: string; note: string; c: string; value: number; range: readonly [number, number]; onChange: (v: number) => void }) {
  const th = useTheme();
  const [typed, setTyped] = useState<string>();
  const keep = () => {
    const to = Math.min(max, Math.max(min, Number(typed)));
    if (typed && to !== value) onChange(to);
    setTyped(undefined);
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ flex: 1, minWidth: 0 }}><T b s={16}>{title}</T><T s={12} c={c}>{note}</T></View>
      <Step icon="remove" label={tt("{0}: one less", { 0: title })} off={value <= min} onPress={() => onChange(value - 1)} />
      <TextInput accessibilityLabel={tt("{0}, from {1} to {2}", { 0: title, 1: min, 2: max })} keyboardType="number-pad" returnKeyType="done" maxLength={2} selectTextOnFocus value={typed ?? String(value)} selectionColor={th.brand}
        onChangeText={(v) => setTyped(v.replace(/[^0-9]/g, ""))} onBlur={keep}
        style={{ width: 52, height: 48, padding: 0, textAlign: "center", fontSize: 22, fontWeight: "700", color: th.ink }} />
      <Step icon="add" label={tt("{0}: one more", { 0: title })} off={value >= max} onPress={() => onChange(value + 1)} />
    </View>
  );
}

/** The user's own limits on the Index tab: a chip that says them, and a sheet to change them. */
export function Limits() {
  const th = useTheme();
  const { limits } = useBoards();
  const [open, setOpen] = useState(false);
  if (!limits) return null; // a board saved before the server sent every cross
  const { usual, mine, set, state } = limits;
  const now = mine ?? usual;
  const own = now.low !== usual.low || now.high !== usual.high;
  return (
    <View style={{ paddingRight: SIDE - 4 }}>
      <Chip tall icon="options-outline" end="chevron-down" on={own} text={`${now.low} / ${now.high}`} label={`${tt("Your RSI limits")}: ${tt("Buy below {0} · Sell above {1}", { 0: now.low, 1: now.high })}`} onPress={() => setOpen(true)} />
      <Sheet open={open} title={tt("Your RSI limits")} sub={!own ? tt("The usual limits") : state === "saved" ? tt("Saved to your account") : state === "saving" ? tt("Saving…") : tt("Saved on this phone only")}
        onClose={() => setOpen(false)} onReset={own ? () => set(null) : undefined} done={tt("Done")}>
        <View style={{ gap: 20 }}>
          <Limit title={tt("Lower limit")} note={tt("buy below")} c={th.gain} value={now.low} range={RANGE.low} onChange={(low) => set({ ...now, low })} />
          <Limit title={tt("Upper limit")} note={tt("sell above")} c={th.loss} value={now.high} range={RANGE.high} onChange={(high) => set({ ...now, high })} />
          <T s={12} soft>{tt("Only for you, here and on the website. The signals, chart, lights and odds follow them. The usual limits are {0} and {1}.", { 0: usual.low, 1: usual.high })}</T>
          <T s={12} soft>{tt("Buy: RSI 14 crosses above its smoothed line (SMA 14) below {0}. Sell: it crosses below it above {1}. Tested on 2020–26 with no reliable profit: information only.", { 0: now.low, 1: now.high })}</T>
        </View>
      </Sheet>
    </View>
  );
}
