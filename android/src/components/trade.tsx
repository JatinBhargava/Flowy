import Ionicons from "@expo/vector-icons/Ionicons";
import { type ReactNode, useContext, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, useWindowDimensions, View } from "react-native";

import { CardHeight, cardOf, Cells, Dot, GAP, Reveal, Rule, T, Turn } from "@/components/ui";
import { pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { type Theme, useTheme } from "@/lib/theme";

/** What a trade is doing, in one colour each: won, lost, running, waiting for its price, nothing to do. */
export type Mood = "won" | "lost" | "live" | "wait" | "off";
const moodOf = (th: Theme, m: Mood) =>
  ({ won: [th.gainBg, th.gain], lost: [th.lossBg, th.loss], live: [th.blueBg, th.blue], wait: [th.amberBg, th.amberInk], off: [th.muted, th.soft] })[m];

export function Pill({ text, mood }: { text: string; mood: Mood }) {
  const [bg, ink] = moodOf(useTheme(), mood);
  return <View style={{ flexShrink: 1, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: bg }}><T s={12} b c={ink} numberOfLines={1}>{text.charAt(0).toUpperCase() + text.slice(1)}</T></View>;
}

/** The same on a card, softer: a dot in the colour and quiet words; a leaf for a trade that won (`signal`: a buy or sell signal, no trade yet, so never a leaf). */
export function State({ text, mood, signal }: { text: string; mood: Mood; signal?: boolean }) {
  const th = useTheme();
  const c = { won: th.gain, lost: th.loss, live: th.blue, wait: th.amber, off: th.soft }[mood];
  return (
    <View style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 5 }}>
      {mood === "won" && !signal ? <Ionicons name="leaf" size={13} color={c} /> : <Dot c={c} size={7} />}
      <T s={12} c={th.quiet} numberOfLines={1} style={{ flexShrink: 1 }}>{text.charAt(0).toUpperCase() + text.slice(1)}</T>
    </View>
  );
}

export interface Levels { stop: number; entry: number; target: number }
/** Where a price stands between the stop (−1) and the target (+2 when the target is twice the risk), in R. */
export function atR(l: Levels, price: number): number | null {
  const risk = Math.abs(l.entry - l.stop);
  return risk > 0 ? ((l.target >= l.entry ? 1 : -1) * (price - l.entry)) / risk : null;
}

let still = false;
void AccessibilityInfo.isReduceMotionEnabled().then((v) => (still = v)).catch(() => {});

/**
 * The trade as a line, always read left to right: stop, entry, target, for a buy and a sell alike. The dot is the price; the
 * coloured part is what the trade has made or lost; the notch is the entry. `r` null: no dot. When the price of the same trade
 * moves, both glide there, off the JS thread; a new list or filter draws them in place at once.
 */
