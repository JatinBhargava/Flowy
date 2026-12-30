import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { KungfuMark } from "@/components/kungfu";
import { Block, Cells, Chip, Dot, EDGE, Empty, Head, IconButton, Note, Page, Reveal, Rule, Scroll, SIDE, T, Turn, Wrap } from "@/components/ui";
import { ist } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { type AgentDay, type AgentSignal, type AgentSource, type AgentView, agentLive, agentView, type IndexAgentView, type TraceStep, useOrders } from "@/lib/orders";
import { type Theme, useTheme } from "@/lib/theme";

/*
 * Dr. Kungfu Panda, the owner's trading agent (user, 24 Dec 2026: "only visible to me ... should show all the levels it
 * is going with traces, two mode paper and live, once paper start making money will turn on live, use groww capital in
 * shadow not place order"). Server: aitrader/agent/panda.py, GET /orders/agent. Live is shadow only: it writes down the
 * orders it would send on the Groww cash and never sends one.
 * Its index agent (user, 30 Dec 2026: "add one agent for index also who use macd+rsi and only 5 and 15 min signals"):
 * index_agent.py, the same screen behind the Stocks / Index chips, paper only.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dm = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const R = (r: number) => `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}R`;
const rs = (v: number) => `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const tone = (th: Theme, v: number) => (v > 0 ? th.gain : v < 0 ? th.loss : th.soft);
const SRC: Record<string, string> = { orb5: "Breakouts", rsi60: "RSI 60", macd5: "MACD + RSI · 5 min", macd15: "MACD + RSI · 15 min" };
const onIndex = (source: string) => source.startsWith("macd");

export default function AgentScreen() {
  const th = useTheme();
  const router = useRouter();
  const owner = useOrders().balance != null;
  const [v, setV] = useState<AgentView>();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState<"stocks" | "index">("stocks");
  const index = who === "index";
  const a: IndexAgentView | null | undefined = index ? v?.index : v;
  const load = useCallback(async () => {
    try {
      const r = await agentView();
      if (!r.ok) throw new Error(r.error);
      setV(r);
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  // read now, then every 30 s while the screen is open: the day's signals change as they come
  useEffect(() => {
    let live = true;
    const read = () => agentView().then((r) => { if (!live) return; if (r.ok) setV(r); else setErr(r.error ?? ""); }).catch((e: Error) => live && setErr(e.message));
    read();
    const id = setInterval(read, 30_000);
    return () => { live = false; clearInterval(id); };
  }, []);
  const setLive = async (mode: "auto" | "off") => {
    setBusy(true);
    try {
      const r = await agentLive(mode);
      if (r.ok) setV(r);
      else setErr(r.error ?? "");
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <Page title={tt("Dr. Kungfu Panda")} sub={tt("Your trading agent · only you see this")}
      action={<IconButton icon="close" label={tt("Close")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />}>
      <Scroll refresh={load}>
        {!owner ? (
          <Empty icon="lock-closed-outline" text={tt("Only the owner can open this.")} />
        ) : !v ? (
          <Empty icon={err ? "cloud-offline-outline" : undefined} text={err || tt("Loading…")} />
        ) : (
          <>
            <Hello v={v} />
            <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: SIDE, marginTop: 4 }}>
              <Chip role="radio" text={tt("Stocks")} on={!index} onPress={() => setWho("stocks")} />
              <Chip role="radio" text={tt("Index")} on={index} onPress={() => setWho("index")} />
            </View>
            {!a ? <Note>{tt("The index agent can't be read right now. It starts after the server's next update.")}</Note> : (
            <>
            {index ? <IndexModes a={a} /> : <Modes v={v} busy={busy} onLive={setLive} />}
            <Head title={tt("Its levels")} note={tt("Every signal goes through these, in order. Tap a signal below to see its trace.")} />
            <Stages stages={a.stages} />
            <Head title={tt("Today")} note={tt("Decided the moment each signal comes; followed on the live price to its stop, target or 15:14.")} />
            {a.today?.signals.length ? (
              <Block pad={false} gap={0}><Day key={who} d={a.today} first live /></Block>
            ) : (
              <Note>{index ? tt("No signal yet today. MACD + RSI signals on 5 and 15 minutes, as they are confirmed.") : tt("No signal yet today. Breakouts from 09:30, RSI 60 signals as they come.")}</Note>
            )}
            <Head title={tt("Days")} note={a.days.length ? tt("Newest first, closed after 16:20.") : undefined} />
            {a.days.length ? <Days key={who} days={a.days} /> : <Note>{tt("Nothing closed yet: the first day closes after today's close.")}</Note>}
            <Head title={tt("Rules")} note={tt("Each source learns on its own. Rules change only after the weekly exam.")} />
            <View style={{ gap: 10 }}>{Object.entries(a.sources).map(([k, s]) => <Source key={k} id={k} s={s} />)}</View>
            <Head title={tt("Rule changes")} />
            {a.history.length ? (
              <Block pad={false} gap={0}>
                {a.history.map((h, i) => (
                  <View key={i}>
                    {i > 0 && <Rule inset={EDGE} />}
                    <View style={{ paddingHorizontal: EDGE, paddingVertical: 12, gap: 2 }}>
                      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                        <Ionicons name={h.adopted ? "checkmark-circle" : "remove-circle-outline"} size={16} color={h.adopted ? th.brand : th.soft} />
                        <T s={12} b c={h.adopted ? th.brand : th.soft} style={{ flex: 1 }}>{[dm(h.day), h.source ? SRC[h.source] : tt("Live"), h.adopted ? (h.v ? `v${h.v}` : tt("done")) : tt("kept the old rules")].join(" · ")}</T>
                      </View>
                      <T>{h.why}</T>
                      {!!h.exam && <T s={12} soft>{tt("Exam")}: {h.exam}</T>}
                    </View>
                  </View>
                ))}
              </Block>
            ) : (
              <Note>{tt("No change yet. The first weekly lesson runs on Friday; a rule changes only with enough proof.")}</Note>
            )}
            <Note>{index ? tt("Paper only: it never sends an order.") : tt("Paper only, and live is a shadow: it writes down the orders it would send on your Groww cash and never sends one.")}</Note>
            </>
            )}
          </>
        )}
      </Scroll>
    </Page>
  );
}

/** The name, what it is doing, since when. */
function Hello({ v }: { v: AgentView }) {
  const last = v.days[0];
  return (
    <View style={{ paddingHorizontal: EDGE, paddingTop: SIDE + 4, paddingBottom: 4, flexDirection: "row", gap: 14, alignItems: "center" }}>
      <KungfuMark size={56} />
      <View style={{ flex: 1 }}>
        <T s={22} round>{v.name}</T>
        <T s={12} soft>
          {!v.started ? tt("Starts at the next open") : v.started > ist().slice(0, 10) ? tt("Starts {0} at the open", { 0: dm(v.started) }) : tt("Learning since {0}", { 0: dm(v.started) })}
          {last ? ` · ${tt("last day {0}", { 0: dm(last.day) })}` : ""}
        </T>
      </View>
    </View>
  );
}

