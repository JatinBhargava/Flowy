import Ionicons from "@expo/vector-icons/Ionicons";
import { useIsFocused, useScrollToTop } from "expo-router";
import { type ComponentRef, createContext, type ReactElement, type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Animated, BackHandler, Easing, FlatList, KeyboardAvoidingView, Modal, PanResponder, Pressable, RefreshControl, ScrollView, Switch, Text, TextInput, type TextProps, type TextStyle, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TabView } from "react-native-tab-view";
import Svg, { Path } from "react-native-svg";

import { Mark } from "@/components/logo";
import { getLang, tt } from "@/lib/i18n";
import { type Theme, useTheme } from "@/lib/theme";

/*
 * One layout for every page: a fixed head (title, one switch between the page's parts, one row of chips), then a card for
 * each thing. Everything that is not needed on every look is in a sheet. Text starts 16 from its edge; steps of 4.
 */
/** the height of the bar at the bottom, without the phone's own strip */
export const BAR = 64;
export const EDGE = 16;
/** Cards to the screen's edge. */
export const SIDE = 12;
export type Icon = keyof typeof Ionicons.glyphMap;

/** The phone asks for less movement. */
let calm = false;
void AccessibilityInfo.isReduceMotionEnabled().then((v) => (calm = v)).catch(() => {});
AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => (calm = v));

/** Text roles: 28 the one price of a details sheet, 22 page title, 16 heading, 14 what is read first in a row, 12 everything beside it. */
export function T({ s = 14, b, soft, c, round, style, ...p }: TextProps & { s?: 12 | 14 | 16 | 22 | 28; b?: boolean; soft?: boolean; c?: string; /** a title, in the round letters of the logo (Baloo 2, which has Hindi too); never for figures */ round?: boolean }) {
  const th = useTheme();
  const base: TextStyle = { fontSize: s, lineHeight: Math.round(s * (s > 20 ? 1.25 : 1.42)), color: c ?? (soft ? th.soft : th.ink), fontWeight: b ? "600" : "400", fontVariant: ["tabular-nums"] };
  if (round) Object.assign(base, { fontFamily: "Baloo2_700Bold", fontWeight: undefined, fontSize: s + 2, lineHeight: Math.round((s + 2) * (getLang() === "hi" ? 1.6 : 1.35)) });
  return <Text maxFontSizeMultiplier={1.3} style={[base, style]} {...p} />;
}
/** What every card is: no outline, only a soft shadow. */
export const cardOf = (th: Theme) => ({ marginHorizontal: SIDE, borderRadius: 20, backgroundColor: th.card, boxShadow: th.lift });
export const Rule = ({ inset = 0 }: { inset?: number }) => <View style={{ height: 1, marginLeft: inset, backgroundColor: useTheme().border }} />;
export const Dot = ({ c, size = 7 }: { c: string; size?: number }) => <View style={{ width: size, height: size, borderRadius: size, backgroundColor: c }} />;

interface TopProps { title: string; sub?: string; action?: ReactNode; head?: ReactNode }
function Top({ title, sub, action, head }: TopProps) {
  const th = useTheme();
  return (
    <View style={{ paddingTop: useSafeAreaInsets().top, backgroundColor: th.paper, borderBottomWidth: 1, borderBottomColor: th.border }}>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: EDGE, paddingRight: 4, paddingVertical: 4 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T s={22} round accessibilityRole="header">{title}</T>
          {sub ? <T s={12} soft numberOfLines={1}>{sub}</T> : null}
        </View>
        {action}
      </View>
      {head}
    </View>
  );
}
/** The page: its fixed head and, under it, a list or a scroller. */
export function Page({ children, ...top }: TopProps & { children: ReactNode }) {
  return <View style={{ flex: 1, backgroundColor: useTheme().paper }}><Top {...top} />{children}</View>;
}

/** Where a slide is, in pages: 0.5 is halfway from the first to the second. Moves with the finger, off the JS thread. */
export type Slide = Animated.AnimatedInterpolation<number>;
/** 1 on page `i`, 0 on the pages beside it. */
export const near = (at: Slide, i: number) => at.interpolate({ inputRange: [i - 1, i, i + 1], outputRange: [0, 1, 0], extrapolate: "clamp" });
/** A text or icon in two colours, one over the other: the second shows as the slide comes to page `i`. */
export function Lit({ at, i, off, on }: { at: Slide; i: number; off: ReactNode; on: ReactNode }) {
  const lit = near(at, i);
  return (
    <View>
      <Animated.View style={{ opacity: Animated.subtract(1, lit) }}>{off}</Animated.View>
      <Animated.View importantForAccessibility="no-hide-descendants" aria-hidden style={{ position: "absolute", top: 0, bottom: 0, left: -20, right: -20, alignItems: "center", opacity: lit }}>{on}</Animated.View>
    </View>
  );
}