export function Track({ levels, r, best, running, big }: { levels: Levels; r: number | null; /** the closest it came to the target, in R: light green up to there, ending in a tick */ best?: number | null; /** false: not in the trade, the dot is only the price */ running: boolean; big?: boolean }) {
  const th = useTheme();
  const risk = Math.abs(levels.entry - levels.stop);
  const all = risk > 0 ? Math.abs(levels.target - levels.stop) / risk : 3;
  const zero = Math.min(99, Math.max(1, 100 / all));
  const pos = r == null ? null : Math.min(100, Math.max(0, (100 * (r + 1)) / all));
  const trade = `${levels.stop} ${levels.entry} ${levels.target}`;
  const [glide] = useState(() => new Animated.Value(0)); // px still to go to the new place
  const width = useRef(0);
  const last = useRef({ trade, pos });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { trade, pos };
    if (still || !width.current || was.trade !== trade || was.pos == null || pos == null || was.pos === pos) return;
    glide.setValue(((was.pos - pos) / 100) * width.current);
    Animated.timing(glide, { toValue: 0, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [glide, trade, pos]);
  const c = !running ? th.soft : (r ?? 0) >= 0 ? th.gain : th.loss;
  const [h, dot] = big ? [8, 18] : [4, 10];
  const up = pos != null && pos >= zero;
  const top = best == null || best <= 0 ? null : Math.min(100, (100 * (Math.max(best, r ?? 0) + 1)) / all);
  const move = { transform: [{ translateX: glide }] };
  return (
    <View onLayout={(e) => (width.current = e.nativeEvent.layout.width)} importantForAccessibility="no-hide-descendants" aria-hidden style={{ height: dot, justifyContent: "center" }}>
      <View style={{ height: h, borderRadius: h, backgroundColor: th.muted }} />
      {top != null && <View style={{ position: "absolute", left: `${zero}%`, width: `${top - zero}%`, height: h, borderRadius: h, backgroundColor: th.gain, opacity: 0.28 }} />}
      {top != null && top < 98 && <View style={{ position: "absolute", left: `${top}%`, marginLeft: -2, width: 2, height: h + 4, borderRadius: 1, backgroundColor: th.gain }} />}
      {running && pos != null && (
        <View style={{ position: "absolute", height: h, left: up ? `${zero}%` : 0, right: up ? 0 : `${100 - zero}%`, borderRadius: h, overflow: "hidden" }}>
          <Animated.View style={[{ position: "absolute", height: h, width: "100%", backgroundColor: c, opacity: 0.45 }, up ? { right: `${(100 * (100 - pos)) / (100 - zero)}%` } : { left: `${(100 * pos) / zero}%` }, move]} />
        </View>
      )}
      <View style={{ position: "absolute", left: `${zero}%`, width: 2, height: h, backgroundColor: th.card }} />
      {pos != null && <Animated.View style={[{ position: "absolute", left: `${pos}%`, marginLeft: pos > 97 ? -dot : pos < 3 ? 0 : -dot / 2, width: dot, height: dot, borderRadius: dot, borderWidth: 2, borderColor: th.card, backgroundColor: c }, move]} />}
    </View>
  );
}

/** The line with its three prices under their marks: the entry's column starts where its mark is. */
export function LevelLine({ levels, r, best, running, delta, words, big }: { levels: Levels; r: number | null; /** the closest price to the target so far */ best?: number | null; running: boolean; delta?: string; words?: { stop: string; entry: string }; big?: boolean }) {
  const th = useTheme();
  const cell = (label: ReactNode, v: number, end?: boolean) => (
    <View style={{ width: "33.33%", alignItems: end ? "flex-end" : "flex-start" }}><T s={12} soft numberOfLines={1}>{label}</T><T s={big ? 16 : 14} b={big} c={big ? undefined : th.quiet}>{pts(v)}</T></View>
  );
  const most = best == null ? null : Math.max(atR(levels, best) ?? 0, r ?? 0);
  const goal = atR(levels, levels.target);
  const part = most == null || !goal ? null : Math.min(100, Math.floor((100 * most) / goal));
  return (
    <View style={{ gap: big ? 8 : 6 }}>
      <Track levels={levels} r={r} best={most} running={running} big={big} />
      <View style={{ flexDirection: "row" }}>
        {cell(words?.stop ?? tt("Stop loss"), levels.stop)}
        {cell(words?.entry ?? tt("Entry"), levels.entry)}
        {cell(`${tt("Target")}${delta ? ` ${delta}` : ""}`, levels.target, true)}
      </View>
      {/* the light green in words; nothing to add once the target is reached */}
      {part != null && part < 100 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {part > 0 && <View style={{ width: 14, height: 4, borderRadius: 2, backgroundColor: th.gain, opacity: 0.4 }} />}
          <T s={12} soft style={{ flexShrink: 1 }}>{part > 0 ? tt("Closest {0} · {1}% of the way", { 0: pts(levels.entry + (levels.target >= levels.entry ? 1 : -1) * most! * Math.abs(levels.entry - levels.stop)), 1: part }) : tt("Never moved toward the target")}</T>
        </View>
      )}
    </View>
  );
}

/**
 * One card of any list, at a glance: who, what it is doing, the price, what it made, and its line. A tap opens the rest under
 * it (`fold`). Slim, so that a page of seven fits a phone with little or no scrolling (user, 24 Dec 2026). At its right edge is the one thing to do with it (`act`), or the arrow. Only the result is in colour.
 */
