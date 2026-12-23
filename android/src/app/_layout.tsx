import { isRunningInExpoGo } from "expo";
import { Baloo2_700Bold } from "@expo-google-fonts/baloo-2/700Bold";
import Constants from "expo-constants";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { NavigationBar } from "expo-navigation-bar";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { Mark, Wordmark } from "@/components/logo";
import { Push } from "@/components/alerts";
import { BuyProvider } from "@/components/order";
import { Button, Chip, T } from "@/components/ui";
import { REDIRECT, signIn, start, useAuth } from "@/lib/auth";
import { BoardsProvider } from "@/lib/boards";
import { BucketProvider } from "@/lib/bucket";
import { useUpdates } from "@/components/update";
import { loadHidden } from "@/lib/hide";
import { getLang, LANGS, loadLang, onLang, setLang, tt } from "@/lib/i18n";
import { OrdersProvider } from "@/lib/orders";
import { loadMode, useDark, useTheme } from "@/lib/theme";

export default function Root() {
  const th = useTheme();
  const isDark = useDark();
  const { gate } = useAuth();
  useUpdates();
  const [ready, setReady] = useState(false);
  const [font, noFont] = useFonts({ Baloo2_700Bold });
  const [lang, heard] = useState(getLang());
  useEffect(() => {
    void Promise.all([loadLang(), loadMode(), loadHidden()]).then(() => {
      heard(getLang());
      setReady(true);
      void start();
    });
    return onLang(() => heard(getLang()));
  }, []);
  useEffect(() => void SystemUI.setBackgroundColorAsync(th.card).catch(() => {}), [th.card]); // behind the page
  return (
    <SafeAreaProvider style={{ backgroundColor: th.paper }}>
      {/* "light" is light icons, for a dark page. Without it Android puts a white strip behind its bottom buttons */}
      <StatusBar style={isDark ? "light" : "dark"} />
      <NavigationBar style={isDark ? "light" : "dark"} />
      {!ready || !(font || noFont) || gate === "checking" ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Mark size={112} /></View>
      ) : gate === "ok" || gate === "open" ? (
        <BoardsProvider>
          <BucketProvider>
            <OrdersProvider>
            <BuyProvider>
            {/* the language is part of the key: every text is read again when it changes */}
            <Stack key={lang} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: th.paper } }} />
            {gate === "ok" && <Push key={`push ${lang}`} />}
            </BuyProvider>
            </OrdersProvider>
          </BucketProvider>
        </BoardsProvider>
      ) : (
        <SignIn offline={gate === "offline"} />
      )}
    </SafeAreaProvider>
  );
}

function SignIn({ offline }: { offline: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { top, bottom } = useSafeAreaInsets();
  const th = useTheme();
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      if (offline) await start();
      else await signIn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  return (
    // what it is in the middle, the one button within the thumb's reach
    <View style={{ flex: 1, padding: 24, paddingTop: top + 24, paddingBottom: bottom + 24, backgroundColor: th.paper }}>
      {/* the language first: everything after it must be readable */}
      <View accessibilityRole="radiogroup" accessibilityLabel={tt("Language")} style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>{LANGS.map(([v, name]) => <Chip key={v} role="radio" text={name} on={v === getLang()} onPress={() => setLang(v)} />)}</View>
      <View style={{ flex: 1, justifyContent: "center", gap: 12 }}>
        <Mark size={104} breathe />
        <View style={{ marginTop: 12 }}><Wordmark height={52} /></View>
        <T s={22} round accessibilityRole="header" style={{ marginTop: 4 }}>{tt("Rest like a panda and let Panda handle your spikes")}</T>
        <T s={16} soft>{offline ? tt("No connection. Check the internet and try again.") : tt("Clear stock signals with an entry, a stop loss and a target.")}</T>
      </View>
      <View style={{ gap: 12 }}>
        {error ? <T c={th.loss}>{tt("Sign-in failed: {0}", { 0: error })}</T> : null}
        <Button busy={busy} onPress={go} text={offline ? tt("Try again") : tt("Continue with Google")} />
        <T s={12} soft style={{ textAlign: "center" }}>{offline ? "" : `${tt("Use the same Google account as on the Flowy website.")} `}{tt("Research only, not advice.")}</T>
        {/* in Expo Go only: Supabase must have exactly this among its Redirect URLs, or it opens the website instead */}
        {__DEV__ && <T s={12} soft style={{ textAlign: "center" }}>{REDIRECT} · {Constants.expoConfig?.version} · {isRunningInExpoGo() ? "Expo Go" : "app"}</T>}
      </View>
    </View>
  );
}
