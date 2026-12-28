import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { useAuth } from "./auth";
import { account } from "./data";

/*
 * Each user's own RSI limits for the index signals (user, 23 Dec 2026), the same as on the website: kept with the account
 * (production/src/lib/index-levels.ts, Supabase Auth user_metadata "index_rsi") and on the phone, so the app opens with
 * them and a change made without internet is saved later. None of their own: the server's.
 */
export interface Levels { low: number; high: number; /** a signal also needs MACD 9/21/9 on its side (server: index_rsi.py agree()) */ macd?: boolean }
/** The server sends crosses up below 50 and down above 50 (aitrader/index_rsi.py MID); index-odds.json covers these. */
export const RANGE = { low: [10, 50], high: [50, 90] } as const;
export type LevelsState = "saved" | "saving" | "phone";
interface Local { mine: Levels | null; /** changed here, not yet in the account */ pending: boolean }

const NAME = "index_rsi";
const fit = (v: number, [a, b]: readonly [number, number]) => Math.min(b, Math.max(a, Math.round(v)));
function clean(v: unknown): Levels | null {
  const x = v as Partial<Levels> | null | undefined;
  if (typeof x?.low !== "number" || typeof x.high !== "number" || !Number.isFinite(x.low + x.high)) return null;
  return { low: fit(x.low, RANGE.low), high: fit(x.high, RANGE.high), ...(x.macd === true && { macd: true }) };
}
const NONE: Local = { mine: null, pending: false };

export function useLevels() {
  const { gate, email } = useAuth();
  const [mine, setMine] = useState<Levels | null>(null);
  const [state, setState] = useState<LevelsState>("phone");
  const now = useRef<Local>(NONE);
  const who = useRef<string | null>(null); // whose limits `now` holds: nothing crosses from one account to another
  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const keep = useCallback((v: Local) => {
    now.current = v;
    setMine(v.mine);
    void AsyncStorage.setItem(`index:levels:${who.current}`, JSON.stringify(v)).catch(() => {});
  }, []);

  const sync = useCallback(async () => {
    const me = who.current;
    if (!me || busy.current) return;
    busy.current = true;
    try {
      if (!now.current.pending) {
        const theirs = clean((await account())[NAME]);
        if (who.current === me && !now.current.pending) keep({ mine: theirs, pending: false }); // not over a change made meanwhile
      }
      while (who.current === me && now.current.pending) {
        setState("saving");
        const sent = now.current.mine;
        await account({ [NAME]: sent });
        if (who.current === me && now.current.mine === sent) keep({ mine: sent, pending: false });
      }
      setState("saved");
    } catch {
      setState("phone");
    } finally {
      busy.current = false;
    }
  }, [keep]);

  useEffect(() => {
    if (gate !== "ok" || !email) return;
    let gone = false;
    void AsyncStorage.getItem(`index:levels:${email}`).catch(() => null).then((v) => {
      if (gone) return;
      const got = v ? (JSON.parse(v) as Local) : NONE;
      who.current = email;
      now.current = { mine: clean(got.mine), pending: !!got.pending };
      setMine(now.current.mine);
      void sync();
    });
    const sub = AppState.addEventListener("change", (s) => s === "active" && void sync()); // changed on the website, or not yet saved
    return () => {
      gone = true;
      who.current = null;
      clearTimeout(timer.current);
      sub.remove();
    };
  }, [gate, email, sync]);

  /** null: back to the usual limits */
  const set = useCallback((v: Levels | null) => {
    keep({ mine: clean(v), pending: true });
    if (!who.current) return;
    setState("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void sync(), 700); // a few taps on + are one save
  }, [keep, sync]);

  return { mine, set, state };
}
