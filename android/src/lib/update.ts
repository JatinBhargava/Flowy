import AsyncStorage from "@react-native-async-storage/async-storage";
import { isRunningInExpoGo } from "expo";
import { File, Paths } from "expo-file-system";
import { startActivityAsync } from "expo-intent-launcher";
import { getNetworkStateAsync, NetworkStateType } from "expo-network";
import * as Updates from "expo-updates";
import { useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";

import { VERSION } from "@/lib/version";

/**
 * New versions of the app itself (user, 23 Dec 2026: "give option in app to auto update when new release happend"). They are the
 * releases `android-vX.Y.Z` of the project on GitHub, each with its app file. The app looks when it opens, downloads the file at a
 * tap and hands it to Android's installer, which asks the user and refuses a file that is not signed with this app's own key.
 *
 * Small updates (user, 24 Dec 2026, to skip the long build): when only screens and texts changed, no app file is needed. They come
 * through Expo's update service (scripts/push-update.sh) and are in place after a restart of a second or two. The same offer and
 * the same switch as for the big ones; the library's own look at every start is off (app.json, updates.checkAutomatically).
 */
const REPO = "JatinBhargava/Flowy";
const FILES = `https://github.com/${REPO}/releases/download/`;
const EVERY = 15 * 60_000; // GitHub answers 60 questions an hour for one address
/** How often an open app looks for a small update (user, 24 Dec 2026: "that should come even if app is on right? we can update then and there"). */
export const LOOK_EVERY = 3 * 60_000;
const SAVED = "update:found";

export interface Release { version: string; url: string; page: string; size: number; /** what is new, a line each, in English */ notes: string[] }
interface State {
  /** newer than this app */ found?: Release;
  look: "idle" | "looking" | "latest" | "failed";
  get: "idle" | "loading" | "opening" | "failed";
  /** 0 to 1, in whole hundredths */ part: number;
  /** "Later" was tapped for this version */ later?: string;
  /** download new versions without a tap; off until the user turns it on (user: "give auto-update opt in toggle also") */ auto: boolean;
  /** the file is here: only Install is left */ ready: boolean;
  /** a small update, by its id, and how far it is */ small?: string;
  smallGet: "idle" | "loading" | "failed";
  smallLater?: string;
}
export { VERSION };
let state: State = { look: "idle", get: "idle", part: 0, auto: false, ready: false, smallGet: "idle" };
const heard = new Set<() => void>();
const set = (v: Partial<State>) => {
  state = { ...state, ...v };
  heard.forEach((f) => f());
};
const hear = (f: () => void) => {
  heard.add(f);
  return () => void heard.delete(f);
};
export const useUpdate = () => useSyncExternalStore(hear, () => state, () => state);

const parts = (v: string) => v.split(".").map(Number);
/** Is version `a` newer than `b`? By number: 3.10.0 comes after 3.9.0. */
export const newer = (a: string, b: string) => {
  const [x, y] = [parts(a), parts(b)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
};

interface Answer { tag_name: string; draft: boolean; prerelease: boolean; html_url: string; body: string | null; assets: { name: string; size: number; state: string; browser_download_url: string }[] }
/** The newest release that has a complete app file, from GitHub's list. */
export function newest(list: Answer[]): Release | undefined {
  let best: Release | undefined;
  for (const r of list) {
    const version = /^android-v(\d+\.\d+\.\d+)$/.exec(r.tag_name)?.[1];
    const file = r.assets.find((a) => a.name.endsWith(".apk") && a.state === "uploaded" && a.browser_download_url.startsWith(FILES));
    if (!version || !file || r.draft || r.prerelease || (best && !newer(version, best.version))) continue;
    const notes = (r.body ?? "").split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2).replace(/\*\*/g, "").trim()).slice(0, 5);
    best = { version, url: file.browser_download_url, page: r.html_url, size: file.size, notes };
  }
  return best;
}

let asked = 0;
/** Looks for a new version, at most every 15 minutes, and every 3 for a small one; `now`: the user asks. Quiet when it fails, unless the user asked. */
export async function lookForUpdate(now?: boolean) {
  void lookSmall(now);
  if (state.look === "looking" || state.get === "loading" || (!now && Date.now() - asked < EVERY)) return;
  asked = Date.now();
  set({ look: "looking" });
  const stop = new AbortController();
  const id = setTimeout(() => stop.abort(), 15_000);
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, { headers: { Accept: "application/vnd.github+json" }, signal: stop.signal });
    if (!res.ok) throw new Error(String(res.status));
    const r = newest((await res.json()) as Answer[]);
    const found = r && newer(r.version, VERSION) ? r : undefined;
    set({ found, look: "latest", ...(found?.version !== state.found?.version && { get: "idle" as const, part: 0 }), ready: !!found && here(found) });
    if (found) {
      void AsyncStorage.setItem(SAVED, JSON.stringify(found)).catch(() => {});
      void byItself();
    }
    else {
      void AsyncStorage.removeItem(SAVED).catch(() => {});
      clean();
    }
  } catch {
    asked = 0; // try again the next time the app is opened
    set({ look: now ? "failed" : "idle" });
  } finally {
    clearTimeout(id);
  }
}
/** What was found the last time, so that the card is there also without internet; then a new look. */
export async function startUpdates() {
  const [found, later, auto, smallLater] = await Promise.all([AsyncStorage.getItem(SAVED), AsyncStorage.getItem("update:later"), AsyncStorage.getItem("update:auto"), AsyncStorage.getItem("update:latersmall")]).catch(() => [null, null, null, null]);
  set({ later: later ?? undefined, auto: auto === "1", smallLater: smallLater ?? undefined });
  try {
    const r = found ? (JSON.parse(found) as Release) : undefined;
    if (r && newer(r.version, VERSION) && r.url.startsWith(FILES)) set({ found: r, ready: here(r) });
  } catch {} // an unreadable save
  await lookForUpdate();
}
/** Not now: Home is quiet until the version after this one. Account still has it. */
export function notNow() {
  if (!state.found) return;
  set({ later: state.found.version });
  void AsyncStorage.setItem("update:later", state.found.version).catch(() => {});
}

