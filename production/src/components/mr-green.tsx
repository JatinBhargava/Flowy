import { Bell, BellRing, ChevronDown, ExternalLink, Sparkles, TriangleAlert, Wallet, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Dialog } from "radix-ui";
import { Fragment, type ReactNode, useEffect, useRef, useState } from "react";

import { StockLink } from "@/components/mc";
import { dataOf, usePoll } from "@/lib/api";
import { CLOUD } from "@/lib/cloud";
import { price } from "@/lib/format";
import { greenPositions, ORDERS_AVAILABLE, type GreenPosition, type GreenPositions } from "@/lib/orders";
import { CLOSED_KEY, greenClosed, ist, SHOW_EVENT } from "@/lib/green";
import type { Pulse } from "@/lib/scanner";
import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/*
 * Mr. Green, the RSI 60 board's live helper (server: aitrader/rsi60_green.py and rsi60_green_ai.py, the board's
 * "green"). The user (21 Dec 2026): not a big board, a short window in a corner that keeps updating; a click opens a
 * pane at the side with the details line by line, the important figures highlighted.
 *
 *   window   fixed bottom-right: his summary, a line that turns through the followed stocks every few seconds, how
 *            many need doing something; a ring flashes when a new board comes in. Can be folded to a pill.
 *   pane     slides in from the right (non-modal: the page stays usable; Esc or ✕ closes): each stock as a few lines
 *            that come in one after another; the call, R, SL and target, Claude's read and the risks in colour, the
 *            figures in the server's sentences in bold.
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

export interface GreenAi {
  read: string;
  impact: "negative" | "positive" | "mixed" | "none";
  event_soon: boolean;
  risk: string;
  at: string | null;
  stale: boolean;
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
  /** the pulse's time when his open trades are at its live prices (set on the page, not by the server) */
  live?: string;
  /** the news desk: on with a key; Claude's readings today and the day's cap */
  ai?: { on: boolean; calls?: number; max?: number; pending?: string[]; error?: string; usd?: number; model?: string };
}

const BADGE: Record<Verdict, [string, string]> = {
  EXIT: ["Exit", "bg-loss text-white"],
  TIGHTEN: ["Tighten SL", "bg-mustard text-[var(--on-mustard)]"],
  HOLD: ["Hold", "bg-gain text-white"],
  BOOKED: ["Booked", "bg-gain/20 text-gain"],
  OUT: ["Out", "bg-loss/15 text-loss"],
};

const IMPACT: Record<GreenAi["impact"], [string, string]> = {
  negative: ["Bad for holding", "bg-loss/15 text-loss"],
  positive: ["Supports it", "bg-gain/15 text-gain"],
  mixed: ["Mixed", "bg-mustard/25"],
  none: ["Nothing material", "bg-muted text-muted-foreground"],
};

