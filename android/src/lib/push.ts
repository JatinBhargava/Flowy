import AsyncStorage from "@react-native-async-storage/async-storage";
import { isRunningInExpoGo } from "expo";
import type { Href } from "expo-router";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import type { R5, Tf } from "./boards";
import { account } from "./data";
import { getLang, tt } from "./i18n";

/*
 * Notifications (user, 23 Dec 2026): index signals, stocks that newly pass the filter on Momentum, breakouts on the filter of their page (24 Dec 2026), the owner's orders. Each
 * is off until its switch is tapped. What is on is kept with the account (Supabase Auth user_metadata "push"), next to this
 * phone's address at Google; the server reads it there and sends (server/aitrader/push.py).
 */
export interface Filter { r5: R5; min: number; unit: "pct" | "rs" }
/** The Breakouts page's filter, without "Show": a message comes at the break itself. */
export interface OrbWish { range: "09:30" | "09:45"; volume: 0 | 2 | 3 | 5; sides: "mixed" | "long" | "short"; max_stop: number; trend: boolean }
interface Device { t: string; lang: string }
export interface Wants { /** the RSI limits signals */ index: Tf[] | null; /** the EMA + RSI signals */ ema: Tf[] | null; /** the MACD + RSI signals */ macdrsi: Tf[] | null; stocks: Filter | null; orb: OrbWish | null; orders: boolean }
interface State {
  wants: Wants;
  /** the account was read: the switches say what is really on */ known: boolean;
  busy: boolean;
  /** "blocked": the phone does not allow them; "google": no address from Google; "failed": the account did not answer */ trouble?: "blocked" | "google" | "failed";
  /** the error's own words, shown small: the only way to learn what happened on someone's phone */ why?: string;
}

/** Expo Go and the browser cannot get them. */
const able = () => Platform.OS === "android" && !isRunningInExpoGo();
export const CAN = able();
const NONE: Wants = { index: null, ema: null, macdrsi: null, stocks: null, orb: null, orders: false };
const PAGES = ["/", "/rsi", "/orb", "/indexes"];
const MINE = "push:token";

let state: State = { wants: NONE, known: false, busy: false };
const heard = new Set<() => void>();
const set = (part: Partial<State>) => {
  state = { ...state, ...part };
  heard.forEach((f) => f());
};
export const usePush = () => useSyncExternalStore((f) => (heard.add(f), () => void heard.delete(f)), () => state, () => state);
const any = (w: Wants) => !!w.index?.length || !!w.ema?.length || !!w.macdrsi?.length || !!w.stocks || !!w.orb || w.orders;

// only when needed: in Expo Go the package itself reports an error
const notifications = () => import("expo-notifications");

function read(meta: Record<string, unknown>): { wants: Wants; devices: Device[] } {
  const p = (meta.push ?? {}) as Partial<Wants> & { devices?: Device[] };
  const tfs = (v: Tf[] | null | undefined) => (Array.isArray(v) && v.length ? v : null);
  return {
    wants: { index: tfs(p.index), ema: tfs(p.ema), macdrsi: tfs(p.macdrsi), stocks: p.stocks ?? null, orb: p.orb ?? null, orders: p.orders === true },
    devices: Array.isArray(p.devices) ? p.devices.filter((d) => typeof d?.t === "string") : [],
  };
}

