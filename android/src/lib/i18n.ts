import AsyncStorage from "@react-native-async-storage/async-storage";

import { HI, HINGLISH } from "./strings";

/** The app's three languages, as on the website: the English text is the key. strings.ts comes from `npm run strings`. */
export type Lang = "en" | "hi" | "hinglish";
export const LANGS: readonly (readonly [Lang, string])[] = [["en", "English"], ["hi", "हिंदी"], ["hinglish", "Hinglish"]];

let lang: Lang = "en";
const heard = new Set<() => void>();

export const getLang = () => lang;
export const onLang = (f: () => void) => {
  heard.add(f);
  return () => void heard.delete(f);
};
export async function loadLang() {
  const v = await AsyncStorage.getItem("lang").catch(() => null);
  if (v === "hi" || v === "hinglish") lang = v;
}
export function setLang(l: Lang) {
  lang = l;
  void AsyncStorage.setItem("lang", l).catch(() => {});
  heard.forEach((f) => f());
}

export function tt(s: string, vars?: Record<string, unknown>): string {
  let out = (lang === "hi" ? HI : lang === "hinglish" ? HINGLISH : undefined)?.[s] ?? s;
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
  return out;
}
