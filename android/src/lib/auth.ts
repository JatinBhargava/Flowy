import { isRunningInExpoGo } from "expo";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import * as WebBrowser from "expo-web-browser";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

/*
 * Google sign-in through Supabase, the website's accounts. The phone's browser does the sign-in and returns to
 * flowy://auth with a one-time code; only this app, holding the secret it made first (PKCE), can turn it into a session,
 * so another app that claims the same link gets nothing. The refresh token is kept in Android's encrypted store.
 */
export const BASE = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
export const ANON = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "";
/**
 * flowy://auth in the installed app; exp://<this computer>:8081/--/auth in Expo Go, where flowy:// would open the installed
 * app instead. Worked out here because Linking.createURL gave flowy:// in Expo Go on a phone (23 Dec 2026). Supabase
 * never returns to a bare number address, so the computer's is given its nip.io name (scripts/phone.mjs).
 */
const server = Constants.expoConfig?.hostUri?.split("/")[0].replace(/^(\d+\.\d+\.\d+\.\d+)(?=:|$)/, "$1.nip.io");
export const REDIRECT = isRunningInExpoGo() && server ? `exp://${server}/--/auth` : "flowy://auth";
const KEY = "flowy.refresh";
const SECRET = "flowy.verifier";

/** "open": the data store asks for no sign-in */
export type Gate = "checking" | "signin" | "ok" | "open" | "offline";
interface Session {
  access: string;
  refresh: string;
  until: number;
  email: string | null;
}
interface State {
  gate: Gate;
  email: string | null;
}

let session: Session | null = null;
let state: State = { gate: "checking", email: null };
const heard = new Set<() => void>();
const set = (gate: Gate) => {
  state = { gate, email: session?.email ?? null };
  heard.forEach((f) => f());
};
export const useAuth = () =>
  useSyncExternalStore((f) => (heard.add(f), () => void heard.delete(f)), () => state, () => state);

const phone = Platform.OS !== "web"; // the web build is only a preview: it keeps nothing
const vault = {
  get: async (k = KEY) => (phone ? SecureStore.getItemAsync(k) : null),
  put: async (v: string, k = KEY) => void (phone && (await SecureStore.setItemAsync(k, v))),
  drop: async (k = KEY) => void (phone && (await SecureStore.deleteItemAsync(k))),
};

class Refused extends Error {}

async function token(grant: "refresh_token" | "pkce", body: object): Promise<Session> {
  const r = await fetch(`${BASE}/auth/v1/token?grant_type=${grant}`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status >= 400 && r.status < 500 && r.status !== 429) {
    const why = (await r.json().catch(() => null)) as { msg?: string } | null;
    throw new Refused(`${why?.msg ?? "refused"} (${r.status})`);
  }
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json();
  const s: Session = { access: j.access_token, refresh: j.refresh_token, until: Date.now() + 1000 * Number(j.expires_in || 3600), email: j.user?.email ?? null };
  session = s;
  await vault.put(s.refresh);
  return s;
}

let renewing: Promise<string | null> | null = null;
/** A valid access token, renewed in its last minute; null when signed out. Throws when offline. */
export async function accessToken(): Promise<string | null> {
  if (session && session.until - Date.now() > 60_000) return session.access;
  renewing ??= (async () => {
    const refresh = session?.refresh ?? (await vault.get());
    if (!refresh) return null;
    try {
      return (await token("refresh_token", { refresh_token: refresh })).access;
    } catch (e) {
      if (!(e instanceof Refused)) throw e; // no network: still signed in
      session = null;
      await vault.drop();
      set("signin");
      return null;
    }
  })().finally(() => (renewing = null));
  return renewing;
}

/** On opening the app, and on "Try again". */
export async function start() {
  try {
    // Android may have closed the app while Google's page was open: the link that opened it again carries the code
    const link = await Linking.getInitialURL().catch(() => null);
    if (link && codeOf(link) && (await finish(link).catch(() => false))) return;
    if (await accessToken()) return set("ok");
    const r = await fetch(`${BASE}/rest/v1/rpc/auth_required`, {
      method: "POST",
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
      body: "{}",
    });
    set(r.status === 404 || (r.ok && (await r.json()) === false) ? "open" : "signin");
  } catch {
    set((await vault.get().catch(() => null)) ? "ok" : "offline"); // signed in before: the saved boards still open
  }
}

const url64 = (b64: string) => b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const codeOf = (url: string) => /[?&]code=([^&#]+)/.exec(url)?.[1];
// kept outside this module: a live reload in Expo Go runs the module again, and a code works only once
const shared = globalThis as unknown as { flowyFinishing?: Map<string, Promise<boolean>>; flowyLinks?: { remove: () => void } };
const finishing = (shared.flowyFinishing ??= new Map());

/** The code was used already: if another copy of the app did it (Expo Go can hold two), its login is in the store. */
async function signedInElsewhere(before: string | null): Promise<boolean> {
  for (let i = 0; i < 6; i++) {
    const now = await vault.get();
    if (now && now !== before) return !!(await accessToken());
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Turns the link Google's page returned with into a session, once a code, whichever listener hears it first. */
function finish(url: string): Promise<boolean> {
  const code = codeOf(url);
  if (!code) return Promise.reject(new Error(decodeURIComponent(/error_description=([^&#]+)/.exec(url)?.[1] ?? "").replace(/\+/g, " ") || "No sign-in code came back"));
  let run = finishing.get(code);
  if (!run) {
    run = (async () => {
      const verifier = await vault.get(SECRET);
      if (!verifier) { // used by another copy of the app, or a sign-in this app didn't start
        if (!(await vault.get()) || !(await accessToken())) return false;
        set("ok");
        return true;
      }
      const before = await vault.get();
      try {
        await token("pkce", { auth_code: decodeURIComponent(code), code_verifier: verifier });
      } catch (e) {
        if (!(e instanceof Refused) || !(await signedInElsewhere(before))) throw e;
      }
      await vault.drop(SECRET);
      set("ok");
      return true;
    })();
    finishing.set(code, run);
  }
  return run;
}
if (phone) {
  shared.flowyLinks?.remove();
  shared.flowyLinks = Linking.addEventListener("url", ({ url }) => void (codeOf(url) && finish(url).catch(() => {})));
}

/** Opens Google; true when signed in, false when the user closed it. */
export async function signIn(): Promise<boolean> {
  const verifier = Array.from(Crypto.getRandomBytes(48), (b) => b.toString(16).padStart(2, "0")).join("");
  await vault.put(verifier, SECRET);
  const challenge = url64(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }));
  const q = `provider=google&redirect_to=${encodeURIComponent(REDIRECT)}&code_challenge=${challenge}&code_challenge_method=s256`;
  if (__DEV__) console.log("Sign-in returns to", REDIRECT);
  const back = await WebBrowser.openAuthSessionAsync(`${BASE}/auth/v1/authorize?${q}`, REDIRECT);
  if (back.type === "success") return finish(back.url);
  return state.gate === "ok"; // the browser was closed, but the link may have been heard above
}

export async function signOut() {
  const t = session?.access;
  session = null;
  await vault.drop();
  set("signin");
  if (t) await fetch(`${BASE}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${t}` } }).catch(() => {});
}
