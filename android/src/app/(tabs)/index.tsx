import Ionicons from "@expo/vector-icons/Ionicons";
import { type Href, useRouter } from "expo-router";
import { memo, type ReactNode, useEffect, useState } from "react";
import { Image, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { KungfuMark } from "@/components/kungfu";
import { OrdersToday } from "@/components/order";
import { Headline } from "@/components/headline";
import { GuideCard } from "@/components/guide";
import { lightOf } from "@/components/light";
import { Wordmark } from "@/components/logo";
import { useRead } from "@/components/stock";
import { type Mood, State } from "@/components/trade";
import { cardOf, EDGE, type Icon, IconButton, Reveal, Rule, Scroll, SIDE, T, Turn } from "@/components/ui";
import { type Boards, readIndex, type Row, rowAt, useTabBoards } from "@/lib/boards";
import { useBucket } from "@/lib/bucket";
import { usePoll } from "@/lib/data";
import { dm, ist, pct, pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { claudeRows } from "@/lib/orb";
import { briefName, useNews } from "@/lib/news";
import { type AgentView, agentView, useOrders } from "@/lib/orders";
import { useTheme } from "@/lib/theme";
import { crore, type World } from "@/lib/world";

const NIGHT = "#2e2126"; // on the picture, which is the same by day and by night
const money = (v: number) => `${v > 0.5 ? "+" : v < -0.5 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;

/** One part of the app in one line: what it says now. A tap opens its list under it, and the list leads to its page. */
function Part({ icon, mark, title, note, value, valueC, to, first, children }: { icon?: Icon; /** a drawn mark in place of the icon */ mark?: ReactNode; title: string; note: string; value?: string; valueC?: string; to: Href | (() => Href); first?: boolean; children?: ReactNode }) {
  const th = useTheme();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      {!first && <Rule inset={68} />}
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: EDGE, minHeight: 68, paddingVertical: 8, opacity: pressed ? 0.55 : 1 })}>
        {mark ?? <View style={{ width: 40, height: 40, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: th.brandBg }}><Ionicons name={icon ?? "ellipse"} size={19} color={th.brand} /></View>}
        <View style={{ flex: 1, minWidth: 0 }}><T s={16} b numberOfLines={1}>{title}</T><T s={12} soft numberOfLines={2}>{note}</T></View>
        {value ? <T s={22} b c={valueC}>{value}</T> : null}
        <Turn open={open} c={th.soft} />
      </Pressable>
      {open && (
        <Reveal>
          {children}
          <Rule inset={EDGE} />
          <Pressable accessibilityRole="button" onPress={() => router.navigate(typeof to === "function" ? to() : to)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 48, paddingHorizontal: EDGE, opacity: pressed ? 0.55 : 1 })}><T b c={th.brand}>{tt("Open {0}", { 0: title })}</T><Ionicons name="arrow-forward" size={15} color={th.brand} /></Pressable>
        </Reveal>
      )}
    </>
  );
}
function Line({ name, pill, mood, signal, end, endC }: { name: string; pill?: string; mood?: Mood; signal?: boolean; end?: string; endC?: string }) {
  return (
    <>
      <Rule inset={EDGE} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40, paddingHorizontal: EDGE }}>
        <T b numberOfLines={1} style={{ flex: 1 }}>{name}</T>
        {pill && mood ? <State text={pill} mood={mood} signal={signal} /> : null}
        <T b c={endC} style={{ minWidth: 64, textAlign: "right" }}>{end ?? ""}</T>
      </View>
    </>
  );
}
function StockLine({ x, far }: { x: Row; far?: number }) {
  const v = useRead(x, far);
  return <Line name={x.sym} pill={v.pill} mood={v.mood} end={v.result ?? v.change} endC={v.result ? v.resultC : v.changeC} />;
}

/** The whole day on one page; every part opens its own. */
/** On screen: live; hidden: as it was left (useTabBoards). */
export default function Home() {
  return <HomeBody b={useTabBoards()} />;
}
const HomeBody = memo(function HomeBody({ b }: { b: Boards }) {
  const th = useTheme();
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const wide = useWindowDimensions().width - 2 * SIDE; // measured, so that the picture reaches the cards' right edge on every phone
  const { stocks, index, pulse, claude, r5 } = b;
  const bucket = useBucket();
  const orders = useOrders();
  const news = useNews();
  const world = usePoll<World>("/api/world", 3 * 60_000);
  const { gift, vix, flows } = world.data?.india ?? {};
  // Dr. Kungfu Panda, for the owner only (the order service answers no one else)
  const owner = orders.balance != null;
  const [agent, setAgent] = useState<AgentView>();
  useEffect(() => {
    if (!owner) return;
    let live = true;
    agentView().then((r) => live && r.ok && setAgent(r)).catch(() => {});
    return () => { live = false; };
  }, [owner]);
  const brief = news.data?.briefs[0];
  const now = ist();
  const hour = Number(now.slice(11, 13));
  const d = stocks.data;
  const rows = (d?.rows ?? []).map((x) => rowAt(x, r5, pulse.data, d?.session));
  const pass = rows.filter((x) => x.all);
  const kept = bucket.items.flatMap((i) => rows.find((x) => x.sym === i.sym) ?? []).sort((a, b) => Number(b.all) - Number(a.all));
  const book = claude.data;
  const ranges = (["09:30", "09:45"] as const).map((r) => {
    const list = book ? claudeRows(book, r, pulse.data) : [];
    return { r, n: list.length, net: list.reduce((s, x) => s + (x.t?.net ?? 0), 0) };
  });
  const net = ranges.reduce((s, x) => s + x.net, 0);
  const tone = (v: number) => (v > 0.5 ? th.gain : v < -0.5 ? th.loss : th.soft);
  const lights = (index.data?.rows ?? []).map((x) => ({ name: x.name, ...lightOf(x, index.data!, pulse.data) })).filter((l) => l.side || l.soon);
  // a holiday shows itself: no prices of today come
  const trading = now.slice(11, 16) >= "09:15" && now.slice(11, 16) < "15:30" && (pulse.data?.day === now.slice(0, 10) || d?.session === now.slice(0, 10));
  const said = pulse.data && pulse.data.day === d?.session ? tt("prices live {0}", { 0: pulse.data.at }) : tt("checked {0}", { 0: d?.computed?.slice(0, 5) ?? "—" });
  return (
    <View style={{ flex: 1, backgroundColor: th.paper, paddingTop: top }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 56, paddingLeft: EDGE, paddingRight: 4 }}>
        <Wordmark height={32} />
        <IconButton icon="person-circle-outline" label={tt("Account")} onPress={() => router.navigate("/account")} />
      </View>
      <Scroll refresh={() => Promise.all([stocks.refresh(), index.refresh(), pulse.refresh(), claude.refresh(), bucket.refresh(), orders.refresh(), news.refresh(), world.refresh()])}>
        <View style={{ marginHorizontal: SIDE, marginBottom: SIDE, borderRadius: 20, overflow: "hidden", width: wide, height: wide / 2.4 }}>
          <Image source={require("../../../assets/scene.png")} style={{ position: "absolute", width: wide, height: wide / 2.4 }} accessibilityIgnoresInvertColors />
          <View style={{ padding: EDGE, paddingTop: 14 }}>
            <T s={22} round c={NIGHT} accessibilityRole="header">{hour < 12 ? tt("Good morning") : hour < 17 ? tt("Good afternoon") : tt("Good evening")}</T>
            <T s={12} b c={NIGHT}>{trading ? tt("Market open until 15:30") : tt("Market closed")}</T>
            {d?.session ? <T s={12} c={NIGHT}>{dm(d.session)} · {said}</T> : null}
          </View>
        </View>
        <Pressable accessibilityRole="search" accessibilityLabel={tt("Search a stock")} onPress={() => router.navigate({ pathname: "/rsi", params: { find: String(Date.now()) } })}
          style={({ pressed }) => ({ ...cardOf(th), marginBottom: SIDE, flexDirection: "row", alignItems: "center", gap: 10, height: 48, paddingHorizontal: EDGE, borderRadius: 16, opacity: pressed ? 0.6 : 1 })}><Ionicons name="search" size={18} color={th.soft} /><T soft>{tt("Search a stock")}</T></Pressable>
        <GuideCard />
        <OrdersToday />
        <View style={{ ...cardOf(th), overflow: "hidden" }}>
        <Part first icon="trending-up" title={tt("Momentum")} note={`${tt("signals now")} · RSI > ${r5}`} value={d?.rows ? String(pass.length) : "—"} to="/rsi">{pass.slice(0, 3).map((x) => <StockLine key={x.sym} x={x} />)}</Part>
        <Part icon="flash" title={tt("Breakouts")} note={`${tt("Claude's picks")}${book?.day ? ` · ${book.day === now.slice(0, 10) ? tt("today") : dm(book.day)}` : ""}`} value={book ? money(net) : "—"} valueC={tone(net)} to={() => ({ pathname: "/orb", params: { at: String(Date.now()) } })}>
          {ranges.some((x) => x.n > 0) && ranges.map((x) => <Line key={x.r} name={x.r} pill={tt("{0} stocks", { 0: x.n })} mood="off" end={money(x.net)} endC={tone(x.net)} />)}
        </Part>
        <Part icon="stats-chart" title={tt("Index")} note={lights.length ? lights.map((x) => `${x.name}: ${x.text}`).join(" · ") : tt("No signal now")} to="/indexes">
          {index.data?.rows?.map((x) => {
            const l = lightOf(x, index.data!, pulse.data);
            const chg = readIndex(x, "5", index.data!.low, index.data!.high, pulse.data)?.chg ?? x.chg;
            return <Line key={x.name} name={x.name} pill={l.text} mood={l.mood} signal end={chg != null ? pct(chg) : "—"} endC={(chg ?? 0) >= 0 ? th.gain : th.loss} />;
          })}
        </Part>
        <Part icon="bookmark" title={tt("Watchlist")} note={bucket.items.length ? tt("signals now") : tt("Open a stock and tap Add to watchlist to keep it here.")} value={bucket.items.length ? `${kept.filter((x) => x.all).length}/${bucket.items.length}` : undefined} to="/bucket">{kept.slice(0, 3).map((x) => <StockLine key={x.sym} x={x} far={50} />)}</Part>
        {owner && (
          <Part mark={<KungfuMark size={40} />} title={tt("Dr. Kungfu Panda")} to="/agent"
            note={agent ? `${tt("Paper")} · ${tt("{0} trades", { 0: agent.paper.trades })} · ${tt("live")} ${agent.live.on ? tt("on (shadow)") : tt("off")}${agent.today?.signals.some((s) => s.state === "open" && s.taken) ? ` · ${tt("in trade")}` : ""}` : tt("Your trading agent · only you see this")}
            value={agent && agent.paper.trades ? `${agent.paper.r >= 0 ? "+" : "−"}${Math.abs(agent.paper.r).toFixed(1)}R` : undefined}
            valueC={agent ? (agent.paper.r >= 0 ? th.gain : th.loss) : undefined}>
            {(agent?.today?.signals.length ? agent.today : agent?.days[0])?.signals.slice(-3).reverse().map((s, i) => {
              const open = s.state === "open", r = s.r ?? 0;
              return (
                <Line key={`${s.sym}${i}`} name={s.sym} pill={open && s.taken ? tt("in trade") : s.taken ? tt("traded") : (s.why ?? "").startsWith("watched") ? tt("watched") : tt("skipped")}
                  mood={open && s.taken ? "live" : s.taken ? (r >= 0 ? "won" : "lost") : "off"}
                  end={open ? (s.now != null ? `₹${s.now}` : "—") : `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}R`} endC={open ? th.blue : s.taken ? (r >= 0 ? th.gain : th.loss) : th.soft} />
              );
            })}
          </Part>
        )}
        {/* GIFT Nifty before the open, and what the big money did (user, 30 Dec 2026) */}
        {world.data?.india && (
          <Part icon="globe" title={tt("Global markets")} to="/world"
            note={[gift && `${tt("GIFT Nifty")} ${pct(gift.chg)}`, flows?.[0] && `FII ${crore(flows[0].fii.net)}`, vix && `VIX ${vix.price.toFixed(1)}`].filter(Boolean).join(" · ")}>
            {gift && <Line name={tt("GIFT Nifty")} pill={pts(gift.price)} mood="off" end={pct(gift.chg)} endC={tone(gift.chg * 100)} />}
            {vix && <Line name={tt("India VIX")} pill={pts(vix.price)} mood="off" end={pct(vix.chg)} />}
            {flows?.[0] && (["fii", "dii"] as const).map((k) => <Line key={k} name={`${k.toUpperCase()} · ${dm(flows[0].day)}`} end={crore(flows[0][k].net)} endC={tone(flows[0][k].net)} />)}
            {(world.data.world ?? []).filter((q) => ["ES=F", "^N225"].includes(q.sym)).map((q) => <Line key={q.sym} name={q.name} end={pct(q.chg)} endC={tone(q.chg * 100)} />)}
          </Part>
        )}
        <Part icon="newspaper" title={tt("News")} note={brief ? `${briefName(brief)}: ${brief.mood}` : tt("Top stories")} to="/news">
          {news.data?.top.slice(0, 3).map((id) => news.data!.items.find((x) => x.id === id)).filter((x) => !!x).map((x) => <View key={x.id}><Rule inset={EDGE} /><Headline it={x} today={news.data!.day} card /></View>)}
        </Part>
        </View>
      </Scroll>
    </View>
  );
});
