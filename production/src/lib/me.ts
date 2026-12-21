/*
 * The signed-in user's own data on the website (supabase/users.sql): a paper account (an order ledger: ₹2,00,000 to
 * start, buys and sells at the last price Flowy saw) and the holdings they type in. Row level security in the database
 * makes these private to the user; the database also refuses overspending and selling what isn't held.
 */
import { accessToken } from "@/lib/auth";
import { ANON, BASE, CLOUD } from "@/lib/cloud";

export const START_CASH = 200_000;

export interface PaperOrder {
  id: number;
  sym: string;
  side: "BUY" | "SELL";
  qty: number;
  price: number;
  placed_at: string;
}
export interface Holding {
  id: number;
  sym: string;
  qty: number;
  avg: number;
  buy_date: string | null;
}
export interface Position {
  sym: string;
  qty: number;
  avg: number;
  cost: number;
  realised: number;
}

/** True when this browser can keep a personal account: the website, signed in. */
export const PERSONAL = CLOUD;

export async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken();
  if (!token) throw new Error("Sign in to keep your own portfolio");
  const r = await fetch(`${BASE}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: ANON!,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init.headers ?? {}),
    },
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text;
    try {
      msg = JSON.parse(text).message ?? text;
    } catch {
      /* keep the text */
    }
    throw new Error(msg);
  }
  return (text ? JSON.parse(text) : null) as T;
}

export const listOrders = () =>
  rest<PaperOrder[]>("paper_orders?select=*&order=placed_at.asc,id.asc");
export const placeOrder = (o: {
  sym: string;
  side: "BUY" | "SELL";
  qty: number;
  price: number;
}) =>
  rest<PaperOrder[]>("paper_orders", {
    method: "POST",
    body: JSON.stringify(o),
  });
export const resetAccount = () =>
  rest<null>("paper_orders?id=gt.0", {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });

export const listHoldings = () =>
  rest<Holding[]>("holdings?select=*&order=sym.asc");
export const saveHolding = (h: {
  sym: string;
  qty: number;
  avg: number;
  buy_date: string | null;
}) =>
  rest<Holding[]>("holdings?on_conflict=user_id,sym", {
    method: "POST",
    body: JSON.stringify(h),
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
  });
export const deleteHolding = (id: number) =>
  rest<null>(`holdings?id=eq.${id}`, {
    method: "DELETE",
    headers: { Prefer: "return=minimal" },
  });

/** Cash and open positions from the ledger (average cost: a sell keeps the average and books the difference). */
export function account(orders: PaperOrder[]) {
  const pos = new Map<string, Position>();
  let cash = START_CASH,
    realised = 0;
  for (const o of orders) {
    const p = pos.get(o.sym) ?? {
      sym: o.sym,
      qty: 0,
      avg: 0,
      cost: 0,
      realised: 0,
    };
    if (o.side === "BUY") {
      cash -= o.qty * o.price;
      p.cost += o.qty * o.price;
      p.qty += o.qty;
      p.avg = p.cost / p.qty;
    } else {
      cash += o.qty * o.price;
      const gain = (o.price - p.avg) * o.qty;
      p.realised += gain;
      realised += gain;
      p.qty -= o.qty;
      p.cost = p.avg * p.qty;
      if (p.qty === 0) p.avg = 0;
    }
    pos.set(o.sym, p);
  }
  return {
    cash,
    realised,
    positions: [...pos.values()].filter((p) => p.qty > 0),
  };
}
