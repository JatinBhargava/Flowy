/*
 * The owner's real Groww orders (server: aitrader/live_orders.py). Local app only: these calls go to the server on this
 * computer, which refuses them from anywhere else; the website never makes them (CLOUD has no such route).
 */
import { fetchJson } from "@/lib/api";

export interface RealOrder {
  sym: string;
  side: "BUY" | "SELL";
  qty: number;
  product: "CNC" | "MIS";
  order_type: "MARKET" | "LIMIT";
  price: number | null;
  ltp: number;
  value: number;
}
export interface Settings {
  enabled: boolean;
  max_value: number;
  max_per_day: number;
}
export interface Preview {
  ok: boolean;
  error?: string;
  order?: RealOrder;
  code?: string;
  expires_in?: number;
  settings?: Settings;
}
export interface Placed {
  ok: boolean;
  error?: string;
  order?: RealOrder;
  ref?: string;
  groww?: Record<string, unknown>;
}
export interface Status {
  ok: boolean;
  error?: string;
  settings: Settings;
  placed_today: number;
  log: {
    at: string;
    kind: string;
    order?: RealOrder;
    ref?: string;
    groww?: Record<string, unknown>;
    error?: string;
  }[];
  groww_orders?: { order_list?: Record<string, unknown>[] } & Record<
    string,
    unknown
  >;
  groww_error?: string;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const orderStatus = () => fetchJson<Status>("/api/orders", {}, 30_000);
export const previewOrder = (o: Partial<RealOrder>) =>
  fetchJson<Preview>("/api/orders/preview", json(o), 30_000);
export const placeOrder = (code: string) =>
  fetchJson<Placed>("/api/orders/place", json({ code }), 45_000);
