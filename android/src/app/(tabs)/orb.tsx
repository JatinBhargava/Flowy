import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { Card, Dot, Fact, Line, Note, Screen, Seg, T } from "@/components/ui";
import { type Pulse, useBoards } from "@/lib/boards";
import { usePoll } from "@/lib/data";
import { dm, ist, pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { type ClaudeBook, claudeRows, deltaPct, passing, type Plan, type Range, rOf, SCAN_KEY, type ScanResult, TOP, type Trade } from "@/lib/orb";
import { rescan } from "@/lib/orb-second";
import { type Theme, useTheme } from "@/lib/theme";

type Tab = "signals" | "claude";
type Vol = "2" | "5";
type Side = "all" | "LONG" | "SHORT";
const rs = (v: number) => `${v < -0.5 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const money = (v: number) => `${v > 0 ? "+" : ""}${rs(v)}`;
const signedR = (v: number, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}R`;
const tone = (th: Theme, v: number) => (v > 0 ? th.gain : v < 0 ? th.loss : th.soft);

function stateOf(p: Plan, th: Theme): [string, string] {
  if (p.live?.breaking) return [p.live.breaking === "up" ? tt("Breaking above now") : tt("Breaking below now"), th.blue];
  switch (p.state) {
    case "forming": return [tt("Range forming"), th.soft];
    case "wait": return [tt("Waiting"), th.amber];
    case "active": return [tt("In trade"), th.blue];
    case "target": return [tt("Target hit"), th.gain];
    case "stopped": return [tt("Stopped out"), th.loss];
    case "closed": return [tt("Squared off 15:14"), th.soft];
    case "late": return [tt("Too late"), th.soft];
    default: return [tt("Skip"), th.soft];
  }
}

const SideWord = ({ long, s = 12 }: { long: boolean; s?: number }) => {
  const th = useTheme();
  return <T s={s} b c={long ? th.gain : th.loss}>{long ? `↑ ${tt("Buy")}` : `↓ ${tt("Sell")}`}</T>;
};

function PlanRow({ p }: { p: Plan }) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  const long = p.side !== "SHORT";
  const [state, dot] = stateOf(p, th);
  const r = rOf(p);
  const delta = deltaPct(p);
  const ready = !Number.isNaN(p.entry);
  const colour = p.or_color === "red" || p.or_color === "green" ? p.or_color : null;
  return (
    <View>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} android_ripple={{ color: th.muted }} style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <T s={14} b numberOfLines={1} style={{ flexShrink: 1 }}>{p.symbol}</T>
              <SideWord long={long} />
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
              <Dot c={dot} size={6} />
              <T s={11} soft numberOfLines={1} style={{ flexShrink: 1 }}>{state} · {p.rvol?.toFixed(1) ?? "—"}×{p.break_at ? ` · ${p.break_at}` : ""}</T>
            </View>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <T s={14} b>{price(p.price)}</T>
            <T s={11} c={tone(th, p.chg_pct)}>{pct(p.chg_pct, 1)}{r != null && <T s={11} b c={tone(th, r)}> · {signedR(r)}</T>}</T>
          </View>
          <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={th.soft} />
        </View>
        {ready && (
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Fact label={long ? tt("Buy above") : tt("Sell below")}>{price(p.entry)}</Fact>
            <Fact label={tt("Stop")} c={th.loss}>{price(p.stop)}</Fact>
            <Fact label={delta != null ? `${tt("Target")} ${delta.toFixed(1)}%` : tt("Target")} c={th.gain}>{price(p.target)}</Fact>
          </View>
        )}
      </Pressable>
      {open && (
        <View style={{ backgroundColor: th.muted, padding: 14, gap: 12 }}>
          <T s={12}>{p.status}</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 18 }}>
            {p.or_done && <Fact label={p.rng && p.rng !== "OR" ? p.rng : tt("Opening range")}>{price(p.or_low)} – {price(p.or_high)}</Fact>}
            <Fact label={tt("Gap")}>{pct(p.gap_pct, 1)}</Fact>
            <Fact label="ATR">{p.atr_pct.toFixed(1)}%</Fact>
            {p.listed_at ? <Fact label={tt("Joined the list")}>{p.listed_at}</Fact> : null}
            {p.break_at ? <Fact label={tt("Broke out")}>{p.break_at}{p.break_rvol != null ? ` · ${p.break_rvol.toFixed(1)}×` : ""}</Fact> : null}
            <Fact label={tt("Trend (EMA)")}>{p.ema_state === "bull" ? tt("▲ Bull") : p.ema_state === "bear" ? tt("▼ Bear") : p.ema_state === "mixed" ? tt("◆ Mixed") : "—"}</Fact>
            {colour && <Fact label={tt("Range colour")}>{tt(colour)} · {colour === (long ? "green" : "red") ? tt("fits the trade") : tt("against the trade")}</Fact>}
          </View>
        </View>
      )}
      <Line />
    </View>
  );
}

