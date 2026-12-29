import { useRouter } from "expo-router";
import { View } from "react-native";

import { OutlookCard, useOutlook } from "@/components/outlook";
import { Block, Dot, EDGE, Empty, Fold, Head, IconButton, Note, Page, Rule, Scroll, SIDE, T } from "@/components/ui";
import { usePoll } from "@/lib/data";
import { dm, ist, pct, pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { type Theme, useTheme } from "@/lib/theme";
import { breadth, crore, type Group, GROUPS, isYield, signed, vixLevel, type World } from "@/lib/world";

/*
 * Global market status (user, 30 Dec 2026: "add global market status, fii and dii status, india vix, nifty singapor"; the
 * website's pages/world.tsx; server: aitrader/world.py). What happened, never what to do: nothing here is a signal.
 */
/** "08:05", or "29 Dec 15:40" on another day. */
const when = (at: string) => (at.slice(0, 10) === ist().slice(0, 10) ? at.slice(11, 16) : `${dm(at.slice(0, 10))} ${at.slice(11, 16)}`);
const tone = (th: Theme, v: number) => (v > 0 ? th.gain : v < 0 ? th.loss : th.soft);

export default function WorldScreen() {
  const th = useTheme();
  const router = useRouter();
  const got = usePoll<World>("/api/world", 60_000);
  const view = useOutlook();
  const d = got.data?.india ? got.data : undefined;
  const { gift, vix, flows } = d?.india ?? {};
  const b = breadth(d?.world ?? []);
  const last = flows?.[0];
  const title: Record<Group, string> = { futures: tt("US futures"), asia: tt("Asia"), europe: tt("Europe"), us: tt("US"), other: tt("Crude, gold, dollar") };
  const level = vix && { low: tt("Low: small moves expected"), normal: tt("Normal"), high: tt("High: big moves expected") }[vixLevel(vix.price)];
  const line = (name: string, note: string, value: string, change: string, c: string, open?: boolean) => (
    <View accessible style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: EDGE, paddingVertical: 8 }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T b numberOfLines={1}>{name}</T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>{open !== undefined && <Dot c={open ? th.gain : th.track} size={6} />}<T s={12} soft style={{ flexShrink: 1 }}>{note}</T></View>
      </View>
      <View style={{ alignItems: "flex-end" }}><T b>{value}</T><T s={12} b c={c}>{change}</T></View>
    </View>
  );
  const flow = (v: number) => <T b c={tone(th, v)} style={{ flex: 1.2, textAlign: "right" }}>{crore(v)}</T>;
  return (
    <Page title={tt("Global markets")} sub={d ? tt("Updated {0}", { 0: when(d.at) }) : undefined} action={<IconButton icon="close" label={tt("Close")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />}>
      <Scroll refresh={() => Promise.all([got.refresh(), view.refresh()])}>
        {!d ? <Empty icon={got.failed ? "cloud-offline-outline" : undefined} text={got.failed ? tt("The global market status isn't saved yet. Trying again every minute.") : tt("Loading…")} /> : (
          <>
            {got.failed && <Note>{tt("Could not update. Showing the last saved board.")}</Note>}
            <View style={{ height: SIDE }} />
            <Block pad={false} gap={0}>
              {gift && line(tt("GIFT Nifty"), tt("{0} future · {1}", { 0: dm(gift.expiry), 1: when(gift.at) }), pts(gift.price), pct(gift.chg), tone(th, gift.chg))}
              {vix && <><Rule inset={EDGE} />{line(tt("India VIX"), `${level} · ${when(vix.at)}`, pts(vix.price), pct(vix.chg), th.quiet)}</>}
              {last && (["fii", "dii"] as const).map((k) => <View key={k}><Rule inset={EDGE} />{line(k === "fii" ? tt("FII (foreign)") : tt("DII (Indian funds)"), tt("net on {0}, shares only", { 0: dm(last.day) }), crore(last[k].net), last[k].net > 0 ? tt("bought") : last[k].net < 0 ? tt("sold") : "", tone(th, last[k].net))}</View>)}
            </Block>
            <OutlookCard d={view.data} />
            {b.of > 0 && <Note>{tt("World share markets on their last day:")} <T s={12} b c={th.gain}>{tt("{0} up", { 0: b.up })}</T>, <T s={12} b c={th.loss}>{tt("{0} down", { 0: b.down })}</T>. {b.open ? tt("{0} open now.", { 0: b.open }) : tt("All closed now.")}</Note>}
            {GROUPS.map((g) => {
              const rows = d.world.filter((q) => q.group === g);
              return rows.length > 0 && (
                <View key={g}>
                  <Head title={title[g]} />
                  <Block pad={false} gap={0}>{rows.map((q, i) => <View key={q.sym}>{i > 0 && <Rule inset={EDGE} />}{line(q.name, `${q.open ? tt("Open") : tt("Closed")} · ${when(q.at)}`, `${pts(q.price)}${isYield(q) ? "%" : ""}`, isYield(q) ? tt("{0} points", { 0: signed(q.pts, 2) }) : pct(q.chg), tone(th, q.chg), q.open)}</View>)}</Block>
                </View>
              );
            })}
            {flows && flows.length > 1 && (
              <>
                <Head title={tt("FII and DII, day by day")} />
                <Block pad={false} gap={0}>
                  <View style={{ flexDirection: "row", paddingHorizontal: EDGE, paddingVertical: 8 }}><T s={12} soft style={{ flex: 0.8 }}>{tt("Day")}</T><T s={12} soft style={{ flex: 1.2, textAlign: "right" }}>FII</T><T s={12} soft style={{ flex: 1.2, textAlign: "right" }}>DII</T></View>
                  {flows.map((f) => <View key={f.day}><Rule inset={EDGE} /><View accessible style={{ flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: EDGE }}><T style={{ flex: 0.8 }}>{dm(f.day)}</T>{flow(f.fii.net)}{flow(f.dii.net)}</View></View>)}
                </Block>
              </>
            )}
            <View style={{ height: 20 }} />
            <Block pad={false}><View style={{ paddingHorizontal: EDGE }}><Fold label={tt("How it works")}><View style={{ gap: 10, paddingBottom: 16 }}>
              <T s={12} soft>{tt("GIFT Nifty is the NIFTY future traded at GIFT City almost around the clock; it was called SGX Nifty when it traded in Singapore. Its change is from its own last close. It usually stands a little above the NIFTY itself, so compare the change, not the level.")}</T>
              <T s={12} soft>{tt("India VIX is how much NIFTY is expected to move, read from option prices. When it rises, options cost more. It says how much, not which way.")}</T>
              <T s={12} soft>{tt("FII are foreign institutions, DII are Indian ones such as mutual funds and insurers. The figures are what they bought less what they sold in shares, not in futures and options. NSE publishes them once a day, in the evening, and they are provisional. Earlier days collect here from 29 Dec 2026.")}</T>
              <T s={12} soft>{tt("Claude's view is made at about 19:45 for the next trading day, and again at about 08:50 with the night's news. Claude chooses the direction and the two levels; the levels themselves are counted from recent highs and lows, the pivot and the strikes with the most open options. The strike is the listed one nearest the level.")}</T>
              <T s={12} soft>{tt("World prices come from Yahoo and can be about 15 minutes late. US futures count from their last price before the evening session, so in our morning they show what happened overnight.")}</T>
            </View></Fold></View></Block>
            <Note>{tt("Information only. We have not tested whether any of this predicts NIFTY.")}</Note>
          </>
        )}
      </Scroll>
    </Page>
  );
}
