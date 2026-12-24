import Ionicons from "@expo/vector-icons/Ionicons";
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { memo, type ReactNode, useCallback, useDeferredValue, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { BreakoutsBell } from "@/components/alerts";
import { atR, Lead, type Mood, type Pair, Pairs, Prices, Row, Track } from "@/components/trade";
import { Block, Cells, Chip, Chips, Choice, EDGE, Empty, Fold, Group, Head, IconButton, Note, Pick, Rows, Rule, Scroll, Search, Sheet, SIDE, SideTag, Slides, T, Toggle, Wrap } from "@/components/ui";
import { type Boards, type Pulse, useTabBoards } from "@/lib/boards";
import { usePoll } from "@/lib/data";
import { dm, ist, pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useKept, useKeptObject } from "@/lib/kept";
import { changed, type ClaudeBook, claudeRows, everyPlan, madeOf, moneyAt, onSide, ORB_SORTS, type OrbFilters, type OrbSort, passing, type Plan, type PlanState, type Range, riskOf, ruleOf, SCAN_KEY, type ScanResult, sortPlans, START, STATES, stepWords, type Trade, type Volume, wishOf } from "@/lib/orb";
import { rescan, type Show, SHOWS, shown, stepsShown } from "@/lib/orb-second";
import { search } from "@/lib/search";
import { type Theme, useTheme } from "@/lib/theme";

type Tab = "signals" | "claude" | "times";
const rs = (v: number) => `${v < -0.5 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const money = (v: number) => `${v > 0 ? "+" : ""}${rs(v)}`;
/** What a trade's row and its details draw: the first stop, the breakout price and the last of the three Ts shown on one line, and the prices under it. */
interface Way { entry: number; long: boolean; stop: number; stop0?: number; top?: number }
const lineOf = (w: Way) => ({ stop: w.stop0 ?? w.stop, entry: w.entry, target: stepsShown(w.entry, w.long, w.top)[2].price });
function Steps({ w, words }: { w: Way; words: { entry: string } }) {
  const th = useTheme();
  const moved = w.stop0 != null && w.stop !== w.stop0;
  return (
    <>
      <Cells quiet cells={[[words.entry, price(w.entry)], [moved ? tt("Stop now") : tt("Stop loss"), price(w.stop)], [moved ? tt("First stop") : tt("Stop distance"), moved ? price(w.stop0) : `${(riskOf(w) ?? 0).toFixed(1)}%`]]} />
      <Cells quiet cells={stepsShown(w.entry, w.long, w.top).map((s) => [`${s.hit ? "✓ " : ""}T${s.n}`, price(s.price), s.hit ? th.gain : undefined] as const)} />
    </>
  );
}
const tone = (th: Theme, v: number) => (v > 0 ? th.gain : v < 0 ? th.loss : th.soft);

/** What the row and its details both say about a plan. */
function readPlan(p: Plan, th: Theme) {
  const moods: Partial<Record<PlanState, Mood>> = { wait: "wait", active: "live", target: "won", stopped: "lost" };
  const again = p.again; // its first trade is over and it is out of its range again: a new break
  const breaking = p.live?.breaking;
  const words = p.state === "active" && !p.live?.stop_touched ? stepWords(p.top ?? 0, "open") : p.state === "target" ? stepWords(p.top ?? 0, "trail") : p.state === "closed" ? stepWords(p.top ?? 0, p.out_at === "15:14" ? "15:14" : "trail") : null;
  const pill = breaking ? (breaking === "up" ? tt("Breaking above now") : tt("Breaking below now")) : again ? (again === "up" ? tt("Above its range again") : tt("Below its range again")) : words ? words : p.state === "active" && p.live?.stop_touched ? tt("At its stop now") : p.state === "closed" ? tt("Squared off") : tt(STATES.find(([k]) => k === p.state)?.[1] ?? "Skip");
  const long = p.side !== "SHORT";
  const way: Way | undefined = Number.isNaN(p.entry) ? undefined : { entry: p.entry, long, stop: p.stop, stop0: p.stop0, top: p.top };
  const levels = way && lineOf(way);
  const made = madeOf(p);
  return {
    pill, mood: breaking || again ? ("live" as const) : (moods[p.state] ?? "off"), way, levels, running: made != null,
    r: levels && (made != null || p.state === "wait" || !!again) ? atR(levels, made != null && p.state !== "active" ? (p.out ?? p.price) : p.price) : null, // waiting: how near the price is
    result: made != null ? pct(made) : undefined, resultC: tone(th, made ?? 0), change: pct(p.chg_pct, 1), changeC: tone(th, p.chg_pct),
    words: { entry: long ? tt("Buy above") : tt("Sell below") },
  };
}
function PlanRow({ p, onOpen, children }: { p: Plan; onOpen: (p: Plan) => void; children?: ReactNode }) {
  const v = readPlan(p, useTheme());
  return (
    <Row name={p.symbol} tag={<SideTag long={p.side !== "SHORT"} />} pill={v.pill} mood={v.mood} result={v.result} resultC={v.resultC} meta={`${p.rvol?.toFixed(1) ?? "—"}×`}
      value={price(p.price)} change={v.change} changeC={v.changeC} line={v.levels && { levels: v.levels, r: v.r, running: v.running }}
      fold={() => (
        <>
          {v.way && <Steps w={v.way} words={v.words} />}
          <Cells quiet cells={[[tt("Volume"), `${p.rvol?.toFixed(1) ?? "—"}×`], [tt("Broke out"), p.break_at || "—"], [tt("Trend (EMA)"), p.ema_state === "bull" ? tt("▲ Bull") : p.ema_state === "bear" ? tt("▼ Bear") : p.ema_state === "mixed" ? tt("◆ Mixed") : "—"]]} />
          <Wrap><Chip tall icon="reader-outline" text={tt("All details")} onPress={() => onOpen(p)} /></Wrap>
        </>
      )}>
      {children}
    </Row>
  );
}
function PlanAbout({ p }: { p: Plan }) {
  const th = useTheme();
  const v = readPlan(p, th);
  const at = v.way && p.qty > 0 ? moneyAt(p) : undefined;
  const long = p.side !== "SHORT";
  const colour = p.or_color === "red" || p.or_color === "green" ? p.or_color : null;
  return (
    <>
      <Lead value={price(p.price)} change={v.change} changeC={v.changeC} pill={v.pill} mood={v.mood} result={v.result} resultC={v.resultC} />
      {v.levels && <Track big levels={v.levels} r={v.r} running={v.running} />}
      {v.way && <Steps w={v.way} words={v.words} />}
      <T soft>{p.status}</T>
      {at && <Pairs title={long ? tt("Shares to buy") : tt("Shares to sell")} pairs={[[tt("Shares"), p.qty.toLocaleString("en-IN")], [tt("Worth"), rs(p.entry * p.qty)],
        ...stepsShown(p.entry, long, p.top).map((s): Pair => [tt("At T{0}", { 0: s.n }), money(at(s.price)), tone(th, at(s.price))]), [tt("At stop loss"), money(at(p.stop)), tone(th, at(p.stop))]]} />}
      <Pairs title={tt("The breakout")} pairs={[
        p.or_done && [tt("Range"), `${price(p.or_low)} – ${price(p.or_high)}`], colour && [tt("Range colour"), `${tt(colour)} · ${colour === (long ? "green" : "red") ? tt("fits the trade") : tt("against the trade")}`],
        [tt("Volume"), `${p.rvol?.toFixed(1) ?? "—"}×`], !!p.listed_at && [tt("Joined the list"), p.listed_at], !!p.break_at && [tt("Broke out"), `${p.break_at}${p.break_rvol != null ? ` · ${p.break_rvol.toFixed(1)}×` : ""}`],
        [tt("Trend (EMA)"), p.ema_state === "bull" ? tt("▲ Bull") : p.ema_state === "bear" ? tt("▼ Bear") : p.ema_state === "mixed" ? tt("◆ Mixed") : "—"], [tt("Gap"), pct(p.gap_pct, 1)], [tt("Usual daily move"), `${p.atr_pct.toFixed(1)}%`],
      ]} />
    </>
  );
}

// ---- the filters

const VOLUMES = [["2", "≥ 2×"], ["3", "≥ 3×"], ["5", "≥ 5×"], ["0", "Any"]] as const;
const volumes = () => VOLUMES.map(([k, l]) => [k, k === "0" ? tt("Any") : l] as const);
const SIDES = () => [["mixed", tt("Buy & sell")], ["long", tt("Buy only")], ["short", tt("Sell only")]] as const;
const shows = (n: Record<Show, number>) => ([["all", tt("All")], ["enter", tt("Can enter")], ["past", tt("Past 1%")], ["trade", tt("In trade")], ["done", tt("Finished")]] as const).map(([k, l]) => [k, `${l} ${n[k]}`] as const);

/** The sort is not here: it has its own button in the row above the list (user, 24 Dec 2026). */
function Filters({ f, set, counts, open, close, found }: {
  f: OrbFilters; set: (part: Partial<OrbFilters>) => void;
  counts: Record<Show, number>; open: boolean; close: () => void; found: number;
}) {
  const rule = ruleOf(f.volume);
  return (
    <Sheet open={open} title={tt("Filters")} onClose={close} onReset={() => set({ ...START, plan_from: f.plan_from })} done={tt("Show {0} stocks", { 0: found })}>
      <Group label={tt("Volume at least")} note={f.volume === 5 ? tt("Volume 5× and a daily move of 2.5–6%: the rule tested on 2020–26.") : !f.volume ? tt("Every stock that broke its range, earliest first. Not the tested rule.") : tt("Volume {0}× usual and a usual daily move of {1}–{2}%", { 0: rule.min_rvol, 1: rule.atr_min, 2: rule.atr_max })}>
        <Choice<string> value={String(f.volume)} onChange={(v) => set({ volume: Number(v) as Volume })} options={volumes()} />
      </Group>
      <Group label={tt("Side")}><Choice<OrbFilters["sides"]> value={f.sides} onChange={(v) => set({ sides: v })} options={SIDES()} /></Group>
      <Group label={tt("Show")} note={tt("Can enter: waiting for the break, or out of its range now by at most 1%, either side, even after an earlier stop (then with the new break's levels). Past 1%: further out. No new entries from 15:00")}>
        <Choice<Show> value={f.show} onChange={(v) => set({ show: v })} options={shows(counts)} />
      </Group>
      <Group label={tt("Stop within")} note={tt("How far the first stop is from the entry: a nearer stop loses less when it is hit")}>
        <Choice<string> value={String(f.max_stop)} onChange={(v) => set({ max_stop: Number(v) })} options={[["0", tt("Any")], ["1", "1%"], ["2", "2%"], ["3", "3%"]]} />
      </Group>
      <Toggle label={tt("With the trend")} note={tt("Buys only in an up-trend, sells only in a down-trend (15-minute EMA 9/21 and RSI)")} value={f.trend} onChange={(on) => set({ trend: on })} />
    </Sheet>
  );
}

// ---- Claude's picks

function outcome(t: Trade | undefined): string {
  if (t?.breaking) return tt("Breaking out now");
  if (!t || t.state === "wait") return tt("Waiting for the break");
  if (t.state === "none") return t.why === "no break" ? tt("No break") : tt("Not taken");
  const words = stepWords(t.top ?? 0, t.state === "open" ? "open" : t.why === "15:15" ? "15:14" : "trail");
  if (words && (t.state === "open" || t.why === "trail" || t.why === "15:15")) return words;
  if (t.state === "open") return tt("In trade since {0}", { 0: t.in_at ?? "" });
  return t.why === "target" ? tt("Target hit") : t.why === "stop" ? tt("Stopped out") : tt("Squared off");
}

function PickRow({ p, t, lines }: ReturnType<typeof claudeRows>[number]) {
  const th = useTheme();
  const one = lines.length === 1 ? lines[0] : undefined;
  const mood: Mood = t?.breaking || t?.state === "open" ? "live" : t?.state === "done" ? ((t.net ?? 0) > 0 ? "won" : "lost") : t?.state === "none" ? "off" : "wait";
  const said = { pill: outcome(t), mood, value: t?.net != null ? money(t.net) : "—", valueC: t?.net != null ? tone(th, t.net) : th.soft, change: t?.net != null && t.entry && t.qty ? pct((100 * t.net) / (t.entry * t.qty)) : undefined, changeC: t?.net != null ? tone(th, t.net) : undefined };
  // the days before 24 Dec 2026 had one target; now the Ts count from the breakout price
  const wayOf = (l: (typeof lines)[number]): Way | undefined => (l.level == null ? undefined : { entry: l.level, long: l.side === "LONG", stop: l.stop, stop0: l.stop0, top: l.top });
  const drawn = one && (wayOf(one) ? lineOf(wayOf(one)!) : one);
  const at = drawn && t?.exit != null ? atR(drawn, t.exit) : null;
  return (
    <Row name={p.sym} tag={one && <SideTag long={one.side === "LONG"} />} {...said} line={drawn && at != null ? { levels: drawn, r: at, running: true } : undefined}
      fold={() => (
        <>
          {lines.map((l) => <View key={l.side} style={{ gap: 6 }}>{!one && <SideTag long={l.side === "LONG"} />}{wayOf(l) ? <Steps w={wayOf(l)!} words={{ entry: tt("Entry") }} /> : <Prices levels={l} words={{ stop: tt("Stop loss"), entry: tt("Entry") }} />}</View>)}
          <View style={{ gap: 2 }}><T s={12} soft>{tt("Why")}</T><T>{p.reason}</T></View>
          <View style={{ gap: 2 }}><T s={12} soft>{tt("Risk")}</T><T>{p.risk}</T></View>
        </>
      )} />
  );
}

const Claude = memo(function Claude({ v, failed, range, pulse, refresh }: { v?: ClaudeBook; failed: boolean; range: Range; pulse?: Pulse; refresh: () => Promise<unknown> }) {
  const th = useTheme();
  if (!v) return <Scroll refresh={refresh}><Note>{failed ? tt("Could not load. Pull down to try again.") : tt("Loading…")}</Note></Scroll>;
  const today = ist().slice(0, 10);
  const x = v.ranges[range];
  const rows = claudeRows(v, range, pulse);
  const net = rows.reduce((s, r) => s + (r.t?.net ?? 0), 0);
  const running = v.day === today && rows.some((r) => !r.t || r.t.state === "open" || r.t.state === "wait");
  const book = v.books?.[range];
  // the saved book, with the latest day's money at the live prices
  const moved = x?.status === "ok" ? net - (book?.days.find((d) => d.day === v.day)?.net ?? 0) : 0;
  const balance = (book?.balance ?? 0) + moved;
  return (
    <Scroll refresh={refresh}>
      {book && (
        <View style={{ paddingTop: SIDE }}><Block>
          <Cells cells={[[v.day === today ? tt("Today") : v.day ? dm(v.day) : tt("Day"), money(net), tone(th, net)], [tt("Balance"), rs(balance)], [tt("Since the start"), money(balance - book.start), tone(th, balance - book.start)]]} />
        </Block></View>
      )}
      {(v.day !== today || !x) && <Note>{tt("Picks come at about {0} on a market day.", { 0: range === "09:30" ? "09:34" : "09:48" })}</Note>}
      {rows.length > 0 ? (
        <>
          <Head title={`${tt("Claude's picks")} ${rows.length}`} note={`${running ? tt("Making so far, after charges") : tt("Made, after charges")}: ${money(net)}`} />
          {rows.map((r) => <PickRow key={r.p.sym} {...r} />)}
        </>
      ) : x ? (
        <Note>{x.status === "empty" ? tt("Nothing to pick from: no stock passed the rule when it looked.") : x.status === "failed" ? tt("No picks: Claude did not answer.") : tt("It picked none of the {0} stocks that passed.", { 0: x.cands.length })}</Note>
      ) : null}
      {!!book?.days.length && (
        <>
          <View style={{ height: 8 }} />
          <Block pad={false} gap={0}>
            <View style={{ paddingHorizontal: EDGE }}><Fold label={tt("Day by day ({0})", { 0: book.days.length })}><View style={{ marginHorizontal: -EDGE, paddingBottom: 8 }}>
            {book.days.slice(0, 20).map((d, i) => {
              const plus = d.day === v.day ? moved : 0;
              return (
                <View key={d.day}>
                  {i > 0 && <Rule inset={EDGE} />}
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: EDGE, paddingVertical: 8 }}>
                    <View style={{ flex: 1 }}><T b>{d.day === today ? tt("today") : dm(d.day)}</T><T s={12} soft>{d.trades ? tt("{0} of {1}", { 0: d.won, 1: d.trades }) : tt("no trade")}</T></View>
                    <View style={{ alignItems: "flex-end" }}><T b c={tone(th, d.net + plus)}>{money(d.net + plus)}</T><T s={12} soft>{rs(d.balance + plus)}</T></View>
                  </View>
                </View>
              );
            })}
            </View></Fold></View>
          </Block>
        </>
      )}
      <Note>{tt("₹2,00,000 for each range, ₹40,000 a stock, all sold by 15:15. After slippage and charges.")}</Note>
      <Note>{tt("T1 is 1% from the breakout price, T2 2% and so on. At T2 the stop moves to the breakout price, at T3 to T1, always two steps behind.")}</Note>
    </Scroll>
  );
});

// ---- by time

/** One stock at the time it broke out: the side in its arrow and colour. A tap opens its details. */
function Broke({ p, up, onOpen }: { p: Plan; up: boolean; onOpen: (p: Plan) => void }) {
  const th = useTheme();
  const c = up ? th.gain : th.loss;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${p.symbol}, ${up ? tt("broke above its range") : tt("broke below its range")}`} onPress={() => onOpen(p)} hitSlop={{ top: 4, bottom: 4, left: 3, right: 3 }}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 4, height: 34, paddingHorizontal: 11, borderRadius: 999, backgroundColor: up ? th.gainBg : th.lossBg, opacity: pressed ? 0.6 : 1 })}>
      <Ionicons name={up ? "arrow-up" : "arrow-down"} size={12} color={c} /><T b c={c}>{p.symbol}</T>
    </Pressable>
  );
}
/** Which stocks broke out when, newest first, as "Breakouts by time" on the website (user, 24 Dec 2026). "Now": the live
 *  prices show it, before the next scan has the candle. Within the page's filters. */