/** What failed, with its own words. */
class Failed extends Error {
  constructor(readonly at: "google" | "failed", e: unknown) {
    super((e instanceof Error ? e.message : String(e)).slice(0, 160));
  }
}
const step = <R,>(at: "google" | "failed", work: Promise<R>): Promise<R> => work.catch((e) => {
  throw e instanceof Failed ? e : new Failed(at, e);
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Google's service on the phone can be asleep at the first try. */
async function fromGoogle(get: () => Promise<{ data: unknown }>): Promise<string> {
  for (const pause of [1000, 3000]) {
    try {
      return String((await get()).data);
    } catch {
      await wait(pause);
    }
  }
  return String((await get()).data);
}

/** This phone's address, once the user allows notifications; `ask` false: only when they already do. */
async function address(ask: boolean): Promise<string | null> {
  const N = await notifications();
  const { AndroidImportance: I } = N;
  // the kinds, as Android lists them in its settings; they must be there before it asks
  await N.setNotificationChannelAsync("orders", { name: tt("Your orders"), importance: I.HIGH });
  await N.setNotificationChannelAsync("index", { name: tt("Index signals"), importance: I.HIGH });
  await N.setNotificationChannelAsync("stocks", { name: tt("Momentum stocks"), importance: I.DEFAULT });
  await N.setNotificationChannelAsync("breakouts", { name: tt("Breakouts"), importance: I.HIGH });
  let ok = (await N.getPermissionsAsync()).granted;
  if (!ok && ask) ok = (await N.requestPermissionsAsync()).granted;
  return ok ? fromGoogle(N.getDevicePushTokenAsync) : null;
}

/** One change at a time: each reads the account, changes its part and saves. */
let line: Promise<unknown> = Promise.resolve();
const inLine = <R,>(work: () => Promise<R>): Promise<R> => {
  const next = line.then(work, work);
  line = next.catch(() => {});
  return next;
};
async function save(wants: Wants, devices: Device[], token: string | null) {
  const before = await AsyncStorage.getItem(MINE).catch(() => null);
  const others = devices.filter((d) => d.t !== token && d.t !== before);
  const next = token ? [...others, { t: token, lang: getLang() }].slice(-5) : others;
  await account({ push: { ...wants, devices: next } });
  if (token) await AsyncStorage.setItem(MINE, token).catch(() => {});
}

/** At the start and after signing in: what is on, and this phone's address when it or the language has changed. */
export const startPush = () => inLine(async () => {
  if (!CAN) return;
  try {
    const { wants, devices } = read(await account());
    set({ wants, known: true, trouble: undefined });
    if (!any(wants)) return;
    const token = await address(false);
    if (!token) return set({ trouble: "blocked" });
    if (!devices.some((d) => d.t === token && d.lang === getLang())) await save(wants, devices, token);
  } catch {
    // offline: asked again at the next start
  }
});

/** A switch was tapped. */
export const want = (part: Partial<Wants>) => inLine(async () => {
  if (!CAN) return;
  set({ busy: true, trouble: undefined, why: undefined });
  try {
    const { wants, devices } = read(await step("failed", account()));
    const next = { ...wants, ...part };
    const more = any({ ...NONE, ...part }); // something is turned on: ask. Turning off always works
    const token = any(next) ? await step("google", address(more)) : null;
    if (more && !token) return set({ wants, known: true, trouble: "blocked" });
    await step("failed", save(next, devices, token));
    set({ wants: next, known: true });
  } catch (e) {
    set({ trouble: e instanceof Failed ? e.at : "failed", why: e instanceof Error ? e.message : undefined });
  } finally {
    set({ busy: false });
  }
});

/** Before signing out: this phone gets nothing more for that account. Not waited for longer than 4 seconds. */
export async function leave() {
  if (CAN) {
    const gone = inLine(async () => {
      const mine = await AsyncStorage.getItem(MINE);
      if (!mine) return;
      const { wants, devices } = read(await account());
      await account({ push: { ...wants, devices: devices.filter((d) => d.t !== mine) } });
      await AsyncStorage.removeItem(MINE);
    }).catch(() => {});
    await Promise.race([gone, new Promise((r) => setTimeout(r, 4000))]);
  }
  set({ wants: NONE, known: false, trouble: undefined });
}

/** A tap on a notification opens its page; also when the tap started the app. */
export function onTap(go: (path: Href) => void): () => void {
  if (!CAN) return () => {};
  let off = () => {};
  let gone = false;
  void notifications().then((N) => {
    if (gone) return;
    const open = (r: { notification: { request: { content: { data?: Record<string, unknown> } } } } | null) => {
      const path = r?.notification.request.content.data?.path;
      if (typeof path === "string" && PAGES.includes(path.split("?")[0])) {
        // Index opens on the rule the signal came from; `at` makes a second tap count too
        go((path.startsWith("/indexes") ? `${path.includes("?") ? path : `${path}?rule=rsi`}&at=${Date.now()}` : path) as Href);
      }
      if (r) N.clearLastNotificationResponse();
    };
    open(N.getLastNotificationResponse());
    const sub = N.addNotificationResponseReceivedListener(open);
    off = () => sub.remove();
  }).catch(() => {});
  return () => {
    gone = true;
    off();
  };
}
export async function openSettings() {
  const { startActivityAsync } = await import("expo-intent-launcher");
  await startActivityAsync("android.settings.APP_NOTIFICATION_SETTINGS", { extra: { "android.provider.extra.APP_PACKAGE": "app.flowy.mobile" } }).catch(() => {});
}