const rr = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}R`;
const finished = (c: GreenCard) => c.verdict === "BOOKED" || c.verdict === "OUT";

/** "2026-12-21T06:37:00+00:00" → "2h ago". */
function ago(iso: string | null): string {
  if (!iso) return "";
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 60) return tt("{0}m ago", { 0: m });
  if (m < 48 * 60) return tt("{0}h ago", { 0: Math.round(m / 60) });
  return tt("{0}d ago", { 0: Math.round(m / 1440) });
}

// the figures in the server's sentences: R, %, prices, times. R and % take their sign's colour.
const FIGURE = /([+−-]?\d+(?:\.\d+)?R\b|[+−-]?\d+(?:\.\d+)?%|\b\d{2}:\d{2}\b|₹?\d{1,3}(?:,\d{2,3})*(?:\.\d+)?)/g;

/** Server text with its figures in bold (R and % in green or red by sign). */
function Lit({ text }: { text: string }) {
  const parts = text.split(FIGURE);
  return (
    <>
      {parts.map((p, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{p}</Fragment>;
        const signed = /[R%]$/.test(p);
        const tone = !signed ? "" : /^[−-]/.test(p) ? "text-loss" : /^\+/.test(p) ? "text-gain" : "";
        return (
          <b key={i} className={cn("font-semibold tabular-nums", tone)}>
            {p}
          </b>
        );
      })}
    </>
  );
}

function Badge({ v, className, label }: { v: Verdict; className?: string; label?: string }) {
  const [word, cls] = BADGE[v];
  return (
    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[0.7rem] font-semibold", cls, className)}>
      {label ?? tt(word)}
    </span>
  );
}

/** One line of the pane: it comes in after the one before it. */
function Line({ i, children, className }: { i: number; children: ReactNode; className?: string }) {
  const still = useReducedMotion();
  return (
    <motion.div
      initial={still ? false : { opacity: 0, x: 14 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: Math.min(i, 40) * 0.045, duration: 0.25, ease: [0.22, 0.61, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

/** How many lines StockLines draws for a card (so the next stock's lines come in after them). */
const lineCount = (c: GreenCard) =>
  4 + (c.ai ? 1 : 0) + (c.red_flag ? 1 : 0) + c.notes.length + Math.min(2, c.news.length);

/** A stock in the pane, as lines; ``start``: the index of its first line in the pane (the order they come in). */
function StockLines({ c, start }: { c: GreenCard; start: number }) {
  let i = start;
  const sl = c.sl_now ?? c.sl;
  const lines: ReactNode[] = [
    <Line key="h" i={i++} className="flex items-center gap-2">
      <StockLink sym={c.sym} />
      <Badge v={c.verdict} />
      <b className={cn("ml-auto tabular-nums", c.r_now >= 0 ? "text-gain" : "text-loss")}>{rr(c.r_now)}</b>
    </Line>,
    <Line key="n" i={i++} className="-mt-1 truncate text-[0.65rem] text-muted-foreground">
      {c.name} · {tt("in at {0}", { 0: c.since })}
      {!c.in_top && !finished(c) && ` · ${tt("off the top 10, still followed")}`}
    </Line>,
    <Line key="w" i={i++} className="font-medium">
      <Lit text={c.why} />
    </Line>,
    <Line key="l" i={i++} className="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
      <span>
        {tt("Now")} <b>{price(c.now)}</b>
      </span>
      <span>
        {tt("SL")} <b className="text-loss">{price(sl)}</b>
        {c.sl_now != null && c.sl_now !== c.sl && (
          <span className="text-muted-foreground"> ({tt("was {0}", { 0: price(c.sl) })})</span>
        )}
      </span>
      <span>
        {tt("Target")} <b className="text-gain">{price(c.target)}</b>
      </span>
    </Line>,
  ];
  if (c.ai) {
    const [label, cls] = IMPACT[c.ai.impact];
    lines.push(
      <Line key="ai" i={i++} className={cn("space-y-1 rounded-lg p-2", c.ai.impact === "none" ? "bg-muted/50" : cls.split(" ")[0])}>
        <p className="flex flex-wrap items-center gap-1.5">
          <Sparkles className="size-3.5" />
          <span className="font-semibold">{tt("Claude's read")}</span>
          <span className={cn("rounded-full px-1.5 text-[0.65rem] font-semibold", cls)}>{tt(label)}</span>
          {c.ai.event_soon && (
            <span className="rounded-full bg-mustard px-1.5 text-[0.65rem] font-semibold text-[var(--on-mustard)]">
              {tt("Event soon")}
            </span>
          )}
        </p>
        <p>
          <Lit text={c.ai.read} />
        </p>
        {c.ai.risk && <p className="font-medium text-loss">{tt("Risk: {0}", { 0: c.ai.risk })}</p>}
        {c.ai.stale && (
          <p className="text-[0.65rem] text-muted-foreground">
            {tt("The news or the call has changed since: a new read comes with the next update.")}
          </p>
        )}
      </Line>,
    );
  }
  if (c.red_flag) {
    lines.push(
      <Line key="f" i={i++} className="flex gap-1.5 font-medium text-loss">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
        <span>{tt("Check this news before holding: {0}", { 0: c.red_flag })}</span>
      </Line>,
    );
  }
  for (const n of c.notes) {
    lines.push(
      <Line key={`n-${n}`} i={i++} className="flex gap-1.5 text-muted-foreground">
        <span className="mt-[0.45rem] size-1 shrink-0 rounded-full bg-muted-foreground/50" />
        <span>
          <Lit text={n} />
        </span>
      </Line>,
    );
  }
  for (const n of c.news.slice(0, 2)) {
    lines.push(
      <Line key={`x-${n.url}`} i={i++} className="flex gap-1.5">
        <span
          className={cn(
            "mt-1.5 size-1.5 shrink-0 rounded-full",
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
      </Line>,
    );
  }
  return (
    <section
      className={cn(
        "space-y-1.5 border-l-2 py-1 pl-3",
        c.verdict === "EXIT" ? "border-loss" : c.verdict === "TIGHTEN" ? "border-mustard" : "border-gain/50",
      )}
    >
      {lines}
    </section>
  );
}

// ------------------------------------------------------------------ the owner's own Groww positions

const POS_MS = 30_000;
const REFUSED = /owner|sign in|sign-in|Flowy's website|No order service/i;
const inr = (v: number) => `${v >= 0 ? "+" : "−"}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;

