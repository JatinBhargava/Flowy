import Ionicons from "@expo/vector-icons/Ionicons";
import { type Href, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { type ComponentRef, memo, type RefObject, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { IndexBell } from "@/components/alerts";
import { ClaudeMark } from "@/components/claude-mark";
import { IndexChart, signalCandle } from "@/components/chart";
import { FullChart } from "@/components/full-chart";
import { lightOf } from "@/components/light";
import { Limits } from "@/components/limits";
import { atR, LevelLine, Pill } from "@/components/trade";
import { Block, Chip, Chips, Dot, EDGE, Fold, Note, Pick, Reveal, Rule, Scroll, SIDE, SideTag, Slides, T, Turn } from "@/components/ui";
import { type Boards, FEW, type Indexes, type IndexOption, type IndexRow, optionLabel, type Pulse, readIndex, type Rule as IndexRule, RULES, type Sig, type Tf, TFS, type Turned, usePairBoard, useTabBoards } from "@/lib/boards";
import { candle, dated, dayName, dm, dmy, ist, pct, pts, startOf, swing, tfName } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useKept } from "@/lib/kept";
import { useTheme } from "@/lib/theme";

function useOutcome() {
  const th = useTheme();
  return (s: Sig, last: number) => {
    const gain = 100 * (s.side === "buy" ? 1 : -1) * ((s.exit ?? last) / s.price - 1);
    const when = s.hit_day ? dmy(s.hit_day) : s.hit_at;
    const word = s.state === "waiting" ? tt("Waiting") : s.state === "cancelled" ? tt("Cancelled") : s.sl == null ? "—" : s.hit === "target" ? tt("Target {0}", { 0: when }) : s.hit === "sl" ? tt("Stopped {0}", { 0: when }) : s.hit === "out" ? tt("Neither") : tt("open");
    return { word, gain: s.sl == null ? null : gain, c: s.hit === "target" ? th.gain : s.hit === "sl" ? th.loss : s.state === "waiting" ? th.amberInk : s.state === "cancelled" ? th.soft : th.ink };
  };
}

/** What became of a cross, in words. */
function stateWords(s: Sig, tf: Tf) {
  if (s.state === "waiting") return s.agree ? tt("Waiting for MACD to agree") : s.macd_at ? tt("Waiting: MACD gap {0}, needs {1}", { 0: s.gap!.toFixed(2), 1: s.need!.toFixed(2) }) : s.ema_at ? tt("Waiting: EMA gap {0}, needs {1}", { 0: s.gap!.toFixed(1), 1: s.need!.toFixed(1) }) : tt("Waiting: RSI gap {0}, needs {1}", { 0: s.gap!.toFixed(1), 1: s.need!.toFixed(1) });
  if (s.state === "cancelled") {
    if (s.agree) return s.why === "back" ? tt("Cancelled: RSI crossed back before MACD agreed") : tt("Cancelled: the day ended before MACD agreed");
    return s.why === "back" ? tt("Cancelled: the lines crossed back") : s.ema_at ? tt("Cancelled: the EMA gap stayed too small") : tt("Cancelled: the gap stayed too small");
  }
  if (s.agree) return tt("Confirmed: MACD agreed");
  return s.state_at === s.at && (s.state_day ?? s.day) === s.day ? tt("Confirmed at once") : tt("Confirmed on the {0} candle", { 0: dated(s.state_day ?? s.day, s.state_at!, tf) });
}

/** When a line crossed: the candle's time, with its date on 4 hours and 1 day, and when it was another day than the signal's. */
const turned = (day: string | undefined, at: string, tf: Tf, of: string) => (swing(tf) && day ? dmy(day) : `${day && day !== of ? `${dm(day)} ` : ""}${startOf(at, Number(tf))}`);

/** The option planner (app/plan.tsx), filled in with a signal's option. */
const planOf = (o: IndexOption): Href => ({ pathname: "/plan", params: { u: o.under, k: o.kind, s: String(o.strike), l: String(o.lot), x: o.expiry, p: String(o.now ?? o.premium ?? "") } });

/** A MACD value, short enough for a narrow phone. */
const short = (v: number) => v.toFixed(Math.abs(v) < 10 ? 1 : 0);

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
        <T s={12} soft={!side}>{text}{tf ? ` · ${tfName(tf)}` : ""}</T>
      </View>
    </Pressable>
  );
}