export function Row({ name, tag, pill, mood, result, resultC, meta, goal, value, valueC, change, changeC, line, act, fold, children }: {
  name: string; tag?: ReactNode; pill: string; mood: Mood; result?: string; resultC?: string; meta?: string; /** `meta` is how far the target is: a flag says so */ goal?: boolean; value: string; valueC?: string; change?: string; changeC?: string;
  line?: { levels: Levels; r: number | null; running: boolean }; /** null: none on this card, though others in the list have one, so its place is kept */ act?: ReactNode; /** drawn only once it is opened */ fold?: () => ReactNode; /** always shown under it */ children?: ReactNode;
}) {
  const th = useTheme();
  const roomy = useWindowDimensions().fontScale <= 1.15;
  const [open, setOpen] = useState(false);
  const end = result ?? change;
  const tall = useContext(CardHeight);
  const air = Math.min(8, Math.max(2, (tall - 60) / 3)); // a taller card: part of the room goes between the words and the line
  return (
    <View style={{ ...cardOf(th), borderRadius: 16, marginBottom: GAP }}>
      <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 12 }}>
        <Pressable accessibilityRole={fold && "button"} aria-expanded={fold ? open : undefined} disabled={!fold} onPress={() => setOpen(!open)} unstable_pressDelay={60}
          style={({ pressed }) => ({ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12, minHeight: tall, paddingLeft: 14, paddingVertical: 6, opacity: pressed ? 0.55 : 1 })}>
          <View style={{ flex: 1, minWidth: 0, gap: air }}>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><T s={16} b numberOfLines={1} style={{ flexShrink: 1 }}>{name}</T>{tag}</View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><State text={pill} mood={mood} />{roomy && meta ? <View accessible accessibilityLabel={goal ? `${tt("Target")} ${meta}` : meta} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>{goal && <Ionicons name="flag-outline" size={11} color={th.soft} />}<T s={12} soft numberOfLines={1}>{meta}</T></View> : null}</View>
              </View>
              <View style={{ alignItems: "flex-end" }}><T s={16} b c={valueC}>{value}</T>{end ? <T s={12} b={!!result} c={result ? resultC : valueC ? th.soft : changeC}>{end}</T> : null}</View>
            </View>
            {line && <Track {...line} />}
          </View>
          {!act && fold && <View style={{ width: act === null ? ACT : 24, alignItems: "center" }}><Turn open={open} c={th.soft} /></View>}
        </Pressable>
        {act && <View style={{ width: ACT, marginLeft: 12 }}>{act}</View>}
      </View>
      {children && <View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 10 }}>{children}</View>}
      {open && fold && <Reveal><View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 14 }}><Rule />{fold()}</View></Reveal>}
    </View>
  );
}
const ACT = 56;
/** The one button on a card. Soft, as there are many under each other; the finger may land around it. */
export function Act({ text, label, onPress, c, bg }: { text: string; label: string; onPress: () => void; c: string; bg: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={{ top: 8, bottom: 8, left: 6, right: 12 }}
      style={({ pressed }) => ({ height: 40, alignItems: "center", justifyContent: "center", paddingHorizontal: 4, borderRadius: 13, backgroundColor: bg, transform: [{ scale: pressed ? 0.92 : 1 }] })}>
      <T b c={c} numberOfLines={1} adjustsFontSizeToFit>{text}</T>
    </Pressable>
  );
}
/** The three prices of a trade, in the order of its line. */
export function Prices({ levels, words, delta }: { levels: Levels; words?: { stop: string; entry: string }; delta?: string }) {
  return <Cells quiet cells={[[words?.stop ?? tt("Stop loss"), pts(levels.stop)], [words?.entry ?? tt("Entry"), pts(levels.entry)], [`${tt("Target")}${delta ? ` ${delta}` : ""}`, pts(levels.target)]]} />;
}

/** Label left, value right, one a line: for reading, in a details sheet. */
export type Pair = readonly [label: string, value: string, colour?: string];
export function Pairs({ title, pairs }: { title?: string; pairs: (Pair | null | false | undefined)[] }) {
  const list = pairs.filter((x): x is Pair => !!x);
  if (!list.length) return null;
  return (
    <View>
      {title && <T b style={{ paddingBottom: 4 }}>{title}</T>}
      {list.map(([label, value, c], i) => (
        <View key={label}>
          {i > 0 && <Rule />}
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 16, minHeight: 40, paddingVertical: 8 }}><T soft style={{ flexShrink: 1 }}>{label}</T><T b c={c} style={{ flexShrink: 1, textAlign: "right" }}>{value}</T></View>
        </View>
      ))}
    </View>
  );
}
/** The first thing in a details sheet: the price, large, and what the trade is doing. */
export function Lead({ value, valueC, change, changeC, pill, mood, result, resultC }: { value: string; valueC?: string; change?: string; changeC?: string; pill: string; mood: Mood; result?: string; resultC?: string }) {
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 10 }}><T s={28} b c={valueC}>{value}</T>{change ? <T s={16} c={changeC}>{change}</T> : null}</View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><Pill text={pill} mood={mood} />{result ? <T s={16} b c={resultC}>{result}</T> : null}</View>
    </View>
  );
}
/** How often signals like this ended at the target, at neither, or at the SL. */
export function OddsBar({ target, sl, bare }: { target: number; sl: number; /** the heading above says it already */ bare?: boolean }) {
  const th = useTheme();
  const [a, b] = [Math.round(target), Math.round(sl)];
  const mid = Math.max(0, 100 - a - b);
  const part = (n: number, c: string) => n > 0 && <View style={{ flex: n, backgroundColor: c }} />;
  return (
    <View style={{ gap: 6 }}>
      {!bare && <T b>{tt("Odds")}</T>}
      <View style={{ flexDirection: "row", gap: 2, height: 8, borderRadius: 8, overflow: "hidden" }}>{part(b, th.loss)}{part(mid, th.track)}{part(a, th.gain)}</View>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}><T s={12}>{tt("Stop loss")} <T s={12} b c={th.loss}>{b}%</T></T><T s={12} soft>{tt("Neither")} {mid}%</T><T s={12}>{tt("Target")} <T s={12} b c={th.gain}>{a}%</T></T></View>
    </View>
  );
}