/** A part's own look on the switch: an icon and a short text in place of its words, which stay its name for a screen reader. */
export type TabMark = { icon: Icon | "history"; text: string };
/** A history mark, drawn as Ionicons' outline icons are (512 grid, 32 stroke, round ends): a clock whose ring turns back
 *  on itself. Ionicons has none. */
export function History({ size, color }: { size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 512 512" fill="none" stroke={color} strokeWidth={36} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M96 256A160 160 0 1 1 142.9 369.1" />
      <Path d="M48 208l48 48 48-48" />
      <Path d="M256 168v88l60 44" />
    </Svg>
  );
}
/** The switch between a page's parts, equal widths: solid, so that it is not taken for the filters under it. */
function Switcher<V extends string>({ value, options, marks, at, go }: { value: V; options: readonly (readonly [V, string])[]; marks?: Partial<Record<V, TabMark>>; at: Slide; go: (v: V) => void }) {
  const th = useTheme();
  const w = (useWindowDimensions().width - 2 * SIDE - 8) / options.length;
  const face = (v: V, text: string, c?: string) => {
    const m = marks?.[v];
    return m ? <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>{m.icon === "history" ? <History size={16} color={c ?? th.ink} /> : <Ionicons name={m.icon} size={15} color={c ?? th.ink} />}<T b c={c} numberOfLines={1}>{m.text}</T></View> : <T b c={c} numberOfLines={1}>{text}</T>;
  };
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", marginHorizontal: SIDE, marginBottom: 8, padding: 4, borderRadius: 14, backgroundColor: th.muted }}>
      <Animated.View style={{ position: "absolute", top: 4, left: 4, width: w, height: 38, borderRadius: 10, backgroundColor: th.brand, transform: [{ translateX: Animated.multiply(at, w) }] }} />
      {options.map(([v, text], i) => (
        <Pressable key={v} accessibilityRole="tab" accessibilityLabel={marks?.[v] ? text : undefined} aria-selected={v === value} onPress={() => go(v)} hitSlop={{ top: 6, bottom: 4 }} style={({ pressed }) => ({ width: w, height: 38, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.7 : 1 })}>
          <Lit at={at} i={i} off={face(v, text)} on={face(v, text, th.onBrand)} />
        </Pressable>
      ))}
    </View>
  );
}
/** A page in parts beside each other, under one switch: they slide under the finger, and after the last comes the next page. */
export function Slides<V extends string>({ value, options, marks, onChange, children, head, swipe = true, ...top }: TopProps & { value: V; options: readonly (readonly [V, string])[]; /** icons for some parts on the switch */ marks?: Partial<Record<V, TabMark>>; onChange: (v: V) => void; children: (v: V) => ReactElement; /** false: the parts change only from the switch (a page with its own sideways swipe) */ swipe?: boolean }) {
  const { width } = useWindowDimensions();
  return (
    <TabView swipeEnabled={swipe} lazy lazyPreloadDistance={1} style={{ flex: 1, backgroundColor: useTheme().paper }} initialLayout={{ width }} navigationState={{ index: options.findIndex(([v]) => v === value), routes: options.map(([key]) => ({ key })) }}
      renderTabBar={({ position, jumpTo }) => <Top {...top} head={<><Switcher value={value} options={options} marks={marks} at={position} go={jumpTo} />{head}</>} />}
      renderScene={({ route }) => children(route.key as V)} onIndexChange={(i) => onChange(options[i][0])} />
  );
}