const Times = memo(function Times({ plans, at, filtered, loading, missing, onOpen, onClear, refresh }: {
  plans: Plan[]; /** when the live prices are from */ at?: string; filtered: boolean; loading: boolean; missing: boolean; onOpen: (p: Plan) => void; onClear: () => void; refresh: () => Promise<unknown>;
}) {
  const th = useTheme();
  const now = plans.filter((p) => !p.break_at && p.live?.breaking);
  const times = [...new Set(plans.flatMap((p) => p.break_at || []))].sort().reverse();
  const groups = [...(now.length ? [{ t: "", of: now }] : []), ...times.map((t) => ({ t, of: plans.filter((p) => p.break_at === t) }))];
  if (!groups.length) {
    return (
      <Scroll refresh={refresh}>
        {loading ? <Note>{tt("Loading…")}</Note> : missing ? <Empty icon="cloud-offline-outline" text={tt("Could not load. Pull down to try again.")} />
          : <Empty icon="time-outline" text={tt("No breakout with these filters yet.")} action={filtered ? tt("Clear filters") : undefined} onAction={filtered ? onClear : undefined} />}
      </Scroll>
    );
  }
  return (
    <Scroll refresh={refresh}>
      <View style={{ height: 8 }} />
      <Block pad={false} gap={0}>
        {groups.map(({ t, of }, i) => (
          <View key={t}>
            {i > 0 && <Rule inset={EDGE} />}
            <View style={{ flexDirection: "row", gap: 12, paddingHorizontal: EDGE, paddingVertical: 12 }}>
              <View style={{ width: 52, paddingTop: 1 }}>
                <T s={16} b c={t ? undefined : th.blue} accessibilityRole="header">{t || tt("Now")}</T>
                <T s={12} soft>{t ? (of.length === 1 ? tt("1 stock") : tt("{0} stocks", { 0: of.length })) : at?.slice(0, 5)}</T>
              </View>
              <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{of.map((p) => <Broke key={p.symbol} p={p} up={t ? p.side === "LONG" : p.live?.breaking === "up"} onOpen={onOpen} />)}</View>
            </View>
          </View>
        ))}
      </Block>
      <Note>{tt("The time is the start of the 5-minute candle that broke out. Newest first.")}</Note>
    </Scroll>
  );
});

