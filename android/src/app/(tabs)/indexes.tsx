import Ionicons from "@expo/vector-icons/Ionicons";
import { type ComponentRef, memo, type RefObject, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { IndexBell } from "@/components/alerts";
import { IndexChart, signalCandle, startOf } from "@/components/chart";
import { FullChart } from "@/components/full-chart";
import { lightOf } from "@/components/light";
import { Limits } from "@/components/limits";
import { atR, LevelLine, Pill } from "@/components/trade";
import { Block, Dot, EDGE, Fold, Note, Reveal, Rule, Scroll, SIDE, SideTag, Slides, T, Turn } from "@/components/ui";
import { type Boards, type Indexes, type IndexRow, optionLabel, type Pulse, readIndex, type Sig, type Tf, TFS, useTabBoards } from "@/lib/boards";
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

/** The four prices of a candle in whole points, so that they stay on one line. */
function Ohlc({ c }: { c: { o: number; h: number; l: number; c: number } }) {
  const th = useTheme();
  return <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 10 }}>{([["O", "Open", c.o], ["H", "High", c.h], ["L", "Low", c.l], ["C", "Close", c.c]] as const).map(([short, word, v]) => <T key={short} s={12} soft accessibilityLabel={`${tt(word)} ${pts(v)}`}>{short} <T s={12} c={short === "C" ? (c.c >= c.o ? th.gain : th.loss) : th.quiet}>{Math.round(v).toLocaleString("en-IN")}</T></T>)}</View>;
}

function Light({ x, d, pulse, onPress }: { x: IndexRow; d: Indexes; pulse?: Pulse; onPress?: () => void }) {
  const th = useTheme();
  const { text, side, tf, soon } = lightOf(x, d, pulse);
  const c = soon ? th.amber : side === "buy" ? th.gain : side === "sell" ? th.loss : th.soft;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => ({ flex: 1, flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingVertical: 5, borderRadius: 14, opacity: pressed ? 0.7 : 1, backgroundColor: soon ? th.amberBg : side === "buy" ? th.gainBg : side === "sell" ? th.lossBg : th.card })}>
      <View style={{ paddingTop: 5 }}><Dot c={c} size={10} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T b>{x.name}</T>
        <T s={12} soft={!side}>{text}{tf ? ` · ${tt("{0} min", { 0: tf })}` : ""}</T>
      </View>
    </Pressable>
  );
}

/** One of the last signals. A tap opens its entry, stop loss and target under it, and its candle (user, 23 Dec 2026: "for every signal their entry sl target in dropdown"). */
function Past({ s, c, last }: { s: Sig; c?: { o: number; h: number; l: number; c: number }; last: number }) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  const o = useOutcome()(s, last);
  const levels = s.sl != null && s.target != null ? { stop: s.sl, entry: s.price, target: s.target } : undefined;
  // opened, a border holds the row and what belongs to it together, apart from the next one (user, 23 Dec 2026). It is
  // always there, unseen while closed, so that nothing moves
  return (
    <View style={{ marginHorizontal: EDGE - 10, marginVertical: open ? 6 : 0, borderWidth: 1, borderRadius: 14, borderColor: open ? th.soft : "transparent", overflow: "hidden" }}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} android_ripple={{ color: th.muted }} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 9, paddingVertical: 8 }}>
        <View style={{ flex: 1.45, minWidth: 0 }}><SideTag long={s.side === "buy"} /><T s={12} soft>{s.today ? tt("today") : dm(s.day)} {s.at}</T></View>
        <View style={{ flex: 1.35, alignItems: "flex-end" }}><T s={12} b>{pts(s.price)}</T><T s={12} soft>{tt("{0} since", { 0: pct(100 * (last / s.price - 1)) })}</T></View>
        <View style={{ flex: 1.1, alignItems: "flex-end" }}><T s={12} b c={o.c}>{o.word}</T>{o.gain != null && <T s={12} c={o.gain >= 0 ? th.gain : th.loss}>{pct(o.gain)}</T>}</View>
        <Turn open={open} c={th.soft} />
      </Pressable>
      {open && (
        <Reveal><View style={{ gap: 8, paddingHorizontal: 9, paddingTop: 4, paddingBottom: 14 }}>
          {levels ? <LevelLine levels={levels} r={atR(levels, s.exit ?? last)} running /> : <T s={12} soft>{tt("Came too late in the day for a stop loss and a target.")}</T>}
          {c && <View style={{ flexDirection: "row", justifyContent: "space-between" }}>{([["Open", c.o], ["High", c.h], ["Low", c.l], ["Close", c.c]] as const).map(([k, v]) => <View key={k}><T s={12} soft>{tt(k)}</T><T s={12} c={th.quiet}>{pts(v)}</T></View>)}</View>}
        </View></Reveal>
      )}
    </View>
  );
}

