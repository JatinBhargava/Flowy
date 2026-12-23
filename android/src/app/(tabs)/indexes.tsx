import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { IndexChart } from "@/components/chart";
import { Card, Dot, Fact, Line, Note, Screen, Seg, T } from "@/components/ui";
import { type IndexRow, type Indexes, type Pulse, type Sig, type Tf, readIndex, useBoards } from "@/lib/boards";
import { dm, ist, mins, pct, pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

const FRESH = 15; // minutes a signal counts as new

function useOutcome() {
  const th = useTheme();
  return (s: Sig, last: number) => {
    const gain = 100 * (s.side === "buy" ? 1 : -1) * ((s.exit ?? last) / s.price - 1);
    const word = s.sl == null ? "—" : s.hit === "target" ? tt("Target {0}", { 0: s.hit_at }) : s.hit === "sl" ? tt("SL {0}", { 0: s.hit_at }) : s.hit === "out" ? tt("Neither") : tt("open");
    return { word, gain: s.sl == null ? null : gain, c: s.hit === "target" ? th.gain : s.hit === "sl" ? th.loss : th.ink };
  };
}

/** The signal light of one index: grey none today, amber a cross under way, green a buy, red a sell; 5 and 15 minutes together. */
function Light({ x, d, pulse }: { x: IndexRow; d: Indexes; pulse?: Pulse }) {
  const th = useTheme();
  const now = ist();
  const all = x.day !== now.slice(0, 10) ? [] : (["5", "15"] as const).flatMap((tf) => {
    const r = readIndex(x, tf, d.low, d.high, pulse);
    return r ? [{ tf, ...r }] : [];
  });
  const hit = all.filter((r) => r.now).sort((a, b) => b.now!.at.localeCompare(a.now!.at))[0];
  const soon = hit && mins(now.slice(11, 16)) - mins(hit.now!.at) <= FRESH ? undefined : all.find((r) => r.forming);
  const side = soon ? soon.forming : hit?.now!.side;
  const c = soon ? th.amber : side === "buy" ? th.gain : side === "sell" ? th.loss : th.soft;
  const text = soon ? (side === "buy" ? tt("Buy forming") : tt("Sell forming")) : hit ? `${side === "buy" ? tt("Buy") : tt("Sell")} ${hit.now!.at}` : tt("No signal");
  const tf = (soon ?? hit)?.tf;
  return (
    <View accessible style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: side ? c : th.border, backgroundColor: soon || !side ? th.card : side === "buy" ? th.gainBg : th.lossBg }}>
      <Dot c={c} size={10} />
      <View style={{ flexShrink: 1 }}>
        <T s={12} b>{x.name}</T>
        <T s={11} soft={!side}>{text}{tf ? ` · ${tt("{0} min", { 0: tf })}` : ""}</T>
      </View>
    </View>
  );
}

