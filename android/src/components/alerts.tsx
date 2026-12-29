import { useRouter } from "expo-router";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";

import { Block, Button, Chip, EDGE, IconButton, Rule, Sheet, T, Toggle } from "@/components/ui";
import { type Rule as IndexRule, type Tf, TFS, useBoards } from "@/lib/boards";
import { tfName } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { useOrders } from "@/lib/orders";
import { CAN, type Filter, type OrbWish, onTap, openSettings, startPush, usePush, want } from "@/lib/push";
import { useTheme } from "@/lib/theme";

const said = (f: Filter) => `RSI > ${f.r5} · ${f.min > 0 ? `${tt("Potential")} ≥ ${f.unit === "rs" ? "₹" : ""}${f.min}${f.unit === "pct" ? "%" : ""}` : tt("Any potential")}`;
const same = (a: Filter, b: Filter) => a.r5 === b.r5 && a.min === b.min && (a.min === 0 || a.unit === b.unit);

/** The Breakouts filter in words. */
const saidOrb = (f: OrbWish) => [f.range, f.volume ? `${tt("Volume")} ≥ ${f.volume}×` : tt("Any volume"), f.sides === "long" ? tt("Buy only") : f.sides === "short" ? tt("Sell only") : tt("Buy & sell"),
  f.max_stop > 0 && `${tt("Stop within")} ${f.max_stop}%`, f.trend && tt("With the trend")].filter(Boolean).join(" · ");

/** Once per sign-in and language: this phone's address, and the page a tapped notification opens. */
export function Push() {
  const router = useRouter();
  useEffect(() => {
    void startPush();
    return onTap((path) => router.navigate(path));
  }, [router]);
  return null;
}

/** What stands in the way, said under the switches. */
function Trouble() {
  const th = useTheme();
  const { trouble, why } = usePush();
  if (!CAN) return <T s={12} soft>{tt("Notifications work in the installed Panda app, not in Expo Go.")}</T>;
  if (trouble === "failed" || trouble === "google") {
    return (
      <View style={{ gap: 2 }} accessibilityLiveRegion="polite">
        <T s={12} c={th.loss}>{trouble === "google" ? tt("Google did not register this phone. Try again in a minute.") : tt("Not saved to your account. Try again.")}</T>
        {why ? <T s={12} soft selectable>{why}</T> : null}
      </View>
    );
  }
  if (trouble !== "blocked") return null;
  return (
    <View style={{ gap: 8 }}>
      <T s={12} c={th.loss} accessibilityLiveRegion="polite">{tt("Your phone does not allow notifications from Panda.")}</T>
      <Button quiet text={tt("Open phone settings")} onPress={() => void openSettings()} />
    </View>
  );
}

/** Greyed and untouchable where notifications cannot work, instead of a switch that ignores the tap. */
const Able = ({ children }: { children: ReactNode }) => <View pointerEvents={CAN ? "auto" : "none"} style={{ gap: 10, opacity: CAN ? 1 : 0.45 }}>{children}</View>;

/** One rule's signals on the indexes, on the timeframes picked. */
type Kind = "index" | "ema" | "macdrsi";
function IndexSwitch({ kind }: { kind: Kind }) {
  const { wants } = usePush();
  const { limits } = useBoards();
  const macd = !!limits?.canMacd && !!limits.mine?.macd;
  const on = wants[kind];
  const flip = (v: Tf) => {
    const next = TFS.filter((x) => (x === v) !== on!.includes(x)); // this one turned round, the others as they are
    void want({ [kind]: next.length ? next : null });
  };
  return (
    <View style={{ gap: 6 }}>
      <Toggle label={kind === "ema" ? tt("EMA + RSI signals") : kind === "macdrsi" ? tt("MACD + RSI signals") : tt("RSI limits signals")} note={kind === "ema" ? tt("NIFTY 50 and BANK NIFTY, once a signal is confirmed") : kind === "macdrsi" ? tt("NIFTY 50 and BANK NIFTY, when both have crossed the same way") : macd ? tt("NIFTY 50 and BANK NIFTY, at your RSI limits, once MACD agrees") : tt("NIFTY 50 and BANK NIFTY, at your RSI limits")} value={!!on} onChange={(v) => void want({ [kind]: v ? [...TFS] : null })} />
      {on && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{TFS.map((v) => <Chip key={v} text={tfName(v)} on={on.includes(v)} onPress={() => flip(v)} />)}</View>}
    </View>
  );
}