function Signals({ scan, failed, range, vol, side, pulse }: { scan?: ScanResult; failed: boolean; range: Range; vol: Vol; side: Side; pulse?: Pulse }) {
  const planned = useMemo(() => (range === "09:30" ? scan : rescan(scan, range)), [scan, range]);
  const all = useMemo(() => (planned ? passing(planned, Number(vol), pulse) : []), [planned, vol, pulse]);
  if (!scan) return <Note>{failed ? tt("Could not load. Pull down to try again.") : tt("Loading…")}</Note>;
  const rows = side === "all" ? all : all.filter((p) => p.side === side);
  const trades = rows.slice(0, TOP);
  const others = rows.slice(TOP);
  if (!rows.length) return <Note>{tt("No stock here right now.")}</Note>;
  return (
    <>
      <T s={13} b>{tt("Trades by the rules")} {trades.length}</T>
      <Card>{trades.map((p) => <PlanRow key={p.symbol} p={p} />)}</Card>
      {others.length > 0 && (
        <>
          <View>
            <T s={13} b>{tt("Also pass the rules · not traded")} {others.length}</T>
            <T s={11} soft>{tt("the plan takes only the {0} loudest a day", { 0: TOP })}</T>
          </View>
          <Card>{others.map((p) => <PlanRow key={p.symbol} p={p} />)}</Card>
        </>
      )}
    </>
  );
}

function outcome(t: Trade | undefined): string {
  if (t?.breaking) return tt("Breaking out now");
  if (!t || t.state === "wait") return tt("Waiting for the break");
  if (t.state === "none") return t.why === "no break" ? tt("No break") : tt("Not taken");
  if (t.state === "open") return tt("In trade since {0}", { 0: t.in_at ?? "" });
  return t.why === "target" ? tt("Target hit") : t.why === "stop" ? tt("Stopped out") : tt("Squared off");
}

function Claude({ v, failed, range, pulse }: { v?: ClaudeBook; failed: boolean; range: Range; pulse?: Pulse }) {
  const th = useTheme();
  const [open, setOpen] = useState<string>();
  if (!v) return <Note>{failed ? tt("Could not load. Pull down to try again.") : tt("Loading…")}</Note>;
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
    <>
      <Card>
        {book && (
          <View style={{ flexDirection: "row", justifyContent: "space-between", padding: 14 }}>
            <Fact label={v.day === today ? tt("Today") : v.day ? dm(v.day) : tt("Day")} c={tone(th, net)}>{money(net)}</Fact>
            <Fact label={tt("Balance")}>{rs(balance)}</Fact>
            <Fact label={tt("Since the start")} c={tone(th, balance - book.start)}>{money(balance - book.start)}</Fact>
          </View>
        )}
        {(v.day !== today || !x) && <T s={12} soft style={{ paddingHorizontal: 14, paddingBottom: 12, paddingTop: book ? 0 : 12 }}>{tt("Picks come at about {0} on a market day.", { 0: range === "09:30" ? "09:34" : "09:48" })}</T>}
        <Line />
        {rows.map(({ p, t, lines }) => (
          <View key={p.sym}>
            <Pressable accessibilityRole="button" aria-expanded={open === p.sym} onPress={() => setOpen(open === p.sym ? undefined : p.sym)} android_ripple={{ color: th.muted }} style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View style={{ flex: 1, minWidth: 0 }}><T s={14} b>{p.sym}</T><T s={11} soft>{outcome(t)}</T></View>
                <View style={{ alignItems: "flex-end" }}>
                  <T s={14} b c={t?.net != null ? tone(th, t.net) : th.soft}>{t?.net != null ? money(t.net) : "—"}</T>
                  {t?.r != null && <T s={11} c={tone(th, t.r)}>{signedR(t.r, 2)}</T>}
                </View>
                <Ionicons name={open === p.sym ? "chevron-up" : "chevron-down"} size={16} color={th.soft} />
              </View>
              {lines.map((l) => (
                <T key={l.side} s={12} soft><SideWord long={l.side === "LONG"} /> {price(l.entry)} · {tt("Stop")} {price(l.stop)} · {tt("Target")} {price(l.target)}</T>
              ))}
            </Pressable>
            {open === p.sym && (
              <View style={{ backgroundColor: th.muted, padding: 14, gap: 6 }}>
                <T s={12}>{p.reason}</T>
                <T s={12} soft><T s={12} b>{tt("Risk")}:</T> {p.risk}</T>
              </View>
            )}
            <Line />
          </View>
        ))}
        {rows.length > 0 ? (
          <View style={{ flexDirection: "row", justifyContent: "space-between", padding: 14 }}>
            <T b>{running ? tt("Making so far, after charges") : tt("Made, after charges")}</T><T b c={tone(th, net)}>{money(net)}</T>
          </View>
        ) : x ? (
          <T soft style={{ padding: 14 }}>
            {x.status === "empty" ? tt("Nothing to pick from: no stock passed the rule when it looked.") : x.status === "failed" ? tt("No picks: Claude did not answer.") : tt("It picked none of the {0} stocks that passed.", { 0: x.cands.length })}
          </T>
        ) : null}
      </Card>
      {!!book?.days.length && (
        <Card style={{ padding: 14, gap: 10 }}>
          <T s={12} b>{tt("Day by day ({0})", { 0: book.days.length })}</T>
          {book.days.slice(0, 20).map((d) => {
            const plus = d.day === v.day ? moved : 0;
            return (
              <View key={d.day} style={{ flexDirection: "row" }}>
                <T s={12} style={{ flex: 1 }}>{d.day === today ? tt("today") : dm(d.day)}</T>
                <T s={12} soft style={{ flex: 1 }}>{d.trades ? tt("{0} of {1}", { 0: d.won, 1: d.trades }) : tt("no trade")}</T>
                <T s={12} b c={tone(th, d.net + plus)} style={{ flex: 1, textAlign: "right" }}>{money(d.net + plus)}</T>
                <T s={12} style={{ flex: 1.2, textAlign: "right" }}>{rs(d.balance + plus)}</T>
              </View>
            );
          })}
        </Card>
      )}
      <T s={12} soft>{tt("₹2,00,000 for each range, ₹40,000 a stock, all sold by 15:15. After slippage and charges.")}</T>
    </>
  );
}