/** One of the last signals. A tap opens its entry, stop loss and target under it, and its candle (user, 23 Dec 2026: "for every signal their entry sl target in dropdown"). */
function Past({ s, tf, c, last }: { s: Sig; tf: Tf; c?: { o: number; h: number; l: number; c: number }; last: number }) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  const o = useOutcome()(s, last);
  const levels = s.sl != null && s.target != null ? { stop: s.sl, entry: s.price, target: s.target } : undefined;
  // opened, a border holds the row and what belongs to it together, apart from the next one (user, 23 Dec 2026). It is
  // always there, unseen while closed, so that nothing moves
  return (
    <View style={{ marginHorizontal: EDGE - 10, marginVertical: open ? 6 : 0, borderWidth: 1, borderRadius: 14, borderColor: open ? th.soft : "transparent", overflow: "hidden" }}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} android_ripple={{ color: th.muted }} style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 9, paddingVertical: 8 }}>
        <View style={{ flex: 1.3, minWidth: 0 }}><View style={{ flexDirection: "row", gap: 6 }}><SideTag long={s.side === "buy"} />{!swing(tf) && <T s={12} soft numberOfLines={1} style={{ flexShrink: 1 }}>{dayName(s.day)}</T>}</View>{swing(tf) && <T s={12} c={th.quiet} numberOfLines={1}>{dmy(s.day)}</T>}{tf !== "1440" && <T s={12} soft numberOfLines={1}>{candle(s.at, tf)}</T>}</View>
        <View style={{ flex: 1.25, alignItems: "flex-end" }}><T s={12} b>{pts(s.price)}</T><T s={12} soft>{tt("{0} since", { 0: pct(100 * (last / s.price - 1)) })}</T></View>
        <View style={{ flex: 1.35, alignItems: "flex-end" }}><T s={12} b c={o.c} numberOfLines={swing(tf) ? 2 : 1} style={{ textAlign: "right" }}>{o.word}</T>{o.gain != null && <T s={12} c={o.gain >= 0 ? th.gain : th.loss}>{pct(o.gain)}</T>}</View>
        <Turn open={open} c={th.soft} />
      </Pressable>
      {open && (
        <Reveal><View style={{ gap: 8, paddingHorizontal: 9, paddingTop: 4, paddingBottom: 14 }}>
          {s.claude && <View style={{ flexDirection: "row" }}><ClaudeMark v={s.claude} name={`${s.side === "buy" ? tt("Buy") : tt("Sell")} ${dated(s.day, s.at, tf)}`} /></View>}
          {s.state && <T s={12} b>{stateWords(s, tf)}</T>}
          {levels ? <LevelLine levels={levels} r={atR(levels, s.exit ?? last)} best={s.best} running /> : !swing(tf) && (!s.state || s.state === "confirmed") && <T s={12} soft>{tt("Came too late in the day for a stop loss and a target.")}</T>}
          {s.ema_at && s.rsi_at && <T s={12} soft>{tt("Candle that crossed: EMA {0} · RSI {1}", { 0: turned(s.ema_day, s.ema_at, tf, s.day), 1: turned(s.rsi_day, s.rsi_at, tf, s.day) })}</T>}
          {s.macd_at && s.rsi_at && <T s={12} soft>{tt("Candle that crossed: MACD {0} · RSI {1}", { 0: turned(s.macd_day, s.macd_at, tf, s.day), 1: turned(s.rsi_day, s.rsi_at, tf, s.day) })}</T>}
          {s.agree && s.state === "confirmed" && s.rsi_at && <T s={12} soft>{s.rsi_at === s.at && s.rsi_day === s.day ? tt("RSI crossed and MACD agreed on this candle") : tt("RSI crossed on the {0} candle, MACD agreed on this one", { 0: turned(s.rsi_day, s.rsi_at, tf, s.day) })}</T>}
          {c && <View style={{ flexDirection: "row", justifyContent: "space-between" }}>{([["Open", c.o], ["High", c.h], ["Low", c.l], ["Close", c.c]] as const).map(([k, v]) => <View key={k}><T s={12} soft>{tt(k)}</T><T s={12} c={th.quiet}>{pts(v)}</T></View>)}</View>}
        </View></Reveal>
      )}
    </View>
  );
}

