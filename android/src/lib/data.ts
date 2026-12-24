import AsyncStorage from "@react-native-async-storage/async-storage";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { ANON, BASE, accessToken } from "./auth";
import { listenBoard } from "./live";
import { tableFor } from "./tables";

async function get(url: string, init: RequestInit = {}) {
  const t = (await accessToken()) ?? ANON;
  const stop = new AbortController();
  const id = setTimeout(() => stop.abort(), 30_000);
  try {
    return await fetch(url, { ...init, signal: stop.signal, headers: { apikey: ANON, Authorization: `Bearer ${t}`, ...(init.headers as Record<string, string>) } });
  } finally {
    clearTimeout(id);
  }
}

/** One saved answer of the server's (table "snapshots"), as the website reads it: production/src/lib/cloud.ts. */
/** A key's rows from its own table (lib/tables.ts); a row saved before the split, or a table not made yet: snapshots. */
async function rowsOf<R>(key: string, select: string): Promise<R[]> {
  const read = async (table: string) => {
    const r = await get(`${BASE}/rest/v1/${table}?select=${select}&key=eq.${encodeURIComponent(key)}`);
    if (r.status === 404 && table !== "snapshots") return [];
    if (!r.ok) throw new Error(`Data store: ${r.status}`);
    return (await r.json()) as R[];
  };
  const table = tableFor(key);
  const rows = await read(table);
  return rows.length || table === "snapshots" ? rows : read("snapshots");
}

export async function snapshot<T>(key: string): Promise<T> {
  const rows = await rowsOf<{ data: T & { $file?: string } }>(key, "data");
  if (!rows.length) throw new Error("Not saved yet");
  const file = rows[0].data?.$file;
  if (!file) return rows[0].data;
  const f = await get(`${BASE}/storage/v1/object/authenticated/flowy/${file}`);
  if (!f.ok) throw new Error(`Data store: ${f.status}`);
  return (await f.json()) as T;
}

/** When the server last saved `key`: a few bytes, asked before the board itself. */
async function builtAt(key: string): Promise<string> {
  return (await rowsOf<{ built_at: string }>(key, "built_at"))[0]?.built_at ?? "";
}

/** Big boards already read in this run, with when the server saved them: read again only when that changes. */
const held = new Map<string, { at: string; data: unknown }>();
async function bigSnapshot<T>(key: string): Promise<T> {
  const at = await builtAt(key);
  const old = held.get(key);
  if (old && at && old.at === at) return old.data as T;
  const data = await snapshot<T>(key);
  held.set(key, { at, data });
  return data;
}

/** The signed-in user's own rows (row level security keeps them private). */
export async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await get(`${BASE}/rest/v1/${path}`, { ...init, headers: { "Content-Type": "application/json", ...(init.headers as Record<string, string>) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`Data store: ${r.status}`);
  return (text ? JSON.parse(text) : null) as T;
}

/** What the account keeps about its user (Supabase Auth user_metadata); with `put`, after changing those parts (null: removed). */
export async function account(put?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const r = await get(`${BASE}/auth/v1/user`, put && { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data: put }) });
  if (!r.ok) throw new Error(`Account: ${r.status}`);
  return ((await r.json()) as { user_metadata?: Record<string, unknown> }).user_metadata ?? {};
}

export interface Polled<T> {
  data?: T;
  /** the last read failed; `data` is then the last good one */
  failed: boolean;
  refresh: () => Promise<void>;
}

/**
 * Reads `key` now and every `every` ms while the app is on screen. The last answer is kept, so the app opens with it.
 * `on` false: nothing is read yet.
 * "big": too large for the phone's small store (the ORB scan, 2 MB); kept in memory and downloaded only when it is new.
 */
export function usePoll<T>(key: string, every: number, keep: boolean | "big" = true, on = true): Polled<T> {
  const [data, setData] = useState<T | undefined>(() => held.get(key)?.data as T | undefined);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  const fresh = useRef(false);
  const seen = useRef(""); // when the server saved the answer last read

  const refresh = useCallback(async () => {
    try {
      // a board read every minute or less often but saved every 5 (RSI 60, Index, Claude's picks, News): only its time
      // is asked until it changes, not 100-200 KB to read, store and draw again each time (user, 24 Dec 2026: performance)
      const ask = keep !== "big" && every >= 60_000;
      const at = ask ? await builtAt(key) : "";
      if (ask && at && at === seen.current) {
        if (alive.current) setFailed(false);
        return;
      }
      const v = await (keep === "big" ? bigSnapshot<T>(key) : snapshot<T>(key));
      if (ask) seen.current = at;
      fresh.current = true;
      if (!alive.current) return;
      startTransition(() => {
        setData(v); // drawn when there is time: a tap goes first
        setFailed(false);
      });
      if (keep === true) void AsyncStorage.setItem(`poll:${key}`, JSON.stringify(v)).catch(() => {});
    } catch {
      if (alive.current) setFailed(true);
    }
  }, [key, keep, every]);

  useEffect(() => {
    alive.current = true;
    if (!on) return;
    if (keep === true)
      void AsyncStorage.getItem(`poll:${key}`)
        .then((v) => v && !fresh.current && alive.current && setData(JSON.parse(v) as T))
        .catch(() => {});
    let id: ReturnType<typeof setInterval> | undefined;
    const go = () => {
      clearInterval(id);
      void refresh();
      id = setInterval(refresh, every);
    };
    // the server says this board was just saved (events.py board.updated): read it now; only while on screen
    let off: (() => void) | undefined;
    const hear = () => {
      off?.();
      off = BASE && ANON ? listenBoard(BASE, ANON, (m) => void (m.key === key && refresh())) : undefined;
    };
    go();
    hear();
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") {
        go();
        hear();
      } else {
        clearInterval(id);
        off?.();
        off = undefined;
      }
    });
    return () => {
      alive.current = false;
      clearInterval(id);
      off?.();
      sub.remove();
    };
  }, [key, every, keep, on, refresh]);
  return useMemo(() => ({ data, failed, refresh }), [data, failed, refresh]);
}