/** One scrolling row of chips under the tabs. The tabs don't swipe (see (tabs)/_layout.tsx), so only the row moves. */
export function Chips({ children }: { children: ReactNode }) {
  return (
  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: SIDE, paddingTop: 4, paddingBottom: 12, gap: 8, alignItems: "center" }}>{children}</ScrollView>
  );
}
export function Chip({ text, on, onPress, icon, end, label, tall, role = "button" }: { text: string; on?: boolean; onPress: () => void; icon?: Icon; end?: Icon; label?: string; tall?: boolean; role?: "button" | "radio" | "checkbox" }) {
  const th = useTheme();
  const c = on ? th.brand : th.ink;
  return (
    <Pressable accessibilityRole={role} accessibilityLabel={label} aria-checked={role === "button" ? undefined : !!on} onPress={onPress} hitSlop={tall ? 4 : { top: 8, bottom: 8 }}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 5, height: tall ? 40 : 32, paddingHorizontal: tall ? 14 : 12, borderRadius: 999, borderWidth: 1, borderColor: on ? th.brand : th.border, backgroundColor: on ? th.brandBg : th.card, opacity: pressed ? 0.6 : 1 })}>
      {icon && <Ionicons name={icon} size={14} color={c} />}
      <T s={tall ? 14 : 12} b={on} c={c}>{text}</T>
      {end && <Ionicons name={end} size={12} color={c} />}
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, dot }: { icon: Icon; label: string; onPress: () => void; dot?: boolean }) {
  const th = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} android_ripple={{ color: th.muted, borderless: true, radius: 22 }} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name={icon} size={21} color={th.ink} />
      {dot && <View style={{ position: "absolute", top: 11, right: 11, borderWidth: 2, borderColor: th.paper, borderRadius: 9 }}><Dot c={th.brand} size={8} /></View>}
    </Pressable>
  );
}

