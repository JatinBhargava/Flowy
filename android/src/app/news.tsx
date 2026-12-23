import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { type ComponentRef, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";

import { Headline, open } from "@/components/headline";
import { Block, Chip, Chips, Dot, EDGE, Empty, Head, IconButton, Note, Page, Rule, SIDE, T } from "@/components/ui";
import { tt } from "@/lib/i18n";
import { type Brief, briefName, type News, type NewsItem, type Topic, TOPIC, useNews, when } from "@/lib/news";
import { type Theme, useTheme } from "@/lib/theme";

/*
 * The News screen (the website's News page, production/src/pages/news.tsx; server: aitrader/news.py). Claude's brief
 * before the open and after the close, the top stories, then every headline with topic chips. A tap opens the story.
 */

const PER_PAGE = 9; // user, 23 Dec 2026: "every headline 15 in one page do pagination", then "make it 9 in mobile"

/** Newer · 2 of 20 · Older */
function Pager({ page, pages, go }: { page: number; pages: number; go: (p: number) => void }) {
  const th = useTheme();
  if (pages <= 1) return null;
  const step = (to: number, label: string, icon: "chevron-back" | "chevron-forward", off: boolean) => (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: off }} disabled={off} onPress={() => go(to)} hitSlop={6}
      style={({ pressed }) => ({ flexDirection: icon === "chevron-back" ? "row" : "row-reverse", alignItems: "center", gap: 4, height: 44, paddingHorizontal: 14, borderRadius: 22, backgroundColor: th.card, opacity: off ? 0.35 : pressed ? 0.6 : 1 })}>
      <Ionicons name={icon} size={16} color={th.brand} /><T b c={th.brand}>{label}</T>
    </Pressable>
  );
  return (
    <View accessibilityRole="toolbar" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: SIDE, paddingTop: 16 }}>
      {step(page - 1, tt("Newer"), "chevron-back", page === 0)}
      <T soft>{tt("page {0} of {1}", { 0: page + 1, 1: pages })}</T>
      {step(page + 1, tt("Older"), "chevron-forward", page === pages - 1)}
    </View>
  );
}

type Filter = Topic | "all" | "other" | "stocks";
const FILTERS: readonly (readonly [Filter, string])[] = [
  ["all", tt("All")],
  ["markets", TOPIC.markets],
  ["economy", TOPIC.economy],
  ["world", TOPIC.world],
  ["companies", TOPIC.companies],
  ["stocks", tt("Names a stock")],
  ["ipo", TOPIC.ipo],
  ["commodities", TOPIC.commodities],
  ["rules", TOPIC.rules],
  ["other", TOPIC.other],
];

const impactC = (th: Theme, i: string) => (i === "positive" ? th.gain : i === "negative" ? th.loss : i === "mixed" ? th.amber : th.track);

function BriefBlock({ d, items }: { d: News; items: Map<string, NewsItem> }) {
  const th = useTheme();
  const [i, setI] = useState(0);
  if (!d.briefs.length)
    return <Block><T soft>{d.ai ? tt("Claude's first brief comes at {0} on a weekday, before the open, and the wrap at {1}, after the close.", { 0: d.times.morning, 1: d.times.evening }) : tt("Claude's briefs need the Claude key on the server. The headlines below need nothing.")}</T></Block>;
  const b: Brief = d.briefs[Math.min(i, d.briefs.length - 1)];
  return (
    <>
      <Chips>{d.briefs.slice(0, 4).map((x, k) => <Chip key={`${x.day}${x.kind}`} role="radio" on={k === i} text={`${briefName(x)} · ${when(`${x.day}T${x.at}`, d.day)}`} onPress={() => setI(k)} />)}</Chips>
      <Block>
        <T s={16} b>{b.mood}</T>
        {b.points.map((p, k) => (
          <View key={k} style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ paddingTop: 7 }}><Dot c={impactC(th, p.impact)} size={8} /></View>
            <View style={{ flex: 1, gap: 4 }}>
              <T><T s={12} b soft>{TOPIC[p.topic].toUpperCase()}  </T>{p.text}</T>
              {p.refs.map((r) => items.get(r)).filter((x): x is NewsItem => !!x).slice(0, 2).map((x) => (
                <Pressable key={x.id} accessibilityRole="link" onPress={() => open(x.url)} hitSlop={4} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 4, opacity: pressed ? 0.6 : 1 })}>
                  <Ionicons name="open-outline" size={12} color={th.soft} /><T s={12} soft numberOfLines={1} style={{ flex: 1 }}>{x.sources[0]}: {x.title}</T>
                </Pressable>
              ))}
            </View>
          </View>
        ))}
        {b.watch.length > 0 && <><Rule /><T s={12} b soft>{tt("To watch")}</T>{b.watch.map((w) => <T key={w.name}><T b>{w.name}</T>{w.why ? <T soft> · {w.why}</T> : null}</T>)}</>}
        {b.events.length > 0 && <><Rule /><T s={12} b soft>{b.kind === "morning" ? tt("Due today or tomorrow") : tt("Due next")}</T>{b.events.map((e) => <T key={e}>{e}</T>)}</>}
        <T s={12} soft>{tt("Claude Haiku 5.5 read {0} headlines at {1} · ${2}", { 0: b.headlines, 1: b.at, 2: b.usd.toFixed(4) })}</T>
      </Block>
      <Note>{tt("Written by Claude from the headlines only, not the articles. Check the linked story before acting; nothing here is advice.")}</Note>
    </>
  );
}

