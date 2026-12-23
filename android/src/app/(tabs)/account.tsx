import Constants from "expo-constants";

import { Button, Card, Fact, Screen, Seg, T } from "@/components/ui";
import { signOut, useAuth } from "@/lib/auth";
import { getLang, type Lang, LANGS, setLang, tt } from "@/lib/i18n";

export default function Account() {
  const { gate, email } = useAuth();
  return (
    <Screen title={tt("Account")}>
      <Card style={{ padding: 14, gap: 14 }}>
        <Fact label={tt("Signed in as")}>{email ?? "—"}</Fact>
        {gate === "ok" && <Button quiet text={tt("Sign out")} onPress={() => void signOut()} />}
      </Card>
      <Card style={{ padding: 14, gap: 10 }}>
        <T s={12} soft>{tt("Language")}</T>
        <Seg<Lang> label={tt("Language")} value={getLang()} onChange={setLang} options={LANGS} />
      </Card>
      <T s={12} soft>{tt("Research only, not advice. The app places no orders.")}</T>
      <T s={12} soft>Flowy {Constants.expoConfig?.version}</T>
    </Screen>
  );
}