// ---- the page

const RANGES = ["09:30", "09:45"] as const;

/** One stock of the search: its plan on the chosen range, and how it stands on both and in the user's own list. */
interface Hit { sym: string; price?: number; chg?: number; why?: string; place: boolean; picked: Range[]; p?: Plan; on: (readonly [Range, Plan | undefined])[] }
function Found({ x, onOpen }: { x: Hit; onOpen: (p: Plan) => void }) {
  const th = useTheme();
  if (!x.p) { // the scan makes no plan for it: say why
    const why = x.why?.includes("ban") ? tt("Skipped: in F&O ban") : x.why?.includes("below") ? tt("Skipped: price below ₹100") : tt("Skipped: no plan today");
    return <Row name={x.sym} pill={why} mood="off" value={x.price != null ? price(x.price) : "—"} change={x.chg != null ? pct(x.chg, 1) : undefined} changeC={tone(th, x.chg ?? 0)} />;
  }
  return (
    <PlanRow p={x.p} onOpen={onOpen}>
      <Cells quiet cells={[...x.on.map(([v, p]) => [v, p ? readPlan(p, th).pill : "—"] as const), [tt("Your filters"), x.place ? tt("Passes") : tt("Hidden"), x.place ? th.gain : undefined] as const]} />
      {x.picked.length > 0 && <T s={12} soft>{tt("Picked by Claude: {0}", { 0: x.picked.join(", ") })}</T>}
    </PlanRow>
  );
}