/** The owner's open positions with Mr. Green's calls, every 30 s (the order service; null for anyone else, who is
 *  refused once and not asked again). ``alert``: the last position that turned to Exit or Tighten SL. */
function usePositions(): { pos: GreenPositions | null; alert: GreenPosition | null; clear: () => void } {
  const [pos, setPos] = useState<GreenPositions | null>(null);
  const [alert, setAlert] = useState<GreenPosition | null>(null);
  const seen = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!CLOUD || !ORDERS_AVAILABLE) return;
    let alive = true;
    let t = 0;
    const load = () =>
      greenPositions()
        .then((x) => {
          if (!alive) return;
          if (!x.ok && REFUSED.test(x.error ?? "")) {
            window.clearInterval(t);                                  // not the owner: stop asking
            return;
          }
          setPos(x);
          for (const p of x.positions ?? []) {
            const was = seen.current[p.sym];
            if ((p.verdict === "EXIT" || p.verdict === "TIGHTEN") && was !== p.verdict) {
              setAlert(p);
              if (typeof Notification !== "undefined" && Notification.permission === "granted")
                new Notification(`Mr. Green: ${p.sym} · ${p.verdict === "EXIT" ? "Exit" : "Tighten SL"}`, {
                  body: p.why,
                  tag: `green-${p.sym}`,
                });
            }
            seen.current[p.sym] = p.verdict;
          }
        })
        .catch((e: Error) => {
          if (alive && REFUSED.test(e.message)) window.clearInterval(t);
        });
    load();
    t = window.setInterval(load, POS_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  return { pos, alert, clear: () => setAlert(null) };
}

const PBADGE: Record<GreenPosition["verdict"], Verdict> = { EXIT: "EXIT", TIGHTEN: "TIGHTEN", HOLD: "HOLD" };

