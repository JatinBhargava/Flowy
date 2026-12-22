/*
 * "My bucket" on the RSI 60 page (user, 23 Dec 2026: "a checkbox so when i select that it become a part of my bucket and
 * in future i will look to trade on these only"): the stocks the user ticked, with when and at what price, and a note.
 * Private to the user in Supabase (supabase/users.sql rsi60_bucket), so it is the same on every device; also kept in
 * this browser, so a tick shows at once and nothing is lost offline: changes wait in ``pending`` until they are saved.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { session } from "@/lib/auth";
import { PERSONAL, rest } from "@/lib/me";

export interface BucketItem {
  sym: string;
  name: string | null;
  added_at: string;
  added_price: number | null;
  note: string | null;
}
interface Local {
  items: BucketItem[];
  pending: Record<string, "put" | "del">;
}
/** "saved": in the account; "saving"; "browser": only in this browser for now (offline, or no table yet) */
export type BucketState = "saved" | "saving" | "browser";

const COLS = "sym,name,added_at,added_price,note";
const key = () => `rsi60:bucket:${session()?.email ?? "local"}`;

function read(): Local {
  try {
    const v = JSON.parse(localStorage.getItem(key()) ?? "") as Local;
    if (Array.isArray(v.items)) return { items: v.items, pending: v.pending ?? {} };
  } catch {
    /* nothing saved yet */
  }
  return { items: [], pending: {} };
}

/** What the account holds, with this browser's unsaved changes on top. */
export function merge(remote: BucketItem[], local: Local): BucketItem[] {
  const mine = local.items.filter((x) => local.pending[x.sym] === "put");
  return [...remote.filter((x) => !local.pending[x.sym]), ...mine].sort((a, b) => a.added_at.localeCompare(b.added_at));
}

export function useBucket() {
  const ref = useRef<Local>(null as unknown as Local);
  if (ref.current === null) ref.current = read();
  const [items, setItems] = useState(ref.current.items);
  const [state, setState] = useState<BucketState>(PERSONAL ? "saving" : "browser");
  const busy = useRef(false);

  const put = useCallback((next: Local) => {
    ref.current = next;
    localStorage.setItem(key(), JSON.stringify(next));
    setItems(next.items);
  }, []);

  const sync = useCallback(async () => {
    if (!PERSONAL || busy.current) return;
    busy.current = true;
    try {
      for (let left = Object.entries(ref.current.pending); left.length; left = Object.entries(ref.current.pending)) {
        setState("saving");
        const [sym, op] = left[0];
        const item = ref.current.items.find((x) => x.sym === sym);
        if (op === "put" && item)
          await rest("rsi60_bucket?on_conflict=user_id,sym", {
            method: "POST",
            body: JSON.stringify(item),
            headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
          });
        else
          await rest(`rsi60_bucket?sym=eq.${encodeURIComponent(sym)}`, {
            method: "DELETE",
            headers: { Prefer: "return=minimal" },
          });
        // changed again while it was being saved: stays pending and goes round once more
        const now = ref.current;
        if (now.pending[sym] === op && now.items.find((x) => x.sym === sym) === item) {
          const pending = { ...now.pending };
          delete pending[sym];
          put({ ...now, pending });
        }
      }
      const remote = await rest<BucketItem[]>(`rsi60_bucket?select=${COLS}`);
      put({ items: merge(remote, ref.current), pending: ref.current.pending });
      setState(Object.keys(ref.current.pending).length ? "saving" : "saved");
    } catch {
      setState("browser"); // offline, or the table isn't there yet: kept here, tried again on the next change or visit
    } finally {
      busy.current = false;
    }
    // a tick made while the account's list was being read
    if (Object.keys(ref.current.pending).length) window.setTimeout(() => void again.current(), 15_000);
  }, [put]);
  const again = useRef(sync);

  useEffect(() => {
    void sync();
    const back = () => void sync(); // another device may have changed it
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [sync]);

  const change = (sym: string, op: "put" | "del", next: BucketItem[]) => {
    put({ items: next, pending: { ...ref.current.pending, [sym]: op } });
    void sync();
  };
  const has = (sym: string) => items.some((x) => x.sym === sym);
  const toggle = (sym: string, name?: string | null, price?: number | null) => {
    const cur = ref.current.items;
    if (cur.some((x) => x.sym === sym)) change(sym, "del", cur.filter((x) => x.sym !== sym));
    else
      change(sym, "put", [
        ...cur,
        { sym, name: name?.slice(0, 120) ?? null, added_at: new Date().toISOString(), added_price: price ?? null, note: null },
      ]);
  };
  const setNote = (sym: string, note: string) => {
    const text = note.trim().slice(0, 200) || null;
    const cur = ref.current.items;
    if ((cur.find((x) => x.sym === sym)?.note ?? null) === text) return;
    change(sym, "put", cur.map((x) => (x.sym === sym ? { ...x, note: text } : x)));
  };
  return { items, has, toggle, setNote, state };
}
export type Bucket = ReturnType<typeof useBucket>;