/** Expo Go and the browser cannot install: there the release's page opens. */
export const CAN = Platform.OS === "android" && !isRunningInExpoGo();
const fileOf = (r: Release) => new File(Paths.cache, `panda-${r.version}.apk`);
/** Is the whole file on the phone? */
function here(r: Release) {
  if (!CAN) return false;
  try {
    const f = fileOf(r);
    return f.exists && f.size === r.size;
  } catch {
    return false;
  }
}
// ---- small updates: screens and texts only
const SMALL = CAN && !__DEV__ && Updates.isEnabled;
let askedSmall = 0;
async function lookSmall(now?: boolean) {
  if (!SMALL || state.smallGet === "loading" || (!now && Date.now() - askedSmall < LOOK_EVERY - 5_000)) return;
  askedSmall = Date.now();
  try {
    const r = await Updates.checkForUpdateAsync();
    // the same one as before: nothing new to say. A newer one shows again, also after "Later"
    if (!r.isAvailable || r.manifest.id === state.small || (state as State).smallGet === "loading") return;
    set({ small: r.manifest.id, smallGet: "idle" });
    void smallByItself();
  } catch {} // the next look
}
/** With the switch on: fetched without a tap, on Wi-Fi only. It is in place the next time the app starts: nothing restarts by itself. */
async function smallByItself() {
  if (!state.auto || !state.small || state.smallGet === "loading" || state.smallLater === state.small) return;
  try {
    if ((await getNetworkStateAsync()).type !== NetworkStateType.WIFI) return;
    await Updates.fetchUpdateAsync();
  } catch {} // the tap is still there
}
/** Fetches the small update and starts the app again on it. */
export async function getSmall() {
  if (!SMALL || !state.small || state.smallGet === "loading") return;
  set({ smallGet: "loading" });
  try {
    await Updates.fetchUpdateAsync();
    await Updates.reloadAsync();
  } catch {
    set({ smallGet: "failed" });
  }
}
export function notSmall() {
  if (!state.small) return;
  set({ smallLater: state.small });
  void AsyncStorage.setItem("update:latersmall", state.small).catch(() => {});
}

/** The app files of earlier updates, 35 MB each. */
function clean(but?: string) {
  if (!CAN) return;
  try {
    for (const f of Paths.cache.list()) if (f instanceof File && /^panda-[\d.]+\.apk$/.test(f.name) && f.name !== but) f.delete();
  } catch {} // next time
}
export const openPage = (r: Release) => void Linking.openURL(r.page).catch(() => {});

async function download(r: Release) {
  set({ get: "loading", part: 0 });
  clean();
  await File.createDownloadTask(r.url, fileOf(r), {
    onProgress: ({ bytesWritten }) => {
      const part = Math.min(1, Math.floor((100 * bytesWritten) / r.size) / 100);
      if (part !== state.part) set({ part });
    },
  }).downloadAsync();
  if (!here(r)) throw new Error("incomplete");
  set({ get: "idle", part: 1, ready: true });
}
/** With the switch on: the download without a tap, on Wi-Fi only, and quiet when it fails. Installing always waits for the user: it closes the app. */
async function byItself() {
  const r = state.found;
  if (!CAN || !state.auto || !r || state.ready || state.get !== "idle" || state.later === r.version) return;
  try {
    if ((await getNetworkStateAsync()).type !== NetworkStateType.WIFI) return;
    if (state.get !== "idle" || state.found !== r) return; // a tap was faster
    await download(r);
  } catch {
    set({ get: "idle", part: 0 });
  }
}
export function setAuto(auto: boolean) {
  set({ auto });
  void AsyncStorage.setItem("update:auto", auto ? "1" : "0").catch(() => {});
  if (auto) void (state.found ? byItself() : state.small ? smallByItself() : lookForUpdate());
}

/** Downloads the new version, unless it is here already, and opens Android's installer. */
export async function getUpdate() {
  const r = state.found;
  if (!r || state.get === "loading" || state.get === "opening") return;
  if (!CAN) return openPage(r);
  try {
    if (!here(r)) await download(r);
    set({ get: "opening" });
    // 1: the installer may read this one file. It comes back here when the user says no
    await startActivityAsync("android.intent.action.VIEW", { data: fileOf(r).contentUri, type: "application/vnd.android.package-archive", flags: 1 });
    set({ get: "idle" });
  } catch {
    set({ get: "failed" });
  }
}