function useRefresh(refresh?: () => Promise<unknown>) {
  const th = useTheme();
  const [busy, setBusy] = useState(false);
  if (!refresh) return undefined;
  const pull = async () => {
    setBusy(true);
    await refresh();
    setBusy(false);
  };
  return <RefreshControl refreshing={busy} onRefresh={pull} tintColor={th.soft} colors={[th.brand]} progressBackgroundColor={th.card} />;
}
/** Grey rows in the shape of the real ones while the first answer is on its way. */
function Waiting() {
  const th = useTheme();
  const bar = (width: number, height: number) => <View style={{ width, height, borderRadius: 6, backgroundColor: th.muted }} />;
  return (
    <View accessible accessibilityLabel={tt("Loading…")}>
      {[96, 120, 80, 104, 88, 112, 92].map((w) => (
        <View key={w} style={{ ...cardOf(th), marginBottom: 8, padding: 14, gap: 10 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>{bar(w, 16)}{bar(80, 16)}</View>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>{bar(72, 12)}{bar(48, 12)}</View>
        </View>
      ))}
    </View>
  );
}
/** Nothing to list: why, and the way on. No icon: nothing is wrong, the panda sleeps. */
export function Empty({ icon, text, action, onAction }: { icon?: Icon; text: string; action?: string; onAction?: () => void }) {
  const th = useTheme();
  return (
    <View style={{ alignItems: "center", gap: 16, paddingHorizontal: 40, paddingVertical: 56 }}>
      {icon ? <Ionicons name={icon} size={32} color={th.soft} /> : <Mark size={72} breathe />}
      <T soft style={{ textAlign: "center" }}>{text}</T>
      {action && onAction && <Button quiet text={action} onPress={onAction} />}
    </View>
  );
}
/** Stocks on one page of a list (user, 24 Dec 2026: "7 stocks per page pagination in app"). */
export const PAGE = 7;
/** "1–7 of 22" and the way to the pages before and after. It stays under the list, so the buttons never move from under the finger. */
function Pages({ at, total, go }: { at: number; total: number; go: (page: number) => void }) {
  const th = useTheme();
  const last = Math.ceil(total / PAGE) - 1;
  const step = (icon: Icon, label: string, to: number, off: boolean) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} aria-disabled={off} disabled={off} onPress={() => go(to)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} android_ripple={{ color: th.brandBg, borderless: true, radius: 18 }}
      style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: th.border, backgroundColor: th.card, alignItems: "center", justifyContent: "center", opacity: off ? 0.4 : 1 }}>
      <Ionicons name={icon} size={18} color={th.ink} />
    </Pressable>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: EDGE, paddingVertical: 5, borderTopWidth: 1, borderTopColor: th.border, backgroundColor: th.paper }}>
      <T soft style={{ flex: 1 }} accessibilityLiveRegion="polite">{tt("{0} of {1}", { 0: `${at * PAGE + 1}–${Math.min(total, (at + 1) * PAGE)}`, 1: total })}</T>
      {step("chevron-back", tt("Previous page"), at - 1, at === 0)}
      <T b style={{ minWidth: 64, textAlign: "center" }}>{`${at + 1} / ${last + 1}`}</T>
      {step("chevron-forward", tt("Next page"), at + 1, at === last)}
    </View>
  );
}
/** The gap under a card of a list. */
export const GAP = 6;
/** How tall a card in a paged list is at least, so that PAGE of them fill the screen exactly: no gap that looks like a missing card (user, 24 Dec 2026). 0: as tall as its content. */
export const CardHeight = createContext(0);
/** the room for the cards, of the last list drawn: the next one starts with the right height */
let lastRoom = 0;
/** A long list: only the rows on screen are drawn. With `paged` it comes PAGE at a time, and a new `paged` text (another filter or sort) starts at the first page again; new prices leave the page as it is. */
export function Rows<X>({ data, row, id, refresh, before, loading, empty, paged }: { paged?: string; data: X[]; row: (x: X) => ReactElement; id: (x: X) => string; refresh?: () => Promise<unknown>; before?: ReactElement; loading?: boolean; empty: ReactElement }) {
  const list = useRef<FlatList<X>>(null);
  useScrollToTop(list); // a tap on the open tab goes back to the top
  const [page, setPage] = useState({ of: paged, at: 0 });
  if (page.of !== paged) setPage({ of: paged, at: 0 });
  const at = Math.max(0, Math.min(page.at, Math.ceil(data.length / PAGE) - 1)); // fewer stocks than before
  // the list stays where it is scrolled to (user, 24 Dec 2026: "when i am chaning page it jump to top")
  const go = (to: number) => setPage({ of: paged, at: to });
  const many = paged != null && data.length > PAGE;
  const [view, setView] = useState(0);
  const [head, setHead] = useState(0);
  const room = view ? view - (before ? head : 0) - 8 - GAP : lastRoom; // GAP more at the foot: the same air as above
  useEffect(() => {
    if (paged != null && view) lastRoom = room;
  }, [paged, view, room]);
  // a tall head (today's orders) leaves less: then the cards are as slim as they can be and the list scrolls
  const card = paged == null ? 0 : Math.min(96, Math.max(0, Math.floor(room / PAGE) - GAP));
  return (
    <CardHeight value={card}>
    <View style={{ flex: 1 }}>
    <FlatList ref={list} style={{ flex: 1 }} onLayout={(e) => setView(e.nativeEvent.layout.height)} data={many ? data.slice(at * PAGE, (at + 1) * PAGE) : data} keyExtractor={id} renderItem={({ item }) => row(item)} refreshControl={useRefresh(refresh)} ListHeaderComponent={before && <View onLayout={(e) => setHead(e.nativeEvent.layout.height)}>{before}</View>}
      ListEmptyComponent={loading ? <Waiting /> : empty} contentContainerStyle={{ paddingTop: paged == null ? SIDE : 8, paddingBottom: paged == null ? 32 : GAP }} initialNumToRender={PAGE} maxToRenderPerBatch={PAGE} windowSize={7} keyboardShouldPersistTaps="handled" />
    {many && <Pages at={at} total={data.length} go={go} />}
    </View>
    </CardHeight>
  );
}
export function Scroll({ refresh, children }: { refresh?: () => Promise<unknown>; children: ReactNode }) {
  const page = useRef<ComponentRef<typeof ScrollView>>(null);
  useScrollToTop(page);
  return <ScrollView ref={page} refreshControl={useRefresh(refresh)} contentContainerStyle={{ paddingBottom: 32 }}>{children}</ScrollView>;
}
/** A heading between groups of rows: more room above than below. */
export const Head = ({ title, note, end, slim }: { /** right above a page of a list */ slim?: boolean; title: string; note?: string; end?: ReactNode }) => (
  <View style={{ paddingHorizontal: EDGE, paddingTop: slim ? 0 : 20, paddingBottom: slim ? 5 : 8 }}>
    <View style={{ flexDirection: "row", gap: 12 }}><T b accessibilityRole="header" style={{ flex: 1 }}>{title}</T>{end}</View>
    {note ? <T s={12} soft>{note}</T> : null}
  </View>
);
/** One card. */
export function Block({ children, pad = true, gap = 12 }: { children: ReactNode; pad?: boolean; gap?: number }) {
  const th = useTheme();
  return <View style={{ ...cardOf(th), overflow: "hidden", padding: pad ? EDGE : 0, gap }}>{children}</View>;
}
export const Note = ({ children }: { children: ReactNode }) => <T s={12} soft style={{ paddingHorizontal: EDGE, paddingTop: 12 }}>{children}</T>;

