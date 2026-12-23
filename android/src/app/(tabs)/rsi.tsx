import { useLocalSearchParams } from "expo-router";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { View } from "react-native";

import { StocksBell } from "@/components/alerts";
import { OrdersToday } from "@/components/order";
import { Stock, StockSheet } from "@/components/stock";
import { Chip, Chips, Choice, Empty, Group, IconButton, Note, NumberBox, Pick, Rows, Search, Sheet, Slides } from "@/components/ui";
import { type R5, type Row, rowAt, useBoards, useR5 } from "@/lib/boards";
import { dm } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useKept } from "@/lib/kept";
import { search } from "@/lib/search";
import { delta, type Dir, firstDir, type Sort, sorted, SORTS } from "@/lib/sort";

type Show = "all" | "near" | "list";
const LEVELS = [["60", "> 60"], ["55", "> 55"], ["50", "> 50"]] as const;

/** One of the three lists. Drawn again only when its own stocks change, not at every tap on the page. */
const Board = memo(function Board({ first, rows, loading, stale, missing, wanted, paged, onAny, onOpen, refresh }: {
  /** the filters and the sort, as text: another one starts at the first page */ paged: string;
  /** the list the page opens with: the owner's orders are above it */ first: boolean; rows: Row[]; loading: boolean; stale: boolean; missing: boolean; /** the delta asked for, as text */ wanted?: string; onAny: () => void; onOpen: (x: Row) => void; refresh: () => Promise<unknown>;
}) {
  return (
    <Rows paged={paged} data={rows} id={(x) => x.sym} loading={loading} row={(x) => <Stock x={x} onOpen={onOpen} />} refresh={refresh}
      before={first || stale ? <>{first && <OrdersToday />}{stale && <Note>{tt("Could not update. Showing the last saved board.")}</Note>}</> : undefined}
      empty={missing ? <Empty icon="cloud-offline-outline" text={tt("Could not load. Pull down to try again.")} />
        : wanted ? <Empty icon="options-outline" text={wanted} action={tt("Any potential")} onAction={onAny} />
        : <Empty text={tt("No stock here right now.")} />} />
  );
});

export default function Stocks() {
  const { stocks, pulse, r5: listR5 } = useBoards();
  const [r5, setR5] = useR5();
  const [view, setView] = useState<Show>("all");
  const [min, setMin] = useKept<string>("rsi60:mindelta", "");
  const [unit, setUnit] = useKept<"pct" | "rs">("rsi60:deltaunit", "pct", ["pct", "rs"]);
  const [sort, setSort] = useKept<Sort>("rsi60:sort", "rsi", SORTS.map(([k]) => k));
  const [dir, setDir] = useKept<Dir>("rsi60:sortdir", "asc", ["asc", "desc"]);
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
    return { all: order(all), near: order(near), list: order(rows) };
  }, [rows, by]);
  // the search: every stock of the board, whatever the filters, with how it stands at each level
  const find = useCallback((typed: string) => search(d?.rows ?? [], typed, (x) => x.sym, (x) => x.name).map((x) => ({
    x: rowAt(x, listR5, pulse.data, d?.session), modes: LEVELS.map(([v]) => [v, rowAt(x, v, pulse.data, d?.session)] as [string, Row]),
  })), [d, listR5, pulse.data]);
  const stop = useCallback(() => setLooking(false), []);
  // as many as each list shows, after the filters (user, 23 Dec 2026)
  const parts = [["all", tt("Signals {0}", { 0: lists.all.length })], ["near", tt("Almost {0}", { 0: lists.near.length })], ["list", tt("All {0}", { 0: lists.list.length })]] as const;
  const onOpen = useCallback((x: Row) => {
    setSel(x);
    setAbout(true);
  }, []);
  const onAny = useCallback(() => setMin(""), [setMin]);
  const [again, tick] = [stocks.refresh, pulse.refresh];
  const refresh = useCallback(() => Promise.all([again(), tick()]), [again, tick]);
  const wanted = by.least > 0 ? tt("No stock with a potential of at least {0}{1}.", { 0: by.least, 1: by.unit === "pct" ? "%" : " ₹" }) : undefined;
  const live = pulse.data && pulse.data.day === d?.session ? tt("prices live {0}", { 0: pulse.data.at }) : tt("checked {0}", { 0: d?.computed?.slice(0, 5) ?? "—" });
  const amount = `${unit === "rs" ? "₹" : ""}${least}${unit === "pct" ? "%" : ""}`;
  const pick = (k: Sort) => {
    setSort(k);
    setDir(firstDir(k));
  };
  return (
    <>
    <Slides<Show> value={view} onChange={setView} options={parts} title={tt("Momentum")} sub={d?.session ? `RSI 60 · ${dm(d.session)} · ${live}` : undefined}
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
            <Pick<Sort> title={tt("Sort")} text={tt(SORTS.find(([k]) => k === sort)![1])} icon={dir === "asc" ? "arrow-up" : "arrow-down"} value={sort} options={SORTS.map(([k, label]) => [k, tt(label)] as const)} onChange={pick}
              more={dir === "asc" ? tt("High to low") : tt("Low to high")} onMore={() => setDir(dir === "asc" ? "desc" : "asc")} />
          </Chips>
        </>
      }>
      {(v) => <Board first={v === "all"} rows={lists[v]} loading={!d?.rows && !stocks.failed} stale={stocks.failed && !!d} missing={!d?.rows} wanted={wanted} paged={[listR5, by.least, by.unit, by.sort, by.dir].join()} onAny={onAny} onOpen={onOpen} refresh={refresh} />}
    </Slides>
      {looking && <Search label={tt("Search a stock")} hint={tt("Type a name: all {0} stocks of today are searched, whatever the filters.", { 0: rows.length })} find={find} id={(i) => i.x.sym} row={(i) => <Stock x={i.x} modes={i.modes} onOpen={onOpen} />} onClose={stop} />}
      <StockSheet x={rows.find((x) => x.sym === sel?.sym) ?? sel} open={about} onClose={() => setAbout(false)} />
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
}
