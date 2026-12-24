import Ionicons from "@expo/vector-icons/Ionicons";
import { memo } from "react";
import { View } from "react-native";

import { signalOf, useBuy } from "@/components/order";
import { Act, LevelLine, Lead, atR, type Mood, OddsBar, Pairs, Prices, Row as TradeRow } from "@/components/trade";
import { Button, Cells, Chip, Rule, Sheet, T, Wrap } from "@/components/ui";
import type { DaySignal, Row } from "@/lib/boards";
import { useBucket } from "@/lib/bucket";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { delta, signalDelta } from "@/lib/sort";
import { useTheme } from "@/lib/theme";

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1)}R`;

/** What the row and its details both say about a stock. `far`: My bucket's rule, a target nearer than this many ₹ is marked. */
export function useRead(x: Row, far = 0) {
  const th = useTheme();
  const near = far > 0 && x.all && !x.hit && Math.round((delta(x, "rs") ?? 0) * 100) / 100 < far;
  const [pill, mood]: [string, Mood] = !x.all
    ? [tt("needs {0}", { 0: x.miss.map((m) => tt(m)).join(", ") }), "off"]
    : x.hit === "target" ? [tt("target hit {0}", { 0: x.hit_at ?? "" }), "won"]
    : x.hit === "sl" ? [tt("stop loss hit {0}", { 0: x.hit_at ?? "" }), "lost"]
    : near ? [tt("Target under ₹{0}", { 0: far }), "wait"]
    : [tt("Signal {0}", { 0: x.since ?? "—" }), "live"];
  const levels = x.all && x.entry != null && x.sl != null && x.target != null ? { stop: x.sl, entry: x.entry, target: x.target } : undefined;
  const r = !levels ? null : x.hit === "target" ? Math.abs(levels.target - levels.entry) / Math.abs(levels.entry - levels.stop) : x.hit === "sl" ? -1 : (x.r_now ?? atR(levels, x.now));
  const gap = delta(x, "pct");
  const made = levels && r != null ? (100 * r * (levels.entry - levels.stop)) / levels.entry : undefined;
  return { pill, mood, levels, r, inR: r != null ? signed(r) : undefined, result: made != null ? pct(made) : undefined, resultC: Math.abs(made ?? 0) < 0.005 ? th.soft : (r ?? 0) > 0 ? th.gain : th.loss, change: pct(x.chg), changeC: x.chg >= 0 ? th.gain : th.loss, delta: gap != null ? pct(gap, 1) : undefined };
}

/** The four RSIs; the ones the board says fail are in the loss colour (a 59.96 reads "60", so the figure can't tell). */
function Rsis({ x, quiet }: { x: Row; quiet?: boolean }) {
  const th = useTheme();
  const c = (rule: string) => (x.miss.includes(rule) ? th.loss : undefined);
  return <Cells quiet={quiet} cols={4} cells={[[tt("Monthly"), x.rsi_m.toFixed(1), c("monthly")], [tt("Weekly"), x.rsi_w.toFixed(1), c("weekly")], [tt("Daily"), x.rsi_d.toFixed(1), c("daily")], [tt("5-min"), x.rsi_5.toFixed(1), c("5-min")]]} />;
}

/** A stock in one word, at one level of the 5-minute RSI. */
function word(x: Row) {
  if (!x.all) return x.miss.length === 1 ? tt("Needs {0}", { 0: tt(x.miss[0]) }) : tt("{0} rules left", { 0: x.miss.length });
  return x.hit === "target" ? tt("Target hit") : x.hit === "sl" ? tt("Stop loss hit") : tt("Signal on");
}

/** How often the stock's signals reached the target and the SL today, beside its name (the website's TodayHits). */
function TodayCount({ x }: { x: Row }) {
  const th = useTheme();
  if (!x.today?.length) return null;
  const won = x.today.filter((d) => d[2] === "target").length;
  const lost = x.today.filter((d) => d[2] === "sl").length;
  return (
    <View accessible accessibilityLabel={tt("Results today of {0}: target {1}, SL {2}", { 0: x.sym, 1: won, 2: lost })} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center" }}><Ionicons name="checkmark" size={12} color={won ? th.gain : th.quiet} /><T s={12} b c={won ? th.gain : th.quiet}>{won}</T></View>
      <View style={{ flexDirection: "row", alignItems: "center" }}><Ionicons name="close" size={12} color={lost ? th.loss : th.quiet} /><T s={12} b c={lost ? th.loss : th.quiet}>{lost}</T></View>
    </View>
  );
}

/**
 * How close a signal came to its target (user, 24 Dec 2026: "add closest reached to target in signal card for every
 * signal", "make it more slick"), in the cards' own language: the highest price on the way, under the entry; a bar from
 * the entry to the target, filled that far, as the level line; and the target's flag with how much of the way. Green:
 * reached; blue: still running; soft: stopped out first.
 */
function Reach({ d }: { d: DaySignal }) {
  const th = useTheme();
  const [, entry, hit, , , target, best] = d;
  if (best == null || target == null || !(target > entry)) return null;
  const part = hit === "target" ? 100 : Math.min(100, Math.max(0, Math.round((100 * (best - entry)) / (target - entry))));
  const c = hit === "target" ? th.gain : hit === "sl" ? th.soft : th.blue;
  return (
    <View accessible accessibilityLabel={tt("Closest {0} · {1}% of the way", { 0: price(best), 1: part })} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 10 }}>
      <View style={{ width: 48 }} />
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <T s={12} soft>{price(best)}</T>
        <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: th.track, overflow: "hidden" }}>
          <View style={{ width: `${part}%`, height: 4, borderRadius: 2, backgroundColor: c }} />
        </View>
      </View>
      <View style={{ width: 64, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 3 }}>
        <Ionicons name={hit === "target" ? "flag" : "flag-outline"} size={11} color={c} />
        <T s={12} b c={c}>{part}%</T>
      </View>
    </View>
  );
}

/** The gap from a signal's entry to its target: "+₹30.10 (0.75%)". */
function gapOf(d: DaySignal) {
  const [rs, share] = [signalDelta(d, "rs"), signalDelta(d, "pct")];
  return rs == null || share == null ? undefined : { rs: `+${price(rs)}`, pct: `${share.toFixed(2)}%`, target: price(d[1] + rs) };
}
/** On the card itself, under the history's filter: the signals that match, each with its entry, target and gap. */
function Matches({ x }: { x: Row }) {
  const th = useTheme();
  if (!x.today?.length || x.todayOf == null) return null;
  return (
    <View style={{ gap: 4 }}>
      <T s={12} soft>{tt("{0} of {1} signals match", { 0: x.today.length, 1: x.todayOf })}</T>
      {[...x.today].reverse().map((d) => {
        const g = gapOf(d);
        const [icon, c] = d[2] === "target" ? ["checkmark", th.gain] as const : d[2] === "sl" ? ["close", th.loss] as const : ["ellipse-outline", th.blue] as const;
        const end = d[2] === "target" ? tt("Target hit") : d[2] === "sl" ? tt("Stop loss hit") : tt("open");
        return (
          <View key={d[0]} accessible accessibilityLabel={`${d[0]}, ${tt("Entry")} ${price(d[1])}, ${tt("Target")} ${g?.target ?? "—"}, ${g?.rs ?? ""}, ${end}`} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <T s={12} b style={{ width: 38 }}>{d[0]}</T>
            <T s={12} numberOfLines={1} adjustsFontSizeToFit style={{ flex: 1 }}>{price(d[1])} → {g?.target}</T>
            <T s={12} b>{g?.rs}</T>
            <Ionicons name={icon} size={13} color={c} />
          </View>
        );
      })}
    </View>
  );
}

/** Today's signals of the stock, the latest first: the time, the entry, what came first and when, and what it made, before
 *  charges (user, 24 Dec 2026: "the thing we have in site for every stock last signal status ... in app"). `max`: only so many. */
function TodaySignals({ x, max }: { x: Row; max?: number }) {
  const th = useTheme();
  if (!x.today?.length) return null;
  const all = [...x.today].reverse();
  const shown = max ? all.slice(0, max) : all;
  return (
    <View>
      <T b style={{ paddingBottom: 4 }}>{tt("Signals today")}{x.todayOf != null ? ` · ${tt("{0} of {1} signals match", { 0: x.today.length, 1: x.todayOf })}` : ""}</T>
      {shown.map((d, i) => {
        const made = 100 * ((d[2] ? d[4] : x.now) / d[1] - 1);
        const c = d[2] === "target" ? th.gain : d[2] === "sl" ? th.loss : th.blue;
        const g = gapOf(d);
        return (
          <View key={d[0]}>
            {i > 0 && <Rule />}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 40, paddingTop: 8, paddingBottom: 2 }}>
              <T b style={{ width: 48 }}>{d[0]}</T><T soft style={{ flex: 1 }}>{price(d[1])}</T>
              <T c={c}>{d[2] === "target" ? tt("Target {0}", { 0: d[3] ?? "" }) : d[2] === "sl" ? tt("Stopped {0}", { 0: d[3] ?? "" }) : tt("open")}</T>
              <T b c={Math.abs(made) < 0.005 ? th.soft : made > 0 ? th.gain : th.loss} style={{ width: 64, textAlign: "right" }}>{pct(made)}</T>
            </View>
            {/* every signal's own target and gap (user, 25 Dec 2026: "every signal entry and it's target delta") */}
            {g && <T s={12} soft style={{ paddingLeft: 60, paddingBottom: d[6] != null ? 4 : 8 }}>{tt("Target {0}", { 0: g.target })} · {g.rs} ({g.pct})</T>}
            <Reach d={d} />
          </View>
        );
      })}
      {all.length > shown.length && <T s={12} soft style={{ paddingTop: 4 }}>{tt("{0} earlier", { 0: all.length - shown.length })}</T>}
      <T s={12} soft style={{ paddingTop: 4 }}>{tt("Before charges.")}</T>
    </View>
  );
}

/** One stock of the RSI 60 board. `modes`: the same stock at each 5-minute level, for the search. */
export const Stock = memo(function Stock({ x, far = 0, modes, onOpen }: { x: Row; far?: number; modes?: [string, Row][]; onOpen: (x: Row) => void }) {
  const th = useTheme();
  const bucket = useBucket();
  const buy = useBuy();
  const mine = bucket.has(x.sym);
  const v = useRead(x, far);
  return (
    <TradeRow name={x.sym} pill={v.pill} mood={v.mood} result={v.result} resultC={v.resultC} value={price(x.now)} change={v.change} changeC={v.changeC}
      goal meta={v.mood === "live" ? v.delta : undefined} line={v.levels && { levels: v.levels, r: v.r, running: true }}
      tag={<>{mine && <Ionicons name="bookmark" size={13} color={th.brand} accessibilityLabel={tt("Watchlist")} />}<TodayCount x={x} /></>}
      act={!buy || !x.all ? undefined : !signalOf(x, far) ? null : <Act text={tt("Buy")} label={tt("Buy {0}", { 0: x.sym })} c={th.gain} bg={th.gainBg} onPress={() => buy(x, far)} />}
      fold={() => (
        <>
          {v.levels && <Prices levels={v.levels} delta={v.delta} />}
          <Rsis quiet x={x} />
          <TodaySignals x={x} max={3} />
          <Wrap>
            <Chip tall role="checkbox" on={mine} icon={mine ? "bookmark" : "bookmark-outline"} text={mine ? tt("In watchlist") : tt("Add to watchlist")} label={tt("Keep {0} in the watchlist", { 0: x.sym })} onPress={() => bucket.toggle(x.sym, x.name, x.now)} />
            <Chip tall icon="reader-outline" text={tt("All details")} onPress={() => onOpen(x)} />
          </Wrap>
        </>
      )}>
      {x.todayOf != null ? <Matches x={x} /> : modes && <Cells quiet cells={modes.map(([level, m]) => [`${tt("5-min")} > ${level}`, word(m), m.all ? th.gain : undefined] as const)} />}
    </TradeRow>
  );
});

/** Everything known about one stock, in a sheet over the list. What can be done with it stays at the foot. */
export function StockSheet({ x, far = 0, open, onClose }: { x?: Row; far?: number; open: boolean; onClose: () => void }) {
  const bucket = useBucket();
  const buy = useBuy();
  const mine = !!x && bucket.has(x.sym);
  const can = buy && x && signalOf(x, far);
  return (
    <Sheet open={open && !!x} title={x?.sym ?? ""} sub={x?.name} onClose={onClose}
      foot={x && <>
        <View style={{ flex: 1 }}><Button quiet={mine || !!can} text={mine ? tt("Remove from watchlist") : tt("Add to watchlist")} onPress={() => bucket.toggle(x.sym, x.name, x.now)} /></View>
        {can && <View style={{ flex: 1 }}><Button buy text={tt("Buy")} onPress={() => { onClose(); buy(x, far); }} /></View>}
      </>}>
      {x && <About x={x} far={far} />}
    </Sheet>
  );
}
function About({ x, far }: { x: Row; far?: number }) {
  const v = useRead(x, far);
  return (
    <>
      <Lead value={price(x.now)} change={v.change} changeC={v.changeC} pill={v.pill} mood={v.mood} result={v.result} resultC={v.resultC} />
      {v.levels && <LevelLine big levels={v.levels} r={v.r} running delta={v.delta} />}
      {v.levels && !x.hit && <T soft>{tt("The plan buys at {0}. If it falls to {1}, get out. If it climbs to {2}, take the profit.", { 0: price(v.levels.entry), 1: price(v.levels.stop), 2: price(v.levels.target) })}</T>}
      <View style={{ gap: 6 }}><T b>{tt("RSI")}</T><Rsis x={x} /></View>
      {x.p_target != null && x.p_sl != null && <OddsBar target={100 * x.p_target} sl={100 * x.p_sl} />}
      <Pairs pairs={[!!v.inR && [tt("Gain against risk"), v.inR, v.resultC], [tt("Open"), price(x.open)], v.levels && [tt("Risk"), price(v.levels.entry - v.levels.stop)], v.levels && [tt("Gap from entry to target"), price(v.levels.target - v.levels.entry)]]} />
      <TodaySignals x={x} />
    </>
  );
}