/** One of the owner's positions in the pane, as lines. */
function PositionLines({ p, start }: { p: GreenPosition; start: number }) {
  let i = start;
  const ai = p.green?.ai;
  return (
    <section
      className={cn(
        "space-y-1.5 rounded-lg border-l-4 bg-card py-2 pr-2 pl-3 shadow-sm",
        p.verdict === "EXIT" ? "border-loss" : p.verdict === "TIGHTEN" ? "border-mustard" : "border-gain",
      )}
    >
      <Line i={i++} className="flex items-center gap-2">
        <StockLink sym={p.sym} />
        <Badge v={PBADGE[p.verdict]} />
        <span className="ml-auto text-right tabular-nums">
          <b className={p.pnl >= 0 ? "text-gain" : "text-loss"}>{inr(p.pnl)}</b>
          <span className={cn("ml-1", p.pct >= 0 ? "text-gain" : "text-loss")}>
            ({p.pct >= 0 ? "+" : ""}
            {p.pct.toFixed(2)}%)
          </span>
        </span>
      </Line>
      <Line i={i++} className="-mt-1 text-[0.65rem] text-muted-foreground">
        {tt(p.side === "long" ? "Long" : "Short")} {Math.abs(p.qty)} · {p.product}
        {p.followed && ` · ${tt("Mr. Green follows it")}`}
      </Line>
      <Line i={i++} className="font-medium">
        <Lit text={p.why} />
      </Line>
      <Line i={i++} className="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
        <span>
          {tt("Avg")} <b>{price(p.avg)}</b>
        </span>
        <span>
          {tt("Now")} <b>{price(p.px)}</b>
        </span>
        {p.sl != null && (
          <span>
            {tt("SL")} <b className="text-loss">{price(p.sl)}</b>
          </span>
        )}
        {p.target != null && (
          <span>
            {tt("Target")} <b className="text-gain">{price(p.target)}</b>
          </span>
        )}
      </Line>
      {ai && (
        <Line i={i++} className="flex gap-1.5">
          <Sparkles className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <b>{tt("Claude's read")}:</b> <Lit text={ai.read} />
            {ai.risk && <span className="text-loss"> {tt("Risk: {0}", { 0: ai.risk })}</span>}
          </span>
        </Line>
      )}
      {p.notes.map((n, k) => (
        <Line key={n} i={start + 4 + (ai ? 1 : 0) + k} className="flex gap-1.5 text-muted-foreground">
          <span className="mt-[0.45rem] size-1 shrink-0 rounded-full bg-muted-foreground/50" />
          <span>
            <Lit text={n} />
          </span>
        </Line>
      ))}
    </section>
  );
}

/** Ask the browser to show Mr. Green's alerts (a position turning to Exit or Tighten SL) as notifications. */
function AlertsButton() {
  const can = typeof Notification !== "undefined";
  const [perm, setPerm] = useState(can ? Notification.permission : "denied");
  if (!can || perm === "denied") return null;
  return (
    <button
      type="button"
      onClick={() => void Notification.requestPermission().then(setPerm)}
      disabled={perm === "granted"}
      title={perm === "granted" ? tt("Notifications on for your positions") : tt("Notify me when a position needs action")}
      className={cn("rounded-md p-1 hover:bg-muted", perm === "granted" && "text-gain")}
    >
      {perm === "granted" ? <BellRing className="size-4" /> : <Bell className="size-4" />}
    </button>
  );
}

