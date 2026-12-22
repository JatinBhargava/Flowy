/*
 * The owner's Groww balance for sizing on the pages (order service /orders/funds; the same as the wallet chip). Null for
 * anyone else: the order service refuses them once and they aren't asked again.
 */
import { useEffect, useState } from "react";

import { CLOUD } from "@/lib/cloud";
import { ORDERS_AVAILABLE, walletFunds, type Funds } from "@/lib/orders";

const REFUSED = /owner|sign in|sign-in|Flowy's website|No order service/i;

/** The owner's Groww funds, every ``everyMs`` (null: not the owner, not on the website, or not read yet). */
export function useGrowwFunds(everyMs = 60_000): Funds | null {
  const [f, setF] = useState<Funds | null>(null);
  useEffect(() => {
    if (!CLOUD || !ORDERS_AVAILABLE) return;
    let alive = true;
    let t = 0;
    const load = () =>
      walletFunds()
        .then((x) => {
          if (!alive) return;
          if (!x.ok && REFUSED.test(x.error ?? "")) window.clearInterval(t);
          setF(x.ok ? x : null);
        })
        .catch((e: Error) => {
          if (alive && REFUSED.test(e.message)) window.clearInterval(t);
        });
    load();
    t = window.setInterval(load, everyMs);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [everyMs]);
  return f;
}

/** Shares for one of the record book's 5 slots (a fifth of the intraday balance) and for the whole balance, at
 *  ``entry``; with the ₹ each costs and the ₹ lost at ``sl``. No leverage assumed. */
export function sizeFor(f: Funds | null, entry: number, sl: number | undefined, slots = 5) {
  const bal = f?.mis_available ?? 0;
  if (!bal || entry <= 0) return null;
  const slot = Math.floor(bal / slots / entry);
  const max = Math.floor(bal / entry);
  return { bal, slot, max, cost: slot * entry, risk: sl != null && sl < entry ? slot * (entry - sl) : null };
}
