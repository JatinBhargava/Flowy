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
/** flowy://auth in the installed app; exp://<this computer>:8081/--/auth in Expo Go (scripts/phone.mjs) */
export const REDIRECT = Linking.createURL("auth");
const KEY = "flowy.refresh";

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

const vault = Platform.OS === "web"
  ? { get: async () => null as string | null, put: async (_: string) => {}, drop: async () => {} } // the web build is only a preview
  : { get: () => SecureStore.getItemAsync(KEY), put: (v: string) => SecureStore.setItemAsync(KEY, v), drop: () => SecureStore.deleteItemAsync(KEY) };

class Refused extends Error {}

async function token(grant: "refresh_token" | "pkce", body: object): Promise<Session> {
  const r = await fetch(`${BASE}/auth/v1/token?grant_type=${grant}`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status >= 400 && r.status < 500 && r.status !== 429) throw new Refused(String(r.status));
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

/** Opens Google; true when signed in, false when the user closed it. */
export async function signIn(): Promise<boolean> {
  const verifier = Array.from(Crypto.getRandomBytes(48), (b) => b.toString(16).padStart(2, "0")).join("");
  const challenge = url64(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 }));
  const q = `provider=google&redirect_to=${encodeURIComponent(REDIRECT)}&code_challenge=${challenge}&code_challenge_method=s256`;
  const back = await WebBrowser.openAuthSessionAsync(`${BASE}/auth/v1/authorize?${q}`, REDIRECT);
  if (back.type !== "success") return false;
  const code = /[?&]code=([^&#]+)/.exec(back.url)?.[1];
  if (!code) throw new Error(decodeURIComponent(/error_description=([^&#]+)/.exec(back.url)?.[1] ?? "").replace(/\+/g, " ") || "No sign-in code came back");
  await token("pkce", { auth_code: decodeURIComponent(code), code_verifier: verifier });
  set("ok");
  return true;
}

export async function signOut() {
  const t = session?.access;
  session = null;
  await vault.drop();
  set("signin");
  if (t) await fetch(`${BASE}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${t}` } }).catch(() => {});
}