function Pane({
  g,
  computed,
  open,
  onOpenChange,
  pos,
}: {
  g?: Green;
  computed?: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  pos: GreenPositions | null;
}) {
  const mine = pos?.positions ?? [];
  const cards = g?.cards ?? [];
  const live = cards.filter((c) => !finished(c));
  const ended = cards.filter(finished);
  const [showEnded, setShowEnded] = useState(false);
  // where each stock's lines start in the pane (after the summary), so they come in one stock after another
  const starts = live.reduce<number[]>((a, _c, j) => [...a, j === 0 ? 2 : a[j - 1] + lineCount(live[j - 1])], []);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal={false}>
      <AnimatePresence>
        {open && (
          <Dialog.Portal forceMount>
            <Dialog.Content forceMount asChild onInteractOutside={(e) => e.preventDefault()}>
              <motion.aside
                initial={{ x: "100%" }}
                animate={{ x: 0 }}
                exit={{ x: "100%" }}
                transition={{ type: "spring", stiffness: 260, damping: 30 }}
                className="fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l bg-background shadow-2xl sm:w-[26rem]"
              >
                <header className="flex items-start gap-3 border-b p-4">
                  <span className="mt-1.5 size-2.5 shrink-0 animate-pulse rounded-full bg-gain" />
                  <div className="min-w-0 flex-1">
                    <Dialog.Title className="font-heading text-lg leading-tight font-semibold">
                      {tt("Mr. Green")}
                    </Dialog.Title>
                    <Dialog.Description className="text-xs text-muted-foreground">
                      {tt("Live helper · checked {0} · updates every 5 minutes", { 0: g?.at ?? computed ?? "—" })}
                    </Dialog.Description>
                  </div>
                  {cards.length > 0 && g?.day_r != null && (
                    <div className="text-right text-xs tabular-nums">
                      <b className={cn("text-base", g.day_r >= 0 ? "text-gain" : "text-loss")}>{rr(g.day_r)}</b>
                      <span className="block text-muted-foreground">
                        {tt("{0} open · {1} booked · {2} out", { 0: g.open ?? 0, 1: g.booked ?? 0, 2: g.out ?? 0 })}
                      </span>
                    </div>
                  )}
                  {pos && <AlertsButton />}
                  <Dialog.Close className="rounded-md p-1 hover:bg-muted" aria-label={tt("Close")}>
                    <X className="size-4" />
                  </Dialog.Close>
                </header>
                <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs leading-snug">
                  {pos && (
                    <div className="space-y-2.5">
                      <Line i={0} className="flex items-center gap-2">
                        <Wallet className="size-4" />
                        <b className="text-sm">{tt("Your Groww positions")}</b>
                        <span className="ml-auto text-muted-foreground">{pos.at}</span>
                      </Line>
                      {!pos.ok ? (
                        <Line i={1} className="text-loss">
                          {pos.error}
                        </Line>
                      ) : mine.length === 0 ? (
                        <Line i={1} className="text-muted-foreground">
                          {tt("No open positions. Realised today: {0}", { 0: inr(pos.realised ?? 0) })}
                        </Line>
                      ) : (
                        <>
                          <Line i={1} className="tabular-nums text-muted-foreground">
                            {tt("Open {0}: {1} · realised today {2}", {
                              0: mine.length,
                              1: inr(pos.pnl_open ?? 0),
                              2: inr(pos.realised ?? 0),
                            })}
                          </Line>
                          {mine.map((p, j) => (
                            <PositionLines key={p.sym} p={p} start={2 + j * 6} />
                          ))}
                        </>
                      )}
                      <p className="text-[0.65rem] text-muted-foreground">
                        {tt(
                          "Read only: Mr. Green checks your Groww positions every 30 s and never places, changes or cancels an order. SL: Mr. Green's if he follows the stock, else the 15-minute low (high for a short); rules, not a forecast.",
                        )}
                      </p>
                    </div>
                  )}
                  {g && <p className="eyebrow pt-1">{tt("Mr. Green's picks")}</p>}
                  {!g ? (
                    <Line i={0} className="text-muted-foreground">
                      {tt(
                        "Mr. Green starts with the server's next update: it updates itself outside market hours (after 15:35), so he is here from the next board after that and live from the next session's first picks.",
                      )}
                    </Line>
                  ) : g.error ? (
                    <Line i={0} className="text-loss">
                      {tt("Mr. Green is unwell: {0}", { 0: g.error })}
                    </Line>
                  ) : (
                    <>
                      {g.summary && (
                        <Line i={0} className="rounded-xl bg-gain/10 p-3 text-sm">
                          <Lit text={g.summary} />
                        </Line>
                      )}
                      {live.map((c, j) => (
                        <StockLines key={c.sym} c={c} start={starts[j]} />
                      ))}
                      {ended.length > 0 && (
                        <div className="space-y-3">
                          <button
                            type="button"
                            onClick={() => setShowEnded((v) => !v)}
                            className="flex items-center gap-1 text-muted-foreground hover:text-foreground"
                          >
                            <ChevronDown className={cn("size-3.5 transition-transform", showEnded && "rotate-180")} />
                            {tt("Finished today ({0})", { 0: ended.length })}
                          </button>
                          {showEnded && ended.map((c) => <StockLines key={c.sym} c={c} start={0} />)}
                        </div>
                      )}
                      <p className="border-t pt-3 text-[0.65rem] text-muted-foreground">
                        {tt(
                          "Mr. Green takes the board's 5-minute RSI > 55 version (monthly, weekly and daily RSI above 60, 5-minute above 55): the 10 that pass with the widest gap from the entry to the target, at that version's entry, and follows each until the SL, the target or 15:10, even after it drops off the top 10. His calls are fixed rules on the board's numbers: SL to the entry at +1R, to +1R at +1.5R, out when the setup breaks below the entry, square off at 15:10. News: Google News headlines naming the company from the last 2 days, marked red or green by keywords. He updates with the board every 5 minutes. Watch only: rules, not a forecast, and this rule's history favours the SL.",
                        )}
                        {g.ai?.on &&
                          ` ${tt(
                            "Claude's read: Claude (Haiku 5.5) reads each stock's latest news, with one web search of its own, and says whether it matters today. Asked again only when a headline or the call changes; {0} of {1} reads used today, costing {2} so far. It never makes the hold or exit call.",
                            { 0: g.ai.calls ?? 0, 1: g.ai.max ?? 0, 2: `$${(g.ai.usd ?? 0).toFixed(2)}` },
                          )}`}
                      </p>
                    </>
                  )}
                </div>
              </motion.aside>
            </Dialog.Content>
          </Dialog.Portal>
        )}
      </AnimatePresence>
    </Dialog.Root>
  );
}

