import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, Image, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { Button, T } from "@/components/ui";
import { REDIRECT, signIn, start, useAuth } from "@/lib/auth";
import { BoardsProvider } from "@/lib/boards";
import { BucketProvider } from "@/lib/bucket";
import { getLang, loadLang, onLang, tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";

export default function Root() {
  const th = useTheme();
  const { gate } = useAuth();
  const [ready, setReady] = useState(false);
  const [lang, setLang] = useState(getLang());
  useEffect(() => {
    void loadLang().then(() => {
      setLang(getLang());
      setReady(true);
      void start();
    });
    return onLang(() => setLang(getLang()));
  }, []);
  return (
    <SafeAreaProvider style={{ backgroundColor: th.paper }}>
      <StatusBar style="auto" />
      {!ready || gate === "checking" ? (
        <View style={{ flex: 1, justifyContent: "center" }}><ActivityIndicator color={th.gain} /></View>
      ) : gate === "ok" || gate === "open" ? (
        <BoardsProvider>
          <BucketProvider>
            {/* the language is part of the key: every text is read again when it changes */}
            <Stack key={lang} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: th.paper } }} />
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
    <View style={{ flex: 1, justifyContent: "center", padding: 28, gap: 14 }}>
      <Image source={require("../../assets/icon.png")} style={{ width: 64, height: 64, borderRadius: 16 }} accessibilityIgnoresInvertColors />
      <T s={30} b>Flowy</T>
      <T s={15} soft>{offline ? tt("No connection. Check the internet and try again.") : tt("RSI 60 stocks and NIFTY / BANK NIFTY signals. Sign in with the Google account you use on the website.")}</T>
      <Button busy={busy} onPress={go} text={offline ? tt("Try again") : tt("Continue with Google")} />
      {error ? <T c={th.loss}>{tt("Sign-in failed: {0}", { 0: error })}</T> : null}
      <T s={12} soft>{tt("Research only, not advice. The app places no orders.")}</T>
      {/* in Expo Go only: Supabase must have exactly this among its Redirect URLs, or it opens the website instead */}
      {__DEV__ && <T s={11} soft>{REDIRECT}</T>}
    </View>
  );
}
