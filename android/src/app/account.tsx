import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AlertsPart } from "@/components/alerts";
import { Guide } from "@/components/guide";
import { Mark, Wordmark } from "@/components/logo";
import { Block, Button, EDGE, Head, type Icon, IconButton, Note, Page, Rule, Scroll, T } from "@/components/ui";
import { UpdatePart } from "@/components/update";
import { WhatsNew } from "@/components/whats-new";
import { CleanupPart } from "@/components/cleanup";
import { KungfuMark } from "@/components/kungfu";
import { EventLogPart } from "@/components/event-log";
import { signOut, useAuth } from "@/lib/auth";
import { useR5 } from "@/lib/boards";
import { getLang, LANGS, setLang, tt } from "@/lib/i18n";
import { useKept, useKeptObject } from "@/lib/kept";
import { type OrbFilters, START, wishOf } from "@/lib/orb";
import { useOrders } from "@/lib/orders";
import { leave } from "@/lib/push";
import { type Mode, setMode, useMode, useTheme } from "@/lib/theme";
import { VERSION } from "@/lib/update";

/** One of several: a full-width line each, a tick on the chosen one. */
function Pick<V extends string>({ value, options, onChange }: { value: V; options: readonly (readonly [V, string, Icon?])[]; onChange: (v: V) => void }) {
  const th = useTheme();
  return (
    <Block pad={false} gap={0}>
      {options.map(([v, name, icon], i) => (
        <View key={v}>
          {i > 0 && <Rule inset={EDGE} />}
          <Pressable accessibilityRole="radio" aria-checked={value === v} onPress={() => onChange(v)} android_ripple={{ color: th.muted }} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingHorizontal: EDGE }}>
            {icon && <Ionicons name={icon} size={20} color={value === v ? th.brand : th.soft} />}
            <T b={value === v} c={value === v ? th.brand : undefined} style={{ flex: 1 }}>{name}</T>
            {value === v && <Ionicons name="checkmark" size={20} color={th.brand} />}
          </Pressable>
        </View>
      ))}
    </Block>
  );
}

export default function Account() {
  const th = useTheme();
  const [guide, setGuide] = useState(false);
  const [orb] = useKeptObject<OrbFilters>("orb:six", START);
  const mode = useMode();
  const router = useRouter();
  const owner = useOrders().balance != null; // the order service answered: this account is the owner
  const { gate, email } = useAuth();
  const [r5] = useR5();
  const [min] = useKept<string>("rsi60:mindelta", ""); // the filter as Momentum keeps it
  const [unit] = useKept<"pct" | "rs">("rsi60:deltaunit", "pct", ["pct", "rs"]);
  const [going, setGoing] = useState(false);
  const out = async () => {
    setGoing(true);
    await leave();
    await signOut();
  };
  return (
    <Page title={tt("Account")} action={<IconButton icon="close" label={tt("Close")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />}>
      <Scroll>
        <Head title={tt("Signed in as")} />
        <Block>
          <T>{email ?? "—"}</T>
          {gate === "ok" && <Button quiet busy={going} text={tt("Sign out")} onPress={() => void out()} />}
        </Block>
        <View style={{ height: 8 }} />
        <Block pad={false}>
          <Pressable accessibilityRole="button" onPress={() => setGuide(true)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: EDGE, opacity: pressed ? 0.6 : 1 })}><Ionicons name="school-outline" size={20} color={th.brand} /><T b style={{ flex: 1 }}>{tt("How to read a signal")}</T><Ionicons name="chevron-forward" size={18} color={th.soft} /></Pressable>
        </Block>
        <View style={{ height: 8 }} />
        <WhatsNew />
        {owner && <><Head title={tt("Owner")} /><Block>
          <Pressable accessibilityRole="button" onPress={() => router.push("/agent")} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, opacity: pressed ? 0.6 : 1 })}>
            <KungfuMark size={32} />
            <View style={{ flex: 1 }}><T b>{tt("Dr. Kungfu Panda")}</T><T s={12} soft>{tt("Your trading agent · paper and live shadow")}</T></View>
            <Ionicons name="chevron-forward" size={18} color={th.soft} />
          </Pressable>
          <Rule /><CleanupPart /><Rule /><EventLogPart /></Block></>}
        {gate === "ok" && <><Head title={tt("Notifications")} /><AlertsPart now={{ r5, min: Number(min) || 0, unit }} orb={wishOf(orb)} /></>}
        <Head title={tt("App update")} />
        <UpdatePart />
        <Head title={tt("Appearance")} />
        <Pick<Mode> value={mode} onChange={setMode} options={[["light", tt("Light"), "sunny-outline"], ["dark", tt("Dark"), "moon-outline"], ["phone", tt("Same as phone"), "phone-portrait-outline"]]} />
        <Head title={tt("Language")} />
        <Pick value={getLang()} onChange={setLang} options={LANGS} />
        <Note>{tt("Research only, not advice.")}</Note>
        <View style={{ alignItems: "center", gap: 8, paddingTop: 40 }}>
          <Mark size={48} />
          <Wordmark height={28} />
          <T s={12} soft>{VERSION}</T>
        </View>
      </Scroll>
      <Guide open={guide} onClose={() => setGuide(false)} />
    </Page>
  );
}