/** The line the window turns through: one stock, its call, R, Claude's verdict and a warning sign. */
function Ticker({ c }: { c: GreenCard }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <b>{c.sym}</b>
      <Badge v={c.verdict} className="px-1.5 py-0 text-[0.6rem]" />
      <b className={cn("tabular-nums", c.r_now >= 0 ? "text-gain" : "text-loss")}>{rr(c.r_now)}</b>
      {c.ai && c.ai.impact !== "none" && (
        <span className={cn("truncate rounded-full px-1.5 text-[0.6rem] font-semibold", IMPACT[c.ai.impact][1])}>
          {tt(IMPACT[c.ai.impact][0])}
        </span>
      )}
      {(c.red_flag || c.ai?.event_soon) && <TriangleAlert className="size-3 shrink-0 text-loss" />}
    </span>
  );
}

/** Mr. Green in the corner: a short window that keeps updating; a click opens the pane. */
// ------------------------------------------------------------------ the window: closing it, market hours

function Count({ n, v }: { n: number; v: Verdict }) {
  if (!n) return null;
  return <Badge v={v} className="px-1.5 py-0 text-[0.65rem]" label={`${n} ${tt(BADGE[v][0])}`} />;
}

/** Mr. Green in the corner: a short window that keeps updating; a click opens the pane; ✕ closes it for the day. */
export function MrGreenDock({ g, computed }: { g: Green | undefined; computed?: string }) {
  const [open, setOpen] = useState(false);
  const { pos, alert, clear } = usePositions();
  const mine = pos?.positions ?? [];
  const urgent = mine[0];                                         // the server sorts Exit, Tighten, then Hold
  const [folded, setFolded] = useState(() => localStorage.getItem("rsi60:green-folded") === "1");
  const fold = (v: boolean) => {
    setFolded(v);
    localStorage.setItem("rsi60:green-folded", v ? "1" : "0");
  };
  const [closed, setClosed] = useState(greenClosed);
  const close = () => {
    localStorage.setItem(CLOSED_KEY, ist().day);
    setClosed(true);
  };
  useEffect(() => {
    const show = () => setClosed(false);
    window.addEventListener(SHOW_EVENT, show);
    return () => window.removeEventListener(SHOW_EVENT, show);
  }, []);
  // one of your positions turning to Exit or Tighten SL brings the window back, even when closed
  const [seenAlert, setSeenAlert] = useState<GreenPosition | null>(null);
  if (alert && alert !== seenAlert) {
    setSeenAlert(alert);
    if (closed) {
      localStorage.removeItem(CLOSED_KEY);
      setClosed(false);
    }
  }
  const mkt = ist();
  const live = (g?.cards ?? []).filter((c) => !finished(c));
  const n = (v: Verdict) => live.filter((c) => c.verdict === v).length;
  // "to act" only while the market is open: after 15:30 the day's exits are done
  const act = mkt.open ? n("EXIT") + n("TIGHTEN") + mine.filter((p) => p.verdict !== "HOLD").length : 0;
  // the line turns to the next stock every 4 s
  const [k, setK] = useState(0);
  useEffect(() => {
    if (live.length < 2) return;
    const t = setInterval(() => setK((v) => v + 1), 4000);
    return () => clearInterval(t);
  }, [live.length]);
  const stamp = g?.at ?? null;
  const cur = live.length ? live[k % live.length] : undefined;
  const openPane = () => {
    clear();
    setOpen(true);
  };

  return (
    <>
      <Pane g={g} computed={computed} open={open} onOpenChange={setOpen} pos={pos} />
      {!open && !closed && (
        <div className="fixed right-3 bottom-3 z-40 sm:right-5 sm:bottom-5">
          {folded ? (
            <div className="flex items-center rounded-full border bg-card shadow-lg">
              <button
                type="button"
                onClick={() => fold(false)}
                className="flex items-center gap-2 py-2 pr-2 pl-3 text-xs font-semibold"
              >
                <span className={cn("size-2 rounded-full", mkt.open ? "animate-pulse bg-gain" : "bg-muted-foreground")} />
                {tt("Mr. Green")}
                {act > 0 && <span className="rounded-full bg-loss px-1.5 text-[0.65rem] text-white">{act}</span>}
              </button>
              <button
                type="button"
                onClick={close}
                aria-label={tt("Close Mr. Green for today")}
                className="mr-1 rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ) : (
            <motion.div
              initial={{ y: 30, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              className="relative w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border bg-card text-xs shadow-xl"
            >
              {/* a new board: a green ring flashes and fades (keyed on the board's time, so it plays once each) */}
              {stamp && (
                <motion.span
                  key={stamp}
                  aria-hidden
                  initial={{ opacity: 1 }}
                  animate={{ opacity: 0 }}
                  transition={{ duration: 1.6, delay: 0.3 }}
                  className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-gain"
                />
              )}
              <header className="flex items-center gap-2 border-b py-2 pr-1.5 pl-3">
                <span className={cn("size-2 shrink-0 rounded-full", mkt.open ? "animate-pulse bg-gain" : "bg-muted-foreground")} />
                <b className="text-sm">{tt("Mr. Green")}</b>
                <span className="truncate text-muted-foreground">
                  {mkt.open ? (g?.live ?? g?.at ?? computed ?? "") : tt("market closed")}
                </span>
                {act > 0 && (
                  <span className="shrink-0 rounded-full bg-loss px-1.5 text-[0.65rem] font-semibold text-white">
                    {tt("{0} to act", { 0: act })}
                  </span>
                )}
                <span className="ml-auto flex shrink-0">
                  <button
                    type="button"
                    onClick={() => fold(true)}
                    aria-label={tt("Fold")}
                    title={tt("Fold")}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <ChevronDown className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={close}
                    aria-label={tt("Close Mr. Green for today")}
                    title={tt("Close Mr. Green for today")}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X className="size-4" />
                  </button>
                </span>
              </header>
              <button type="button" onClick={openPane} className="block w-full space-y-2 px-3 py-2.5 text-left">
                {alert && (
                  <span className="flex items-start gap-1.5 rounded-lg bg-loss/10 p-1.5 font-medium text-loss">
                    <BellRing className="mt-0.5 size-3.5 shrink-0" />
                    <span className="line-clamp-2">
                      {alert.sym}: {tt(alert.verdict === "EXIT" ? "Exit" : "Tighten SL")}. {alert.why}
                    </span>
                  </span>
                )}
                {urgent && (
                  <span className="flex items-center gap-1.5 rounded-lg bg-muted/60 px-2 py-1">
                    <Wallet className="size-3.5 shrink-0" />
                    <b>{urgent.sym}</b>
                    <Badge v={PBADGE[urgent.verdict]} className="px-1.5 py-0 text-[0.6rem]" />
                    <b className={cn("tabular-nums", urgent.pnl >= 0 ? "text-gain" : "text-loss")}>{inr(urgent.pnl)}</b>
                    {mine.length > 1 && (
                      <span className="ml-auto text-[0.65rem] text-muted-foreground">
                        {tt("+{0} more", { 0: mine.length - 1 })}
                      </span>
                    )}
                  </span>
                )}
                {g?.cards?.length ? (
                  <span className="flex flex-wrap items-center gap-1">
                    {mkt.open ? (
                      <>
                        <Count n={n("EXIT")} v="EXIT" />
                        <Count n={n("TIGHTEN")} v="TIGHTEN" />
                        <Count n={n("HOLD")} v="HOLD" />
                      </>
                    ) : (
                      <span className="text-muted-foreground">
                        {tt("{0} trades today", { 0: g.cards.length })}
                      </span>
                    )}
                    {g.day_r != null && (
                      <span className="ml-auto text-muted-foreground">
                        {tt("day")}{" "}
                        <b className={cn("tabular-nums", g.day_r >= 0 ? "text-gain" : "text-loss")}>{rr(g.day_r)}</b>
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="block leading-snug text-muted-foreground">
                    {g?.summary ?? tt("Starts with the server's next update.")}
                  </span>
                )}
                {cur && mkt.open && (
                  <span className="block h-5 overflow-hidden">
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.span
                        key={cur.sym}
                        className="block"
                        initial={{ y: 14, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        exit={{ y: -14, opacity: 0 }}
                        transition={{ duration: 0.25 }}
                      >
                        <Ticker c={cur} />
                      </motion.span>
                    </AnimatePresence>
                  </span>
                )}
                <span className="block text-[0.65rem] font-medium text-gain">{tt("Open the details →")}</span>
              </button>
            </motion.div>
          )}
        </div>
      )}
    </>
  );
}

/** Mr. Green on every page (user, 21 Dec 2026: "keep checking my positions … keep me update"): the saved RSI 60 board
 *  for his picks (every minute), the owner's positions from the order service (every 30 s). */
export function MrGreenEverywhere() {
  const r = usePoll<{ ok: boolean; computed?: string; session?: string; green?: Green }>("/api/rsi60/live", 60_000);
  const data = dataOf(r);
  // the last price every 20 s (the publisher's pulse, which carries the board's stocks): his open trades' Now and R
  const pulse = dataOf(usePoll<Pulse>("/api/orb/pulse", 20_000, false));
  const g = data?.ok ? withPulse(data.green, pulse, data.session) : undefined;
  return <MrGreenDock g={g} computed={data?.computed} />;
}

/** Mr. Green's open trades at the pulse's last price: Now, R now and the day's R; the call and its reasons stay the
 *  5-minute board's. ``live``: the pulse's time, shown in his window. */
function withPulse(g: Green | undefined, q: Pulse | undefined, day: string | undefined): Green | undefined {
  if (!g?.cards || !q || q.day !== day) return g;
  const cards = g.cards.map((c) => {
    const p = q.px[c.sym];
    if (!p || finished(c) || c.entry <= c.sl) return c;
    return { ...c, now: p[0], r_now: Math.round((100 * (p[0] - c.entry)) / (c.entry - c.sl)) / 100 };
  });
  const open = cards.filter((c) => !finished(c)).reduce((a, c) => a + c.r_now, 0);
  const day_r = Math.round(100 * (2 * (g.booked ?? 0) - (g.out ?? 0) + open)) / 100;
  return { ...g, cards, day_r, live: q.at };
}