/** The list and the line above it. */
interface Listed { plans: Plan[]; head?: { title: string; total?: number } }

/** The list of signals. Drawn again only when its own rows change, not at every tap on the page. */
const Signals = memo(function Signals({ items, paged, filtered, loading, stale, missing, onOpen, onClear, refresh }: {
  items: Listed; /** the filters and the sort, as text */ paged: string; filtered: boolean; loading: boolean; stale: boolean; missing: boolean; onOpen: (p: Plan) => void; onClear: () => void; refresh: () => Promise<unknown>;
}) {
  const th = useTheme();
  const { plans, head } = items;
  return (
    <Rows<Plan> paged={paged} data={plans} id={(p) => p.symbol} refresh={refresh} loading={loading}
      row={(p) => <PlanRow p={p} onOpen={onOpen} />}
      before={<>{stale && <Note>{tt("Could not update. Showing the last saved board.")}</Note>}{head && <Head slim title={head.title} end={head.total != null && <T b c={tone(th, head.total)}>{tt("Average")} {pct(head.total, 1)}</T>} />}</>}
      empty={missing ? <Empty icon="cloud-offline-outline" text={tt("Could not load. Pull down to try again.")} />
        : filtered ? <Empty icon="options-outline" text={tt("No stock passes these filters.")} action={tt("Clear filters")} onAction={onClear} />
        : <Empty text={tt("No stock here right now.")} />} />
  );
});

