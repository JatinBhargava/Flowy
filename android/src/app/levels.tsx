import { useRouter } from "expo-router";
import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { Block, Choice, EDGE, Empty, Fold, Head, IconButton, Note, Page, Rule, Scroll, SIDE, T } from "@/components/ui";
import { usePoll } from "@/lib/data";
import { ladder, type LevelRow, type Levels, type Step, tally } from "@/lib/day-levels";
import { dm, ist, pct } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { crore, type World } from "@/lib/world";

/*
 * The day's levels (user, 31 Dec 2026: "in new page ... can we make an analyzer ... which everyday help us"; the website's
 * pages/levels.tsx; server: aitrader/day_levels.py). A map with its own score beside it, not a signal.
 */
const whole = (x: number) => Math.round(x).toLocaleString("en-IN");

function Ladder({ r }: { r: LevelRow }) {
  const th = useTheme();
  const state = { held: [tt("held"), th.gain], broke: [tt("broke"), th.loss], testing: [tt("being tested"), th.ink] } as const;
  const row = (x: Step, i: number) => {
    const here = x.kind === "here", z = x.kind === "zone" ? x.z : null, s = z?.state && state[z.state];
    const text = x.kind === "here" ? (r.now ? tt("Now, at {0}", { 0: r.now.at }) : tt("Close on {0}", { 0: dm(r.last_day) }))
      : x.kind === "limit" ? (x.side === "up" ? (x.often === 8 ? tt("8 days of 10 stay below this") : tt("Half the days stay below this")) : x.often === 8 ? tt("8 days of 10 stay above this") : tt("Half the days stay above this"))
        : x.z.why.map((w) => tt(w)).join(", ");
    const c = here ? th.card : undefined;
    return (
      <View key={i}>
        {i > 0 && <Rule />}
        <View accessible style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingHorizontal: EDGE, paddingVertical: 8, backgroundColor: here ? th.ink : x.kind === "limit" ? th.muted : undefined }}>
          <T b c={c} style={{ width: 62 }}>{whole(x.price)}</T>
          <View style={{ flex: 1 }}><T s={x.kind === "limit" ? 12 : 14} b={here} c={c}>{text}</T>{s && <T s={12} b c={s[1]}>{`${s[0]} · ${z!.at}`}</T>}</View>
          {z && <T s={12} soft>{tt("{0} of 100 days", { 0: z.reach })}</T>}
        </View>
      </View>
    );
  };
  return <Block pad={false} gap={0}>{ladder(r).map(row)}</Block>;
}