/** The paper book: what it is worth, and its trades. */
function Paper({ p }: { p: AgentView["paper"] }) {
  const th = useTheme();
  return (
    <Block>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <T b style={{ flex: 1 }}>{tt("Paper")}</T>
        <Pill text={tt("trading")} c={th.blue} bg={th.blueBg} />
      </View>
      <View>
        <T s={28} b c={tone(th, p.net)}>{rs(p.equity)}</T>
        <T s={12} soft>{tt("from {0}: {1} · {2}", { 0: rs(p.capital), 1: rs(p.net), 2: R(p.r) })}</T>
      </View>
      <Cells cells={[[tt("Trades"), String(p.trades)], [tt("Won"), p.win_rate != null ? `${p.win_rate}%` : "—"], [tt("Per trade"), p.trades ? R(p.r / p.trades) : "—", p.trades ? tone(th, p.r) : undefined]]} />
    </Block>
  );
}

/** The index agent's paper book, and what it trades: it has no live part. */
function IndexModes({ a }: { a: IndexAgentView }) {
  return (
    <View style={{ gap: 10, marginTop: 8 }}>
      <Paper p={a.paper} />
      <Block>
        <T b>{tt("How it trades")}</T>
        <T s={12} soft>{tt("NIFTY 50 and BANK NIFTY, on MACD + RSI signals from 5 and 15 minutes only.")}</T>
        <T s={12} soft>{tt("Only signals the Index tab shows as confirmed, one trade at a time on each index.")}</T>
        <T s={12} soft>{tt("Results are in points of the index, not an option's premium.")}</T>
        <T s={12} soft>{tt("On 2020 to 2026 prices this rule lost after costs: 0.11R a signal on 5 minutes, 0.02R on 15. Paper shows if learning helps.")}</T>
      </Block>
    </View>
  );
}

