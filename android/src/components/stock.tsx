import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Dot, Fact, Line, T } from "@/components/ui";
import type { Row } from "@/lib/boards";
import { useBucket } from "@/lib/bucket";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

const signed = (v: number, d = 2) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}`;

/** One stock of the RSI 60 board: tick, name and state, price; its levels when it passes; a tap opens the rest. */
export function Stock({ x, level }: { x: Row; level: number }) {
  const th = useTheme();
  const bucket = useBucket();
  const [open, setOpen] = useState(false);
  const mine = bucket.has(x.sym);
  const [state, dot, tone] = !x.all
    ? [tt("not: {0}", { 0: x.miss.map((m) => tt(m)).join(", ") }), th.soft, undefined]
    : x.hit === "target"
      ? [tt("target hit {0}", { 0: x.hit_at ?? "" }), th.gain, th.gain]
      : x.hit === "sl"
        ? [tt("SL hit {0}", { 0: x.hit_at ?? "" }), th.loss, th.loss]
        : [tt("Since {0}", { 0: x.since ?? "—" }) + (x.r_now != null ? ` · ${signed(x.r_now)}R` : ""), th.gain, undefined];
  const won = x.today?.filter((d) => d[2] === "target").length ?? 0;
  const lost = x.today?.filter((d) => d[2] === "sl").length ?? 0;
  const ok = (v: number) => (v > level ? th.gain : th.ink);
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Pressable accessibilityRole="checkbox" aria-checked={mine} accessibilityLabel={tt("Keep {0} in my bucket", { 0: x.sym })}
          onPress={() => bucket.toggle(x.sym, x.name, x.now)} style={{ width: 46, height: 56, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={mine ? "checkbox" : "square-outline"} size={21} color={mine ? th.ink : th.soft} />
        </Pressable>
        <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} android_ripple={{ color: th.muted }}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", paddingVertical: 10, paddingRight: 14, gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <T s={14} b numberOfLines={1} style={{ flexShrink: 1 }}>{x.sym}</T>
              {won + lost > 0 && <T s={11} soft><T s={11} c={won ? th.gain : th.soft}>✓{won}</T>  <T s={11} c={lost ? th.loss : th.soft}>✕{lost}</T></T>}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <Dot c={dot} size={6} />
              <T s={11} c={tone} soft={!tone} numberOfLines={1} style={{ flexShrink: 1 }}>{state}</T>
            </View>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <T s={14} b>{price(x.now)}</T>
            <T s={11} c={x.chg >= 0 ? th.gain : th.loss}>{pct(x.chg)}</T>
          </View>
          <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={th.soft} />
        </Pressable>
      </View>
      {x.all && x.entry != null && (
        <View style={{ flexDirection: "row", justifyContent: "space-between", paddingLeft: 46, paddingRight: 14, paddingBottom: 10 }}>
          <Fact label={tt("Entry")}>{price(x.entry)}</Fact>
          <Fact label={tt("SL")} c={th.loss}>{price(x.sl)}</Fact>
          <Fact label={tt("Target")} c={th.gain}>{price(x.target)}</Fact>
        </View>
      )}
      {open && (
        <View style={{ backgroundColor: th.muted, padding: 14, gap: 12 }}>
          <T s={12} soft>{x.name}</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 18 }}>
            {([["M", x.rsi_m], ["W", x.rsi_w], ["D", x.rsi_d]] as const).map(([k, v]) => <Fact key={k} label={`RSI ${k}`} c={ok(v)}>{v.toFixed(0)}</Fact>)}
            <Fact label={tt("5-min RSI")} c={ok(x.rsi_5)}>{x.rsi_5.toFixed(1)}</Fact>
            <Fact label={tt("Open")}>{price(x.open)}</Fact>
            {x.entry != null && x.sl != null && <Fact label={tt("Risk")} c={th.loss}>{price(x.entry - x.sl)}</Fact>}
          </View>
          {x.p_target != null && x.p_sl != null && (
            <T s={12}>
              {tt("Odds")}: <T s={12} b c={th.gain}>{tt("target {0}%", { 0: Math.round(x.p_target * 100) })}</T> · <T s={12} b c={th.loss}>{tt("SL {0}%", { 0: Math.round(x.p_sl * 100) })}</T>
            </T>
          )}
          {[...(x.today ?? [])].reverse().slice(0, 6).map((d, i) => {
            const end = d[2] ? d[4] : x.now;
            const made = 100 * (end / d[1] - 1);
            return (
              <View key={i} style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <T s={12}>{d[0]} · {price(d[1])}</T>
                <T s={12} c={d[2] === "target" ? th.gain : d[2] === "sl" ? th.loss : th.soft}>
                  {d[2] === "target" ? tt("Target {0}", { 0: d[3] ?? "" }) : d[2] === "sl" ? tt("SL {0}", { 0: d[3] ?? "" }) : tt("open")} · {pct(made)}
                </T>
              </View>
            );
          })}
        </View>
      )}
      <Line />
    </View>
  );
}
