import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { type GestureResponderEvent, View } from "react-native";

import { T } from "@/components/ui";
import { pct, pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { clampSl, clampTarget, STEP, step } from "@/lib/option-plan";
import { useTheme } from "@/lib/theme";

/*
 * The option's price from zero up, the entry fixed and the SL and the target as lines to drag (the website's
 * components/price-ladder.tsx). A scale, not a chart: the premium's past prices are not kept.
 */
const H = 380;
const PAD = 50; // room for a label above the top line and under the bottom one
const LEFT = 44;
const TALL = 52; // what the finger can take of a line

/** A round top a little over what is shown, so the scale is easy to read. */
function roundTop(v: number) {
  const unit = 10 ** Math.floor(Math.log10(v));
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * unit >= v - 1e-9) ?? 10) * unit;
}

type Which = "sl" | "target";

export function PriceLadder({ entry, sl, target, now, onSl, onTarget, slNote, targetNote, onDrag }: {
  entry: number; sl: number; target: number; /** the live premium, once the entry is fixed */ now?: number;
  onSl: (v: number) => void; onTarget: (v: number) => void; slNote: string; targetNote: string;
  /** the page must not scroll meanwhile */ onDrag: (on: boolean) => void;
}) {
  const th = useTheme();
  // the scale stands still under the finger: it only grows once the line is let go
  const [drag, setDrag] = useState<{ which: Which; top: number; from: number; y0: number } | null>(null);
  const top = drag?.top ?? roundTop(Math.max(entry * 2, target * 1.15, now ?? 0));
  const y = (v: number) => PAD + (1 - v / top) * (H - 2 * PAD);
  const set = (which: Which, v: number) => (which === "sl" ? onSl(clampSl(v, entry)) : onTarget(clampTarget(v, entry)));
  const move = (e: GestureResponderEvent) => {
    if (!drag) return;
    const at = drag.y0 + e.nativeEvent.pageY - drag.from;
    set(drag.which, Math.min(top, (1 - (at - PAD) / (H - 2 * PAD)) * top));
  };
  const end = () => {
    setDrag(null);
    onDrag(false);
  };
  const line = (which: Which) => {
    const up = which === "target";
    const v = up ? target : sl;
    const c = up ? th.gain : th.loss;
    const name = up ? tt("Target") : tt("SL");
    const note = up ? targetNote : slNote;
    const change = pct(100 * (v / entry - 1), 0);
    const one = Math.max(STEP, step(entry * 0.01));
    return (
      <View key={which} accessible accessibilityRole="adjustable" accessibilityLabel={name} accessibilityValue={{ text: `₹${pts(v)}, ${change}, ${note}` }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]} onAccessibilityAction={(e) => set(which, v + (e.nativeEvent.actionName === "increment" ? one : -one))}
        onStartShouldSetResponder={() => true} onResponderTerminationRequest={() => false} onResponderMove={move} onResponderRelease={end} onResponderTerminate={end}
        onResponderGrant={(e) => {
          setDrag({ which, top, from: e.nativeEvent.pageY, y0: y(v) });
          onDrag(true);
          return true; // the scroller under it does not take the finger back
        }}
        style={{ position: "absolute", left: LEFT, right: 0, height: TALL, top: y(v) - (up ? TALL - 5 : 5), zIndex: drag?.which === which ? 3 : 2 }}>
        <View style={{ position: "absolute", left: 0, right: 0, height: 2.5, borderRadius: 2, backgroundColor: c, ...(up ? { bottom: 4 } : { top: 4 }) }} />
        <View style={{ position: "absolute", right: 6, flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingLeft: 7, paddingRight: 11, borderRadius: 12, borderWidth: 1.5, borderColor: c, backgroundColor: th.card, ...(up ? { bottom: 9 } : { top: 9 }) }}>
          <Ionicons name="reorder-two" size={18} color={c} />
          <View><T s={12} b c={c}>{name} {pts(v)}</T><T s={12} soft>{change} · {note}</T></View>
        </View>
      </View>
    );
  };
  return (
    <View style={{ height: H }}>
      {[0, 0.25, 0.5, 0.75, 1].map((k) => (
        <View key={k} importantForAccessibility="no-hide-descendants" style={{ position: "absolute", left: 0, right: 0, top: y(k * top) - 9, height: 18, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <T s={12} soft maxFontSizeMultiplier={1} style={{ width: LEFT - 6, textAlign: "right" }}>{Number((k * top).toFixed(2)).toLocaleString("en-IN")}</T><View style={{ flex: 1, height: 1, backgroundColor: th.border }} />
        </View>
      ))}
      <View style={{ position: "absolute", left: LEFT, right: 0, top: y(target), height: y(entry) - y(target), backgroundColor: th.gainBg, opacity: 0.75 }} />
      <View style={{ position: "absolute", left: LEFT, right: 0, top: y(entry), height: y(sl) - y(entry), backgroundColor: th.lossBg, opacity: 0.75 }} />
      <View style={{ position: "absolute", left: LEFT, right: 0, top: y(entry), height: 1, backgroundColor: th.ink }} />
      {now != null && <View style={{ position: "absolute", left: LEFT, right: 0, top: y(Math.min(now, top)) - 1, height: 2, flexDirection: "row", overflow: "hidden", gap: 5 }}>{Array.from({ length: 60 }, (_, i) => <View key={i} style={{ width: 7, height: 2, backgroundColor: th.blue }} />)}</View>}
      {line("target")}
      {line("sl")}
      {/* over the lines, so a close SL never strikes it out; the finger goes through it */}
      <View pointerEvents="none" style={{ position: "absolute", zIndex: 4, left: LEFT + 6, top: y(entry) - 12, height: 24, justifyContent: "center", paddingHorizontal: 8, borderRadius: 8, backgroundColor: th.ink }}><T s={12} b c={th.card}>{tt("Entry")} {pts(entry)}</T></View>
    </View>
  );
}