/** Paper and live, side by side; live's switch and how close paper is to turning it on. */
function Modes({ v, busy, onLive }: { v: AgentView; busy: boolean; onLive: (m: "auto" | "off") => void }) {
  const th = useTheme();
  const lv = v.live, pr = v.promote;
  const tradesOk = pr.trades >= pr.need_trades, upOk = pr.r > 0, recentOk = pr.recent_r > 0;
  return (
    <View style={{ gap: 10, marginTop: 8 }}>
      <Paper p={v.paper} />
      <Block>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <T b style={{ flex: 1 }}>{tt("Live · shadow")}</T>
          <Pill text={lv.on ? tt("on") : tt("off")} c={lv.on ? th.gain : th.soft} bg={lv.on ? th.gainBg : th.muted} />
        </View>
        {lv.on ? (
          <>
            <View>
              <T s={28} b c={tone(th, lv.net)}>{rs(lv.net)}</T>
              <T s={12} soft>{tt("on your Groww cash since {0} · {1} over {2} trades", { 0: lv.since ? dm(lv.since) : "—", 1: R(lv.r), 2: lv.trades })}</T>
            </View>
            <T s={12} soft>{tt("Each trade's order is written in its trace, marked not sent.")}</T>
          </>
        ) : (
          <View style={{ gap: 8 }}>
            <T s={12} soft>{lv.mode === "off" ? tt("Switched off by you. Set it to Auto to let it start once paper makes money.") : tt("Starts by itself once paper makes money:")}</T>
            {lv.mode === "auto" && (
              <>
                <Check ok={tradesOk} text={tt("{0} of {1} paper trades", { 0: Math.min(pr.trades, pr.need_trades), 1: pr.need_trades })} progress={Math.min(1, pr.trades / pr.need_trades)} />
                <Check ok={upOk} text={tt("Paper up overall: {0}", { 0: R(pr.r) })} />
                <Check ok={recentOk} text={tt("Up over its last {0} days: {1}", { 0: pr.days, 1: R(pr.recent_r) })} />
              </>
            )}
          </View>
        )}
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <T s={12} soft style={{ flex: 1 }}>{tt("Live")}</T>
          <Chip role="radio" text={tt("Auto")} on={lv.mode === "auto"} onPress={() => !busy && onLive("auto")} />
          <Chip role="radio" text={tt("Off")} on={lv.mode === "off"} onPress={() => !busy && onLive("off")} />
        </View>
        <T s={12} soft>{tt("It switches off by itself if live loses {0} over {1} days. It never sends an order.", { 0: `${Math.abs(pr.demote_r)}R`, 1: pr.days })}</T>
      </Block>
    </View>
  );
}

function Pill({ text, c, bg }: { text: string; c: string; bg: string }) {
  return <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: 99, backgroundColor: bg }}><T s={12} b c={c}>{text}</T></View>;
}

function Check({ ok, text, progress }: { ok: boolean; text: string; progress?: number }) {
  const th = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Ionicons name={ok ? "checkmark-circle" : "ellipse-outline"} size={18} color={ok ? th.gain : th.soft} />
        <T s={14} style={{ flex: 1 }}>{text}</T>
      </View>
      {progress != null && (
        <View style={{ height: 6, marginLeft: 26, borderRadius: 3, backgroundColor: th.track, overflow: "hidden" }}>
          <View style={{ width: `${progress * 100}%`, height: "100%", backgroundColor: ok ? th.gain : th.brand }} />
        </View>
      )}
    </View>
  );
}

const STAGE_ICON: Record<string, React.ComponentProps<typeof Ionicons>["name"]> = {
  Scout: "search", Analyst: "calculator", News: "newspaper", "Risk guard": "shield-checkmark", Trade: "swap-horizontal",
  Manager: "flag", Journal: "book", Coach: "trending-up", Exam: "ribbon",
};