function IndexCard({ x, tf, d, pulse }: { x: IndexRow; tf: Tf; d: Indexes; pulse?: Pulse }) {
  const th = useTheme();
  const outcome = useOutcome();
  const r = readIndex(x, tf, d.low, d.high, pulse);
  if (!r) return null;
  const { f, last, rsi, ma, forming, now } = r;
  const plan = now?.sl != null ? now : undefined;
  const odds = plan && x.odds?.[tf][plan.side];
  const [state, dot] = forming
    ? [forming === "buy" ? tt("Crossing up below 30 now: a buy if this candle ends so") : tt("Crossing down above 70 now: a sell if this candle ends so"), th.amber]
    : now
      ? [now.side === "buy" ? tt("Buy signal at {0}", { 0: now.at }) : tt("Sell signal at {0}", { 0: now.at }), now.side === "buy" ? th.gain : th.loss]
      : [tt("No signal today"), th.soft];
  const res = plan && outcome(plan, last);
  return (
    <Card>
      <View style={{ padding: 14, gap: 12 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flex: 1 }}>
            <T s={16} b>{x.name}</T>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><Dot c={dot} size={6} /><T s={12} soft={!now && !forming} style={{ flexShrink: 1 }}>{state}</T></View>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <T s={16} b>{pts(last)}</T>
            {r.chg != null && <T s={12} c={r.chg >= 0 ? th.gain : th.loss}>{pct(r.chg)}</T>}
          </View>
        </View>
        <View style={{ flexDirection: "row", gap: 24 }}>
          <Fact label="RSI 14" c={rsi < d.low ? th.gain : rsi > d.high ? th.loss : undefined}>{rsi.toFixed(1)}</Fact>
          <Fact label={tt("Smoothed")}>{ma.toFixed(1)}</Fact>
          <Fact label={dm(x.day)}>{r.live ? tt("live {0}", { 0: pulse!.at }) : tt("candles to {0}", { 0: f.at })}</Fact>
        </View>
        {plan && res && (
          <View style={{ borderRadius: 10, borderWidth: 1, padding: 10, gap: 8, borderColor: plan.side === "buy" ? th.gain : th.loss, backgroundColor: plan.side === "buy" ? th.gainBg : th.lossBg }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Fact label={tt("Entry")}>{pts(plan.price)}</Fact>
              <Fact label={tt("SL")} c={th.loss}>{pts(plan.sl!)}</Fact>
              <Fact label={tt("Target")} c={th.gain}>{pts(plan.target!)}</Fact>
            </View>
            <T s={12}>{tt("Result")}: <T s={12} b c={res.c}>{res.word} {pct(res.gain)}</T></T>
            {odds && <T s={12}>{tt("Odds")}: <T s={12} b c={th.gain}>{tt("target {0}%", { 0: odds[1] })}</T> · <T s={12} b c={th.loss}>{tt("SL {0}%", { 0: odds[2] })}</T> · {tt("{0} past signals", { 0: odds[0] })}</T>}
          </View>
        )}
        <IndexChart chart={f.chart} plan={plan} low={d.low} high={d.high} />
      </View>
      <Line />
      <View style={{ padding: 14, gap: 10 }}>
        <T s={12} b>{tt("Last signals")}</T>
        {f.signals.length ? f.signals.map((s) => {
          const o = outcome(s, last);
          return (
            <View key={`${s.day}${s.at}`} style={{ flexDirection: "row", gap: 8 }}>
              <View style={{ width: 52 }}><T s={12}>{s.today ? tt("today") : dm(s.day)}</T><T s={11} soft>{s.at}</T></View>
              <View style={{ width: 58 }}><T s={12} b c={s.side === "buy" ? th.gain : th.loss}>{s.side === "buy" ? tt("Buy") : tt("Sell")}</T><T s={11} soft>{tt("cross {0}", { 0: s.rsi.toFixed(1) })}</T></View>
              <View style={{ flex: 1, alignItems: "flex-end" }}><T s={12}>{pts(s.price)}</T><T s={11} soft>{tt("{0} since", { 0: pct(100 * (last / s.price - 1)) })}</T></View>
              <View style={{ width: 84, alignItems: "flex-end" }}><T s={12} b c={o.c}>{o.word}</T>{o.gain != null && <T s={11} c={o.gain >= 0 ? th.gain : th.loss}>{pct(o.gain)}</T>}</View>
            </View>
          );
        }) : <T s={12} soft>{tt("No signal in the last month.")}</T>}
      </View>
    </Card>
  );
}

export default function IndexTab() {
  const { index, pulse } = useBoards();
  const [tf, setTf] = useState<Tf>("5");
  useEffect(() => void AsyncStorage.getItem("index:tf").then((v) => v === "15" && setTf("15")).catch(() => {}), []);
  const pick = (v: Tf) => {
    setTf(v);
    void AsyncStorage.setItem("index:tf", v).catch(() => {});
  };
  const d = index.data;
  return (
    <Screen title={tt("Index")} refresh={() => Promise.all([index.refresh(), pulse.refresh()])}>
      {d?.rows?.length ? (
        <>
          <View style={{ flexDirection: "row", gap: 8 }}>{d.rows.map((x) => <Light key={x.name} x={x} d={d} pulse={pulse.data} />)}</View>
          <Seg<Tf> label={tt("Candles")} value={tf} onChange={pick} options={[["5", tt("{0} min", { 0: 5 })], ["15", tt("{0} min", { 0: 15 })]]} />
          {index.failed && <T s={12} soft>{tt("Could not update. Showing the last saved board.")}</T>}
          {d.rows.map((x) => <IndexCard key={x.name} x={x} tf={tf} d={d} pulse={pulse.data} />)}
          <T s={12} soft>{tt("Buy: RSI 14 crosses above its smoothed line (SMA 14) below 30. Sell: it crosses below it above 70. Tested on 2020–26 with no reliable profit: information only.")}</T>
        </>
      ) : (
        <Note>{index.failed ? tt("Could not load. Pull down to try again.") : tt("Loading…")}</Note>
      )}
    </Screen>
  );
}
