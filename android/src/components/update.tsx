import { useEffect } from "react";
import { AppState, View } from "react-native";

import { Block, Button, EDGE, SIDE, T, Toggle } from "@/components/ui";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { getUpdate, lookForUpdate, notNow, openPage, setAuto, startUpdates, useUpdate, VERSION } from "@/lib/update";

/** Looks for a new version when the app opens and when the user comes back to it. */
export function useUpdates() {
  useEffect(() => {
    void startUpdates();
    const sub = AppState.addEventListener("change", (s) => s === "active" && void lookForUpdate());
    return () => sub.remove();
  }, []);
}

/** The new version: what is new, how far the download is, and one button. */
function Offer({ later }: { later?: boolean }) {
  const th = useTheme();
  const { found: r, get, part, ready } = useUpdate();
  if (!r) return null;
  const busy = get === "loading" || get === "opening";
  return (
    <Block>
      <View style={{ gap: 4 }}>
        <T s={16} round accessibilityRole="header">{tt("Panda {0} is ready", { 0: r.version })}</T>
        {r.notes.map((n) => <T key={n} s={12} c={th.quiet}>{`•  ${n}`}</T>)}
      </View>
      {get === "loading" && (
        <View style={{ gap: 6 }} accessible accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(part * 100) }}>
          <View style={{ height: 6, borderRadius: 6, overflow: "hidden", backgroundColor: th.track }}><View style={{ width: `${part * 100}%`, height: 6, backgroundColor: th.brand }} /></View>
          <T s={12} soft>{tt("Downloading {0}%", { 0: Math.round(part * 100) })}</T>
        </View>
      )}
      {ready && !busy && get !== "failed" && <T s={12} soft>{tt("Downloaded. Panda closes for a moment while it installs.")}</T>}
      {get === "failed" && <T s={12} c={th.loss} accessibilityLiveRegion="polite">{tt("The update did not work. Try again, or get it from the download page.")}</T>}
      <View style={{ flexDirection: "row", gap: 8 }}>
        {get === "failed" ? <View style={{ flex: 1 }}><Button quiet text={tt("Download page")} onPress={() => openPage(r)} /></View>
          : later && !busy && <View style={{ flex: 1 }}><Button quiet text={tt("Later")} onPress={notNow} /></View>}
        <View style={{ flex: 1 }}><Button busy={busy} text={get === "failed" ? tt("Try again") : ready ? tt("Install") : `${tt("Update")} · ${Math.round(r.size / 1e6)} MB`} onPress={() => void getUpdate()} /></View>
      </View>
    </Block>
  );
}
/** On Home, until "Later" is tapped or the new version is in. */
export function UpdateCard() {
  const { found, later } = useUpdate();
  return found && found.version !== later ? <View style={{ marginBottom: SIDE }}><Offer later /></View> : null;
}
/** On Account: this version, and a look for a new one. */
export function UpdatePart() {
  const { found, look, auto } = useUpdate();
  const itself = (
    <Block pad={false}><View style={{ paddingHorizontal: EDGE, paddingVertical: 8 }}>
      <Toggle label={tt("Download updates by itself")} note={tt("On Wi-Fi only, about 35 MB each. You then only tap Install.")} value={auto} onChange={setAuto} />
    </View></Block>
  );
  if (found) return <><Offer /><View style={{ height: 8 }} />{itself}</>;
  return (
    <>
    <Block>
      <T accessibilityLiveRegion="polite">Panda {VERSION}{look === "latest" ? ` · ${tt("the newest version")}` : ""}</T>
      {look === "failed" && <T s={12} soft>{tt("Could not check. Is the phone online?")}</T>}
      <Button quiet busy={look === "looking"} text={look === "looking" ? tt("Checking…") : tt("Check for updates")} onPress={() => void lookForUpdate(true)} />
    </Block>
    <View style={{ height: 8 }} />
    {itself}
    </>
  );
}