/** The stages, in order, as a strip that scrolls sideways. */
function Stages({ stages }: { stages: string[] }) {
  const th = useTheme();
  const learn = stages.indexOf("Journal");
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: SIDE, gap: 6, alignItems: "center" }}>
      {stages.map((s, i) => (
        <View key={s} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {i === learn && <View style={{ width: 1, height: 28, backgroundColor: th.border, marginHorizontal: 4 }} />}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: i >= learn ? th.brandBg : th.card }}>
            <Ionicons name={STAGE_ICON[s] ?? "ellipse"} size={14} color={i >= learn ? th.brand : th.quiet} />
            <T s={12} b c={i >= learn ? th.brand : th.ink}>{`${i + 1} ${tt(s)}`}</T>
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

/** The closed days, folded into one line (user, 24 Dec 2026: "days as collapsible"): how many and their total; open,
 *  each day folds on its own. */
function Days({ days }: { days: AgentDay[] }) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  const total = days.reduce((a, d) => a + d.paper.r, 0);
  return (
    <Block pad={false} gap={0}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: EDGE, opacity: pressed ? 0.6 : 1 })}>
        <View style={{ flex: 1 }}>
          <T b>{tt("{0} days", { 0: days.length })}</T>
          <T s={12} soft>{tt("{0} to {1}", { 0: dm(days[days.length - 1].day), 1: dm(days[0].day) })}</T>
        </View>
        <T b c={tone(th, total)}>{R(total)}</T>
        <Turn open={open} c={th.soft} />
      </Pressable>
      {open && <Reveal>{days.map((d) => <Day key={d.day} d={d} first={false} ruled />)}</Reveal>}
    </Block>
  );
}

/** One booked day: its result, then each signal. */
function Day({ d, first, live, ruled }: { d: AgentDay; first: boolean; live?: boolean; /** a line above, inside the days' fold */ ruled?: boolean }) {
  const th = useTheme();
  const [open, setOpen] = useState(first);
  const running = d.signals.filter((s) => s.state === "open" && s.taken).length;
  const taken = d.signals.filter((s) => s.taken).length;
  return (
    <View>
      {(ruled || !first) && <Rule />}
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 56, paddingHorizontal: EDGE, opacity: pressed ? 0.6 : 1 })}>
        <View style={{ flex: 1 }}>
          <T b>{live ? tt("Today · {0}", { 0: dm(d.day) }) : dm(d.day)}</T>
          <T s={12} soft>{tt("{0} signals · {1} traded", { 0: d.signals.length, 1: taken })}{running ? ` · ${tt("{0} in trade", { 0: running })}` : ""}{d.live.on ? ` · ${tt("live shadow {0}", { 0: R(d.live.r) })}` : ""}</T>
        </View>
        <T b c={tone(th, d.paper.r)}>{R(d.paper.r)}</T>
        <Turn open={open} c={th.soft} />
      </Pressable>
      {open && (
        <Reveal>
          <View style={{ paddingHorizontal: SIDE, paddingBottom: 12, gap: 8 }}>
            {d.note ? <T s={12} b c={th.brand} style={{ paddingHorizontal: 4 }}>{d.note}</T> : null}
            {d.signals.map((s, i) => <Signal key={`${s.sym}${s.at}${i}`} s={s} />)}
            {d.exam?.map((x, i) => (
              <View key={i} style={{ flexDirection: "row", gap: 8, padding: 10, borderRadius: 12, backgroundColor: th.brandBg }}>
                <Ionicons name="ribbon" size={16} color={th.brand} />
                <View style={{ flex: 1 }}>
                  <T s={12} b c={th.brand}>{tt("Weekly exam")}{x.source ? ` · ${SRC[x.source]}` : ""}</T>
                  <T s={12}>{x.why}</T>
                  {!!x.exam && <T s={12} soft>{x.exam}</T>}
                </View>
              </View>
            ))}
          </View>
        </Reveal>
      )}
    </View>
  );
}

/** One signal: what it was and how it ended; a tap shows its trace through the stages. */
function Signal({ s }: { s: AgentSignal }) {
  const th = useTheme();
  const [open, setOpen] = useState(false);
  const watched = !s.taken && (s.why ?? "").startsWith("watched");
  const openNow = s.state === "open";
  // an open trade: the R so far on the live price
  const soFar = openNow && s.now != null ? ((s.side === "buy" ? s.now - s.entry : s.entry - s.now) / Math.max(0.05, Math.abs(s.entry - s.stop))) : undefined;
  const r = s.r ?? 0;
  const state = s.taken ? (openNow ? tt("in trade") : R(r)) : watched ? tt("watched") : tt("skipped");
  return (
    <View style={{ borderRadius: 14, borderWidth: 1, borderColor: open ? th.brand : th.border, backgroundColor: th.paper, overflow: "hidden" }}>
      <Pressable accessibilityRole="button" aria-expanded={open} accessibilityLabel={`${s.sym} ${s.side} ${s.at}, ${state}`} onPress={() => setOpen(!open)}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingHorizontal: 12, opacity: pressed ? 0.6 : 1 })}>
        <View style={{ flex: 1, gap: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <T b>{s.sym}</T>
            <T s={12} b c={s.side === "buy" ? th.gain : th.loss}>{s.side === "buy" ? tt("Buy") : tt("Sell")}</T>
            <T s={12} soft>{s.at}</T>
          </View>
          <T s={12} soft numberOfLines={1}>{SRC[s.source]} · {openNow ? (s.now != null ? (onIndex(s.source) ? tt("now {0}", { 0: s.now.toLocaleString("en-IN") }) : tt("now ₹{0}", { 0: s.now })) : tt("following the price")) : s.taken ? s.ended : s.why}</T>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <T b c={openNow ? th.blue : s.taken ? tone(th, r) : th.soft}>{state}</T>
          {openNow && soFar != null ? <T s={12} c={tone(th, soFar)}>{R(soFar)}</T> : !s.taken && !openNow ? <T s={12} soft>{tt("would {0}", { 0: R(r) })}</T> : null}
        </View>
        <Turn open={open} c={th.soft} />
      </Pressable>
      {open && <Reveal><Trace steps={s.trace} /></Reveal>}
    </View>
  );
}

