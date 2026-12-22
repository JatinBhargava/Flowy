import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

/** The box that puts a stock in My bucket (RSI 60 page). A real checkbox, drawn in the site's ink; the whole label is the target. */
export function TickBox({ on, toggle, label, className }: { on: boolean; toggle: () => void; label: string; className?: string }) {
  return (
    <label className={cn("group/tick relative grid min-h-11 min-w-9 cursor-pointer place-items-center", className)}>
      <input type="checkbox" checked={on} onChange={toggle} aria-label={label} className="peer absolute inset-0 cursor-pointer opacity-0" />
      <span
        aria-hidden
        className={cn(
          "grid size-[1.125rem] place-items-center rounded-[0.35rem] border transition-colors duration-150",
          "peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-card",
          on
            ? "border-foreground bg-foreground text-background"
            : "border-muted-foreground/60 bg-card group-hover/tick:border-foreground",
        )}
      >
        {on && <Check className="size-3" strokeWidth={3} />}
      </span>
    </label>
  );
}
