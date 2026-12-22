import { ChevronDown } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";

import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/*
 * The parts the signal pages share (RSI 60, ORB): signals first, a compact row a stock that opens its details, a list
 * instead of a table on a phone, the notes folded under it.
 */

const WIDE = "(min-width: 768px)";
/** A table from 768 px; a phone gets a list, so nothing has to be scrolled sideways. */
export function useWide() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(WIDE).matches,
  );
}

/** Table header and number cells. */
export const TH = "h-9 px-2 text-xs font-medium whitespace-nowrap text-muted-foreground";
export const CELL = "px-2 py-2 text-right whitespace-nowrap";
export const SUB = "block text-[0.7rem]";
/** A table row that opens: tinted while open or marked, without the shared table's own open colour. */
export const rowCls = (open: boolean, marked = false) =>
  cn(
    "cursor-pointer text-xs tabular-nums hover:bg-muted/40",
    open ? "border-b-0 bg-muted/60 hover:bg-muted/60 has-aria-expanded:bg-muted/60" : "has-aria-expanded:bg-transparent",
    marked && "bg-muted/60 has-aria-expanded:bg-muted/60",
  );

/** A label over its value, inside a <dl>. */
export function Fact({ label, cls, title, children }: { label: string; cls?: string; title?: string; children: ReactNode }) {
  return (
    <div className="min-w-0" title={title}>
      <dt className="text-[0.7rem] text-muted-foreground">{label}</dt>
      <dd className={cn("font-medium", cls)}>{children}</dd>
    </div>
  );
}

export function OpenButton({ sym, open, toggle }: { sym: string; open: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        toggle();
      }}
      aria-expanded={open}
      aria-label={tt("Details of {0}", { 0: sym })}
      className="grid size-8 place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ChevronDown className={cn("size-4 transition-transform duration-150", open && "rotate-180")} />
    </button>
  );
}

/** Grey bars in the shape of the list while the first data loads. */
export function ListSkeleton() {
  return (
    <ul aria-hidden className="divide-y border-t">
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i} className="flex items-center gap-4 px-4 py-3.5">
          <span className="size-[1.125rem] rounded-[0.35rem] bg-muted" />
          <span className="flex-1 space-y-1.5">
            <span className="block h-3 w-24 rounded bg-muted" />
            <span className="block h-2.5 w-36 rounded bg-muted" />
          </span>
          <span className="h-3 w-16 rounded bg-muted" />
        </li>
      ))}
    </ul>
  );
}

/** "How it works": the long notes, one tap away. */
export function Notes({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        {title ?? tt("How it works")}
        <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}
