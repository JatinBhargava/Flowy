import { useLocalSearchParams } from "expo-router";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { StocksBell } from "@/components/alerts";
import { OrdersToday } from "@/components/order";
import { Stock, StockSheet } from "@/components/stock";
import { Chip, Chips, Choice, Empty, Group, IconButton, Note, NumberBox, Pick, Rows, Search, Sheet, Slides } from "@/components/ui";
import { type Boards, type R5, type Row, rowAt, useR5, useTabBoards } from "@/lib/boards";
import { dm } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useKept } from "@/lib/kept";
import { search } from "@/lib/search";
import { delta, type Dir, firstDir, signalDelta, type Sort, sorted, SORTS } from "@/lib/sort";

type Show = "all" | "today" | "near" | "list";
/** The "Today" list's own sort (user, 24 Dec 2026: "add who signal tab where show all the stock who gave signal and able to sort
 *  with tick and cross with their name"): by targets reached, by SLs hit, or by name. */
type TodaySort = "won" | "lost" | "sym";
const TODAY_SORTS = [["won", "Targets", "checkmark"], ["lost", "SLs", "close"], ["sym", "Name", "text"]] as const;
const hits = (x: Row, k: "target" | "sl") => x.today?.filter((d) => d[2] === k).length ?? 0;
/** Most of the chosen first; ties: more targets, then fewer SLs, then the name. Low to high reverses the whole order. */
function byToday(rows: Row[], by: TodaySort, dir: Dir): Row[] {
  const name = (a: Row, b: Row) => a.sym.localeCompare(b.sym);
  const out = [...rows].sort((a, b) => by === "sym" ? name(a, b)
    : by === "won" ? hits(b, "target") - hits(a, "target") || hits(a, "sl") - hits(b, "sl") || name(a, b)
    : hits(b, "sl") - hits(a, "sl") || hits(a, "target") - hits(b, "target") || name(a, b));
  return (by === "sym") === (dir === "asc") ? out : out.reverse();
}
/** The stocks with a signal today whose own gap from entry to target was at least that much, each with only those signals, so
 *  its ticks and crosses count them alone (user, 25 Dec 2026: "in momentum add the delta filter in history in app"). By the
 *  signal's gap, not the stock's now: most of these stocks no longer pass and have none. The card shows those signals, and
 *  the current one's levels only if it is among them (user, 25 Dec 2026: "not the latest entry - target ... if some stock
 *  give 4 but only 1 has 30 rs dif want to see that"). */
function withSignals(rows: Row[], least: number, unit: "pct" | "rs"): Row[] {
  if (!(least > 0)) return rows.filter((x) => !!x.today?.length);
  return rows.flatMap((x) => {
    const today = x.today?.filter((s) => (signalDelta(s, unit) ?? -Infinity) >= least);
    if (!today?.length) return [];
    const now = x.all && today.some((s) => s[0] === x.since);
    return [{ ...x, today, todayOf: x.today!.length, ...(now ? {} : { entry: undefined, sl: undefined, target: undefined, hit: null, r_now: undefined, p_target: undefined, p_sl: undefined }) }];
  });
}
const LEVELS = [["60", "> 60"], ["55", "> 55"], ["50", "> 50"]] as const;

/** One of the three lists. Drawn again only when its own stocks change, not at every tap on the page. */
const Board = memo(function Board({ first, rows, loading, stale, missing, wanted, none, paged, onAny, onOpen, refresh }: {
  /** the filters and the sort, as text: another one starts at the first page */ paged: string;
  /** the list the page opens with: the owner's orders are above it */ first: boolean; rows: Row[]; loading: boolean; stale: boolean; missing: boolean; /** the delta asked for, as text */ wanted?: string; /** said when the list is empty */ none?: string; onAny: () => void; onOpen: (x: Row) => void; refresh: () => Promise<unknown>;
}) {
  return (
    <Rows paged={paged} data={rows} id={(x) => x.sym} loading={loading} row={(x) => <Stock x={x} onOpen={onOpen} />} refresh={refresh}
      before={first || stale ? <>{first && <OrdersToday />}{stale && <Note>{tt("Could not update. Showing the last saved board.")}</Note>}</> : undefined}
      empty={missing ? <Empty icon="cloud-offline-outline" text={tt("Could not load. Pull down to try again.")} />
        : wanted ? <Empty icon="options-outline" text={wanted} action={tt("Any potential")} onAction={onAny} />
        : <Empty text={none ?? tt("No stock here right now.")} />} />
  );
});