function IndexCard({ x, tf, d, pulse, room }: { x: IndexRow; tf: Tf; d: Indexes; pulse?: Pulse; /** the height for the card */ room: number }) {
  const th = useTheme();
  const outcome = useOutcome();
  const [full, setFull] = useState(false);
  const [above, setAbove] = useState(0); // where the chart starts in the card
  const r = readIndex(x, tf, d.low, d.high, pulse);
  if (!r) return <View style={{ marginTop: 10 }}><Block><T s={16} b>{x.name}</T><T s={12} soft>{tt("Not here yet: it comes with the next update of the prices.")}</T></Block></View>;
  const { f, last, rsi, ma, forming, now } = r;
  const plan = now?.sl != null ? now : undefined;
  const odds = plan && x.odds?.[tf][plan.side];
  const [state, dot] = forming
    ? [forming === "buy" ? tt("Crossing up below {0} now: a buy if this candle ends so", { 0: d.low }) : tt("Crossing down above {0} now: a sell if this candle ends so", { 0: d.high }), th.amber]
    : now
      ? [now.side === "buy" ? tt("Buy signal at {0}", { 0: now.at }) : tt("Sell signal at {0}", { 0: now.at }), now.side === "buy" ? th.gain : th.loss]
      : [tt("No signal today"), th.soft];
  const res = plan && outcome(plan, last);
  const latest = f.signals[0];
  const k = signalCandle(f, 0);
  // the chart takes all that the rest of the card leaves of `room`, so the card fills the screen down to the bar; never under
  // 240, which may need a little scroll (user, 23 Dec 2026: "use full page size but no so scroll down, little bit is okay").
  // Under it: the odds, the line and the closed "Last signals", with their gaps
  const chartH = Math.max(240, Math.floor(room - above - (odds ? 28 : 0) - 63));
  return (
    <View style={{ marginTop: 10 }}>
      <Block gap={10}>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T s={16} b accessibilityRole="header">{x.name}</T>
            <View style={{ flexDirection: "row", gap: 6 }}><View style={{ paddingTop: 5 }}><Dot c={dot} size={6} /></View><T s={12} soft={!now && !forming} style={{ flexShrink: 1 }}>{state}</T></View>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <T s={16} b>{pts(last)}</T>
            <T s={12} soft>{r.live ? pulse!.at.slice(0, 5) : `${dm(x.day)} ${f.at}`}{r.chg != null && <T s={12} c={r.chg >= 0 ? th.gain : th.loss}>{"  "}{pct(r.chg)}</T>}</T>
          </View>
        </View>
        {plan && res && (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><SideTag long={plan.side === "buy"} /><Pill text={res.word} mood={plan.hit === "target" ? "won" : plan.hit === "sl" ? "lost" : plan.hit === "out" ? "off" : "live"} /><T b c={(res.gain ?? 0) >= 0 ? th.gain : th.loss}>{pct(res.gain)}</T></View>
            <LevelLine levels={{ stop: plan.sl!, entry: plan.price, target: plan.target! }} r={atR({ stop: plan.sl!, entry: plan.price, target: plan.target! }, plan.exit ?? last)} running />
          </View>
        )}
        {k && (
          <View style={{ gap: 2 }}>
            <T s={12} soft><T s={12} b>{latest.side === "buy" ? tt("Buy signal candle") : tt("Sell signal candle")}</T> · {latest.today ? tt("today") : dm(latest.day)} {startOf(latest.at, Number(tf))}–{latest.at}</T>
            {latest.today && latest.option && (
              <View accessible accessibilityLabel={tt("Option: buy {0}", { 0: optionLabel(latest.option) })} style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
                <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: latest.side === "buy" ? th.gainBg : th.lossBg }}>
                  <T s={12} b c={latest.side === "buy" ? th.gain : th.loss}>{tt("Buy")} {latest.option.kind}</T>
                </View>
                <T s={12} b>{latest.option.under} {latest.option.strike} · {optionLabel(latest.option).split(" · ")[1]}</T>
                <T s={12} soft numberOfLines={1} style={{ flexShrink: 1 }}>
                  {tt("lot {0}", { 0: latest.option.lot })}{latest.option.premium != null ? ` · ₹${latest.option.premium}` : ""}{latest.option.now != null ? ` → ₹${latest.option.now}` : ""}
                </T>
              </View>
            )}
            <Ohlc c={k} />
          </View>
        )}
        {/* only the button opens the full screen; the chart itself slides (user, 23 Dec 2026: "when i click on chart do not make it open") */}
        <View onLayout={(e) => setAbove(e.nativeEvent.layout.y + 28)}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 28 }}>
            <T s={12} soft numberOfLines={1} style={{ flex: 1 }}>RSI <T s={12} b c={rsi < d.low ? th.gain : rsi > d.high ? th.loss : undefined}>{rsi.toFixed(1)}</T> · {tt("Smoothed")} <T s={12} b>{ma.toFixed(1)}</T></T>
            <Pressable accessibilityRole="button" accessibilityLabel={`${tt("Full screen")}: ${x.name}`} onPress={() => setFull(true)} hitSlop={8}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 28, opacity: pressed ? 0.6 : 1 })}><Ionicons name="expand" size={15} color={th.brand} /><T s={12} b c={th.brand}>{tt("Full screen")}</T></Pressable>
          </View>
          {/* inside the card's padding, so it sits in the middle (user, 23 Dec 2026: "it looks like going in left too much") */}
          {above > 0 && room > 0 ? <IndexChart chart={f.chart} plan={plan} low={d.low} high={d.high} height={chartH} /> : <View style={{ height: 240 }} />}
        </View>
        <FullChart name={x.name} tf={tf} chart={f.chart} plan={plan} low={d.low} high={d.high} open={full} onClose={() => setFull(false)} />
        {odds && <T s={12} soft numberOfLines={1} accessibilityLabel={`${tt("Odds")}: ${tt("Target")} ${odds[1]}%, ${tt("Stop loss")} ${odds[2]}%, ${tt("{0} past signals", { 0: odds[0] })}`}>{tt("Odds")} ({odds[0].toLocaleString("en-IN")}): {tt("Target")} <T s={12} b c={th.gain}>{odds[1]}%</T> · {tt("Stop loss")} <T s={12} b c={th.loss}>{odds[2]}%</T></T>}
        <View style={{ marginBottom: -12 }}>
          <Rule />
          <Fold label={tt("Last signals")} end={<T s={12} soft>{f.signals.length}</T>}><View style={{ marginHorizontal: -EDGE }}>
        {f.signals.length ? f.signals.map((s, i) => <View key={`${s.day}${s.at}`}>{i > 0 && <Rule inset={EDGE} />}<Past s={s} c={signalCandle(f, i)} last={last} /></View>
        ) : <T s={12} soft style={{ padding: EDGE }}>{tt("No signal in the last month.")}</T>}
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
 * the next card; each card sits in the middle, the edges of those beside it showing; the dots under them say which is open. The 5 / 15 / 30 minute parts and the tabs
 * don't swipe (user: "stop slide to next screen"): they took this swipe. Their switch and the bar are tapped.
 */
