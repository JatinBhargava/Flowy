import { Link } from "expo-router";
import { useEffect } from "react";
import { AppState, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Mark } from "@/components/logo";
import { BAR, Block, Button, EDGE, IconButton, Reveal, SIDE, T, Toggle } from "@/components/ui";
import { tt } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { getSmall, getUpdate, LOOK_EVERY, lookForUpdate, notNow, notSmall, openPage, setAuto, startUpdates, useUpdate, VERSION } from "@/lib/update";

/** Looks for a new version when the app opens, when the user comes back to it, and every few minutes while it is open. */
export function useUpdates() {
  useEffect(() => {
    void startUpdates();
    const sub = AppState.addEventListener("change", (s) => s === "active" && void lookForUpdate());
    const id = setInterval(() => AppState.currentState === "active" && void lookForUpdate(), LOOK_EVERY);
    return () => {
      sub.remove();
      clearInterval(id);
    };
  }, []);
}

/** The new version: what is new, how far the download is, and one button. */
function Offer() {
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
        {get === "failed" ? <View style={{ flex: 1 }}><Button quiet text={tt("Download page")} onPress={() => openPage(r)} /></View> : null}
        <View style={{ flex: 1 }}><Button busy={busy} text={get === "failed" ? tt("Try again") : ready ? tt("Install") : `${tt("Update")} · ${Math.round(r.size / 1e6)} MB`} onPress={() => void getUpdate()} /></View>
      </View>
    </Block>
  );
}
/**
 * A new version, said small above the bar at the bottom, on whichever page is open (user, 23 Dec 2026: "when update come
 * small ... update pop-up on screen"). The text opens Account, where what is new is listed; the cross puts this version off.
 */
export function UpdatePop() {
  const th = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { found, later, get, part, ready, small, smallGet, smallLater } = useUpdate();
  const busy = get === "loading" || get === "opening" || smallGet === "loading";
  const r = found && (found.version !== later || get !== "idle") ? found : undefined; // a new app file comes before a small update
  if (!r && (!small || (small === smallLater && smallGet === "idle"))) return null;
  const failed = r ? get === "failed" : smallGet === "failed";
  const title = r ? tt("Panda {0} is ready", { 0: r.version }) : tt("A small update is ready");
  const line = !r ? (smallGet === "loading" ? tt("Updating…") : failed ? tt("It did not work") : tt("Panda restarts for a moment")) : get === "loading" ? tt("Downloading {0}%", { 0: Math.round(part * 100) }) : get === "failed" ? tt("It did not work") : ready ? tt("Downloaded") : `${tt("See what is new")} · ${Math.round(r.size / 1e6)} MB`;
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: SIDE, right: SIDE, bottom: BAR + bottom + 10 }}>
      <Reveal>
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: 12, paddingRight: 4, paddingVertical: 6, borderRadius: 18, borderWidth: 1, borderColor: th.border, backgroundColor: th.card, boxShadow: "0 6px 20px #00000033", overflow: "hidden" }}>
          <Link href="/account" asChild>
            <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${line}`} style={{ flex: 1, minWidth: 0, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Mark size={32} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <T s={14} b numberOfLines={1}>{title}</T>
                <T s={12} soft={!failed} c={failed ? th.loss : undefined} numberOfLines={1}>{line}</T>
              </View>
            </Pressable>
          </Link>
          {!busy && (
            <Pressable accessibilityRole="button" onPress={() => void (r ? getUpdate() : getSmall())} android_ripple={{ color: th.brandBg }} style={{ minHeight: 48, paddingHorizontal: 12, justifyContent: "center", borderRadius: 12, overflow: "hidden" }}>
              <T b c={th.brand} numberOfLines={1}>{failed ? tt("Try again") : r && ready ? tt("Install") : tt("Update")}</T>
            </Pressable>
          )}
          {!busy && <IconButton icon="close" label={tt("Later")} onPress={r ? notNow : notSmall} />}
          {get === "loading" && <View style={{ position: "absolute", left: 0, bottom: 0, height: 3, width: `${part * 100}%`, backgroundColor: th.brand }} />}
        </View>
      </Reveal>
    </View>
  );
}
/** On Account: a small update, screens and texts only. */
function Small() {
  const th = useTheme();
  const { small, smallGet } = useUpdate();
  if (!small) return null;
  return (
    <>
      <Block>
        <T s={16} round accessibilityRole="header">{tt("A small update is ready")}</T>
        <T s={12} soft={smallGet !== "failed"} c={smallGet === "failed" ? th.loss : undefined}>{smallGet === "failed" ? tt("It did not work") : tt("Panda restarts for a moment")}</T>
        <Button busy={smallGet === "loading"} text={smallGet === "failed" ? tt("Try again") : tt("Update")} onPress={() => void getSmall()} />
      </Block>
      <View style={{ height: 8 }} />
    </>
  );
}
/** On Account: this version, and a look for a new one. */
export function UpdatePart() {
  const { found, look, auto, small } = useUpdate();
  const itself = (
    <Block pad={false}><View style={{ paddingHorizontal: EDGE, paddingVertical: 8 }}>
      <Toggle label={tt("Download updates by itself")} note={tt("On Wi-Fi only. A new version is about 35 MB and you only tap Install; a small update is there the next time Panda starts.")} value={auto} onChange={setAuto} />
    </View></Block>
  );
  if (found) return <><Offer /><View style={{ height: 8 }} />{itself}</>;
  return (
    <>
    <Small />
    <Block>
      <T accessibilityLiveRegion="polite">Panda {VERSION}{look === "latest" && !small ? ` · ${tt("the newest version")}` : ""}</T>
      {look === "failed" && <T s={12} soft>{tt("Could not check. Is the phone online?")}</T>}
      <Button quiet busy={look === "looking"} text={look === "looking" ? tt("Checking…") : tt("Check for updates")} onPress={() => void lookForUpdate(true)} />
    </Block>
    <View style={{ height: 8 }} />
    {itself}
    </>
  );
}