/** Label over value, in equal columns, so the same figure sits under itself in every row. */
export type Cell = readonly [label: string, value: string, colour?: string];
export function Cells({ cells, cols = 3, quiet }: { cells: (Cell | null | false | undefined)[]; cols?: number; /** on a card, where the name and price come first */ quiet?: boolean }) {
  const th = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 8 }}>
      {cells.filter((x): x is Cell => !!x).map(([label, value, c]) => (
        <View key={label} style={{ width: `${100 / cols}%`, paddingRight: 8 }}><T s={12} soft numberOfLines={1}>{label}</T><T s={14} b={!quiet} c={c ?? (quiet ? th.quiet : undefined)}>{value}</T></View>
      ))}
    </View>
  );
}

export function SideTag({ long }: { long: boolean }) {
  const th = useTheme();
  const c = long ? th.gain : th.loss;
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}><Ionicons name={long ? "arrow-up" : "arrow-down"} size={12} color={c} /><T s={12} b c={c}>{long ? tt("Buy") : tt("Sell")}</T></View>;
}

export function Button({ text, onPress, quiet, busy, buy }: { text: string; onPress: () => void; quiet?: boolean; busy?: boolean; /** green: it buys with real money */ buy?: boolean }) {
  const th = useTheme();
  return (
    <Pressable accessibilityRole="button" disabled={busy} onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed || busy ? 0.6 : 1, minHeight: 48, justifyContent: "center", alignItems: "center", paddingHorizontal: 20, borderRadius: 14, backgroundColor: quiet ? th.card : buy ? th.gain : th.brand, borderWidth: 1, borderColor: quiet ? th.border : buy ? th.gain : th.brand })}>
      <T b c={quiet ? th.ink : buy ? th.card : th.onBrand}>{text}</T>
    </Pressable>
  );
}

/** One line that opens what is under it. */
export function Fold({ label, end, children }: { label: string; /** said beside it while closed too */ end?: ReactNode; children: ReactNode }) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, opacity: pressed ? 0.6 : 1 })}>
        <T b style={{ flex: 1 }}>{label}</T>{end}<Turn open={open} c={th.soft} />
      </Pressable>
      {open && <Reveal>{children}</Reveal>}
    </View>
  );
}
/** The arrow of a thing that opens in place: it turns over. */
export function Turn({ open, c }: { open: boolean; c: string }) {
  const [t] = useState(() => new Animated.Value(open ? 1 : 0));
  useEffect(() => Animated.timing(t, { toValue: open ? 1 : 0, duration: calm ? 0 : 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(), [open, t]);
  return <Animated.View style={{ transform: [{ rotate: t.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "180deg"] }) }] }}><Ionicons name="chevron-down" size={16} color={c} /></Animated.View>;
}
/** What was opened slides out from under its line. */
export function Reveal({ children }: { children: ReactNode }) {
  const [t] = useState(() => new Animated.Value(0));
  useEffect(() => Animated.timing(t, { toValue: 1, duration: calm ? 0 : 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(), [t]);
  return <Animated.View style={{ opacity: t, transform: [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }) }] }}>{children}</Animated.View>;
}

/** A chip that opens a short list at the thumb: one tap chooses and closes it. */
export function Pick<V extends string>({ title, text, icon, on, value, options, onChange, more, onMore }: {
  title: string; text: string; icon?: Icon; on?: boolean; value: V; options: readonly (readonly [value: V, label: string, note?: string])[]; onChange: (v: V) => void; /** the last line: the full filters */ more?: string; onMore?: () => void;
}) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  const line = (key: string, label: string, chosen: boolean, press: () => void, end?: Icon, note?: string) => (
    <Pressable key={key} accessibilityRole={end ? "button" : "radio"} aria-checked={end ? undefined : chosen} onPress={() => { setOpen(false); press(); }}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingHorizontal: 14, paddingVertical: note ? 10 : 0, borderRadius: 14, backgroundColor: chosen || pressed ? th.brandBg : th.card })}>
      <View style={{ flex: 1, minWidth: 0 }}><T s={16} b={chosen} c={chosen ? th.brand : end ? th.soft : th.ink}>{label}</T>{note ? <T s={12} soft>{note}</T> : null}</View>
      {(chosen || end) && <Ionicons name={end ?? "checkmark"} size={18} color={end ? th.soft : th.brand} />}
    </Pressable>
  );
  return (
    <>
      <Chip text={text} label={`${title}: ${text}`} icon={icon} on={on} end="chevron-down" onPress={() => setOpen(true)} />
      <Sheet open={open} title={title} onClose={() => setOpen(false)}>
        <View style={{ gap: 2, marginHorizontal: -8, marginVertical: -8 }}>
          {options.map(([v, label, note]) => line(v, label, v === value, () => onChange(v), undefined, note))}
          {more && onMore && line("#more", more, false, onMore, "options-outline")}
        </View>
      </Sheet>
    </>
  );
}