/** On screen: live; hidden: as it was left (useTabBoards). */
export default function OrbTab() {
  return <OrbTabBody b={useTabBoards()} />;
}
const OrbTabBody = memo(function OrbTabBody({ b }: { b: Boards }) {
  const { pulse, claude } = b;
  // drawn in advance beside RSI 60 and Index, but its 2 MB scan is read only once it is opened
  const here = useIsFocused();
  const [opened, setOpened] = useState(here);
  if (here && !opened) setOpened(true);
  const scan = usePoll<ScanResult>(SCAN_KEY, 60_000, "big", opened);
  // Home shows Claude's picks, so its way in opens them
  const { at } = useLocalSearchParams<{ at?: string }>();
  const [from, setFrom] = useState<string>();
  const [tab, setTab] = useState<Tab>("signals");
  if (at !== from) {
    setFrom(at);
    if (at) setTab("claude");
  }
  const [f, set] = useKeptObject<OrbFilters>("orb:six", START);
  const [by, setBy] = useKept<OrbSort>("orb:sort", "rvol", ORB_SORTS.map(([k]) => k));
  const [dir, setDir] = useKept<"d" | "a">("orb:sortdir", "d", ["d", "a"]);
  const [open, setOpen] = useState(false);
  const [looking, setLooking] = useState(false);
  const range = f.plan_from;
  const [sel, setSel] = useState<Plan>();
  const [about, setAbout] = useState(false);
  const px = pulse.data;
  const info = scan.data?.info;

  // the buttons show a choice at once; the list takes it over right after (`want`), and a further tap interrupts it
  const want = useDeferredValue(useMemo(() => ({ f, by, dir }), [f, by, dir]));
  const listRange = want.f.plan_from;
  const planned = useMemo(() => rescan(scan.data, listRange), [scan.data, listRange]);
  const listed = useMemo(() => (planned ? passing(planned, want.f, px) : []), [planned, want.f, px]);
  const plan = listed.find((p) => p.symbol === sel?.symbol) ?? sel;
  const { items, found, place, counts } = useMemo(() => {
    const w = want.f;
    const pool = onSide(listed, w.sides);
    const seen = pool.filter((p) => shown(p, w.show));
    const counts = Object.fromEntries(SHOWS.map((k) => [k, pool.filter((p) => shown(p, k)).length])) as Record<Show, number>;
    // any volume comes earliest first until another sort is chosen
    const order = (x: Plan[]) => (!w.volume && want.by === "rvol" ? x : sortPlans(x, want.by, want.dir === "d"));
    const trades = order(seen);
    const done = trades.map(madeOf).filter((r) => r != null);
    const total = done.length ? done.reduce((a, r) => a + r, 0) / done.length : undefined;
    const rows: Listed = {
      plans: trades,
      head: trades.length ? { total, title: `${w.volume ? tt("Trades by the rules") : tt("All breakouts")} ${trades.length}` } : undefined,
    };
    return { counts, items: rows, found: trades.length, place: new Set(seen.map((p) => p.symbol)) };
  }, [listed, want]);
  // the search: every stock of the scan, whatever the filters, with how it stands on both ranges
  const every = useMemo(() => {
    const r = scan.data;
    if (!looking || !r) return [];
    const ranges = RANGES.map((v) => [v, everyPlan(rescan(r, v), want.f, px)] as const);
    const picked = (sym: string) => RANGES.filter((v) => claude.data?.day === r.info.day && claudeRows(claude.data, v, px).some((c) => c.p.sym === sym));
    const extra = r.picks.filter((p) => !r.all.some((x) => x.symbol === p.symbol)).map((p) => ({ symbol: p.symbol, price: p.price, chg_pct: p.chg_pct, why: "" }));
    return [...r.all, ...extra].map((x) => ({
      sym: x.symbol, price: x.price, chg: x.chg_pct, why: x.why, place: place.has(x.symbol), picked: picked(x.symbol),
      p: ranges.find(([v]) => v === listRange)![1].get(x.symbol), on: ranges.map(([v, m]) => [v, m.get(x.symbol)] as const),
    }));
  }, [looking, scan.data, want, px, claude.data, place, listRange]);
  const find = useCallback((typed: string) => search(every, typed, (x) => x.sym), [every]);
  const stop = useCallback(() => setLooking(false), []);
  const n = changed(f);
  const [again, picks, tick] = [scan.refresh, claude.refresh, pulse.refresh];
  const refresh = useCallback(() => Promise.all([again(), picks(), tick()]), [again, picks, tick]);
  const onOpen = useCallback((p: Plan) => {
    setSel(p);
    setAbout(true);
  }, []);
  const onClear = useCallback(() => set({ ...START, plan_from: range, volume: f.volume }), [set, range, f.volume]);
  // as many as the list shows, after the filters
  const parts = [["signals", scan.data ? tt("Signals {0}", { 0: found }) : tt("Signals")], ["claude", tt("Claude's picks")], ["times", scan.data ? tt("By time {0}", { 0: items.plans.filter((p) => p.break_at || p.live?.breaking).length }) : tt("By time")]] as const;
  const sortName = tt(!f.volume && by === "rvol" ? "Broke out" : ORB_SORTS.find(([k]) => k === by)![1]);
  return (
    <>
    <Slides<Tab> value={tab} onChange={setTab} options={parts} title={tt("Breakouts")} sub={info ? `ORB · ${dm(info.day)} · ${px?.day === info.day ? tt("prices live {0}", { 0: px.at }) : tt("checked {0}", { 0: info.as_of })}` : undefined}
      action={
        <View style={{ flexDirection: "row" }}>
          <IconButton icon="search" label={tt("Search a stock")} onPress={() => setLooking(true)} />
          {tab !== "claude" && <BreakoutsBell now={wishOf(f)} />}
          {tab !== "claude" && <IconButton icon="options-outline" label={tt("Filters")} onPress={() => setOpen(true)} dot={n > 0} />}
        </View>
      }
      head={
        <>
          <Chips>
            {RANGES.map((v) => <Chip key={v} role="radio" text={v} label={`${tt("Range ends")} ${v}`} on={v === range} onPress={() => set({ plan_from: v })} />)}
            {tab !== "claude" && (
              <>
                {n > 0 && <Chip on icon="options-outline" text={tt("Filters {0}", { 0: n })} onPress={() => setOpen(true)} />}
                <Pick title={tt("Volume at least")} text={f.volume ? `${tt("Volume")} ≥ ${f.volume}×` : tt("Any volume")} value={String(f.volume)} options={volumes()} onChange={(v) => set({ volume: Number(v) as Volume })} />
                <Pick<Show> title={tt("Show")} text={shows(counts).find(([k]) => k === f.show)![1]} on={f.show !== "all"} value={f.show} options={shows(counts)} onChange={(v) => set({ show: v })} />
                <Pick<OrbFilters["sides"]> title={tt("Side")} text={SIDES().find(([k]) => k === f.sides)![1]} on={f.sides !== "mixed"} value={f.sides} options={SIDES()} onChange={(v) => set({ sides: v })} />
                {tab === "signals" && <Pick<OrbSort> title={tt("Sort")} text={sortName} icon={dir === "d" && !(!f.volume && by === "rvol") ? "arrow-down" : "arrow-up"} value={by} options={ORB_SORTS.map(([k, label]) => [k, tt(label)] as const)} onChange={(k) => { setBy(k); setDir(k !== "symbol" && k !== "break" ? "d" : "a"); }}
                  more={dir === "d" ? tt("Low to high") : tt("High to low")} onMore={() => setDir(dir === "d" ? "a" : "d")} />}
              </>
            )}
          </Chips>
        </>
      }>
      {(v) => (v === "claude" ? <Claude v={claude.data} failed={claude.failed} range={listRange} pulse={px} refresh={refresh} />
        : v === "times" ? <Times plans={items.plans} at={px?.at} filtered={changed(want.f) > 0} loading={!scan.data && !scan.failed} missing={!scan.data} onOpen={onOpen} onClear={onClear} refresh={refresh} />
        : <Signals items={items} paged={JSON.stringify(want)} filtered={changed(want.f) > 0} loading={!scan.data && !scan.failed} stale={scan.failed && !!scan.data} missing={!scan.data} onOpen={onOpen} onClear={onClear} refresh={refresh} />)}
    </Slides>
      {looking && <Search label={tt("Search a stock")} hint={scan.data ? tt("Type a name: all {0} stocks of today are searched, whatever the filters.", { 0: every.length }) : tt("Loading…")} find={find} id={(x) => x.sym} row={(x) => <Found x={x} onOpen={onOpen} />} onClose={stop} />}
      <Sheet open={about && !!plan} title={plan?.symbol ?? ""} sub={plan && `${plan.side !== "SHORT" ? tt("Buy") : tt("Sell")} · ${tt("Range ends")} ${range}`} onClose={() => setAbout(false)}>{plan && <PlanAbout p={plan} />}</Sheet>
      <Filters f={f} set={set} counts={counts} open={open} close={() => setOpen(false)} found={found} />
    </>
  );
});
