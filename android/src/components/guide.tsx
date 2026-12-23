import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { LevelLine } from "@/components/trade";
import { Fold, type Icon, IconButton, Sheet, SIDE, T } from "@/components/ui";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

function Item({ icon, c, title, text }: { icon: Icon; c?: string; title: string; text: string }) {
  const th = useTheme();
  return (
    <View accessible style={{ flexDirection: "row", gap: 12 }}>
      <View style={{ width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: th.muted }}><Ionicons name={icon} size={18} color={c ?? th.brand} /></View>
      <View style={{ flex: 1 }}><T b>{title}</T><T soft>{text}</T></View>
    </View>
  );
}

/** What a signal is, on an example, and where the signals come from. Opened from Home and from Account. */
export function Guide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const th = useTheme();
  return (
    <Sheet open={open} title={tt("How to read a signal")} sub={tt("One minute")} onClose={onClose} done={tt("Got it")}>
      <View style={{ gap: 10, padding: 14, borderRadius: 16, backgroundColor: th.paper }}>
        <T s={12} soft>{tt("An example, not a real stock")}</T>
        <LevelLine levels={{ stop: 990, entry: 1000, target: 1020 }} r={0.9} running />
      </View>
      <Item icon="enter-outline" title={tt("Entry")} text={tt("The price the plan starts at.")} />
      <Item icon="shield-outline" c={th.loss} title={tt("Stop loss")} text={tt("If the price comes here, the plan was wrong. You get out with a small loss.")} />
      <Item icon="flag-outline" c={th.gain} title={tt("Target")} text={tt("If the price comes here, you take the profit.")} />
      <Item icon="radio-button-on" title={tt("The dot")} text={tt("The price now. It moves between the stop loss and the target.")} />
      <View>
        <Fold label={tt("Where the signals come from")}>
          <View style={{ gap: 16, paddingVertical: 8 }}>
            <Item icon="trending-up" title={tt("Momentum")} text={tt("Stocks that are strong on the monthly, weekly, daily and 5-minute RSI together. Traders call it RSI 60.")} />
            <Item icon="flash" title={tt("Breakouts")} text={tt("Stocks that leave the range of their first 15 or 30 minutes on high volume. Traders call it ORB.")} />
            <Item icon="stats-chart" title={tt("Index")} text={tt("Turns of NIFTY 50 and BANK NIFTY. Information only.")} />
          </View>
        </Fold>
        <Fold label={tt("Words you will see")}>
          <View style={{ gap: 12, paddingVertical: 8 }}>
            {[[tt("Potential"), tt("How far the target is from the entry.")], ["RSI", tt("How strong the buying has been, from 0 to 100.")], ["R", tt("Your risk: the gap from entry to stop loss. +2R is a gain of twice the risk.")], [tt("Odds"), tt("How often past signals like this one hit the target or the stop loss.")]].map(([w, t]) => <T key={w} soft><T b>{w}</T>  {t}</T>)}
          </View>
        </Fold>
      </View>
      <View style={{ flexDirection: "row", gap: 10, padding: 14, borderRadius: 16, backgroundColor: th.amberBg }}>
        <Ionicons name="alert-circle-outline" size={20} color={th.amberInk} />
        <T c={th.amberInk} style={{ flex: 1 }}>{tt("Most signals do not reach their target. On past years the Momentum signals made no reliable profit. This is research, not advice.")}</T>
      </View>
    </Sheet>
  );
}

const SEEN = "guide:seen";
/** The way to the guide for someone new; gone for good once it is opened or closed. */
export function GuideCard() {
  const th = useTheme();
  const [show, setShow] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => void AsyncStorage.getItem(SEEN).then((v) => setShow(v == null)).catch(() => {}), []);
  const seen = () => {
    setShow(false);
    void AsyncStorage.setItem(SEEN, "1").catch(() => {});
  };
  return (
    <>
      {show && (
        <View style={{ flexDirection: "row", alignItems: "center", marginHorizontal: SIDE, marginBottom: SIDE, borderRadius: 20, backgroundColor: th.brandBg }}>
          <Pressable accessibilityRole="button" onPress={() => { seen(); setOpen(true); }} style={({ pressed }) => ({ flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingLeft: 16, opacity: pressed ? 0.6 : 1 })}>
            <Ionicons name="school-outline" size={22} color={th.brand} />
            <View style={{ flex: 1 }}><T b c={th.brand}>{tt("New here?")}</T><T s={12} c={th.quiet}>{tt("How to read a signal")} · {tt("One minute")}</T></View>
          </Pressable>
          <IconButton icon="close" label={tt("Close")} onPress={seen} />
        </View>
      )}
      <Guide open={open} onClose={() => setOpen(false)} />
    </>
  );
}
