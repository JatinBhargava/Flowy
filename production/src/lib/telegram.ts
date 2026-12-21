/*
 * Mr. Green's Telegram alerts for the signed-in user (supabase/telegram.sql, server/aitrader/telegram_bot.py): make a
 * one-time code (their own row), open the bot with it; the bot links the chat. Row level security keeps each user to
 * their own code and link.
 */
import { CLOUD, cloudFetch } from "@/lib/cloud";
import { rest } from "@/lib/me";

export interface TelegramLink {
  name: string | null;
  linked_at: string;
}

/** The bot's @username, saved by the droplet when its listener starts (null: no bot set up yet). */
export async function botName(): Promise<string | null> {
  if (!CLOUD) return null;
  try {
    return (await cloudFetch<{ username?: string }>("/api/telegram/bot", {}, 15_000))?.username ?? null;
  } catch {
    return null;
  }
}

/** This user's linked chat, or null. */
export async function myLink(): Promise<TelegramLink | null> {
  const rows = await rest<TelegramLink[]>("telegram_links?select=name,linked_at");
  return rows?.[0] ?? null;
}

/** A new one-time code for this user (letters and digits; the bot accepts it for 15 minutes). */
export async function newCode(): Promise<string> {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const code = Array.from(bytes, (b) => abc[b % abc.length]).join("");
  await rest("telegram_codes", { method: "POST", body: JSON.stringify({ code }), headers: { Prefer: "return=minimal" } });
  return code;
}

/** Stop the alerts: remove this user's link. */
export const unlink = () =>
  rest("telegram_links?user_id=not.is.null", { method: "DELETE", headers: { Prefer: "return=minimal" } });
