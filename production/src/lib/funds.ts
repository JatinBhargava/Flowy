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

/** Groww's intraday (MIS) leverage: margin 20 % (user, 22 Dec 2026: "I use 5x"); the droplet checks the exact
 *  margin with Groww's calculator before an order. */
export const LEVERAGE = 5;

/** Shares for one of the record book's 5 slots (a fifth of the 5× buying power, i.e. the balance) and for all of it
 *  (less 2 % for charges and a price tick), at ``entry``; with the ₹ of shares and the ₹ lost at ``sl``. */
export function sizeFor(f: Funds | null, entry: number, sl: number | undefined, slots = 5) {
  const bal = f?.mis_available ?? 0;
  if (!bal || entry <= 0) return null;
  const power = bal * LEVERAGE;
  const slot = Math.floor(power / slots / entry);
  const max = Math.floor((power * 0.98) / entry);
  return { bal, power, slot, max, cost: slot * entry, risk: sl != null && sl < entry ? slot * (entry - sl) : null };
}