/** The EMA + RSI or MACD + RSI rule's two halves as they stand now, each with when it last crossed: a signal needs both to turn the same way. */
function Halves({ x, tf }: { x: IndexRow; tf: Tf }) {
  const th = useTheme();
  const f = x.tf[tf]!;
  const half = (label: string, v: Turned | null | undefined) => v && (
    <View style={{ flex: 1, minWidth: 0, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: th.muted }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><Ionicons name={v.side === "buy" ? "arrow-up" : "arrow-down"} size={12} color={v.side === "buy" ? th.gain : th.loss} /><T s={12} b style={{ flexShrink: 1 }}>{label}</T></View>
      <T s={12} c={th.quiet} numberOfLines={1}>{tt("since {0}", { 0: tf === "1440" ? dmy(v.day) : `${v.day === x.day ? "" : `${dm(v.day)} `}${startOf(v.at, Number(tf))}` })}</T>
    </View>
  );
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      {f.macd_turn ? half(f.macd_turn.side === "buy" ? tt("MACD above line") : tt("MACD below line"), f.macd_turn) : half(f.ema?.side === "buy" ? tt("EMA 9 above 21") : tt("EMA 9 below 21"), f.ema)}
      {half(f.osc?.side === "buy" ? tt("RSI above its line") : tt("RSI below its line"), f.osc)}
    </View>
  );
}

/** How the last signals ended, said while their list is closed. */
function Tally({ signals, tf }: { signals: Sig[]; tf: Tf }) {
  const th = useTheme();
  const n = (hit: Sig["hit"]) => signals.filter((s) => s.hit === hit).length;
  return <T s={12} soft>{tt("Target")} <T s={12} b c={th.gain}>{n("target")}</T> · {tt("SL")} <T s={12} b c={th.loss}>{n("sl")}</T>{!swing(tf) && <> · {tt("Neither")} <T s={12} b>{n("out")}</T></>}</T>;
}