function Cards({ rows, tf, d, pulse, room, at, setAt, list }: { room: number; rows: IndexRow[]; tf: Tf; d: Indexes; pulse?: Pulse; at: number; setAt: (i: number) => void; list: RefObject<ComponentRef<typeof ScrollView> | null> }) {
  const th = useTheme();
  const page = useWindowDimensions().width - 2 * GUTTER;
  return (
    <>
      <ScrollView ref={list} horizontal showsHorizontalScrollIndicator={false} snapToInterval={page} decelerationRate="fast" disableIntervalMomentum
        contentContainerStyle={{ paddingHorizontal: GUTTER, alignItems: "flex-start" }}
        onMomentumScrollEnd={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / page))}>
        {rows.map((x) => <View key={x.name} style={{ width: page }}><View style={{ marginHorizontal: CARD_GAP - SIDE }}><IndexCard x={x} tf={tf} d={d} pulse={pulse} room={room} /></View></View>)}
      </ScrollView>
      {rows.length > 1 && (
        <View accessibilityRole="tablist" style={{ flexDirection: "row", justifyContent: "center", gap: 6, paddingTop: 8 }}>
          {rows.map((x, i) => <Pressable key={x.name} accessibilityRole="tab" accessibilityLabel={x.name} aria-selected={i === at} hitSlop={10} onPress={() => list.current?.scrollTo({ x: i * page, animated: true })}><View style={{ width: i === at ? 18 : 7, height: 7, borderRadius: 4, backgroundColor: i === at ? th.brand : th.track }} /></Pressable>)}
        </View>
      )}
    </>
  );
}

