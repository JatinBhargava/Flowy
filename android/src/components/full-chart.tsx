import { useState } from "react";
import { Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { candleOf, IndexChart, lastMark } from "@/components/chart";
import { IconButton, T } from "@/components/ui";
import type { Frame, Sig, Tf } from "@/lib/boards";
import { pts, tfName } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

const PAD = 12;
const SLIDE = 70; // candles across the screen at once

/**
 * The chart over the whole screen, drawn sideways for a phone held sideways (the app itself stays upright, so the pages under it
 * keep their place). It opens on the latest signal's candle with the newest 70 candles; a finger slides back to older ones, and a
 * tap on a candle reads it.
 */
export function FullChart({ name, tf, chart, plan, low, high, trend, open, onClose }: { name: string; tf: Tf; chart: Frame["chart"]; plan?: Sig; low: number; high: number; trend?: boolean; open: boolean; onClose: () => void }) {
  const th = useTheme();
  const inset = useSafeAreaInsets();
  const [box, setBox] = useState<{ w: number; h: number }>();
  const [side, setSide] = useState(true);
  const [sel, setSel] = useState<number>();
  const [room, setRoom] = useState(0); // what the figures above leave for the chart
  const at = Math.min(sel ?? lastMark(chart)?.[0] ?? chart.c.length - 1, chart.c.length - 1);
  const mark = chart.marks.find(([i]) => i === at)?.[1];
  const k = candleOf(chart, at, Number(tf));
  const close = () => {
    setSel(undefined);
    onClose();
  };
  // turned a quarter to the right: the screen's top is then the left end
  const [w, h] = !box ? [0, 0] : side ? [box.h, box.w] : [box.w, box.h];
  const pad = side ? { paddingLeft: Math.max(inset.top, PAD), paddingRight: Math.max(inset.bottom, PAD), paddingVertical: PAD } : { paddingTop: Math.max(inset.top, PAD), paddingBottom: Math.max(inset.bottom, PAD), paddingHorizontal: PAD };
  const figure = (label: string, v: string, c?: string) => <View key={label} style={{ flexDirection: "row", gap: 4 }}><T s={14} soft>{label}</T><T s={14} b c={c}>{v}</T></View>;
  return (
    <Modal visible={open} animationType="fade" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
      <View onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })} style={{ flex: 1, backgroundColor: th.card, overflow: "hidden" }}>
        {box && (
          <View style={{ position: "absolute", width: w, height: h, left: (box.w - w) / 2, top: (box.h - h) / 2, transform: [{ rotate: side ? "90deg" : "0deg" }], ...pad }}>
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <View accessibilityLiveRegion="polite" style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 8 }}><T s={16} b>{name} · {tfName(tf)}</T><T s={14} c={mark === "buy" ? th.gain : mark === "sell" ? th.loss : th.soft} style={{ alignSelf: "center" }}>{mark === "buy" ? tt("Buy signal candle") : mark === "sell" ? tt("Sell signal candle") : tt("Candle")} · {k.t}</T></View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16 }}>
                  {figure(tt("Open"), pts(k.o))}{figure(tt("High"), pts(k.h))}{figure(tt("Low"), pts(k.l))}{figure(tt("Close"), pts(k.c), k.c >= k.o ? th.gain : th.loss)}
                  {k.rsi != null && figure("RSI", k.rsi.toFixed(1))}
                  {k.fast != null && k.slow != null && figure("EMA 9 / 21", `${Math.round(k.fast)} / ${Math.round(k.slow)}`)}
                  {k.macd != null && k.sig != null && figure("MACD", `${k.macd.toFixed(1)} / ${k.sig.toFixed(1)}`, k.macd >= k.sig ? th.gain : th.loss)}
                </View>
              </View>
              <IconButton icon="phone-landscape-outline" label={tt("Turn the chart")} onPress={() => setSide(!side)} />
              <IconButton icon="close" label={tt("Close")} onPress={close} />
            </View>
            <View onLayout={(e) => setRoom(e.nativeEvent.layout.height)} style={{ flex: 1, marginTop: 4, overflow: "hidden" }}>
              {room > 0 && <IndexChart chart={chart} plan={plan} low={low} high={high} height={room} trend={trend} sel={at} slide={SLIDE} onPick={setSel} />}
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
}
