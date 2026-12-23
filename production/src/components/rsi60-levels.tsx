import { useState } from "react";

import { Fact, useWide } from "@/components/board";
import { Ohlc } from "@/components/charts/ohlc";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dataOf, usePoll } from "@/lib/api";
import { price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/*
 * R1, R2, S1 and S2 on the RSI 60 board (user, 23 Dec 2026: "mark r1 r2 and s1 s2 in groww chart as line just and show
 * on board those values"; Groww has no way to draw on its chart, so the lines are on ours). The classic daily pivots from
 * the last finished day (server: aitrader/rsi60.py pivots()). For information: entry, SL, target and the order buttons
 * don't use them.
 */
export interface Pivots {
  /** the day whose high, low and close they come from */
  day: string;
  p: number;
  r1: number;
  r2: number;
  s1: number;
  s2: number;
}
/** What the weekly chart shows (server: rsi60.py weekly()): the old levels stay fixed Monday to Friday. */
export interface Weekly {
  /** highest and lowest price of the 52 weeks before this week */
  hi: number;
  hi_day: string;
  lo: number;
  lo_day: string;
  /** last week's low */
  pl: number;
  pl_day: string;
  /** this week's high and low so far */
  wh: number;
  wl: number;
  /** the day this week first went above `hi` / below `pl` */
  up: string | null;
  dn: string | null;
}
interface Chart {
  t: string[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
}

const NAMES = [["R2", "r2"], ["R1", "r1"], ["P", "p"], ["S1", "s1"], ["S2", "s2"]] as const;
const away = (v: number, now: number) => `${v >= now ? "+" : "−"}${Math.abs((100 * (v - now)) / now).toFixed(1)}%`;

/** The nearest level above the price and the nearest below it. */
function nearest(v: Pivots, now: number) {
  const all = NAMES.map(([name, k]) => ({ name, v: v[k] }));
  return { up: all.filter((x) => x.v > now).at(-1), down: all.find((x) => x.v <= now) };
}

const num = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const dm = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/**
 * The dot beside a stock's name (user, 23 Dec 2026: "show those below name when hover or a dot show there"): the nearest
 * pivot above and below the price, the old high and last week's low. Hover or keyboard focus shows them; a tap on a phone.
 */
export function LevelsDot({ sym, v, w, now }: { sym: string; v?: Pivots | null; w?: Weekly | null; now: number }) {
  const [open, setOpen] = useState(false);
  if (!v && !w) return null;
  const { up, down } = v ? nearest(v, now) : {};
  const rows: [string, number, string][] = [];
  if (up) rows.push([up.name, up.v, away(up.v, now)]);
  if (down) rows.push([down.name, down.v, away(down.v, now)]);
  if (w) {
    rows.push([tt("Old high"), w.hi, w.up ? tt("crossed {0}", { 0: dm(w.up) }) : away(w.hi, now)]);
    rows.push([tt("Last week's low"), w.pl, w.dn ? tt("broken {0}", { 0: dm(w.dn) }) : away(w.pl, now)]);
  }
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={tt("Levels of {0}", { 0: sym })}
          // the row opens on a click: the dot only shows its box, and a tap keeps it open
          onPointerDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }}
          className="-my-2 inline-grid h-8 w-6 shrink-0 cursor-help place-items-center rounded-full"
        >
          <span aria-hidden className="size-2 rounded-full bg-[var(--line-blue)]" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="start" collisionPadding={12} onClick={(e) => e.stopPropagation()}>
        <table className="tabular-nums">
          <tbody>
            {rows.map(([name, value, note]) => (
              <tr key={name}>
                <th scope="row" className="pr-3 text-left font-normal opacity-75">{name}</th>
                <td className="pr-3 text-right font-semibold">{num(value)}</td>
                <td className="text-right whitespace-nowrap opacity-75">{note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TooltipContent>
    </Tooltip>
  );
}

/** All five values, and the last two days' candles with them as lines (loaded only when a row is opened). */
export function LevelsPanel({ sym, v, w, now }: { sym: string; v?: Pivots | null; w?: Weekly | null; now: number }) {
  const got = usePoll<{ ok: boolean; charts?: Record<string, Chart> }>(v ? "/api/rsi60/charts" : null, 5 * 60_000, false);
  const wide = useWide();
  if (!v) return null;
  const c = dataOf(got)?.charts?.[sym];
  const week = w
    ? ([
        [tt("Old high"), w.hi, dm(w.hi_day), "text-loss"],
        [tt("New high"), Math.max(w.wh, now), tt("this week"), ""],
        [tt("Last week's low"), w.pl, dm(w.pl_day), "text-gain"],
        [tt("This week's low"), Math.min(w.wl, now), tt("so far"), ""],
        [tt("52-week low"), w.lo, dm(w.lo_day), ""],
      ] as const)
    : [];
  // a weekly level far from the price would flatten the candles: it stays in the list above only
  const near = (x: number) => Math.abs(x / now - 1) <= 0.05;
  const weekLines = w
    ? [
        ...(near(w.hi) ? [{ label: tt("Old high"), value: w.hi, stroke: "var(--line-blue)", dash: "8 3 2 3" }] : []),
        ...(near(w.pl) ? [{ label: tt("Week low"), value: w.pl, stroke: "var(--line-blue)", dash: "8 3 2 3" }] : []),
      ]
    : [];
  return (
    <section aria-label={tt("Resistance and support")} className="space-y-2 border-t pt-3">
      <h3 className="font-medium">
        {tt("Resistance and support")}{" "}
        <span className="font-normal text-muted-foreground">{tt("from the high, low and close of {0}", { 0: dm(v.day) })}</span>
      </h3>
      <dl className="grid max-w-2xl grid-cols-3 gap-x-4 gap-y-2.5 sm:grid-cols-5">
        {NAMES.map(([name, k]) => (
          <Fact key={k} label={name} cls={cn(k[0] === "r" && "text-loss", k[0] === "s" && "text-gain")}>
            {price(v[k])} <span className="font-normal text-muted-foreground">{away(v[k], now)}</span>
          </Fact>
        ))}
      </dl>
      {week.length > 0 && (
        <>
          <h3 className="pt-1 font-medium">
            {tt("From the weekly chart")}{" "}
            <span className="font-normal text-muted-foreground">{tt("the old high and last week's low stay fixed until Monday")}</span>
          </h3>
          <dl className="grid max-w-3xl items-end grid-cols-3 gap-x-4 gap-y-2.5 sm:grid-cols-5">
            {week.map(([label, value, when, cls]) => (
              <Fact key={label} label={`${label} · ${when}`} cls={cls}>
                {price(value)} <span className="font-normal text-muted-foreground">{away(value, now)}</span>
              </Fact>
            ))}
          </dl>
        </>
      )}
      {c?.c.length ? (
        <div className="max-w-3xl">
          <Ohlc
            {...c}
            levels={[...weekLines, ...NAMES.map(([name, k]) => ({
              label: name,
              value: v[k],
              stroke: k[0] === "r" ? "var(--loss)" : k[0] === "s" ? "var(--gain)" : "var(--muted-foreground)",
              dash: k === "p" ? "2 4" : k[1] === "2" ? "6 4" : undefined,
            }))]}
            height={230}
            width={wide ? 640 : 380}
          />
        </div>
      ) : (
        <p className="text-muted-foreground">{got.state === "loading" ? tt("Loading the chart…") : tt("No chart yet: it comes with the next update in market hours.")}</p>
      )}
      <p className="max-w-[75ch] leading-relaxed text-muted-foreground">
        {tt("15-minute candles, the last two days. Only for information: the entry, SL and target don't use these levels, and they are not tested as a signal.")}
      </p>
    </section>
  );
}
