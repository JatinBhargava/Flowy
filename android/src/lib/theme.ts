import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
import { Appearance, Platform, useColorScheme } from "react-native";

/**
 * The panda's evening: warm paper by day, plum by night. Each colour has one meaning everywhere. brand: chosen, or tap here.
 * quiet: figures that are there to be looked up, not read first. gain / loss: money and targets. blue: running. amber: waiting. Every text colour is at least 4.5:1 on what is behind it.
 */
const light = {
  paper: "#f5ecdf", card: "#fffaf3", ink: "#2e2126", muted: "#f0e4d4", soft: "#725f63", border: "#e6d8c6", track: "#e3d5c3",
  brand: "#7a4560", onBrand: "#fffaf3", brandBg: "#f2dfe4", shade: "#2e212699", quiet: "#5a484d", lift: "0 2px 14px #7a456014",
  gain: "#17703b", loss: "#ae361f", amber: "#c97b12", blue: "#3559b8", red: "#c93a4a", gainBg: "#e3f0df", lossBg: "#fadfd4", blueBg: "#e3e6f5", amberBg: "#fae8c4", amberInk: "#85500a",
};
const dark: typeof light = {
  paper: "#191317", card: "#241c21", ink: "#f7ebda", muted: "#31272d", soft: "#b8a5a5", border: "#3b2f35", track: "#4d3f46",
  brand: "#e3a9be", onBrand: "#2e2126", brandBg: "#46303b", shade: "#0d080bb3", quiet: "#d6c8be", lift: "0 2px 14px #00000040",
  gain: "#6fd08c", loss: "#ff8f73", amber: "#f2b84b", blue: "#9db5f7", red: "#f07a86", gainBg: "#213326", lossBg: "#44261f", blueBg: "#2a3050", amberBg: "#3f3018", amberInk: "#f5c469",
};
export type Theme = typeof light;

/** White or dark, or whatever the phone is set to. Remembered on the phone. */
export type Mode = "phone" | "light" | "dark";
let mode: Mode = "phone";
const heard = new Set<() => void>();
const hear = (f: () => void) => {
  heard.add(f);
  return () => void heard.delete(f);
};
function apply(m: Mode) {
  mode = m;
  // Android's own parts too: the keyboard, dialogs, the text menu
  if (Platform.OS !== "web") Appearance.setColorScheme(m === "phone" ? "auto" : m);
  heard.forEach((f) => f());
}
export async function loadMode() {
  const v = await AsyncStorage.getItem("theme").catch(() => null);
  if (v === "light" || v === "dark") apply(v);
}
export function setMode(m: Mode) {
  apply(m);
  void AsyncStorage.setItem("theme", m).catch(() => {});
}
export const useMode = () => useSyncExternalStore(hear, () => mode, () => mode);
export function useDark(): boolean {
  const phone = useColorScheme();
  const m = useMode();
  return (m === "phone" ? phone : m) === "dark";
}
export const useTheme = (): Theme => (useDark() ? dark : light);
