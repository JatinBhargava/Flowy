import Ionicons from "@expo/vector-icons/Ionicons";
import { type ComponentRef, type RefObject, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { IndexChart, later, signalCandle } from "@/components/chart";
import { FullChart } from "@/components/full-chart";
import { lightOf } from "@/components/light";
import { atR, LevelLine, OddsBar, Pill } from "@/components/trade";
import { Block, Cells, Dot, EDGE, Fold, Note, Rule, Scroll, SIDE, SideTag, Slides, T } from "@/components/ui";
import { type IndexRow, type Indexes, type Pulse, type Sig, type Tf, readIndex, useBoards } from "@/lib/boards";
import { dm, pct, pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useKept } from "@/lib/kept";
import { useTheme } from "@/lib/theme";

function useOutcome() {
  const th = useTheme();
  return (s: Sig, last: number) => {
    const gain = 100 * (s.side === "buy" ? 1 : -1) * ((s.exit ?? last) / s.price - 1);
    const word = s.sl == null ? "—" : s.hit === "target" ? tt("Target {0}", { 0: s.hit_at }) : s.hit === "sl" ? tt("Stopped {0}", { 0: s.hit_at }) : s.hit === "out" ? tt("Neither") : tt("open");
    return { word, gain: s.sl == null ? null : gain, c: s.hit === "target" ? th.gain : s.hit === "sl" ? th.loss : th.ink };
  };
}

/** The four prices of a candle, on one line. */
function Ohlc({ c }: { c: { o: number; h: number; l: number; c: number } }) {
  const th = useTheme();
  return <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 10 }}>{([["O", "Open", c.o], ["H", "High", c.h], ["L", "Low", c.l], ["C", "Close", c.c]] as const).map(([short, word, v]) => <T key={short} s={12} soft accessibilityLabel={`${tt(word)} ${pts(v)}`}>{short} <T s={12} c={short === "C" ? (c.c >= c.o ? th.gain : th.loss) : th.quiet}>{pts(v)}</T></T>)}</View>;
}

function Light({ x, d, pulse, onPress }: { x: IndexRow; d: Indexes; pulse?: Pulse; onPress?: () => void }) {
  const th = useTheme();
  const { text, side, tf, soon } = lightOf(x, d, pulse);
  const c = soon ? th.amber : side === "buy" ? th.gain : side === "sell" ? th.loss : th.soft;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ flex: 1, flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, opacity: pressed ? 0.7 : 1, backgroundColor: soon ? th.amberBg : side === "buy" ? th.gainBg : side === "sell" ? th.lossBg : th.card })}>
      <View style={{ paddingTop: 5 }}><Dot c={c} size={10} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T b>{x.name}</T>
        <T s={12} soft={!side}>{text}{tf ? ` · ${tt("{0} min", { 0: tf })}` : ""}</T>
      </View>
    </Pressable>
  );
}

