/*
 * Google sign-in for the website (cloud mode), through Supabase Auth. Paper research only.
 *
 * The data is locked in the database, not here: once supabase/auth.sql is applied, the snapshots table and the "flowy"
 * bucket are readable only by signed-in accounts on public.allowed_users. This file only signs in, keeps the session
 * (renewed before it expires), and asks the database two things: is sign-in required yet (auth_required), and is this
 * account allowed (is_allowed). Before the lock is applied, auth_required does not exist and the site works as before.
 */
import { ANON, BASE, CLOUD } from "@/lib/cloud";

const KEY = "flowy:session";

export interface Session {
  access_token: string;
  refresh_token: string;
  expires_at: number; // seconds since 1970
  email: string | null;
}

function emailOf(jwt: string): string | null {
  try {
    const p = JSON.parse(
      atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
    );
    return typeof p.email === "string" ? p.email : null;
  } catch {
    return null;
  }
}

function store(s: Session | null) {
  if (s) localStorage.setItem(KEY, JSON.stringify(s));
  else localStorage.removeItem(KEY);
}

/** After Google sends the user back: the tokens arrive in the URL fragment. Saved, then removed from the address bar. */
export function takeRedirect(): void {
  if (!CLOUD || !location.hash.includes("access_token=")) return;
  const h = new URLSearchParams(location.hash.slice(1));
  const at = h.get("access_token"),
    rt = h.get("refresh_token");
  if (at && rt) {
    store({
      access_token: at,
      refresh_token: rt,
      expires_at:
        Math.floor(Date.now() / 1000) + Number(h.get("expires_in") || 3600),
      email: emailOf(at),
    });
  }
  history.replaceState(null, "", location.pathname + location.search);
}

export function session(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null") as Session | null;
    return s && s.access_token ? s : null;
  } catch {
    return null;
  }
}

let refreshing: Promise<Session | null> | null = null;

/** A valid access token, renewed when it has under a minute left; null when signed out (or the renewal failed). */
export async function accessToken(): Promise<string | null> {
  const s = session();
  if (!s) return null;
  if (s.expires_at - Date.now() / 1000 > 60) return s.access_token;
  refreshing ??= fetch(`${BASE}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { apikey: ANON!, "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: s.refresh_token }),
  })
    .then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      const n: Session = {
        access_token: j.access_token,
        refresh_token: j.refresh_token,
        expires_at:
          Math.floor(Date.now() / 1000) + Number(j.expires_in || 3600),
        email: emailOf(j.access_token),
      };
      store(n);
      return n;
    })
    .catch(() => {
      store(null);
      return null;
    })
    .finally(() => {
      refreshing = null;
    });
  return (await refreshing)?.access_token ?? null;
}

/** ``pick``: Google asks which account, instead of taking the last one. */
export function signIn(pick = false): void {
  const back = location.origin + location.pathname;
  location.href = `${BASE}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(back)}${pick ? "&prompt=select_account" : ""}`;
}

export async function signOut(): Promise<void> {
  const t = session()?.access_token;
  store(null);
  if (t)
    await fetch(`${BASE}/auth/v1/logout`, {
      method: "POST",
      headers: { apikey: ANON!, Authorization: `Bearer ${t}` },
    }).catch(() => {});
  location.reload();
}

async function rpc(
  name: string,
  token: string | null,
): Promise<boolean | null> {
  try {
    const r = await fetch(`${BASE}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: {
        apikey: ANON!,
        Authorization: `Bearer ${token ?? ANON}`,
        "Content-Type": "application/json",
      },
      body: "{}",
      signal: AbortSignal.timeout(15_000),
    });
    if (r.status === 404) return null; // the lock is not applied yet
    if (!r.ok) return null; // no answer, not a no
    return (await r.json()) === true;
  } catch {
    return null; // offline: don't lock the user out of a cached page
  }
}

/** "open": no sign-in needed (not cloud, or the lock not applied) · "signin": signed out · "denied": signed in with an account
 *  not on the invite list (user, 2 Jan 2027: "only allowed people to login") · "ok": signed in and invited. */
export async function access(): Promise<"open" | "signin" | "denied" | "ok"> {
  if (!CLOUD) return "open";
  const required = await rpc("auth_required", null);
  if (!required) return "open";
  const t = await accessToken();
  if (!t) return "signin";
  return (await rpc("is_allowed", t)) === false ? "denied" : "ok"; // the database refuses the data itself (supabase/auth.sql)
}