/** One part (5, 15 or 30 minutes): the lights, which jump to their card, and the cards. Each part keeps its own place. */
function Lights({ d, tf, pulse, failed, page }: { /** the height between the head and the bar */ page: number; d: Indexes; tf: Tf; pulse?: Pulse; failed: boolean }) {
  const { width } = useWindowDimensions();
  const cards = useRef<ComponentRef<typeof ScrollView>>(null);
  const [at, setAt] = useState(0);
  const [lights, setLights] = useState(0);
  const rows = d.rows ?? [];
  return (
    <>
      <View onLayout={(e) => setLights(e.nativeEvent.layout.height)} style={{ flexDirection: "row", gap: 8, paddingHorizontal: SIDE, paddingTop: SIDE }}>{rows.map((x, i) => <Light key={x.name} x={x} d={d} pulse={pulse} onPress={() => cards.current?.scrollTo({ x: i * (width - 2 * GUTTER), animated: true })} />)}</View>
      {failed && <Note>{tt("Could not update. Showing the last saved board.")}</Note>}
      <Cards room={page && lights ? page - lights - 10 - 27 : 0} rows={rows} tf={tf} d={d} pulse={pulse} at={at} setAt={setAt} list={cards} />
    </>
  );
}

/** On screen: live; hidden: as it was left (useTabBoards). */
export default function IndexTab() {
  return <IndexTabBody b={useTabBoards()} />;
}
const IndexTabBody = memo(function IndexTabBody({ b }: { b: Boards }) {
  const { index, limits, pulse } = b;
  const [page, setPage] = useState(0);
  const [tf, setTf, ready] = useKept<Tf>("index:tf", "5", TFS);
  const d = index.data;
  const parts = TFS.map((v) => [v, tt("{0} min", { 0: v })] as const);
  return (
    // drawn again once the saved part is read, so that the pager starts on it (else it stays on 5 while the switch says 15)
    <Slides<Tf> key={ready ? "kept" : "first"} swipe={false} value={tf} onChange={setTf} options={parts} title={tt("Index")} sub={tt("Signals for information only")} action={<View style={{ flexDirection: "row", alignItems: "center" }}><IndexBell /><Limits /></View>}>
      {(v) => (
      <View style={{ flex: 1 }} onLayout={(e) => setPage(e.nativeEvent.layout.height)}>
      <Scroll refresh={() => Promise.all([index.refresh(), pulse.refresh()])}>
        {d?.rows?.length ? (
          <>
            <Lights page={page} d={d} tf={v} pulse={pulse.data} failed={index.failed} />
            {!limits && <Note>{tt("Buy: RSI 14 crosses above its smoothed line (SMA 14) below {0}. Sell: it crosses below it above {1}. Tested on 2020–26 with no reliable profit: information only.", { 0: d.low, 1: d.high })}</Note>}
          </>
        ) : <Note>{index.failed ? tt("Could not load. Pull down to try again.") : tt("Loading…")}</Note>}
      </Scroll>
      </View>
      )}
    </Slides>
  );
});