function IndexCard({ x, tf, d, pulse }: { x: IndexRow; tf: Tf; d: Indexes; pulse?: Pulse }) {
  const th = useTheme();
  const outcome = useOutcome();
  const [full, setFull] = useState(false);
  const r = readIndex(x, tf, d.low, d.high, pulse);
  if (!r) return null;
  const { f, last, rsi, ma, forming, now } = r;
  const plan = now?.sl != null ? now : undefined;
  const odds = plan && x.odds?.[tf][plan.side];
  const [state, dot] = forming
    ? [forming === "buy" ? tt("Crossing up below 30 now: a buy if this candle ends so") : tt("Crossing down above 70 now: a sell if this candle ends so"), th.amber]
    : now
      ? [now.side === "buy" ? tt("Buy signal at {0}", { 0: now.at }) : tt("Sell signal at {0}", { 0: now.at }), now.side === "buy" ? th.gain : th.loss]
      : [tt("No signal today"), th.soft];
  const res = plan && outcome(plan, last);
  const latest = f.signals[0];
  const k = signalCandle(f, 0);
  return (
    <View style={{ marginTop: 12 }}>
      <Block>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T s={16} b accessibilityRole="header">{x.name}</T>
            <View style={{ flexDirection: "row", gap: 6 }}><View style={{ paddingTop: 5 }}><Dot c={dot} size={6} /></View><T s={12} soft={!now && !forming} style={{ flexShrink: 1 }}>{state}</T></View>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <T s={16} b>{pts(last)}</T>
            {r.chg != null && <T s={12} c={r.chg >= 0 ? th.gain : th.loss}>{pct(r.chg)}</T>}
          </View>
        </View>
        {k && (
          <View style={{ gap: 4 }}>
            <T s={12} soft><T s={12} b>{latest.side === "buy" ? tt("Buy signal candle") : tt("Sell signal candle")}</T> · {latest.today ? tt("today") : dm(latest.day)} {later(latest.at, -Number(tf))}–{latest.at}</T>
            <Ohlc c={k} />
          </View>
        )}
        {plan && res && (
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><SideTag long={plan.side === "buy"} /><Pill text={res.word} mood={plan.hit === "target" ? "won" : plan.hit === "sl" ? "lost" : plan.hit === "out" ? "off" : "live"} /><T b c={(res.gain ?? 0) >= 0 ? th.gain : th.loss}>{pct(res.gain)}</T></View>
            <LevelLine levels={{ stop: plan.sl!, entry: plan.price, target: plan.target! }} r={atR({ stop: plan.sl!, entry: plan.price, target: plan.target! }, plan.exit ?? last)} running />
          </View>
        )}
        {/* only the button opens the full screen; the chart itself slides (user, 23 Dec 2026: "when i click on chart do not make it open") */}
        <View>
          <Pressable accessibilityRole="button" accessibilityLabel={`${tt("Full screen")}: ${x.name}`} onPress={() => setFull(true)} hitSlop={8}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", alignSelf: "flex-end", gap: 6, height: 32, opacity: pressed ? 0.6 : 1 })}><Ionicons name="expand" size={15} color={th.brand} /><T s={12} b c={th.brand}>{tt("Full screen")}</T></Pressable>
          {/* inside the card's padding, so it sits in the middle (user, 23 Dec 2026: "it looks like going in left too much") */}
          <IndexChart chart={f.chart} plan={plan} low={d.low} high={d.high} />
        </View>
        <FullChart name={x.name} tf={tf} chart={f.chart} plan={plan} low={d.low} high={d.high} open={full} onClose={() => setFull(false)} />
        <Cells cells={[["RSI 14", rsi.toFixed(1), rsi < d.low ? th.gain : rsi > d.high ? th.loss : undefined], [tt("Smoothed"), ma.toFixed(1)], r.live ? [tt("Live price"), pulse!.at] : [dm(x.day), f.at]]} />
        <View style={{ marginBottom: -8 }}>
          {odds && <><Rule /><Fold label={tt("Odds")} end={<T s={12} soft>{tt("{0} past signals", { 0: odds[0] })}</T>}><View style={{ paddingBottom: 12 }}><OddsBar bare target={odds[1]} sl={odds[2]} /></View></Fold></>}
          <Rule />
          <Fold label={tt("Last signals")} end={<T s={12} soft>{f.signals.length}</T>}><View style={{ marginHorizontal: -EDGE }}>
        {f.signals.length ? f.signals.map((s, i) => {
          const o = outcome(s, last);
          const c = signalCandle(f, i);
          return (
            <View key={`${s.day}${s.at}`}>
              {i > 0 && <Rule inset={EDGE} />}
              <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: EDGE, paddingVertical: 8 }}>
                <View style={{ flex: 1.1, minWidth: 0 }}><SideTag long={s.side === "buy"} /><T s={12} soft>{s.today ? tt("today") : dm(s.day)} {s.at}</T></View>
                <View style={{ flex: 1.2, alignItems: "flex-end" }}><T s={12} b>{pts(s.price)}</T><T s={12} soft>{tt("{0} since", { 0: pct(100 * (last / s.price - 1)) })}</T></View>
                <View style={{ flex: 1.1, alignItems: "flex-end" }}><T s={12} b c={o.c}>{o.word}</T>{o.gain != null && <T s={12} c={o.gain >= 0 ? th.gain : th.loss}>{pct(o.gain)}</T>}</View>
              </View>
              {c && <View style={{ paddingHorizontal: EDGE, paddingBottom: 10, marginTop: -4 }}><Ohlc c={c} /></View>}
            </View>
          );
        }) : <T s={12} soft style={{ padding: EDGE }}>{tt("No signal in the last month.")}</T>}
          </View></Fold>
        </View>
      </Block>
    </View>
  );
}