// ---- the sheet: a page's filters, or one row's details

/** What a sheet holds: it scrolls, and the buttons at its foot stay under the thumb. */
export function SheetBody({ foot, children }: { foot?: ReactNode; children: ReactNode }) {
  const th = useTheme();
  const { bottom } = useSafeAreaInsets();
  const end = Math.max(bottom, EDGE);
  return (
    <>
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: EDGE, paddingBottom: foot ? EDGE : end + 8, gap: 20 }}>{children}</ScrollView>
      {foot && <View style={{ flexDirection: "row", gap: 12, padding: EDGE, paddingTop: 12, paddingBottom: end, borderTopWidth: 1, borderTopColor: th.border }}>{foot}</View>}
    </>
  );
}

/** Slides up over the page; closes by the cross, the dark part, Android's back, or a pull on its head. */
export function Sheet({ open, title, sub, onClose, onReset, done, foot, raw, children }: { open: boolean; title: string; sub?: string; onClose: () => void; onReset?: () => void; /** the button at the foot */ done?: string; /** other buttons at the foot */ foot?: ReactNode; /** the children bring their own SheetBody */ raw?: boolean; children: ReactNode }) {
  const th = useTheme();
  const { top } = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [y] = useState(() => new Animated.Value(1)); // 1: below the screen, 0: in place
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  useEffect(() => {
    if (!shown) return;
    let gone = false;
    void AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((still) => {
      if (gone) return;
      Animated.timing(y, { toValue: open ? 0 : 1, duration: still ? 0 : open ? 280 : 180, easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => finished && !open && setShown(false));
    });
    return () => {
      gone = true;
    };
  }, [open, shown, y]);
  const pull = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && g.dy > Math.abs(g.dx),
    onPanResponderMove: (_, g) => y.setValue(Math.max(0, g.dy / height)),
    onPanResponderRelease: (_, g) => (g.dy > 90 || g.vy > 0.8 ? onClose() : Animated.spring(y, { toValue: 0, bounciness: 0, useNativeDriver: true }).start()),
    onPanResponderTerminate: () => Animated.spring(y, { toValue: 0, bounciness: 0, useNativeDriver: true }).start(),
  }), [height, onClose, y]);
  return (
    <Modal visible={shown} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: "flex-end", paddingTop: top + 40 }}>
        <Animated.View style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: th.shade, opacity: y.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }}>
          <Pressable accessibilityLabel={tt("Close")} onPress={onClose} style={{ flex: 1 }} />
        </Animated.View>
        <Animated.View style={{ flexShrink: 1, backgroundColor: th.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, transform: [{ translateY: Animated.multiply(y, height) }] }}>
          <View {...pull.panHandlers}>
            <View style={{ alignSelf: "center", width: 36, height: 4, borderRadius: 4, marginTop: 8, backgroundColor: th.track }} />
            <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: EDGE, paddingRight: 4, minHeight: 56 }}>
              <View style={{ flex: 1, minWidth: 0 }}><T s={16} round accessibilityRole="header">{title}</T>{sub ? <T s={12} soft numberOfLines={1}>{sub}</T> : null}</View>
              <IconButton icon="close" label={tt("Close")} onPress={onClose} />
            </View>
            <Rule />
          </View>
          {raw ? children : <SheetBody foot={done ? <>{onReset && <View style={{ flex: 1 }}><Button quiet text={tt("Reset")} onPress={onReset} /></View>}<View style={{ flex: 2 }}><Button text={done} onPress={onClose} /></View></> : foot}>{children}</SheetBody>}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