function IndexCard({ x, tf, d, pulse, room, trend }: { trend: boolean; x: IndexRow; tf: Tf; d: Indexes; pulse?: Pulse; /** the height for the card */ room: number }) {
  const th = useTheme();
  const router = useRouter();
  const outcome = useOutcome();
  const [full, setFull] = useState(false);
  const { width } = useWindowDimensions();
  const [above, setAbove] = useState(0); // where the chart starts in the card
  const r = readIndex(x, tf, d.low, d.high, pulse);
  if (!r) return <View style={{ marginTop: 10 }}><Block><T s={16} b>{x.name}</T><T s={12} soft>{tt("Not here yet: it comes with the next update of the prices.")}</T></Block></View>;
  const { f, last, rsi, ma, forming, wait, now } = r;
  const plan = now?.sl != null ? now : undefined;
  const past = plan && x.odds?.[tf]?.[plan.side];
  const odds = past && past[0] >= FEW ? past : undefined;
  const today = x.day === ist().slice(0, 10); // a holiday: the last session's board
  const ema = !!f.chart.fast;
  const narrow = width < 390; // the button is then its icon alone, so that both MACD values fit
  const pair = !!f.osc; // two lines crossing together (EMA + RSI, MACD + RSI): no limits
  const dropped = now ? undefined : f.signals.find((s) => s.today); // the day had only signals that were cancelled
  const [state, dot] = forming
    ? [f.macd_on ? (forming === "buy" ? tt("RSI and MACD both point up now: a buy if this candle ends so") : tt("RSI and MACD both point down now: a sell if this candle ends so")) : forming === "buy" ? tt("Crossing up below {0} now: a buy once RSI is 2 points above its line", { 0: d.low }) : tt("Crossing down above {0} now: a sell once RSI is 2 points below its line", { 0: d.high }), th.amber]
    : wait
      ? [wait[0] === "buy" ? tt("RSI crossed up on the {0} candle, waiting for MACD", { 0: dated(wait[1], wait[2], tf) }) : tt("RSI crossed down on the {0} candle, waiting for MACD", { 0: dated(wait[1], wait[2], tf) }), th.amber]
    : now
      ? [now.side === "buy" ? tt("Buy · {0} candle", { 0: dated(now.day, now.at, tf) }) : tt("Sell · {0} candle", { 0: dated(now.day, now.at, tf) }), now.state === "waiting" ? th.amber : now.side === "buy" ? th.gain : th.loss]
      : dropped
        ? [dropped.side === "buy" ? tt("Buy · {0} candle", { 0: dated(dropped.day, dropped.at, tf) }) : tt("Sell · {0} candle", { 0: dated(dropped.day, dropped.at, tf) }), th.soft]
      : [today ? tt("No signal today") : tt("No signal on {0}", { 0: dm(x.day) }), th.soft];
  const res = plan && outcome(plan, last);
  const latest = now ?? f.signals[0];
  const k = signalCandle(f, f.signals.indexOf(latest));
  // the chart takes all that the rest of the card leaves of `room`, so the card fills the screen down to the bar; never under
  // 240, which may need a little scroll (user, 23 Dec 2026: "use full page size but no so scroll down, little bit is okay").
  // Under it: the odds, the line and the closed "Last signals", with their gaps
  const chartH = Math.max(f.chart.macd ? 300 : 240, Math.floor(room - above - (odds ? 28 : 0) - 63));
  return (
    <View style={{ marginTop: 10 }}>
      <Block gap={10}>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T s={16} b accessibilityRole="header">{x.name}</T>
            <View style={{ flexDirection: "row", gap: 6 }}><View style={{ paddingTop: 5 }}><Dot c={dot} size={6} /></View><T s={12} soft={!now && !forming && !wait} style={{ flexShrink: 1 }}>{(now ?? dropped) && !wait && !today && !swing(tf) ? `${dm(x.day)} · ` : ""}{state}</T></View>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <T s={16} b>{pts(last)}</T>
            <T s={12} soft>{r.live ? pulse!.at.slice(0, 5) : `${dm(x.day)} ${f.at}`}{r.chg != null && <T s={12} c={r.chg >= 0 ? th.gain : th.loss}>{"  "}{pct(r.chg)}</T>}</T>
          </View>
        </View>
        {!wait && !forming && (now ?? dropped)?.state && <T s={12} soft style={{ paddingLeft: 12, marginTop: -8 }}>{stateWords((now ?? dropped)!, tf)}</T>}
        {pair && <Halves x={x} tf={tf} />}
        {plan && res && (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><SideTag long={plan.side === "buy"} /><Pill text={res.word} mood={plan.hit === "target" ? "won" : plan.hit === "sl" ? "lost" : plan.hit === "out" ? "off" : "live"} /><T b c={(res.gain ?? 0) >= 0 ? th.gain : th.loss}>{pct(res.gain)}</T>{plan.claude && <View style={{ flex: 1, alignItems: "flex-end" }}><ClaudeMark v={plan.claude} name={x.name} /></View>}</View>
            <LevelLine levels={{ stop: plan.sl!, entry: plan.price, target: plan.target! }} r={atR({ stop: plan.sl!, entry: plan.price, target: plan.target! }, plan.exit ?? last)} best={plan.best} running />
          </View>
        )}
        {/* with these rules a signal of the day is said above already: only its option is left to say, so the chart stays in sight */}
        {k && (!pair || !plan || latest.option) && (
          <View style={{ gap: 2 }}>
            {!(pair && plan) && <T s={12} soft><T s={12} b>{latest.side === "buy" ? tt("Buy signal candle") : tt("Sell signal candle")}</T> · {swing(tf) ? dated(latest.day, latest.at, tf) : `${dayName(latest.day)} ${candle(latest.at, tf)}`}</T>}
            {latest.today && latest.option && (
              <Pressable accessibilityRole="button" accessibilityLabel={`${tt("Option: buy {0}", { 0: optionLabel(latest.option) })}. ${tt("Plan")}`} onPress={() => router.navigate(planOf(latest.option!))} hitSlop={{ top: 8, bottom: 8 }} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2, opacity: pressed ? 0.6 : 1 })}>
                <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: latest.side === "buy" ? th.gainBg : th.lossBg }}>
                  <T s={12} b c={latest.side === "buy" ? th.gain : th.loss}>{tt("Buy")} {latest.option.kind}</T>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T s={12} b numberOfLines={1}>{latest.option.under} {latest.option.strike} · {optionLabel(latest.option).split(" · ")[1]}</T>
                  <T s={12} soft numberOfLines={1}>{tt("lot {0}", { 0: latest.option.lot })}{latest.option.premium != null ? ` · ₹${latest.option.premium}` : ""}{latest.option.now != null ? ` → ₹${latest.option.now}` : ""}</T>
                </View>
                <T s={12} b c={th.brand}>{tt("Plan")}</T><Ionicons name="chevron-forward" size={13} color={th.brand} />
              </Pressable>
            )}
            {!pair && <Ohlc c={k} />}
          </View>
        )}
        {/* only the button opens the full screen; the chart itself slides (user, 23 Dec 2026: "when i click on chart do not make it open") */}
        <View onLayout={(e) => setAbove(e.nativeEvent.layout.y + 28)}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 28 }}>
            {ema && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <View style={{ width: 14, height: 2, backgroundColor: th.blue }} /><T s={12} b>EMA 9</T>
                <View style={{ flexDirection: "row", gap: 2, marginLeft: 5 }}>{[0, 1, 2].map((i) => <View key={i} style={{ width: 4, height: 2, backgroundColor: th.ink }} />)}</View><T s={12} b>21</T>
              </View>
            )}
            <T s={12} soft numberOfLines={1} style={{ flex: 1 }}>RSI <T s={12} b c={pair ? undefined : rsi < d.low ? th.gain : rsi > d.high ? th.loss : undefined}>{rsi.toFixed(1)}</T>{ema || f.chart.macd ? " / " : ` · ${tt("Smoothed")} `}<T s={12} b>{ma.toFixed(1)}</T>{f.chart.macd && <> · MACD <T s={12} b>{short(f.chart.macd.at(-1)!)}</T> / <T s={12} b>{short(f.chart.macd_sig!.at(-1)!)}</T></>}</T>
            <Pressable accessibilityRole="button" accessibilityLabel={`${tt("Full screen")}: ${x.name}`} onPress={() => setFull(true)} hitSlop={8}
            style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, height: 28, opacity: pressed ? 0.6 : 1 })}><Ionicons name="expand" size={15} color={th.brand} />{!(f.chart.macd && narrow) && <T s={12} b c={th.brand}>{tt("Full screen")}</T>}</Pressable>
          </View>
          {/* inside the card's padding, so it sits in the middle (user, 23 Dec 2026: "it looks like going in left too much") */}
          {above > 0 && room > 0 ? <IndexChart chart={f.chart} plan={plan} low={d.low} high={d.high} height={chartH} trend={trend} /> : <View style={{ height: 240 }} />}
        </View>
        <FullChart name={x.name} tf={tf} chart={f.chart} plan={plan} low={d.low} high={d.high} trend={trend} open={full} onClose={() => setFull(false)} />
        {odds && <T s={12} soft numberOfLines={1} accessibilityLabel={`${tt("Odds")}: ${tt("Target")} ${odds[1]}%, ${tt("Stop loss")} ${odds[2]}%, ${tt("{0} past signals", { 0: odds[0] })}`}>{tt("Odds")} ({odds[0].toLocaleString("en-IN")}): {tt("Target")} <T s={12} b c={th.gain}>{odds[1]}%</T> · {tt("Stop loss")} <T s={12} b c={th.loss}>{odds[2]}%</T></T>}
        <View style={{ marginBottom: -12 }}>
          <Rule />
          <Fold label={tt("Last signals")} end={f.signals.length ? <Tally signals={f.signals} tf={tf} /> : undefined}><View style={{ marginHorizontal: -EDGE }}>
        {f.signals.length ? f.signals.map((s, i) => <View key={`${s.day}${s.at}`}>{i > 0 && <Rule inset={EDGE} />}<Past s={s} tf={tf} c={signalCandle(f, i)} last={last} /></View>
        ) : <T s={12} soft style={{ padding: EDGE }}>{swing(tf) ? tt("No signal in the candles kept here.") : tt("No signal in the last month.")}</T>}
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
 * the next card; each card sits in the middle, the edges of those beside it showing; the dots under them say which is open. The timeframes and the tabs
 * don't swipe (user: "stop slide to next screen"): they took this swipe. Their switch and the bar are tapped.
 */