const GUTTER = 20; // each card in the middle of the screen, the cards beside it showing 14 at each side
const CARD_GAP = 6; // between a card and the page's edge (the cards' usual 12, less)

/**
 * The index cards side by side (user, 23 Dec 2026: "whole card slideable", "cards should be slide to right"): a swipe moves to
 * the next card; each card sits in the middle, the edges of those beside it showing; the dots under them say which is open. The 5 / 15 minute parts and the tabs
 * don't swipe (user: "stop slide to next screen"): they took this swipe. Their switch and the bar are tapped.
 */
function Cards({ rows, tf, d, pulse, at, setAt, list }: { rows: IndexRow[]; tf: Tf; d: Indexes; pulse?: Pulse; at: number; setAt: (i: number) => void; list: RefObject<ComponentRef<typeof ScrollView> | null> }) {
  const th = useTheme();
  const page = useWindowDimensions().width - 2 * GUTTER;
  return (
    <>
      <ScrollView ref={list} horizontal showsHorizontalScrollIndicator={false} snapToInterval={page} decelerationRate="fast" disableIntervalMomentum
        contentContainerStyle={{ paddingHorizontal: GUTTER, alignItems: "flex-start" }}
        onMomentumScrollEnd={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / page))}>
        {rows.map((x) => <View key={x.name} style={{ width: page }}><View style={{ marginHorizontal: CARD_GAP - SIDE }}><IndexCard x={x} tf={tf} d={d} pulse={pulse} /></View></View>)}
      </ScrollView>
      {rows.length > 1 && (
        <View accessibilityRole="tablist" style={{ flexDirection: "row", justifyContent: "center", gap: 6, paddingTop: 12 }}>
          {rows.map((x, i) => <Pressable key={x.name} accessibilityRole="tab" accessibilityLabel={x.name} aria-selected={i === at} hitSlop={10} onPress={() => list.current?.scrollTo({ x: i * page, animated: true })}><View style={{ width: i === at ? 18 : 7, height: 7, borderRadius: 4, backgroundColor: i === at ? th.brand : th.track }} /></Pressable>)}
        </View>
      )}
    </>
  );
}

/** One part (5 or 15 minutes): the lights, which jump to their card, and the cards. Each part keeps its own place. */
function Lights({ d, tf, pulse, failed }: { d: Indexes; tf: Tf; pulse?: Pulse; failed: boolean }) {
  const { width } = useWindowDimensions();
  const cards = useRef<ComponentRef<typeof ScrollView>>(null);
  const [at, setAt] = useState(0);
  const rows = d.rows ?? [];
  return (
    <>
      <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: SIDE, paddingTop: SIDE }}>{rows.map((x, i) => <Light key={x.name} x={x} d={d} pulse={pulse} onPress={() => cards.current?.scrollTo({ x: i * (width - 2 * GUTTER), animated: true })} />)}</View>
      {failed && <Note>{tt("Could not update. Showing the last saved board.")}</Note>}
      <Cards rows={rows} tf={tf} d={d} pulse={pulse} at={at} setAt={setAt} list={cards} />
    </>
  );
}

export default function IndexTab() {
  const { index, pulse } = useBoards();
  const [tf, setTf] = useKept<Tf>("index:tf", "5", ["5", "15"]);
  const d = index.data;
  const parts = [["5", tt("{0} min", { 0: 5 })], ["15", tt("{0} min", { 0: 15 })]] as const;
  return (
    <Slides<Tf> swipe={false} value={tf} onChange={setTf} options={parts} title={tt("Index")} sub={tt("Signals for information only")}>
      {(v) => (
      <Scroll refresh={() => Promise.all([index.refresh(), pulse.refresh()])}>
        {d?.rows?.length ? (
          <>
            <Lights d={d} tf={v} pulse={pulse.data} failed={index.failed} />
            <Note>{tt("Buy: RSI 14 crosses above its smoothed line (SMA 14) below 30. Sell: it crosses below it above 70. Tested on 2020–26 with no reliable profit: information only.")}</Note>
          </>
        ) : <Note>{index.failed ? tt("Could not load. Pull down to try again.") : tt("Loading…")}</Note>}
      </Scroll>
      )}
    </Slides>
  );
}
