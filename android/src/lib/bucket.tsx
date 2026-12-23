import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";

import { useAuth } from "./auth";
import { rest } from "./data";

/** "My bucket": the stocks the user ticked, the same list as on the website (supabase/users.sql rsi60_bucket). */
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
  const toggle = (sym: string, name: string | null, price: number | null) => {
    const old = items.find((x) => x.sym === sym);
    const item: Item = { sym, name, added_at: new Date().toISOString(), added_price: price, note: null };
    setItems(old ? items.filter((x) => x.sym !== sym) : [...items, item]); // shown at once, then saved
    const saved = old
      ? rest(`rsi60_bucket?sym=eq.${encodeURIComponent(sym)}`, { method: "DELETE", headers: { Prefer: "return=minimal" } })
      : rest("rsi60_bucket?on_conflict=user_id,sym", { method: "POST", body: JSON.stringify(item), headers: { Prefer: "resolution=merge-duplicates,return=minimal" } });
    saved.then(
      () => setFailed(false),
      () => {
        setItems((v) => (old ? [...v.filter((x) => x.sym !== sym), old] : v.filter((x) => x.sym !== sym))); // not saved: put back
        setFailed(true);
      },
    );
  };
  return <Ctx.Provider value={{ items, failed, has, toggle, refresh }}>{children}</Ctx.Provider>;
}
export const useBucket = () => useContext(Ctx)!;
