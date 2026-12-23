import { usePoll } from "./data";
import { tt } from "./i18n";

/*
 * The News page's saved answer (server: aitrader/news.py, "/api/news"; the website's production/src/pages/news.tsx).
 * Headlines from about a dozen finance sites every 10 minutes, and Claude's briefs at 08:40 and 16:05 on weekdays.
 */

export type Topic = "markets" | "economy" | "world" | "companies" | "ipo" | "commodities" | "rules";
export type Impact = "positive" | "negative" | "mixed" | "none";

export interface NewsItem {
  id: string;
  title: string;
  url: string;
  sources: string[];
  /** IST, "2026-12-23T19:00:46+05:30" */
  at: string;
  topics: Topic[];
  syms: string[];
  tone: "+" | "-" | "";
  score: number;
  major: boolean;
}

export interface Brief {
  day: string;
  kind: "morning" | "evening";
  at: string;
  usd: number;
  headlines: number;
  mood: string;
  points: { text: string; topic: Topic; impact: Impact; refs: string[] }[];
  watch: { name: string; why: string }[];
  events: string[];
}

export interface News {
  ok: boolean;
  at: string;
  day: string;
  items: NewsItem[];
  top: string[];
  briefs: Brief[];
  ai: boolean;
  every_min: number;
  times: { morning: string; evening: string };
}

export const useNews = (on = true) => usePoll<News>("/api/news", 5 * 60_000, true, on);

export const TOPIC: Record<Topic | "other", string> = {
  markets: tt("Markets"),
  economy: tt("Economy"),
  world: tt("World"),
  companies: tt("Companies"),
  ipo: tt("IPOs"),
  commodities: tt("Commodities"),
  rules: tt("SEBI & rules"),
  other: tt("Other"),
};

export const briefName = (b: Brief) => (b.kind === "morning" ? tt("Morning brief") : tt("Evening wrap"));

/** "16:05", or "22 Dec 15:50" when not today. The time is IST already. */
export function when(at: string, today: string): string {
  const hm = at.slice(11, 16);
  if (at.slice(0, 10) === today) return hm;
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(at.slice(8, 10))} ${MON[Number(at.slice(5, 7)) - 1]} ${hm}`;
}