/** The bell on a page: outlined while off, filled while on. */
function Bell({ on, title, children }: { on: boolean; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton icon={on ? "notifications" : "notifications-outline"} label={`${title}: ${on ? tt("on") : tt("off")}`} onPress={() => setOpen(true)} />
      <Sheet open={open} title={title} onClose={() => setOpen(false)} done={tt("Done")}>
        <View style={{ gap: 14 }}><Able>{children}</Able><Trouble /></View>
      </Sheet>
    </>
  );
}

/** On Index: every rule, the one on the page first; the bell is filled when that one is on. */
export function IndexBell({ rule }: { rule: IndexRule }) {
  const { wants } = usePush();
  const first: Kind = rule === "rsi" ? "index" : rule === "macd" ? "macdrsi" : "ema";
  return (
    <Bell on={!!wants[first]} title={tt("Notifications")}>
      <IndexSwitch kind={first} />
      {(["index", "ema", "macdrsi"] as const).filter((k) => k !== first).map((k) => <Fragment key={k}><Rule /><IndexSwitch kind={k} /></Fragment>)}
      <T s={12} soft>{tt("Once for each signal, after its candle closes, in market hours. For information only.")}</T>
    </Bell>
  );
}

/** On Momentum: for the filter as it is set now (user, 23 Dec 2026). Another filter later does not change it by itself. */
export function StocksBell({ now }: { now: Filter }) {
  const { wants, busy } = usePush();
  const on = wants.stocks;
  return (
    <Bell on={!!on} title={tt("Notifications")}>
      <Toggle label={tt("New stocks on this filter")} note={said(on ?? now)} value={!!on} onChange={(v) => void want({ stocks: v ? now : null })} />
      {on && !same(on, now) && <Button quiet busy={busy} text={`${tt("Change to")} ${said(now)}`} onPress={() => void want({ stocks: now })} />}
      <T s={12} soft>{tt("When a stock newly passes, once a day for each stock. Checked every 5 minutes in market hours.")}</T>
    </Bell>
  );
}

/** On Breakouts: for the filter as it is set now (user, 24 Dec 2026: "add notification setting in breakouts also"). */
export function BreakoutsBell({ now }: { now: OrbWish }) {
  const { wants, busy } = usePush();
  const on = wants.orb;
  return (
    <Bell on={!!on} title={tt("Notifications")}>
      <Toggle label={tt("New breakouts on this filter")} note={saidOrb(on ?? now)} value={!!on} onChange={(v) => void want({ orb: v ? now : null })} />
      {on && saidOrb(on) !== saidOrb(now) && <Button quiet busy={busy} text={`${tt("Change to")} ${saidOrb(now)}`} onPress={() => void want({ orb: now })} />}
      <T s={12} soft>{tt("When a stock breaks out of its range, usually within a minute, once a day for each stock. Not when it is already at T1: that is too late to enter.")}</T>
    </Bell>
  );
}

/** On Account: all of them. The orders' only for the owner, whom the server knows. */
export function AlertsPart({ now, orb }: { /** the filters on Momentum and Breakouts, for turning them on here */ now: Filter; orb: OrbWish }) {
  const { wants } = usePush();
  const owner = useOrders().balance != null;
  return (
    <Block pad={false}>
      <View style={{ paddingHorizontal: EDGE, paddingVertical: 8, gap: 8 }}>
        <Able>
        <IndexSwitch kind="index" />
        <Rule />
        <IndexSwitch kind="ema" />
        <Rule />
        <IndexSwitch kind="macdrsi" />
        <Rule />
        <Toggle label={tt("Momentum stocks")} note={said(wants.stocks ?? now)} value={!!wants.stocks} onChange={(v) => void want({ stocks: v ? now : null })} />
        <Rule />
        <Toggle label={tt("Breakouts")} note={saidOrb(wants.orb ?? orb)} value={!!wants.orb} onChange={(v) => void want({ orb: v ? orb : null })} />
        {owner && <><Rule /><Toggle label={tt("Your orders")} note={tt("Bought, target, stop loss, sold, or a problem")} value={wants.orders} onChange={(v) => void want({ orders: v })} /></>}
        </Able>
        <Trouble />
      </View>
    </Block>
  );
}