export default function LevelsScreen() {
  const th = useTheme();
  const router = useRouter();
  const got = usePoll<Levels>("/api/levels", 60_000);
  const w = usePoll<World>("/api/world", 60_000);
  const [name, setName] = useState("NIFTY 50");
  const rows = got.data?.rows ?? [];
  const r = rows.find((x) => x.name === name) ?? rows[0];
  const { gift, vix, flows } = w.data?.india ?? {};
  const t = r && tally(r.past);
  const step = (n: number, title: string, now: ReactNode, use: string, proof: string) => (
    <View style={{ gap: 4, paddingHorizontal: EDGE, paddingVertical: 14 }}><T b>{`${n}. ${title}`}</T>{now ? <T>{now}</T> : null}<T s={12}>{use}</T><T s={12} soft>{proof}</T></View>
  );
  return (
    <Page title={tt("Levels")} sub={r ? tt("levels for {0}", { 0: r.day === ist().slice(0, 10) ? tt("today") : dm(r.day) }) : undefined} action={<IconButton icon="close" label={tt("Close")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />}>
      <Scroll refresh={() => Promise.all([got.refresh(), w.refresh()])}>
        {!r || !t ? <Empty icon={got.failed ? "cloud-offline-outline" : undefined} text={got.failed ? tt("The levels aren't saved yet. Trying again every minute.") : tt("Loading…")} /> : (
          <>
            {got.failed && <Note>{tt("Could not update. Showing the last saved board.")}</Note>}
            <View style={{ padding: SIDE, gap: 12 }}>
              <Choice value={r.name} options={rows.map((x) => [x.name, x.name] as const)} onChange={setName} />
              <T style={{ paddingHorizontal: 4 }}>
                {tt("An average day moves {0} points from low to high.", { 0: whole(r.adr) })}{" "}
                {r.now ? (r.now.used >= 100 ? tt("Today has already moved {0}% of that: a further long move is less usual.", { 0: r.now.used }) : tt("Today has moved {0}% of that so far.", { 0: r.now.used }))
                  : tt("8 days of 10 stay below {0}, and 8 of 10 above {1}.", { 0: whole(r.range.up[1]), 1: whole(r.range.down[1]) })}
              </T>
            </View>
            <Ladder r={r} />
            {t.n > 0 && (
              <>
                <Head title={tt("The last {0} days:", { 0: t.n }).replace(/:$/, "")} note={tt("stayed below the upper limit on {0}, above the lower on {1}. Levels met: {2} held, {3} broke.", { 0: t.up, 1: t.down, 2: t.held, 3: t.broke })} />
                <Block pad={false} gap={0}>
                  <View style={{ flexDirection: "row", paddingHorizontal: EDGE, paddingVertical: 8 }}>{[tt("Day"), tt("Upper"), tt("Lower"), tt("Held / broke")].map((x, i) => <T key={x} s={12} soft style={{ flex: 1, textAlign: i ? "right" : "left" }}>{x}</T>)}</View>
                  {r.past.map((p) => (
                    <View key={p.day}><Rule inset={EDGE} />
                      <View accessible style={{ flexDirection: "row", alignItems: "center", minHeight: 40, paddingHorizontal: EDGE }}>
                        <T style={{ flex: 1 }}>{dm(p.day)}</T>
                        {[p.up, p.down].map((ok, i) => <T key={i} s={12} c={ok ? th.gain : th.loss} style={{ flex: 1, textAlign: "right" }}>{ok ? tt("inside") : tt("beyond")}</T>)}
                        <T style={{ flex: 1, textAlign: "right" }}>{`${p.held} / ${p.broke}`}</T>
                      </View>
                    </View>
                  ))}
                </Block>
              </>
            )}
            <Head title={tt("Check these every day, in this order")} />
            <Block pad={false} gap={0}>
              {step(1, tt("The day's usual range"), `${whole(r.range.down[1])} ${tt("to")} ${whole(r.range.up[1])}`, tt("Put targets inside it. A target beyond it needs a rare day."), tt("Tested: held on about 8 days of 10 on each side, in 2021–23 and again in 2024–26."))}
              <Rule inset={EDGE} />{step(2, tt("The lines: pivot, yesterday's high and low, averages"), tt("in the tables above"), tt("Use them to place a stop or a target, and wait to see what price does there."), tt("Tested: price turned back at a line 47 times in 100, the same as at a random price."))}
              <Rule inset={EDGE} />{step(3, tt("Strikes with the most open options"), r.oi ? tt("calls {0}, puts {1}", { 0: r.oi.calls.map(whole).join(", ") || "—", 1: r.oi.puts.map(whole).join(", ") || "—" }) : null, tt("Many traders watch these strikes, most of all near expiry."), tt("Not tested: we have no past option data."))}
              <Rule inset={EDGE} />{step(4, tt("What happened overnight"), [gift && `${tt("GIFT Nifty")} ${pct(gift.chg)}`, vix && `VIX ${vix.price.toFixed(1)}`, flows?.[0] && `FII ${crore(flows[0].fii.net)}`].filter(Boolean).join(" · "), tt("GIFT Nifty hints at the open, VIX at the size of the day."), tt("Not tested here."))}
              <Rule inset={EDGE} />{step(5, tt("News and events"), null, tt("On a big event day (RBI, Budget, Fed) expect a wider range."), tt("Claude's view is scored every day on the Global page."))}
              <Rule inset={EDGE} />{step(6, tt("After the open"), r.now ? tt("{0}% of the range used", { 0: r.now.used }) : tt("from 09:20"), tt("The map is drawn again from the opening price. See how much of the range is already used."), tt("Tested: following the break of the first 15 minutes made nothing on average, before costs."))}
            </Block>
            <View style={{ height: 20 }} />
            <Block pad={false}><View style={{ paddingHorizontal: EDGE }}><Fold label={tt("How it works")}><View style={{ gap: 10, paddingBottom: 16 }}>
              <T s={12} soft>{tt("Before the open, distances count from the last close; after it, from the opening price. The range comes from the average high less low of the last 14 days and from how far NIFTY and BANK NIFTY went on 1,462 days from 2021 to 2026.")}</T>
              <T s={12} soft>{tt("Pivot = (high + low + close) / 3 of the day before. R1 and S1 are the first levels above and below it, R2 and S2 the next. CPR is the band around the pivot. Lines very close together are shown as one.")}</T>
              <T s={12} soft>{tt("Held: after touching the level, price went back a fifth of an average day before going a fifth beyond it. Broke: the other way round.")}</T>
            </View></Fold></View></Block>
            <Note>{tt("Saved {0}. Information only, not investment advice.", { 0: `${dm(got.data!.computed.slice(0, 10))} ${got.data!.computed.slice(11)}` })}</Note>
          </>
        )}
      </Scroll>
    </Page>
  );
}
