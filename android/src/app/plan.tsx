import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { PriceLadder } from "@/components/ladder";
import { Block, Button, Cells, Chip, Choice, Dot, Fold, Group, IconButton, Note, NumberBox, Page, Pick, SIDE, T, Wrap } from "@/components/ui";
import { usePoll } from "@/lib/data";
import { dm, ist, pct, pts } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useKept } from "@/lib/kept";
import { atMoney, type Chain, clampSl, clampTarget, isLive, LOTS, MIN_ENTRY, plan, START, STEP, type Under } from "@/lib/option-plan";
import { useTheme } from "@/lib/theme";

/*
 * The option planner (user, 30 Dec 2026: "push to app also"; the website's pages/option-plan.tsx): drag the SL and the target
 * of a NIFTY or BANK NIFTY option and see how many lots keep the loss inside 1 or 2 % of the trading money. The premium
 * is live in market hours (server: aitrader/index_chain.py). It only calculates: the order is placed in Groww by hand.
 */
const rs = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`;
/** An SL less than 10 % under the entry gets a warning (our own mark, not tested). */
const CLOSE = 0.9;
type Params = { u?: string; k?: string; s?: string; l?: string; x?: string; p?: string };

export default function PlanScreen() {
  const q = useLocalSearchParams<Params>();
  return <Planner key={JSON.stringify(q)} q={q} />; // another option starts afresh
}

function Planner({ q }: { q: Params }) {
  const th = useTheme();
  const router = useRouter();
  const today = ist().slice(0, 10);
  const got = usePoll<Chain>("/api/index/chain", 5_000).data;
  const chain = got?.idx ? got : undefined;
  const [under, setUnderState] = useState<Under>(q.u === "NIFTY" ? "NIFTY" : "BANKNIFTY");
  const [kind, setKindState] = useState<"CE" | "PE">(q.k === "PE" ? "PE" : "CE");
  const [pickedExpiry, setExpiry] = useState(/^\d{4}-\d\d-\d\d$/.test(q.x ?? "") ? q.x! : "");
  const [picked, setPicked] = useState(q.s ?? "");
  // null: the live premium. `first`: a signal's own premium, until there is a live one; not for any other option
  const [typed, setTyped] = useState<number | null>(null);
  const [first, setFirst] = useState(Number(q.p) || 0);
  const [typedLot, setLot] = useState<number | null>(Number(q.l) || null);
  const [moneyText, setMoney, read] = useKept<string>("plan:money", "");
  const [keptRisk, keepRisk] = useKept<"1" | "2">("plan:risk", "2", ["1", "2"]);
  const [pickedRisk, setPickedRisk] = useState<"1" | "2" | null>(null);
  // kept as parts of the entry, so a new premium keeps the same SL and target in %
  const [slAt, setSlAt] = useState(START.sl);
  const [targetAt, setTargetAt] = useState(START.target);
  const [dragging, setDragging] = useState(false);
  // the money is asked first until it is known, and then stands under the plan; not moved while it is typed
  const [asking, setAsking] = useState<boolean>();
  if (read && asking === undefined) setAsking(!Number(moneyText));

  const fresh = () => {
    setTyped(null);
    setFirst(0);
    setPickedRisk(null);
  };
  const setUnder = (v: Under) => {
    setUnderState(v);
    setLot(null);
    setExpiry("");
    setPicked("");
    fresh();
  };
  const part = chain?.idx[under];
  const expiries = (part?.exp ?? []).filter(([e]) => e >= today);
  const [near, rows] = expiries.find(([e]) => e === pickedExpiry) ?? (pickedExpiry ? [] : (expiries[0] ?? []));
  const expiry = pickedExpiry || near || "";
  const lastDay = expiry === today;
  const risk = pickedRisk ?? (lastDay ? "1" : keptRisk);
  // the strike at the money when the page opened: it does not change under the reader as the index moves
  const spotKey = `${under} ${near ?? ""}`;
  const [atm, setAtm] = useState({ key: "", strike: "" });
  if (part && rows?.length && atm.key !== spotKey) setAtm({ key: spotKey, strike: String(atMoney(rows, part.spot)) });
  const strike = picked || (atm.key === spotKey ? atm.strike : "");
  const row = rows?.find(([k]) => String(k) === strike);
  const now = (kind === "CE" ? row?.[1] : row?.[2]) ?? undefined;
  const live = !!chain && isLive(chain, today);

  const entry = typed ?? now ?? first;
  const lot = Math.floor(typedLot ?? part?.lot ?? LOTS[under]);
  const ready = entry >= MIN_ENTRY && lot > 0;
  const sl = ready ? clampSl(entry * slAt, entry) : 0;
  const target = ready ? clampTarget(entry * targetAt, entry) : 0;
  const cash = Number(moneyText) || 0;
  const p = plan({ money: cash, risk: Number(risk), entry, sl, target, lot });
  const sized = ready && cash > 0;
  // before the money is known, and when not even one lot fits, the ₹ shown are one lot's
  const n = sized && p.lots ? p.lots : 1;
  const each = !sized || !p.lots ? ` ${tt("a lot")}` : "";
  const since = ready && typed != null && now != null ? now - entry : null;
  const name = `${under} ${strike ? `${strike} ` : ""}${kind}${expiry ? ` · ${dm(expiry)}` : ""}`;
  // the widest SL one lot can have inside the limit
  const tight = clampSl(Math.ceil((entry - p.limit / lot) / STEP - 1e-9) * STEP, entry);
  const strikeOptions = (rows ?? []).map(([k, c, x]) => {
    const v = kind === "CE" ? c : x;
    return [String(k), String(k), `${v != null ? `₹${pts(v)}` : "—"}${String(k) === atm.strike ? ` · ${tt("near the index")}` : ""}`] as const;
  });

  const money = (
    <Block gap={16}>
      <Group label={tt("Trading money ₹")} note={tt("Kept on this phone only.")}><View style={{ flexDirection: "row" }}><NumberBox bare label={tt("Trading money ₹")} value={cash} empty="100000" onChange={(v) => setMoney(v ? String(Math.round(v)) : "")} /></View></Group>
      <Group label={tt("Most to lose on one trade")}><Choice value={risk} options={[["1", tt("1% · expiry day")], ["2", tt("2% · other days")]]} onChange={(v) => { setPickedRisk(v); if (!lastDay) keepRisk(v); }} /></Group>
    </Block>
  );

  return (
    <Page title={tt("Option planner")} sub={tt("It only calculates. You place the order in Groww.")} action={<IconButton icon="close" label={tt("Close")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/indexes"))} />}>
      <ScrollView scrollEnabled={!dragging} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: SIDE, paddingBottom: 40, gap: SIDE }}>
        {lastDay && <Block><T>{tt("This option expires today: its premium can go to zero within hours. Stay with the 1% limit.")}</T></Block>}
        <Block gap={14}>
          <Wrap>
            {([["NIFTY", "NIFTY"], ["BANKNIFTY", "BANK NIFTY"]] as const).map(([v, t]) => <Chip key={v} tall role="radio" text={t} on={v === under} onPress={() => v !== under && setUnder(v)} />)}
            {([["CE", tt("Call")], ["PE", tt("Put")]] as const).map(([v, t]) => <Chip key={v} tall role="radio" text={t} on={v === kind} onPress={() => { if (v !== kind) { setKindState(v); fresh(); } }} />)}
          </Wrap>
          {expiries.length > 1 && <Group label={tt("Expiry")}><Choice value={expiry} options={expiries.map(([e]) => [e, e === today ? tt("{0} · today", { 0: dm(e) }) : dm(e)] as const)} onChange={(v) => { setExpiry(v); setPicked(""); fresh(); }} /></Group>}
          {strikeOptions.length > 0 && <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}><T soft>{tt("Strike")}</T><Pick title={tt("Strike")} text={strike} value={strike} options={strikeOptions} onChange={(v) => { setPicked(v); fresh(); }} /></View>}
          <View style={{ flexDirection: "row", gap: 12 }}>
            <NumberBox label={typed != null && now != null ? tt("Your entry ₹") : tt("Premium ₹")} value={entry} empty="100" onChange={setTyped} />
            <NumberBox label={tt("Lot size")} value={lot} onChange={(v) => setLot(v)} />
          </View>
          {now != null && chain ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Dot c={live ? th.gain : th.track} />
              <T s={12} soft style={{ flex: 1 }}>{live ? tt("Live ₹{0} · {1}", { 0: pts(now), 1: chain.at }) : tt("Last price ₹{0} · {1}", { 0: pts(now), 1: chain.day === today ? chain.at : `${dm(chain.day)} ${chain.at.slice(0, 5)}` })}</T>
              <Chip text={typed == null ? tt("Fix as my entry") : live ? tt("Follow live price") : tt("Use last price")} on={typed == null ? false : true} onPress={() => setTyped(typed == null ? now : null)} />
            </View>
          ) : <T s={12} soft>{part && strike ? tt("No live price for this strike: type the premium from Groww.") : tt("No live prices now: type the premium from Groww.")}</T>}
        </Block>
        {asking === true && money}
        {ready ? (
          <Block gap={10}>
            <View>
              <T s={16} b accessibilityRole="header">{name}</T>
              <T s={16} b={sized} soft={!sized} c={sized ? (p.lots ? th.brand : th.loss) : undefined} accessibilityLiveRegion="polite">
                {!sized ? tt("Enter your trading money to see the lots") : p.lots === 1 ? tt("Buy at most 1 lot · {0} qty", { 0: lot }) : p.lots ? tt("Buy at most {0} lots · {1} qty", { 0: p.lots.toLocaleString("en-IN"), 1: (p.lots * lot).toLocaleString("en-IN") }) : tt("Not even 1 lot fits")}
              </T>
            </View>
            {since != null && (
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <View style={{ flexDirection: "row", gap: 3 }}>{[0, 1, 2].map((i) => <View key={i} style={{ width: 5, height: 2, backgroundColor: th.blue }} />)}</View>
                <T>{live ? tt("Now {0}", { 0: pts(now!) }) : tt("Last {0}", { 0: pts(now!) })}</T>
                <T b c={since > 0 ? th.gain : since < 0 ? th.loss : th.soft}>{pct((100 * since) / entry, 1)} · {since < 0 ? "−" : "+"}{rs(Math.abs(since) * lot * n)}{each}</T>
                {now! <= sl ? <T b c={th.loss}>{tt("SL reached")}</T> : now! >= target ? <T b c={th.gain}>{tt("Target reached")}</T> : null}
              </View>
            )}
            <PriceLadder entry={entry} sl={sl} target={target} now={since != null ? now : undefined} onSl={(v) => setSlAt(v / entry)} onTarget={(v) => setTargetAt(v / entry)} onDrag={setDragging}
              slNote={`−${rs(p.lotLoss * n)}${each}`} targetNote={`+${rs(p.lotGain * n)}${each}`} />
            {sized && (
              <T>{p.lots ? (p.by === "money" ? tt("Your money buys no more than this. The loss stays under your limit of {0}.", { 0: rs(p.limit) }) : tt("One more lot would take the loss past your limit of {0}.", { 0: rs(p.limit) }))
                : p.lotCost > cash ? tt("One lot costs {0}, more than your trading money.", { 0: rs(p.lotCost) })
                : `${tt("One lot would lose {0} at this SL; your limit is {1}.", { 0: rs(p.lotLoss), 1: rs(p.limit) })} ${tt("It fits with the SL at {0} or higher. If that is too close, skip the trade.", { 0: pts(tight) })}`}</T>
            )}
            {sl > entry * CLOSE && <T b c={th.loss}>{tt("This SL is very close. An option can move this much in moments, and a jump past it costs far more with this many lots.")}</T>}
            <Cells cols={2} cells={[
              [sized && p.lots ? tt("Money needed") : tt("One lot costs"), rs(p.lotCost * n)],
              [tt("Wins needed to break even"), tt("{0} of 100", { 0: p.wins })],
              [sized && p.lots ? tt("Loss at SL") : tt("Loss at SL, 1 lot"), `−${rs(p.lotLoss * n)}`, th.loss],
              [sized && p.lots ? tt("Gain at target") : tt("Gain at target, 1 lot"), `+${rs(p.lotGain * n)}`, th.gain],
            ]} />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <NumberBox label={tt("SL")} value={sl} onChange={(v) => v > 0 && setSlAt(clampSl(v, entry) / entry)} />
              <NumberBox label={tt("Target")} value={target} onChange={(v) => v > entry && setTargetAt(v / entry)} />
            </View>
            <T s={12} soft>{tt("Before charges. A fast fall can fill the SL lower, so the loss can be larger.")}</T>
          </Block>
        ) : (
          <Block><T b>{entry > 0 ? tt("This premium is too small for an SL") : tt("Enter the option's premium")}</T><T soft>{tt("The SL and target lines appear here, ready to drag. Or tap an option in the index signals, and it comes filled in.")}</T><Button quiet text={tt("Open {0}", { 0: tt("Index") })} onPress={() => router.navigate("/indexes")} /></Block>
        )}
        {asking === false && money}
        <Block pad={false}><View style={{ paddingHorizontal: 16 }}><Fold label={tt("How it works")}><View style={{ gap: 10, paddingBottom: 16 }}>
          <T s={12} soft>{tt("Lots = your limit ÷ what one lot loses at the SL, rounded down, and never more than your money can buy. A wider SL means fewer lots, so the most you can lose stays the same.")}</T>
          <T s={12} soft>{tt("The lines start at SL 30% and target 50%. These are starting points, not tested: put the SL where the trade would be proved wrong.")}</T>
          <T s={12} soft>{tt("Place the SL in Groww right after you buy, do not add lots to a losing trade, and stop for the day after two SL hits.")}</T>
          <T s={12} soft>{tt("Premiums are live from Groww, about every 5 seconds in market hours, for 12 strikes on each side of the index. While the price is live, the SL and target keep their % and move with it. After you buy, fix your entry: then they stay, and the dashed line shows the price now.")}</T>
        </View></Fold></View></Block>
        <Note>{tt("Research only, not advice.")}</Note>
      </ScrollView>
    </Page>
  );
}