/** The trace: one step a stage, joined by a line; a stage that stopped the signal in red. */
function Trace({ steps }: { steps: TraceStep[] }) {
  const th = useTheme();
  return (
    <View style={{ paddingHorizontal: 12, paddingBottom: 12, paddingTop: 2 }}>
      {steps.map(([stage, ok, note], i) => {
        const lastStep = i === steps.length - 1;
        const c = ok ? th.gain : th.loss;
        return (
          <View key={i} style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ alignItems: "center", width: 22 }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: ok ? th.gainBg : th.lossBg }}>
                <Ionicons name={ok ? "checkmark" : "close"} size={14} color={c} />
              </View>
              {!lastStep && <View style={{ flex: 1, width: 2, backgroundColor: th.border, marginVertical: 2 }} />}
            </View>
            <View style={{ flex: 1, paddingBottom: lastStep ? 0 : 10 }}>
              <T s={12} b c={ok ? th.ink : th.loss}>{tt(stage)}</T>
              <T s={12} soft>{note}</T>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** One source's rules and scores: traded or watched, its version, what it skips, what each trait adds. */
function Source({ id, s }: { id: string; s: AgentSource }) {
  const th = useTheme();
  const rows = Object.entries(s.w).sort((a, b) => b[1] - a[1]);
  const most = Math.max(0.05, ...rows.map(([, x]) => Math.abs(x)), Math.abs(s.g));
  const bar = (label: string, x: number, strong?: boolean) => (
    <View key={label} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <T s={12} b={strong} style={{ width: 128 }} numberOfLines={1}>{label}</T>
      <View style={{ flex: 1, height: 8, flexDirection: "row" }}>
        <View style={{ flex: 1, alignItems: "flex-end" }}>{x < 0 && <View style={{ width: `${(Math.abs(x) / most) * 100}%`, height: 8, borderRadius: 4, backgroundColor: th.loss }} />}</View>
        <View style={{ width: 1, backgroundColor: th.border }} />
        <View style={{ flex: 1 }}>{x > 0 && <View style={{ width: `${(x / most) * 100}%`, height: 8, borderRadius: 4, backgroundColor: th.gain }} />}</View>
      </View>
      <T s={12} soft style={{ width: 46, textAlign: "right" }}>{`${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}`}</T>
    </View>
  );
  return (
    <Block>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Dot c={s.on ? th.gain : th.soft} />
        <T b style={{ flex: 1 }}>{SRC[id] ?? s.name}</T>
        <T s={12} b c={th.brand}>{`v${s.v}`}</T>
        <Pill text={s.on ? tt("traded") : tt("watched")} c={s.on ? th.blue : th.soft} bg={s.on ? th.blueBg : th.muted} />
      </View>
      <T s={12} soft>
        {!s.on ? tt("Journaled with what each signal would make, not traded. Switched on only with +0.05R a signal over 48 signals, then the exam.")
          : s.stop.length ? tt("Skips: {0}", { 0: s.stop.join(", ") }) : tt("Takes every signal with a score of −0.10R or more.")}
      </T>
      {rows.length ? (
        <View style={{ gap: 6 }}>
          {bar(tt("Average signal"), s.g, true)}
          {rows.map(([k, x]) => bar(k, x))}
        </View>
      ) : (
        <T s={12} soft>{tt("No scores yet: they move after every signal.")}</T>
      )}
      {!!s.stop.length && <Wrap>{s.stop.map((t) => <Pill key={t} text={t} c={th.loss} bg={th.lossBg} />)}</Wrap>}
    </Block>
  );
}