/** On screen: live; hidden: as it was left (useTabBoards). */
export default function Stocks() {
  return <StocksBody b={useTabBoards()} />;
}
const StocksBody = memo(function StocksBody({ b }: { b: Boards }) {
  const { stocks, pulse, r5: listR5 } = b;
  const [r5, setR5] = useR5();
  const [view, setView] = useState<Show>("all");
  const [min, setMin] = useKept<string>("rsi60:mindelta", "");
  const [unit, setUnit] = useKept<"pct" | "rs">("rsi60:deltaunit", "pct", ["pct", "rs"]);
  const [sort, setSort] = useKept<Sort>("rsi60:sort", "rsi", SORTS.map(([k]) => k));
  const [dir, setDir] = useKept<Dir>("rsi60:sortdir", "asc", ["asc", "desc"]);
  const [tsort, setTsort] = useKept<TodaySort>("rsi60:todaysort", "won", ["won", "lost", "sym"]);
  const [tdir, setTdir] = useKept<Dir>("rsi60:todaydir", "desc", ["asc", "desc"]);
  const [open, setOpen] = useState(false);
  const [looking, setLooking] = useState(false);
  const [sel, setSel] = useState<Row>();
  // the search on Home opens this one
  const { find: asked } = useLocalSearchParams<{ find?: string }>();
  useEffect(() => {
    if (!asked) return;
    const id = setTimeout(() => setLooking(true), 350); // once the page has slid in: the keyboard would stop it halfway
    return () => clearTimeout(id);
  }, [asked]);
  const [about, setAbout] = useState(false);

  const d = stocks.data;
  const least = Number(min) || 0;
  // the buttons show a choice at once; the lists take it over right after, and a further tap interrupts them
  const rows = useMemo(() => (d?.rows ?? []).map((x) => rowAt(x, listR5, pulse.data, d?.session)), [d, listR5, pulse.data]);
  const by = useDeferredValue(useMemo(() => ({ least, unit, sort, dir }), [least, unit, sort, dir]));
  const lists = useMemo(() => {
    const all = rows.filter((x) => x.all);
    const near = rows.filter((x) => !x.all && x.miss.length === 1);
    const order = (v: Row[]) => sorted(by.least > 0 ? v.filter((x) => (delta(x, by.unit) ?? -Infinity) >= by.least) : v, by.sort, by.dir);
    // All is every stock of the board, whatever the delta (user, 24 Dec 2026: "in momentum all should show all the stocks
    // right with pagination"): a stock not passing has no entry or target, so a delta filter would hide it; only sorted
    return { all: order(all), near: order(near), list: sorted(rows, by.sort, by.dir), today: byToday(withSignals(rows, by.least, by.unit), tsort, tdir) };
  }, [rows, by, tsort, tdir]);
  // the search: every stock of the board, whatever the filters, with how it stands at each level
  const find = useCallback((typed: string) => search(d?.rows ?? [], typed, (x) => x.sym, (x) => x.name).map((x) => ({
    x: rowAt(x, listR5, pulse.data, d?.session), modes: LEVELS.map(([v]) => [v, rowAt(x, v, pulse.data, d?.session)] as [string, Row]),
  })), [d, listR5, pulse.data]);
  const touched = useMemo(() => ({ won: lists.today.filter((x) => hits(x, "target") > 0).length, lost: lists.today.filter((x) => hits(x, "sl") > 0).length }), [lists.today]);
  const stop = useCallback(() => setLooking(false), []);
  // as many as each list shows, after the filters (user, 23 Dec 2026)
  const parts = [["all", tt("Signals {0}", { 0: lists.all.length })], ["near", tt("Almost {0}", { 0: lists.near.length })], ["list", tt("All {0}", { 0: lists.list.length })], ["today", tt("Today {0}", { 0: lists.today.length })]] as const;
  // the day's record, last: a history mark and its count on the switch, "Today 24" for a screen reader (user: "make it last tab and have history mark")
  const marks = useMemo(() => ({ today: { icon: "history", text: String(lists.today.length) } }) as const, [lists.today.length]);
  const onOpen = useCallback((x: Row) => {
    setSel(x);
    setAbout(true);
  }, []);
  const onAny = useCallback(() => setMin(""), [setMin]);
  const [again, tick] = [stocks.refresh, pulse.refresh];
  const refresh = useCallback(() => Promise.all([again(), tick()]), [again, tick]);
  const wanted = by.least > 0 ? tt("No stock with a potential of at least {0}{1}.", { 0: by.least, 1: by.unit === "pct" ? "%" : " ₹" }) : undefined;
  const wantedToday = by.least > 0 && rows.some((x) => !!x.today?.length) ? tt("No signal today with a potential of at least {0}{1}.", { 0: by.least, 1: by.unit === "pct" ? "%" : " ₹" }) : undefined;
  const live = pulse.data && pulse.data.day === d?.session ? tt("prices live {0}", { 0: pulse.data.at }) : tt("checked {0}", { 0: d?.computed?.slice(0, 5) ?? "—" });
  const amount = `${unit === "rs" ? "₹" : ""}${least}${unit === "pct" ? "%" : ""}`;
  const pick = (k: Sort) => {
    setSort(k);
    setDir(firstDir(k));
  };
  return (
    <>
    <Slides<Show> value={view} onChange={setView} options={parts} marks={marks} title={tt("Momentum")} sub={d?.session ? `RSI 60 · ${dm(d.session)} · ${live}` : undefined}
      action={
        <View style={{ flexDirection: "row" }}>
          <IconButton icon="search" label={tt("Search a stock")} onPress={() => setLooking(true)} />
          <StocksBell now={{ r5, min: least, unit }} />
          <IconButton icon="options-outline" label={tt("Filters and sort")} onPress={() => setOpen(true)} dot={least > 0 || sort !== "rsi"} />
        </View>
      }
      head={
        <>
          <Chips>
            {LEVELS.map(([v, text]) => <Chip key={v} role="radio" text={v === r5 ? `RSI ${text}` : text} label={`${tt("5-min RSI")} ${text}`} on={v === r5} onPress={() => setR5(v)} />)}
            <Pick title={tt("Potential at least")} text={`${tt("Potential")} ${least > 0 ? `≥ ${amount}` : tt("any")}`} on={least > 0} value={least === 0 ? "" : unit === "pct" ? min : "own"}
              options={[["", tt("Any potential")], ...["0.5", "1", "1.5", "2"].map((v) => [v, `≥ ${v}%`] as const)]} onChange={(v) => { setMin(v); setUnit("pct"); }} more={tt("Another number")} onMore={() => setOpen(true)} />
            {view === "today" ? TODAY_SORTS.map(([k, label, icon]) => {
              const on = tsort === k;
              const way = k === "sym" ? (tdir === "asc" ? tt("A to Z") : tt("Z to A")) : tdir === "desc" ? tt("Most first") : tt("Fewest first");
              // how many stocks reached a target at least once, and how many hit an SL at least once (user: "in target show number who at
              // least touch 1 target same with sl")
              const n = k === "won" ? touched.won : k === "lost" ? touched.lost : null;
              const text = n == null ? tt(label) : `${tt(label)} ${n}`;
              return <Chip key={k} role="radio" on={on} icon={icon} text={text} end={on ? (tdir === "asc" ? "arrow-up" : "arrow-down") : undefined}
                label={`${tt("Sort")}: ${n == null ? tt(label) : k === "won" ? tt("{0} stocks reached a target", { 0: n }) : tt("{0} stocks hit an SL", { 0: n })}${on ? `, ${way}` : ""}`}
                onPress={() => { if (on) setTdir(tdir === "asc" ? "desc" : "asc"); else { setTsort(k); setTdir(k === "sym" ? "asc" : "desc"); } }} />;
            }) : (
              <Pick<Sort> title={tt("Sort")} text={tt(SORTS.find(([k]) => k === sort)![1])} icon={dir === "asc" ? "arrow-up" : "arrow-down"} value={sort} options={SORTS.map(([k, label]) => [k, tt(label)] as const)} onChange={pick}
                more={dir === "asc" ? tt("High to low") : tt("Low to high")} onMore={() => setDir(dir === "asc" ? "desc" : "asc")} />
            )}
          </Chips>
        </>
      }>
      {(v) => v === "today"
        ? <Board first={false} rows={lists.today} loading={!d?.rows && !stocks.failed} stale={stocks.failed && !!d} missing={!d?.rows} wanted={wantedToday} none={tt("No signal yet today.")} paged={[listR5, by.least, by.unit, tsort, tdir].join()} onAny={onAny} onOpen={onOpen} refresh={refresh} />
        : <Board first={v === "all"} rows={lists[v]} loading={!d?.rows && !stocks.failed} stale={stocks.failed && !!d} missing={!d?.rows} wanted={wanted} paged={[listR5, by.least, by.unit, by.sort, by.dir].join()} onAny={onAny} onOpen={onOpen} refresh={refresh} />}
    </Slides>
      {looking && <Search label={tt("Search a stock")} hint={tt("Type a name: all {0} stocks of today are searched, whatever the filters.", { 0: rows.length })} find={find} id={(i) => i.x.sym} row={(i) => <Stock x={i.x} modes={i.modes} onOpen={onOpen} />} onClose={stop} />}
      <StockSheet x={(view === "today" ? lists.today : rows).find((x) => x.sym === sel?.sym) ?? sel} open={about} onClose={() => setAbout(false)} />
      <Sheet open={open} title={tt("Filters and sort")} onClose={() => setOpen(false)} onReset={() => { setR5("60"); setMin(""); setUnit("pct"); pick("rsi"); }} done={tt("Show {0} stocks", { 0: lists[view].length })}>
        <Group label={tt("5-min RSI")}><Choice<R5> value={r5} onChange={setR5} options={LEVELS} /></Group>
        <Group label={tt("Potential at least")} note={tt("Gap from entry to target")}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <NumberBox bare label={tt("Potential at least")} value={least} empty={tt("any")} unit={unit === "pct" ? "%" : "₹"} onChange={(v) => setMin(v ? String(v) : "")} />
            <Choice<"pct" | "rs"> value={unit} onChange={setUnit} options={[["pct", "%"], ["rs", "₹"]]} />
          </View>
        </Group>
        <Group label={tt("Sort")}>
          <Choice<Sort> value={sort} onChange={pick} options={SORTS.map(([k, label]) => [k, tt(label)] as const)} />
          <Choice<Dir> value={dir} onChange={setDir} options={[["desc", tt("High to low")], ["asc", tt("Low to high")]]} />
        </Group>
      </Sheet>
    </>
  );
});
