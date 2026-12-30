import { Check, Minus, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useRef, useState } from "react";

import { useWide } from "@/components/board";
import { tt } from "@/lib/i18n";
import { type ClaudeRead, dm } from "@/lib/index-signal";
import { cn } from "@/lib/utils";

/*
 * Claude's reading of an index signal, as a symbol beside it (user, 30 Dec 2026: "add it's point there as symbol when hover then
 * show whole analysis"; server: aitrader/index_claude.py). A mouse opens it by pointing, a finger or the keyboard by pressing.
 */
const WORD = { agrees: tt("Agrees"), mixed: tt("Mixed"), against: tt("Against") };
const TONE = { agrees: "text-gain", mixed: "text-muted-foreground", against: "text-loss" };
const SIGN = { agrees: Check, mixed: Minus, against: X };
const SURE = { low: tt("low confidence"), medium: tt("medium confidence"), high: tt("high confidence") };
const AREA = { chart: tt("Chart"), market: tt("Market"), shares: tt("Big shares"), options: tt("Options"), news: tt("News"), levels: tt("Levels"), past: tt("Past signals") };

function Burst() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className="size-3.5 shrink-0" fill="none" stroke="#c15f3c" strokeWidth="1.7" strokeLinecap="round">
      <path d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" />
    </svg>
  );
}

const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toFixed(2)}%`;
const num = (x: number) => x.toLocaleString("en-IN");
const tone = (x: number) => (x > 0 ? "text-gain" : x < 0 ? "text-loss" : "");

/** The numbers Claude was given: the biggest shares, the option's Greeks, open interest, who holds the futures. */
function Depth({ v }: { v: ClaudeRead }) {
  const o = v.options, m = o?.mine, h = v.held;
  const facts: [string, string][] = [];
  if (m) facts.push([`${num(m.strike)} ${m.kind}`, tt("₹{0} · delta {1} · loses ₹{2} a day to time · volatility {3}%", { 0: num(m.px), 1: m.delta.toFixed(2), 2: Math.abs(m.theta).toFixed(1), 3: m.iv })]);
  if (o?.pcr != null) facts.push([tt("Open interest"), tt("puts to calls {0} · most calls at {1} · most puts at {2}", { 0: o.pcr, 1: o.calls[0] ? num(o.calls[0]) : "—", 2: o.puts[0] ? num(o.puts[0]) : "—" })]);
  if (h?.fii != null) facts.push([tt("FII index futures"), tt("{0}% long, {1}% short at the close of {2}", { 0: h.fii, 1: 100 - h.fii, 2: dm(h.day) })]);
  return (
    <>
      {v.shares && (
        <table className="mt-3 w-full tabular-nums">
          <caption className="pb-1 text-left text-xs font-semibold">{tt("Biggest shares at the signal")}</caption>
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="text-left font-normal">{tt("Share (weight)")}</th>
              <th scope="col" className="text-right font-normal">{tt("Since open")}</th>
              <th scope="col" className="text-right font-normal">{tt("15 min")}</th>
              <th scope="col" className="text-right font-normal">EMA 21</th>
            </tr>
          </thead>
          <tbody>
            {v.shares.rows.map((r) => (
              <tr key={r.sym} className="border-t">
                <th scope="row" className="py-0.5 text-left font-medium">{r.sym} <span className="text-xs font-normal text-muted-foreground">{r.w.toFixed(1)}%</span></th>
                <td className={cn("text-right", tone(r.day))}>{signed(r.day)}</td>
                <td className={cn("text-right", tone(r.m15))}>{signed(r.m15)}</td>
                <td className="text-right">{r.above ? tt("above") : tt("below")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {v.shares && <p className="mt-1 text-xs text-muted-foreground">{tt("Together they moved the index about {0} since the open.", { 0: signed(v.shares.pull) })}</p>}
      {facts.length > 0 && (
        <dl className="mt-3 space-y-1">
          {facts.map(([k, x]) => <div key={k}><dt className="inline font-medium">{k}:</dt> <dd className="inline">{x}</dd></div>)}
        </dl>
      )}
    </>
  );
}

export function ClaudeMark({ v, className }: { v: ClaudeRead; className?: string }) {
  const wide = useWide();
  const Sign = SIGN[v.verdict];
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const timer = useRef(0);
  const enter = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), 80);
  };
  const leave = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || pinned.current) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), 160); // time to move onto the card
  };
  const set = (on: boolean) => {
    window.clearTimeout(timer.current);
    pinned.current = on;
    setOpen(on);
  };
  return (
    <Popover.Root open={open} onOpenChange={(on) => !on && set(false)}>
      <Popover.Trigger
        aria-label={tt("Claude's analysis: {0}", { 0: WORD[v.verdict] })}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onClick={(e) => {
          e.preventDefault(); // the first click on a card opened by pointing keeps it open
          set(!pinned.current);
        }}
        className={cn("inline-flex min-h-6 items-center gap-1 rounded-full border bg-card px-1.5 align-middle text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-9 pointer-coarse:px-2.5", className)}
      >
        <Burst />
        <Sign aria-hidden strokeWidth={2.5} className={cn("size-3.5", TONE[v.verdict])} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={tt("Claude's analysis: {0}", { 0: WORD[v.verdict] })}
          side={wide ? "right" : "bottom"} // beside the symbol it has the whole height of the window
          collisionPadding={12}
          sideOffset={6}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onPointerEnter={enter}
          onPointerLeave={leave}
          className="z-50 max-h-(--radix-popover-content-available-height) w-[min(31rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain rounded-xl border bg-popover p-4 text-left text-[0.8125rem] leading-normal font-normal text-popover-foreground shadow-lg outline-none data-open:animate-in data-open:fade-in-0 motion-reduce:animate-none"
        >
          <p className="flex flex-wrap items-center gap-x-2">
            <Burst />
            <span className={cn("font-semibold", TONE[v.verdict])}>{WORD[v.verdict]}</span>
            <span className="text-xs text-muted-foreground">{SURE[v.confidence]} · {tt("read at {0}", { 0: v.at })}</span>
          </p>
          <p className="mt-1.5 font-medium">{v.summary}</p>
          <h4 className="mt-3 text-xs font-semibold">{tt("Why it came now")}</h4>
          <p>{v.why}</p>
          <ul className="mt-3 space-y-2">
            {v.points.map((p) => (
              <li key={p.text} className="flex gap-2">
                <span role="img" aria-label={p.side === "for" ? tt("for the signal") : p.side === "against" ? tt("against the signal") : tt("neutral")} className={cn("w-3 shrink-0 font-semibold", p.side === "for" ? "text-gain" : p.side === "against" ? "text-loss" : "text-muted-foreground")}>
                  {p.side === "for" ? "+" : p.side === "against" ? "−" : "·"}
                </span>
                <span>
                  <span className="font-medium">{AREA[p.area]}:</span> {p.text}
                  {p.refs.map((x, i) => (
                    <a key={x.url} href={x.url} target="_blank" rel="noreferrer" title={x.title} aria-label={tt("Source: {0}", { 0: x.title })} className="ml-1.5 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">{i + 1}</a>
                  ))}
                </span>
              </li>
            ))}
          </ul>
          <Depth v={v} />
          <h4 className="mt-3 text-xs font-semibold">{tt("Watch")}</h4>
          <p>{v.watch}</p>
          <p className="mt-3 border-t pt-2 text-xs text-muted-foreground">{tt("Written by Claude from the chart, the markets and {0} headlines when the signal came. It can be wrong, and it does not change the signal.", { 0: v.headlines })}</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
