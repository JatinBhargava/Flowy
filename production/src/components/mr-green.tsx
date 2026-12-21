import { ExternalLink, Sparkles, TriangleAlert } from "lucide-react";

import { Panel } from "@/components/dash/panel";
import { StockLink } from "@/components/mc";
import { price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/*
 * Mr. Green, the RSI 60 board's live helper (server: aitrader/rsi60_green.py, the board's "green"). The user's ask
 * (21 Dec 2026): take the top 5, fetch the latest about them, say in real time whether to hold or exit and what else
 * matters. Fixed rules on the board's own numbers plus the latest headlines; saved with the board every 5 minutes.
 * The call, the reasons and the notes come from the server in English.
 */

export type Verdict = "HOLD" | "TIGHTEN" | "EXIT" | "BOOKED" | "OUT";

export interface GreenNews {
  title: string;
  source: string;
  url: string;
  at: string | null;
  tone: "+" | "-" | "";
}

export interface GreenCard {
  sym: string;
  name: string;
  in_top: boolean;
  picked: string | null;
  verdict: Verdict;
  why: string;
  sl_now: number | null;
  notes: string[];
  market: number | null;
  since: string;
  entry: number;
  sl: number;
  target: number;
  risk_pct: number;
  hit: "sl" | "target" | null;
  hit_at: string | null;
  r_now: number;
  best_r: number;
  best_at: string | null;
  now: number;
  news: GreenNews[];
  red_flag: string | null;
  /** Claude's reading of the news (only with a key on the server); stale: the headlines or the call changed since */
  ai?: GreenAi;
}

export interface GreenAi {
  read: string;
  impact: "negative" | "positive" | "mixed" | "none";
  event_soon: boolean;
  risk: string;
  at: string | null;
  stale: boolean;
}

export interface Green {
  at?: string | null;
  cards?: GreenCard[];
  followed?: number;
  booked?: number;
  out?: number;
  open?: number;
  day_r?: number;
  summary?: string;
  error?: string;
  /** the news desk: on with a key; Claude's readings today and the day's cap */
  ai?: { on: boolean; calls?: number; max?: number; pending?: string[]; error?: string };
}

const IMPACT: Record<GreenAi["impact"], [string, string]> = {
  negative: ["Bad for holding", "bg-loss/10 text-loss"],
  positive: ["Supports it", "bg-gain/10 text-gain"],
  mixed: ["Mixed", "bg-mustard/15"],
  none: ["Nothing material", "bg-muted/60 text-muted-foreground"],
};

function AiRead({ a }: { a: GreenAi }) {
  const [label, cls] = IMPACT[a.impact];
  return (
    <div className={cn("space-y-1 rounded-lg p-2 leading-snug", a.impact === "none" ? "bg-muted/40" : cls.split(" ")[0])}>
      <p className="flex flex-wrap items-center gap-1.5">
        <Sparkles className="size-3.5" />
        <span className="font-semibold">{tt("Claude's read")}</span>
        <span className={cn("rounded-full px-1.5 text-[0.65rem] font-medium", cls)}>{tt(label)}</span>
        {a.event_soon && (
          <span className="rounded-full bg-mustard px-1.5 text-[0.65rem] font-medium text-[var(--on-mustard)]">
            {tt("Event soon")}
          </span>
        )}
        {a.at && <span className="text-[0.65rem] text-muted-foreground">{a.at}</span>}
      </p>
      <p>{a.read}</p>
      {a.risk && <p className="text-[0.7rem] text-loss">{tt("Risk: {0}", { 0: a.risk })}</p>}
      {a.stale && (
        <p className="text-[0.65rem] text-muted-foreground">
          {tt("The news or the call has changed since: a new read comes with the next update.")}
        </p>
      )}
    </div>
  );
}

const BADGE: Record<Verdict, [string, string]> = {
  EXIT: ["Exit", "bg-loss text-white"],
  TIGHTEN: ["Tighten SL", "bg-mustard text-[var(--on-mustard)]"],
  HOLD: ["Hold", "bg-gain text-white"],
  BOOKED: ["Booked", "bg-gain/20 text-gain"],
  OUT: ["Out", "bg-loss/15 text-loss"],
};

const rr = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}R`;

/** "2026-12-21T06:37:00+00:00" → "2h ago" (or "3d ago"). */
function ago(iso: string | null): string {
  if (!iso) return "";
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 60) return tt("{0}m ago", { 0: m });
  if (m < 48 * 60) return tt("{0}h ago", { 0: Math.round(m / 60) });
  return tt("{0}d ago", { 0: Math.round(m / 1440) });
}

function Card({ c }: { c: GreenCard }) {
  const [label, cls] = BADGE[c.verdict];
  const done = c.verdict === "BOOKED" || c.verdict === "OUT";
  return (
    <article
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-card p-3 text-xs",
        c.verdict === "EXIT" && "ring-2 ring-loss",
        c.verdict === "TIGHTEN" && "ring-1 ring-mustard",
        done && "opacity-80",
      )}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <StockLink sym={c.sym} />
          <span className="block truncate text-[0.65rem] text-muted-foreground">
            {c.name}
            {!c.in_top && !done && ` · ${tt("off the top 5, still followed")}`}
          </span>
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[0.7rem] font-semibold", cls)}>{tt(label)}</span>
      </header>

      <p className="leading-snug font-medium">{c.why}</p>

      <dl className="grid grid-cols-4 gap-1 tabular-nums">
        {(
          [
            ["Now", price(c.now), ""],
            ["Entry", price(c.entry), ""],
            ["SL", price(c.sl_now ?? c.sl), "text-loss"],
            ["Target", price(c.target), "text-gain"],
          ] as const
        ).map(([k, v, vc]) => (
          <div key={k}>
            <dt className="text-[0.6rem] text-muted-foreground uppercase">{tt(k)}</dt>
            <dd className={cn("whitespace-nowrap", vc)}>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[0.7rem] text-muted-foreground">
        {tt("In at {0}", { 0: c.since })} ·{" "}
        <span className={c.r_now >= 0 ? "text-gain" : "text-loss"}>{tt("{0} now", { 0: rr(c.r_now) })}</span>
        {c.sl_now != null && c.sl_now !== c.sl && ` · ${tt("SL was {0}", { 0: price(c.sl) })}`}
      </p>

      {c.red_flag && (
        <p className="flex gap-1.5 rounded-lg bg-loss/10 p-2 text-loss">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          <span>{tt("Check this news before holding: {0}", { 0: c.red_flag })}</span>
        </p>
      )}

      {c.ai && <AiRead a={c.ai} />}

      {c.notes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-[0.7rem] leading-snug text-muted-foreground">
          {c.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      {c.news.length > 0 && (
        <div className="space-y-1 border-t pt-2">
          <p className="eyebrow">{tt("Latest news")}</p>
          <ul className="space-y-1">
            {c.news.slice(0, 3).map((n) => (
              <li key={n.url} className="flex gap-1.5 leading-snug">
                <span
                  className={cn(
                    "mt-1 size-1.5 shrink-0 rounded-full",
                    n.tone === "+" ? "bg-gain" : n.tone === "-" ? "bg-loss" : "bg-muted-foreground/40",
                  )}
                />
                <a href={n.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                  {n.title}
                  <span className="text-[0.65rem] text-muted-foreground">
                    {" "}
                    · {n.source} · {ago(n.at)}
                    <ExternalLink className="ml-0.5 inline size-2.5" />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

export function MrGreen({ g, computed }: { g: Green | undefined; computed?: string }) {
  // a board saved by a server from before Mr. Green (it updates itself outside market hours): say so, don't hide him
  if (!g)
    return (
      <Panel dot="olive" eyebrow={tt("Mr. Green · live helper")} title={tt("Hold or exit: the top 5, followed live")}>
        <p className="text-sm text-muted-foreground">
          {tt(
            "Mr. Green starts with the server's next update: it updates itself outside market hours (after 15:35), so he is here from the next board after that and live from the next session's first picks.",
          )}
        </p>
      </Panel>
    );
  const cards = g.cards ?? [];
  const live = cards.filter((c) => c.verdict !== "BOOKED" && c.verdict !== "OUT");
  const done = cards.filter((c) => c.verdict === "BOOKED" || c.verdict === "OUT");
  return (
    <Panel
      dot="olive"
      eyebrow={tt("Mr. Green · live helper · checked {0}", { 0: g.at ?? computed ?? "—" })}
      title={tt("Hold or exit: the top 5, followed live")}
      aside={
        cards.length > 0 && g.day_r != null ? (
          <div className="text-right text-xs tabular-nums">
            <span className={cn("text-base font-semibold", g.day_r >= 0 ? "text-gain" : "text-loss")}>
              {rr(g.day_r)}
            </span>
            <span className="block text-muted-foreground">
              {tt("{0} open · {1} booked · {2} out", { 0: g.open ?? 0, 1: g.booked ?? 0, 2: g.out ?? 0 })}
            </span>
          </div>
        ) : undefined
      }
    >
      {g.error ? (
        <p className="text-xs text-loss">{tt("Mr. Green is unwell: {0}", { 0: g.error })}</p>
      ) : (
        <>
          {g.summary && (
            <p className="rounded-xl bg-gain/10 p-3 text-sm leading-snug">
              <span className="font-semibold text-gain">{tt("Mr. Green:")}</span> {g.summary}
            </p>
          )}
          {live.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {live.map((c) => (
                <Card key={c.sym} c={c} />
              ))}
            </div>
          )}
          {done.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-muted-foreground">
                {tt("Finished today ({0})", { 0: done.length })}
              </summary>
              <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {done.map((c) => (
                  <Card key={c.sym} c={c} />
                ))}
              </div>
            </details>
          )}
          <p className="text-[0.7rem] text-muted-foreground">
            {tt(
              "Mr. Green takes the board's top 5 (all four RSI above 60, the highest 5-minute RSI first) at the board's entry, and follows each until the SL, the target or 15:10, even after it drops off the top 5. His calls are fixed rules on the board's numbers: SL to the entry at +1R, to +1R at +1.5R, out when the setup breaks below the entry, square off at 15:10. News: Google News headlines naming the company from the last 2 days, marked red or green by keywords, not read. He updates with the board every 5 minutes. Watch only: rules, not a forecast, and this rule's history favours the SL.",
            )}
          </p>
          {g.ai?.on && (
            <p className="text-[0.7rem] text-muted-foreground">
              {tt(
                "Claude's read: Claude (Opus 5.5) reads each stock's latest news, with two web searches of its own, and says whether it matters today. Asked again only when a headline or the call changes; {0} of {1} reads used today. It never makes the hold or exit call.",
                { 0: g.ai.calls ?? 0, 1: g.ai.max ?? 0 },
              )}
            </p>
          )}
        </>
      )}
    </Panel>
  );
}