function Cards({ rows, tf, d, pulse, room, at, setAt, list, trend }: { trend: boolean; room: number; rows: IndexRow[]; tf: Tf; d: Indexes; pulse?: Pulse; at: number; setAt: (i: number) => void; list: RefObject<ComponentRef<typeof ScrollView> | null> }) {
  const th = useTheme();
  const page = useWindowDimensions().width - 2 * GUTTER;
  return (
    <>
      <ScrollView ref={list} horizontal showsHorizontalScrollIndicator={false} snapToInterval={page} decelerationRate="fast" disableIntervalMomentum
        contentContainerStyle={{ paddingHorizontal: GUTTER, alignItems: "flex-start" }}
        onMomentumScrollEnd={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / page))}>
        {rows.map((x) => <View key={x.name} style={{ width: page }}><View style={{ marginHorizontal: CARD_GAP - SIDE }}><IndexCard x={x} tf={tf} d={d} pulse={pulse} room={room} trend={trend} /></View></View>)}
      </ScrollView>
      {rows.length > 1 && (
        <View accessibilityRole="tablist" style={{ flexDirection: "row", justifyContent: "center", gap: 6, paddingTop: 8 }}>
          {rows.map((x, i) => <Pressable key={x.name} accessibilityRole="tab" accessibilityLabel={x.name} aria-selected={i === at} hitSlop={10} onPress={() => list.current?.scrollTo({ x: i * page, animated: true })}><View style={{ width: i === at ? 18 : 7, height: 7, borderRadius: 4, backgroundColor: i === at ? th.brand : th.track }} /></Pressable>)}
        </View>
      )}
    </>
  );
}

