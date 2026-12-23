import { memo, useState } from "react";
import { View } from "react-native";
import Svg, { G, Line, Path, Rect, Text as SvgText } from "react-native-svg";

import type { Frame, Sig } from "@/lib/boards";
import { pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

const PRICE = 170;
const GAP = 12;
const RSI = 92;
const RIGHT = 54;

/** Candles with the Buy / Sell marks and today's target and SL, and below them RSI 14 (blue) with its smoothed line. */
export const IndexChart = memo(function IndexChart({ chart, plan, low, high }: { chart: Frame["chart"]; plan?: Sig; low: number; high: number }) {
  const th = useTheme();
  const [w, setW] = useState(0);
  const n = chart.c.length;
  const step = (w - RIGHT) / Math.max(n, 1);
  const x = (i: number) => (i + 0.5) * step;
  const lv = plan?.sl != null && plan.target != null ? [plan.sl, plan.target] : [];
  const lo = Math.min(...chart.l, ...lv);
  const hi = Math.max(...chart.h, ...lv);
  const y = (v: number) => 14 + (1 - (v - lo) / (hi - lo || 1)) * (PRICE - 30);
  const y0 = PRICE + GAP;
  const yr = (v: number) => y0 + (1 - v / 100) * RSI;
  const path = (a: (number | null)[]) => a.map((v, i) => (v == null ? "" : `${i === 0 || a[i - 1] == null ? "M" : "L"}${x(i).toFixed(1)},${yr(v).toFixed(1)}`)).join("");
  const candles = (up: boolean) =>
    chart.c.map((c, i) => {
      if (c >= chart.o[i] !== up) return "";
      const b = Math.max(step * 0.33, 0.6);
      const t = y(Math.max(c, chart.o[i]));
      const e = Math.max(y(Math.min(c, chart.o[i])), t + 0.8);
      return `M${x(i)},${y(chart.h[i])}V${y(chart.l[i])}M${x(i) - b},${t}h${2 * b}V${e}h${-2 * b}Z`;
    }).join("");
  const text = { fontSize: 9, fill: th.soft };
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} accessible accessibilityRole="image" accessibilityLabel={tt("Candles with RSI 14 and its smoothed line")}>
      {w > 0 && (
        <Svg width={w} height={y0 + RSI + 16}>
          {(["gain", "loss"] as const).map((k) => <Path key={k} d={candles(k === "gain")} fill={th[k]} stroke={th[k]} strokeWidth={0.8} />)}
          {lv.map((v, k) => (
            <G key={k}>
              <Line x1={0} x2={w - RIGHT} y1={y(v)} y2={y(v)} stroke={k ? th.gain : th.loss} strokeWidth={1} />
              <SvgText {...text} x={w - RIGHT + 4} y={y(v) - 1} fill={k ? th.gain : th.loss}>{k ? tt("Target") : tt("SL")}</SvgText>
              <SvgText {...text} x={w - RIGHT + 4} y={y(v) + 9}>{pts(v).slice(0, -3)}</SvgText>
            </G>
          ))}
          {chart.marks.map(([i, side]) => {
            const buy = side === "buy";
            const at = buy ? y(chart.l[i]) + 3 : y(chart.h[i]) - 3;
            return (
              <G key={`${i}${side}`}>
                <Path d={`M${x(i)},${at}l-4,${buy ? 6 : -6}h8z`} fill={th.ink} />
                <SvgText x={x(i)} y={buy ? at + 15 : at - 8} fontSize={9} fontWeight="600" fill={th.ink} textAnchor="middle">{buy ? tt("Buy") : tt("Sell")}</SvgText>
              </G>
            );
          })}
          <Rect x={0} y={y0} width={w - RIGHT} height={RSI} fill={th.muted} opacity={0.6} rx={3} />
          {[low, high].map((g) => (
            <G key={g}>
              <Line x1={0} x2={w - RIGHT} y1={yr(g)} y2={yr(g)} stroke={th.soft} strokeWidth={0.7} strokeDasharray="2 3" />
              <SvgText {...text} x={w - RIGHT + 4} y={yr(g) + 3}>{g}</SvgText>
            </G>
          ))}
          <Path d={path(chart.ma)} fill="none" stroke={th.red} strokeWidth={1.2} strokeDasharray="3 2" />
          <Path d={path(chart.rsi)} fill="none" stroke={th.blue} strokeWidth={1.6} />
          <SvgText {...text} x={0} y={y0 + RSI + 12}>{chart.t[0]}</SvgText>
          <SvgText {...text} x={w - RIGHT} y={y0 + RSI + 12} textAnchor="end">{chart.t[n - 1]}</SvgText>
        </Svg>
      )}
    </View>
  );
});
