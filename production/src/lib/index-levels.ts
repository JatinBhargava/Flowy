/*
 * Each user's own RSI limits on the Index tab (user, 23 Dec 2026: "add customized upper limit and lower limit per user").
 * Kept with the signed-in account (Supabase Auth user_metadata, "index_rsi"), so they are the same on every device, and
 * in this browser, so the page opens with them and a change made offline is saved later. None of their own: the server's.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { accessToken, session } from "@/lib/auth";
import { ANON, BASE, CLOUD } from "@/lib/cloud";

export interface Levels {
  low: number;
  high: number;
  /** a signal also needs MACD 9/21/9 on its side (server: index_rsi.py agree()) */
  macd?: boolean;
}
/** The server sends crosses up below 50 and down above 50 (aitrader/index_rsi.py MID); index-odds.json covers these. */
export const RANGE = { low: [10, 50], high: [50, 90] } as const;
export type LevelsState = "saved" | "saving" | "browser";

const NAME = "index_rsi";
const key = () => `rsi60:index-levels:${session()?.email ?? "local"}`;
const fit = (v: number, [a, b]: readonly [number, number]) => Math.min(b, Math.max(a, Math.round(v)));

function clean(v: unknown): Levels | null {
  const x = v as Partial<Levels> | null | undefined;
  if (typeof x?.low !== "number" || typeof x.high !== "number" || !Number.isFinite(x.low + x.high)) return null;
  return { low: fit(x.low, RANGE.low), high: fit(x.high, RANGE.high), ...(x.macd === true && { macd: true }) };
}

interface Local {
  mine: Levels | null;
  /** changed here, not yet in the account */
  pending: boolean;
}
function read(): Local {
  try {
    const v = JSON.parse(localStorage.getItem(key()) ?? "") as Local;
    return { mine: clean(v.mine), pending: !!v.pending };
  } catch {
    return { mine: null, pending: false };
  }
}

async function account(put?: { mine: Levels | null }): Promise<Levels | null> {
  const token = await accessToken();
  if (!token) throw new Error("signed out");
  const r = await fetch(`${BASE}/auth/v1/user`, {
    method: put ? "PUT" : "GET",
    headers: { apikey: ANON!, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: put && JSON.stringify({ data: { [NAME]: put.mine } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(String(r.status));
  return clean((await r.json())?.user_metadata?.[NAME]);
}

export function useLevels() {
  const ref = useRef<Local>(null as unknown as Local);
  if (ref.current === null) ref.current = read();
  const [mine, setMine] = useState(ref.current.mine);
  const [state, setState] = useState<LevelsState>(CLOUD && session() ? "saving" : "browser");
  const timer = useRef(0);
  const busy = useRef(false);

  const keep = useCallback((v: Local) => {
    ref.current = v;
    try {
      localStorage.setItem(key(), JSON.stringify(v));
    } catch {
      /* private mode: this visit only */
    }
    setMine(v.mine);
  }, []);

  const sync = useCallback(async () => {
    if (!CLOUD || !session() || busy.current) return;
    busy.current = true;
    try {
      if (!ref.current.pending) {
        const theirs = await account();
        if (!ref.current.pending) keep({ mine: theirs, pending: false }); // not over a change made meanwhile
      }
      while (ref.current.pending) {
        setState("saving");
        const sent = ref.current.mine;
        await account({ mine: sent });
        if (ref.current.mine === sent) keep({ mine: sent, pending: false });
      }
      setState("saved");
    } catch {
      setState("browser");
    } finally {
      busy.current = false;
    }
  }, [keep]);

  useEffect(() => {
    void sync();
    const again = () => void sync();
    window.addEventListener("online", again);
    window.addEventListener("focus", again); // changed on another device
    return () => {
      window.removeEventListener("online", again);
      window.removeEventListener("focus", again);
      window.clearTimeout(timer.current);
    };
  }, [sync]);

  /** null: back to the usual limits */
  const set = useCallback((v: Levels | null) => {
    keep({ mine: clean(v), pending: true });
    if (!CLOUD || !session()) return;
    setState("saving");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void sync(), 700); // a few taps on + are one save
  }, [keep, sync]);

  return { mine, set, state };
}
