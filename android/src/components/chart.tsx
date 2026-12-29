import { type ComponentRef, memo, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from "react-native-svg";

import type { Frame, Sig } from "@/lib/boards";
import { later, pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { trendLines } from "@/lib/trend-lines";

const GAP = 12;
const FOOT = 16;
/** the room at the right for the prices */
export const RIGHT = 44;

type Chart = Frame["chart"];
/** When the candle that starts at `hm` ends. The day's last one is short: 15:15 to 15:30 at 30 minutes, 13:15 to 15:30 at 4 hours. */
const endOf = (hm: string, minutes: number) => (minutes >= 240 && hm >= "13:15" ? "15:30" : later(hm, minutes) > "15:30" ? "15:30" : later(hm, minutes));
/** The latest signal on the chart. */
export const lastMark = (c: Chart) => c.marks.reduce<Chart["marks"][number] | undefined>((a, m) => (!a || m[0] > a[0] ? m : a), undefined);
/** The candle of the `i`th latest signal: sent with it, or found on the chart (its marks are the same signals, oldest first). */
export function signalCandle(f: Frame, i: number) {
  const s = f.signals[i];
  const m = f.chart.marks[f.chart.marks.length - 1 - i];
  const [o, h, l] = s?.ohl ?? (m ? [f.chart.o[m[0]], f.chart.h[m[0]], f.chart.l[m[0]]] : []);
  return s && o != null ? { o, h: h!, l: l!, c: s.close ?? s.price } : undefined;
}
/** One candle, with its start and end ("22 Dec 12:45–13:00"): a signal comes at the end. */
export const candleOf = (c: Chart, i: number, minutes: number) => ({ t: minutes === 1440 ? c.t[i] : `${c.t[i]}–${endOf(c.t[i].slice(-5), minutes)}`, o: c.o[i], h: c.h[i], l: c.l[i], c: c.c[i], rsi: c.rsi[i], fast: c.fast?.[i], slow: c.slow?.[i], macd: c.macd?.[i], sig: c.macd_sig?.[i] });

/**
 * Candles with the Buy / Sell marks and today's target and SL, and below them RSI 14 (blue) with its smoothed line.
 * `slide` (user, 23 Dec 2026: "make chart slidable in app"): that many candles fill the width and a finger slides back to the
 * older ones; it opens on the newest, and stays there as new candles come while it is there. The prices at the right stay put.
 * `trend`: the RSI's falling and rising trend lines, a triangle where it broke one (lib/trend-lines.ts).
 * `onPick`: a tap on a candle reads it.
 */
export const IndexChart = memo(function IndexChart({ chart, plan, low, high, height = 290, trend, sel, slide, onPick }: { chart: Chart; plan?: Sig; low: number; high: number; height?: number; trend?: boolean; /** the candle being read */ sel?: number; /** candles on the screen at once */ slide?: number; onPick?: (i: number) => void }) {
  const th = useTheme();
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const atEnd = useRef(true);
  const MACD = chart.macd ? Math.round((height - GAP - FOOT) * 0.2) : 0; // its own strip under the RSI's, 6 apart
  const RSI = Math.round((height - GAP - FOOT) * (MACD ? 0.26 : 0.35));
  const PRICE = height - GAP - FOOT - RSI - (MACD ? MACD + 6 : 0);
  const [w, setW] = useState(0);
  const [from, setFrom] = useState<number>(); // the first candle in sight; none: the newest are
  const n = chart.c.length;
  const right = plan?.sl != null ? RIGHT : 20; // without a plan only the two RSI limits stand there
  const plotW = Math.max(w - right, 0);
  const sliding = !!slide && n > slide;
  const step = plotW / Math.max(sliding ? slide : n, 1);
  const full = step * n;
  const x = (i: number) => (i + 0.5) * step;
  const lv = plan?.sl != null && plan.target != null ? [plan.sl, plan.target] : [];
  // the prices fill the height with the candles in sight, not with older ones off the screen (user: "15 min chart not using full screen")
  const first = sliding ? Math.min(from ?? n, n - slide) : 0;
  const seen = (a: number[]) => (sliding ? a.slice(first, first + slide + 1) : a);
  const emas = [...seen(chart.fast ?? []), ...seen(chart.slow ?? [])];
  const lo = Math.min(...seen(chart.l), ...lv, ...emas);
  const hi = Math.max(...seen(chart.h), ...lv, ...emas);
  const y = (v: number) => 20 + (1 - (v - lo) / (hi - lo || 1)) * (PRICE - 36); // 20 at the top: room for "Sell" over the highest candle
  const y0 = PRICE + GAP;
  // the SL and target names at the right, each two lines high: moved apart where the levels are close
  const yl = lv.map(y);
  const near = yl.length === 2 ? 23 - Math.abs(yl[0] - yl[1]) : 0;
  if (near > 0) {
    const up = yl[0] < yl[1] ? 0 : 1;
    yl[up] = Math.max(8, yl[up] - near / 2);
    yl[1 - up] = yl[up] + 23;
  }
  const yr = (v: number) => y0 + (1 - v / 100) * RSI;
  const mTop = y0 + RSI + 6;
  const base = MACD ? mTop + MACD : y0 + RSI;
  const mMax = MACD ? Math.max(...seen(chart.macd!).map(Math.abs), ...seen(chart.macd_sig!).map(Math.abs)) || 1 : 1;
  const ym = (v: number) => mTop + MACD / 2 - (v / mMax) * (MACD / 2 - 3); // 0 in the middle
  const bars = (up: boolean) => (chart.macd ?? []).map((v, i) => {
    const d = v - chart.macd_sig![i];
    const b = Math.max(step * 0.33, 0.6);
    return d >= 0 === up ? `M${x(i) - b},${ym(0)}h${2 * b}V${ym(d)}h${-2 * b}Z` : "";
  }).join("");
  const path = (a: (number | null)[], yr: (v: number) => number) => a.map((v, i) => (v == null ? "" : `${i === 0 || a[i - 1] == null ? "M" : "L"}${x(i).toFixed(1)},${yr(v).toFixed(1)}`)).join("");
  const candles = (up: boolean) =>
    chart.c.map((c, i) => {
      if (c >= chart.o[i] !== up) return "";
      const b = Math.max(step * 0.33, 0.6);
      const t = y(Math.max(c, chart.o[i]));
      const e = Math.max(y(Math.min(c, chart.o[i])), t + 0.8);
      return `M${x(i)},${y(chart.h[i])}V${y(chart.l[i])}M${x(i) - b},${t}h${2 * b}V${e}h${-2 * b}Z`;
    }).join("");
  const text = { fontSize: 10, fill: th.soft };
  // times under the candles, about one every 64 points; the day where it changes ("23 Dec")
  const every = Math.max(1, Math.ceil(64 / Math.max(step, 0.1)));
  const ticks: [number, string][] = [];
  for (let i = 0; i < n; i += every) {
    const day = chart.t[i].slice(0, 6);
    const prev = ticks.length ? chart.t[ticks[ticks.length - 1][0]].slice(0, 6) : "";
    if (x(i) + 16 < full) ticks.push([i, day !== prev ? day : chart.t[i].slice(-5)]);
  }
  const plot = (
    <Svg width={full} height={height}>
      {sel != null && <Rect x={x(sel) - Math.max(step, 6) / 2} y={0} width={Math.max(step, 6)} height={base} fill={th.brand} opacity={0.18} rx={3} />}
      {(["gain", "loss"] as const).map((k) => <Path key={k} d={candles(k === "gain")} fill={th[k]} stroke={th[k]} strokeWidth={0.8} />)}
      {chart.slow && <Path d={path(chart.slow, y)} fill="none" stroke={th.ink} strokeWidth={1.2} strokeDasharray="4 3" />}
      {chart.fast && <Path d={path(chart.fast, y)} fill="none" stroke={th.blue} strokeWidth={1.5} />}
      {lv.map((v, k) => <Line key={k} x1={0} x2={full} y1={y(v)} y2={y(v)} stroke={k ? th.gain : th.loss} strokeWidth={1} />)}
      {chart.marks.map(([i, side, state]) => {
        const buy = side === "buy";
        // a cancelled one is only a faded arrow and a cross: several can fall within a few candles, and words would overlap
        const at = buy ? y(chart.l[i]) + 3 : y(chart.h[i]) - 3;
        // two of a side close together: only the later one has its word, the other keeps its arrow
        const beside = state !== "cancelled" && chart.marks.some(([j, sd, st]) => sd === side && st !== "cancelled" && j > i && x(j) - x(i) < 26 && Math.abs(buy ? y(chart.l[j]) - y(chart.l[i]) : y(chart.h[j]) - y(chart.h[i])) < 11);
        return (
          <G key={`${i}${side}`} opacity={state === "cancelled" ? 0.6 : 1}>
            <Path d={`M${x(i)},${at}l-4,${buy ? 6 : -6}h8z`} fill={th.ink} />
            {!beside && <SvgText x={x(i)} y={buy ? at + 15 : at - 8} fontSize={9} fontWeight="600" fill={th.ink} textAnchor={x(i) > full - 24 ? "end" : x(i) < 12 ? "start" : "middle"}>{state === "cancelled" ? "✕" : `${buy ? tt("Buy") : tt("Sell")}${state === "waiting" ? " …" : ""}`}</SvgText>}
          </G>
        );
      })}
      <Rect x={0} y={y0} width={full} height={RSI} fill={th.muted} opacity={0.6} rx={3} />
      {[low, high].map((g) => <Line key={g} x1={0} x2={full} y1={yr(g)} y2={yr(g)} stroke={th.soft} strokeWidth={0.7} strokeDasharray="2 3" />)}
      <Path d={path(chart.ma, yr)} fill="none" stroke={th.red} strokeWidth={1.2} strokeDasharray="3 2" />
      <Path d={path(chart.rsi, yr)} fill="none" stroke={th.blue} strokeWidth={1.6} />
      {trend && trendLines(chart.rsi).map((ln) => {
        const up = ln.kind === "falling"; // the way it breaks
        const by = yr(chart.rsi[ln.end] ?? ln.vEnd) + (up ? -4 : 4);
        return (
          <G key={ln.kind}>
            <Line x1={x(ln.i1)} y1={yr(ln.v1)} x2={x(ln.end)} y2={yr(ln.vEnd)} stroke={th.ink} strokeWidth={1.4} strokeLinecap="round" />
            {[[ln.i1, ln.v1], [ln.i2, ln.v2]].map(([i, v]) => <Circle key={i} cx={x(i)} cy={yr(v)} r={2.2} fill={th.ink} />)}
            {ln.broken && <Path d={`M${x(ln.end)},${by + (up ? -7 : 7)}l-4.5,${up ? 7 : -7}h9z`} fill={up ? th.gain : th.loss} stroke={th.card} strokeWidth={1} />}
          </G>
        );
      })}
      {MACD > 0 && (
        <G>
          <Rect x={0} y={mTop} width={full} height={MACD} fill={th.muted} opacity={0.6} rx={3} />
          <Line x1={0} x2={full} y1={ym(0)} y2={ym(0)} stroke={th.soft} strokeWidth={0.7} strokeDasharray="2 3" />
          {(["gain", "loss"] as const).map((k) => <Path key={k} d={bars(k === "gain")} fill={th[k]} opacity={0.45} />)}
          <Path d={path(chart.macd_sig!, ym)} fill="none" stroke={th.red} strokeWidth={1.2} strokeDasharray="3 2" />
          <Path d={path(chart.macd!, ym)} fill="none" stroke={th.blue} strokeWidth={1.6} />
        </G>
      )}
      {ticks.map(([i, label]) => <SvgText key={i} {...text} x={i === 0 ? 0 : x(i)} y={base + 12} textAnchor={i === 0 ? "start" : "middle"}>{label}</SvgText>)}
    </Svg>
  );
  const picked = onPick ? <Pressable onPress={(e) => onPick(Math.max(0, Math.min(n - 1, Math.floor(e.nativeEvent.locationX / step))))}>{plot}</Pressable> : plot;
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} accessible accessibilityRole="image" accessibilityLabel={chart.fast ? tt("Candles with EMA 9 and EMA 21, and RSI 14 with its smoothed line") : chart.macd ? tt("Candles with RSI 14 and its smoothed line, and MACD 9/21/9 with its signal line") : tt("Candles with RSI 14 and its smoothed line")}>
      {w > 0 && (
        <View style={{ flexDirection: "row" }}>
          {sliding ? (
            <ScrollView ref={list} horizontal style={{ width: plotW }} showsHorizontalScrollIndicator={false} scrollEventThrottle={64}
              onContentSizeChange={() => atEnd.current && list.current?.scrollToEnd({ animated: false })}
              onScroll={(e) => {
                const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
                atEnd.current = contentOffset.x + layoutMeasurement.width >= contentSize.width - step;
                setFrom(atEnd.current ? undefined : Math.max(0, Math.floor(contentOffset.x / step)));
              }}>
              {picked}
            </ScrollView>
          ) : <View style={{ width: plotW, overflow: "hidden" }}>{picked}</View>}
          <Svg width={right} height={height}>
            {lv.map((v, k) => (
              <G key={k}>
                <SvgText {...text} x={4} y={yl[k] - 1} fill={k ? th.gain : th.loss}>{k ? tt("Target") : tt("SL")}</SvgText>
                <SvgText {...text} x={4} y={yl[k] + 9}>{pts(v).slice(0, -3)}</SvgText>
              </G>
            ))}
            {MACD > 0 && <SvgText {...text} x={4} y={ym(0) + 3}>0</SvgText>}
            {[low, high].map((g) => <SvgText key={g} {...text} x={4} y={yr(g) + 3}>{g}</SvgText>)}
          </Svg>
        </View>
      )}
    </View>
  );
});