export default function OrbTab() {
  const { pulse } = useBoards();
  const scan = usePoll<ScanResult>(SCAN_KEY, 60_000, "big");
  const claude = usePoll<ClaudeBook>("/api/orb/claude", 60_000);
  const [tab, setTab] = useState<Tab>("signals");
  const [range, setRange] = useState<Range>("09:30");
  const [vol, setVol] = useState<Vol>("2");
  const [side, setSide] = useState<Side>("all");
  useEffect(() => {
    void AsyncStorage.multiGet(["orb:range", "orb:vol"]).then(([[, r], [, v]]) => {
      if (r === "09:45") setRange(r);
      if (v === "5") setVol(v);
    }).catch(() => {});
  }, []);
  const keep = (k: string, v: string) => void AsyncStorage.setItem(k, v).catch(() => {});
  const info = scan.data?.info;
  const px = pulse.data;
  return (
    <Screen title="ORB" sub={info ? `${dm(info.day)} · ${tt("checked {0}", { 0: info.as_of })}${px?.day === info.day ? ` · ${tt("prices live {0}", { 0: px.at })}` : ""}` : undefined}
      refresh={() => Promise.all([scan.refresh(), claude.refresh(), pulse.refresh()])}>
      <Seg<Tab> label={tt("Show")} value={tab} onChange={setTab} options={[["signals", tt("Signals")], ["claude", tt("Claude's picks")]]} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        <View style={{ gap: 4 }}>
          <T s={11} soft>{tt("Range ends")}</T>
          <Seg<Range> label={tt("Range ends")} value={range} onChange={(v) => { setRange(v); keep("orb:range", v); }} options={[["09:30", "09:30"], ["09:45", "09:45"]]} />
        </View>
        {tab === "signals" && (
          <>
            <View style={{ gap: 4 }}>
              <T s={11} soft>{tt("Volume at least")}</T>
              <Seg<Vol> label={tt("Volume at least")} value={vol} onChange={(v) => { setVol(v); keep("orb:vol", v); }} options={[["2", "2×"], ["5", "5×"]]} />
            </View>
            <View style={{ gap: 4 }}>
              <T s={11} soft>{tt("Side")}</T>
              <Seg<Side> label={tt("Side")} value={side} onChange={setSide} options={[["all", tt("All")], ["LONG", tt("Buy")], ["SHORT", tt("Sell")]]} />
            </View>
          </>
        )}
      </View>
      {tab === "signals" ? <Signals scan={scan.data} failed={scan.failed} range={range} vol={vol} side={side} pulse={px} /> : <Claude v={claude.data} failed={claude.failed} range={range} pulse={px} />}
    </Screen>
  );
}