export const Group = ({ label, note, children }: { label: string; note?: string; children: ReactNode }) => (
  <View style={{ gap: 8 }}><View><T b>{label}</T>{note ? <T s={12} soft>{note}</T> : null}</View>{children}</View>
);
export const Wrap = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
export function Choice<V extends string>({ value, options, onChange }: { value: V; options: readonly (readonly [V, string])[]; onChange: (v: V) => void }) {
  return <Wrap>{options.map(([v, text]) => <Chip key={v} tall role="radio" text={text} on={v === value} onPress={() => onChange(v)} />)}</Wrap>;
}
/** A number with its unit. The text is kept as typed ("1."), the number is passed on as it is typed. */
export function NumberBox({ label, bare, value, unit, onChange, empty }: { label: string; /** the heading above says it already */ bare?: boolean; value: number; unit?: string; onChange: (v: number) => void; /** what 0 means, shown when nothing is typed */ empty?: string }) {
  const th = useTheme();
  const [text, setText] = useState<string>();
  const shown = value === 0 && empty ? "" : String(value);
  return (
    <View style={{ flex: 1, minWidth: 130, gap: 4 }}>
      {!bare && <T s={12} soft>{label}</T>}
      <View style={{ flexDirection: "row", alignItems: "center", height: 48, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: th.border, backgroundColor: th.paper }}>
        <TextInput accessibilityLabel={label} keyboardType="decimal-pad" maxLength={9} value={text ?? shown} placeholder={empty} placeholderTextColor={th.soft} selectionColor={th.brand}
          onChangeText={(v) => { setText(v); const n = Number(v.replace(",", ".")); if (Number.isFinite(n) && n >= 0) onChange(n); }} onBlur={() => setText(undefined)}
          style={{ flex: 1, minWidth: 0, padding: 0, fontSize: 16, color: th.ink }} />
        {unit ? <T soft>{unit}</T> : null}
      </View>
    </View>
  );
}
export function Toggle({ label, note, value, onChange }: { label: string; note?: string; value: boolean; onChange: (v: boolean) => void }) {
  const th = useTheme();
  return (
    <Pressable accessibilityRole="switch" aria-checked={value} onPress={() => onChange(!value)} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 }}>
      <View style={{ flex: 1 }}><T b>{label}</T>{note ? <T s={12} soft>{note}</T> : null}</View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: th.brand, false: th.track }} thumbColor="#ffffff" importantForAccessibility="no" />
    </Pressable>
  );
}
/** The search, over a page and its filters: what matches is shown again at every letter. The phone's back button closes it. */
export function Search<X>({ label, hint, find, id, row, onClose }: { label: string; /** before anything is typed */ hint: string; find: (typed: string) => X[]; id: (x: X) => string; row: (x: X) => ReactElement; onClose: () => void }) {
  const th = useTheme();
  const { top } = useSafeAreaInsets();
  const here = useIsFocused();
  const [q, setQ] = useState("");
  const typed = useDeferredValue(q); // the letter shows at once, the list right after
  const found = useMemo(() => find(typed), [find, typed]);
  useEffect(() => {
    if (!here) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [here, onClose]);
  return (
    <View style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, paddingTop: top, backgroundColor: th.paper }}>
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingLeft: SIDE, paddingRight: 4, borderBottomWidth: 1, borderBottomColor: th.border }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, height: 44, paddingHorizontal: 12, borderRadius: 14, borderWidth: 1, borderColor: th.border, backgroundColor: th.card }}>
          <Ionicons name="search" size={16} color={th.soft} />
          <TextInput autoFocus accessibilityLabel={label} placeholder={label} placeholderTextColor={th.soft} selectionColor={th.brand} autoCapitalize="characters" autoCorrect={false} returnKeyType="search" value={q} onChangeText={setQ} style={{ flex: 1, minWidth: 0, padding: 0, fontSize: 16, color: th.ink }} />
        </View>
        <IconButton icon="close" label={tt("Close")} onPress={onClose} />
      </View>
      <Rows data={found} id={id} row={row} before={found.length ? <View style={{ marginTop: -SIDE, paddingBottom: 8 }}><Note>{tt("{0} found · filters are not used here", { 0: found.length })}</Note></View> : undefined}
        empty={<Empty text={typed.trim() ? tt("No stock named {0} today.", { 0: typed.trim().toUpperCase() }) : hint} />} />
    </View>
  );
}