export default function NewsScreen() {
  const th = useTheme();
  const router = useRouter();
  const news = useNews();
  const d = news.data;
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const listY = useRef(0);
  const items = useMemo(() => new Map((d?.items ?? []).map((it) => [it.id, it])), [d]);
  const shown = useMemo(
    () => (d?.items ?? []).filter((it) => (filter === "all" ? true : filter === "stocks" ? it.syms.length > 0 : filter === "other" ? !it.topics.length : it.topics.includes(filter))),
    [d, filter],
  );
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE));
  const at = Math.min(page, pages - 1);
  const go = (p: number) => {
    setPage(p);
    scroller.current?.scrollTo({ y: listY.current, animated: true });
  };
  const top = (d?.top ?? []).map((id) => items.get(id)).filter((x): x is NewsItem => !!x);
  const [busy, setBusy] = useState(false);
  return (
    <Page title={tt("News")} action={<IconButton icon="close" label={tt("Close")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />}>
      <ScrollView ref={scroller} contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={busy} tintColor={th.soft} colors={[th.brand]} progressBackgroundColor={th.card} onRefresh={async () => { setBusy(true); await news.refresh(); setBusy(false); }} />}>
        {!d ? (
          <Empty icon={news.failed ? "cloud-offline-outline" : undefined} text={news.failed ? tt("The news isn't saved yet. It is read every 10 minutes from 06:00 to 23:30.") : tt("Loading the news…")} />
        ) : (
          <>
            <View style={{ height: SIDE }} />
            <BriefBlock d={d} items={items} />
            {top.length > 0 && (
              <>
                <Head title={tt("Top stories")} />
                <Block pad={false} gap={0}>{top.map((it, k) => <View key={it.id}>{k > 0 && <Rule inset={EDGE} />}<Headline it={it} today={d.day} card /></View>)}</Block>
              </>
            )}
            <View onLayout={(e) => (listY.current = e.nativeEvent.layout.y)}>
              <Head title={tt("Every headline")} note={tt("{0} of {1} · read at {2}", { 0: shown.length, 1: d.items.length, 2: d.at })} />
            </View>
            <Chips>{FILTERS.map(([k, label]) => <Chip key={k} role="radio" on={filter === k} text={label} onPress={() => { setFilter(k); setPage(0); }} />)}</Chips>
            {shown.length ? (
              <Block pad={false} gap={0}>
                {shown.slice(at * PER_PAGE, (at + 1) * PER_PAGE).map((it, k) => <View key={it.id}>{k > 0 && <Rule inset={EDGE} />}<Headline it={it} today={d.day} card /></View>)}
              </Block>
            ) : <Empty icon="search-outline" text={tt("No headline matches.")} />}
            <Pager page={at} pages={pages} go={go} />
          </>
        )}
      </ScrollView>
    </Page>
  );
}
