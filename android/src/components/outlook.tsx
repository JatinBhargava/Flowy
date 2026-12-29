import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { Linking, Pressable, View } from "react-native";

import { Block, EDGE, Fold, Head, Note, Rule, T } from "@/components/ui";
import { usePoll } from "@/lib/data";
import { dm, ist, pct, pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { type Break, type Lean, type Outlook, planFor } from "@/lib/world";

/*
 * Claude's view of the next session, on the Global markets page (the website's components/outlook.tsx; server:
 * aitrader/outlook.py). A view with its score beside it, not a signal; the strikes are conditions at a level.
 */
const NAME = { NIFTY: "NIFTY 50", BANKNIFTY: "BANK NIFTY" } as const;
const when = (at: string) => (at.slice(0, 10) === ist().slice(0, 10) ? at.slice(11, 16) : `${dm(at.slice(0, 10))} ${at.slice(11, 16)}`);
export const useOutlook = () => usePoll<Outlook>("/api/outlook", 60_000);

export function OutlookCard({ d }: { d?: Outlook }) {
  const th = useTheme();
  const router = useRouter();
  const v = d?.view;
  if (!d || !v?.idx) return null;
  const lean: Record<Lean, [string, string]> = { up: [tt("Up"), th.gain], down: [tt("Down"), th.loss], sideways: [tt("Sideways"), th.ink] };
  const sure = { low: tt("low confidence"), medium: tt("medium confidence"), high: tt("high confidence") };
  const { n, right, sideways } = d.tally;
  const row = (under: string, b: Break, expiry: string) => {
    const up = b.kind === "CE";
    const c = up ? th.gain : th.loss;
    return (
      <Pressable accessibilityRole="button" accessibilityHint={tt("Option planner")} onPress={() => router.navigate({ pathname: "/plan", params: planFor(under, b, expiry) })} android_ripple={{ color: th.muted }}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: EDGE, paddingVertical: 8, opacity: pressed ? 0.7 : 1 })}>
        <View style={{ flex: 1, minWidth: 0 }}><T s={12} soft>{up ? tt("Resistance") : tt("Support")}</T><T b>{pts(b.level)}</T></View>
        <View style={{ alignItems: "flex-end" }}>
          <T>{up ? tt("Above it:") : tt("Below it:")} <T b c={c}>{b.strike.toLocaleString("en-IN")} {b.kind}</T></T>
          <T s={12} soft>{b.target != null ? tt("next level {0}", { 0: pts(b.target) }) : tt("no known level beyond")}</T>
        </View>
        <Ionicons name="chevron-forward" size={15} color={th.soft} />
      </Pressable>
    );
  };
  return (
    <>
      <Head title={tt("Claude's view for {0}", { 0: dm(v.day) })} note={v.score ? tt("This day is over. The next view comes at about 19:45.") : tt("Made {0} from {1} headlines and the figures on this page", { 0: when(v.at), 1: v.headlines })} />
      <Block pad={false} gap={0}>
        <T style={{ padding: EDGE }}>{v.summary}</T>
        {(["NIFTY", "BANKNIFTY"] as const).map((k) => {
          const x = v.idx[k];
          return x && (
            <View key={k}>
              <Rule />
              <View style={{ paddingHorizontal: EDGE, paddingTop: 12, paddingBottom: 4 }}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: 10 }}><T s={16} b>{NAME[k]}</T><T soft><T b c={lean[x.lean][1]}>{lean[x.lean][0]}</T> · {sure[x.confidence]}</T></View>
                <T s={12} soft>{tt("last close {0}, options of {1}", { 0: pts(x.close), 1: dm(x.expiry) })}</T>
              </View>
              {row(k, x.up, x.expiry)}
              <Rule inset={EDGE} />
              {row(k, x.down, x.expiry)}
            </View>
          );
        })}
        <Rule />
        <View style={{ paddingHorizontal: EDGE }}>
          <Fold label={tt("Why")}>
            <View style={{ gap: 12, paddingBottom: 16 }}>
              {v.reasons.map((r) => (
                <View key={r.text} style={{ flexDirection: "row", gap: 8 }}>
                  <View accessible accessibilityLabel={r.side === "up" ? tt("for up") : r.side === "down" ? tt("for down") : tt("both ways")} style={{ paddingTop: 3 }}><Ionicons name={r.side === "up" ? "arrow-up" : r.side === "down" ? "arrow-down" : "swap-vertical"} size={14} color={r.side === "up" ? th.gain : r.side === "down" ? th.loss : th.soft} /></View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <T>{r.text}</T>
                    {r.refs.map((x) => <Pressable key={x.url} accessibilityRole="link" hitSlop={6} onPress={() => void Linking.openURL(x.url).catch(() => {})}><T s={12} soft numberOfLines={1} style={{ textDecorationLine: "underline" }}>{x.title}</T></Pressable>)}
                  </View>
                </View>
              ))}
              <T><T b>{tt("Wrong if:")}</T> {v.risk}</T>
            </View>
          </Fold>
        </View>
      </Block>
      <Note>{n ? tt("Right {0} of {1} so far. Saying sideways every time would have been right {2} times.", { 0: right, 1: n, 2: sideways }) : tt("No score yet: each view is checked after the close, right or wrong.")} {tt("It can be wrong, and the strikes are not tested. Wait for the level to break, and set your SL in the Planner.")}</Note>
      {d.past.slice(0, 5).map((p) => (
        <Note key={p.day}>{dm(p.day)}: {Object.entries(p.idx).map(([k, s], i) => <T key={k} s={12} soft>{i > 0 ? ", " : ""}{k} {lean[s.lean][0]} <T s={12} b c={s.right ? th.gain : th.loss}>{s.right ? tt("right") : tt("wrong")}</T> ({pct(s.chg)})</T>)}</Note>
      ))}
    </>
  );
}