/** One part (a timeframe): the lights, which jump to their card, and the cards. Each part keeps its own place. */
function Lights({ d, tf, pulse, failed, page, trend }: { trend: boolean; /** the height between the head and the bar */ page: number; d: Indexes; tf: Tf; pulse?: Pulse; failed: boolean }) {
  const { width } = useWindowDimensions();
  const cards = useRef<ComponentRef<typeof ScrollView>>(null);
  const [at, setAt] = useState(0);
  const [lights, setLights] = useState(0);
  const rows = d.rows ?? [];
  return (
    <>
      <View onLayout={(e) => setLights(e.nativeEvent.layout.height)} style={{ flexDirection: "row", gap: 8, paddingHorizontal: SIDE, paddingTop: SIDE }}>{rows.map((x, i) => <Light key={x.name} x={x} d={d} pulse={pulse} onPress={() => cards.current?.scrollTo({ x: i * (width - 2 * GUTTER), animated: true })} />)}</View>
      {failed && <Note>{tt("Could not update. Showing the last saved board.")}</Note>}
      <Cards room={page && lights ? page - lights - 10 - 27 : 0} rows={rows} tf={tf} d={d} pulse={pulse} at={at} setAt={setAt} list={cards} trend={trend} />
    </>
  );
}

/** On screen: live; hidden: as it was left (useTabBoards). */
export default function IndexTab() {
  return <IndexTabBody b={useTabBoards()} />;
}
const IndexTabBody = memo(function IndexTabBody({ b }: { b: Boards }) {
  const { limits, pulse } = b;
  const router = useRouter();
  // the rule shown (user, 25 Dec 2026: "push this also as dropdown in index in app so user able to switch")
  const [rule, setRule, known] = useKept<IndexRule>("index:rule", "rsi", RULES);
  const ema = rule === "ema";
  const macd = rule === "macd";
  const here = useIsFocused();
  const emaBoard = usePairBoard("ema", ema && here);
  const macdBoard = usePairBoard("macd", macd && here);
  const index = ema ? emaBoard : macd ? macdBoard : b.index;
  const rules = [
    ["rsi", tt("RSI limits"), tt("RSI turns up when low or down when high. The limits are yours.")],
    ["ema", tt("EMA + RSI"), tt("EMA 9 crosses EMA 21 and RSI crosses its line, both the same way.")],
    ["macd", tt("MACD + RSI"), tt("MACD 9/21/9 crosses its signal line and RSI crosses its line, both the same way.")],
  ] as const;
  const [page, setPage] = useState(0);
  const [lines, setLines] = useKept<"on" | "off">("index:trend-lines", "off", ["on", "off"]); // on the RSI, only to look at
  const trend = lines === "on";
  const [tf, setTf, ready] = useKept<Tf>("index:tf", "5", TFS);
  // a tapped notification opens the rule and the part its signal came from (lib/push.ts onTap)
  const asked = useLocalSearchParams<{ rule?: string; tf?: string; at?: string }>();
  const loaded = ready && known;
  useEffect(() => {
    if (!loaded || !asked.at) return;
    if (RULES.includes(asked.rule as IndexRule)) setRule(asked.rule as IndexRule);
    if (TFS.includes(asked.tf as Tf)) setTf(asked.tf as Tf);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each tap
  }, [loaded, asked.at]);
  const d = index.data;
  const parts = TFS.map((v) => [v, tfName(v)] as const);
  return (
    // drawn again once the saved part is read, so that the pager starts on it (else it stays on 5 while the switch says 15)
    <Slides<Tf> key={loaded ? "kept" : "first"} swipe={false} value={tf} onChange={setTf} options={parts} title={tt("Index")} sub={tt("Signals for information only")} action={<IndexBell rule={rule} />}
      head={<Chips><Pick<IndexRule> title={tt("Signals by")} text={rules.find(([k]) => k === rule)![1]} icon="layers-outline" value={rule} options={rules} onChange={setRule} /><Chip icon="calculator-outline" text={tt("Planner")} label={tt("Option planner")} onPress={() => router.navigate("/plan")} /><Chip icon="reorder-four-outline" text={tt("Levels")} label={tt("Levels for the day")} onPress={() => router.navigate("/levels")} />{rule === "rsi" && <Limits />}<Chip role="checkbox" icon="trending-up-outline" text={tt("Trend lines")} label={tt("Trend lines on the RSI")} on={trend} onPress={() => setLines(trend ? "off" : "on")} /></Chips>}>
      {(v) => (
      <View style={{ flex: 1 }} onLayout={(e) => setPage(e.nativeEvent.layout.height)}>
      <Scroll refresh={() => Promise.all([index.refresh(), pulse.refresh()])}>
        {d?.rows?.length ? (
          <>
            <Lights page={page} d={d} tf={v} pulse={pulse.data} failed={index.failed} trend={trend} />
            {trend && <Note>{tt("Trend lines: the falling line joins the last two lower highs of the RSI, the rising line its last two higher lows. A triangle marks the candle where the RSI broke a line. A line appears 3 candles after its second point, so old charts look better than live ones. Only to look at: they change no signal.")}</Note>}
            {swing(v) && <Note>{tt("Signals here are rare and run for days or weeks. There is no 15:15 exit: one stays open until its target or stop loss.")}</Note>}
            {ema && <Note>{tt("Buy: EMA 9 crosses above EMA 21 and RSI 14 crosses above its line (SMA 14), however many candles apart, while both still hold. Sell: both cross below. Each EMA cross gives one signal at most. It is confirmed once the EMAs are 0.05 × ATR apart, and the entry, SL and target count from there. Tested on 2020–26 with no reliable profit: information only.")}</Note>}
            {macd && <Note>{tt("Buy: MACD 9/21/9 crosses above its signal line and RSI 14 crosses above its line (SMA 14), at any RSI level and however many candles apart, while both still hold. Sell: both cross below. Each MACD cross gives one signal at most. It is confirmed once MACD is 0.05 × ATR from its signal line, and the entry, SL and target count from there. Tested on 2020–26 with no reliable profit: information only.")}</Note>}
            {rule === "rsi" && !limits && <Note>{tt("Buy: RSI 14 crosses above its smoothed line (SMA 14) below {0}. Sell: it crosses below it above {1}. A cross waits until RSI is 2 points from its line, for up to 6 candles, and is then confirmed. Tested on 2020–26 with no reliable profit: information only.", { 0: d.low, 1: d.high })}</Note>}
          </>
        ) : <Note>{index.failed ? tt("Could not load. Pull down to try again.") : tt("Loading…")}</Note>}
      </Scroll>
      </View>
      )}
    </Slides>
  );
});
