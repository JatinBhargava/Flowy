import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import { useAuth } from "./auth";
import { rest } from "./data";

/** "Watchlist": the stocks the user ticked, the same list as on the website (supabase/users.sql rsi60_bucket). */
export interface Item {
  sym: string;
  name: string | null;
  added_at: string;
  added_price: number | null;
  note: string | null;
}
interface Bucket {
  items: Item[];
  /** the last read or change did not reach the account */
  failed: boolean;
  has: (sym: string) => boolean;
  toggle: (sym: string, name: string | null, price: number | null) => void;
  refresh: () => Promise<void>;
  /** taken out since the app opened, the latest last: `undo` puts that one back as it was, with its first day and price */
  removed: Item[];
  undo: () => void;
  forget: () => void;
}
const Ctx = createContext<Bucket | null>(null);

export function BucketProvider({ children }: { children: ReactNode }) {
  const { gate } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setItems(await rest<Item[]>("rsi60_bucket?select=sym,name,added_at,added_price,note&order=added_at"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (gate === "ok") void Promise.resolve().then(refresh);
  }, [gate, refresh]);

  const has = (sym: string) => items.some((x) => x.sym === sym);
  const [removed, setRemoved] = useState<Item[]>([]);
  // one change after the other: an undo must not reach the account before the removal it undoes
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const save = (send: () => Promise<unknown>, putBack: () => void) => {
    line.current = line.current.then(send).then(
      () => setFailed(false),
      () => {
        putBack();
        setFailed(true);
      },
    );
  };
  const without = (sym: string) => (v: Item[]) => v.filter((x) => x.sym !== sym);
  const within = (item: Item) => (v: Item[]) => [...without(item.sym)(v), item].sort((a, b) => a.added_at.localeCompare(b.added_at));
  const add = (item: Item) => {
    setItems(within(item)); // shown at once, then saved
    setRemoved(without(item.sym));
    save(() => rest("rsi60_bucket?on_conflict=user_id,sym", { method: "POST", body: JSON.stringify(item), headers: { Prefer: "resolution=merge-duplicates,return=minimal" } }), () => setItems(without(item.sym)));
  };
  const toggle = (sym: string, name: string | null, price: number | null) => {
    const old = items.find((x) => x.sym === sym);
    if (!old) return add({ sym, name, added_at: new Date().toISOString(), added_price: price, note: null });
    setItems(without(sym));
    setRemoved((v) => [...without(sym)(v), old]);
    save(() => rest(`rsi60_bucket?sym=eq.${encodeURIComponent(sym)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } }), () => {
      setItems(within(old));
      setRemoved(without(sym));
    });
  };
  const undo = () => {
    const last = removed[removed.length - 1];
    if (last) add(last);
  };
  return <Ctx.Provider value={{ items, failed, has, toggle, refresh, removed, undo, forget: () => setRemoved([]) }}>{children}</Ctx.Provider>;
}
export const useBucket = () => useContext(Ctx)!;
