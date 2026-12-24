import { ArrowDown, ArrowUp, Info, SlidersHorizontal } from "lucide-react";
import { Fragment, useRef, useState } from "react";

import { CELL as cell, Fact, ListSkeleton, Notes, OpenButton, SUB as sub, TH as th, rowCls, useWide } from "@/components/board";
import { Hero } from "@/components/layout";
import { FIELD, FIELD_LABEL, Pager, Segmented, StockLink } from "@/components/mc";
import { type Green } from "@/components/mr-green";
import { type Book, RecordBook } from "@/components/rsi60-book";
import { MyBucket } from "@/components/rsi60-bucket";
import { MorningPicks, type Picks } from "@/components/rsi60-picks";
import { TickBox } from "@/components/tick-box";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { dataOf, usePoll } from "@/lib/api";
import { useLivePulse } from "@/lib/pulse";
import { type Bucket, useBucket } from "@/lib/bucket";
import { LEVERAGE, sizeFor, useGrowwFunds } from "@/lib/funds";
import { ManualTrades, PlaceButtons } from "@/components/place-order";
import { IndexLights, IndexRsi, useIndexRsi } from "@/components/rsi60-index";
import { LevelsDot, LevelsPanel, type Pivots, type Weekly } from "@/components/rsi60-levels";
import { type DaySignal, TodayHits } from "@/components/rsi60-today";
import type { Pulse } from "@/lib/scanner";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { PAPER_BOOKS } from "@/lib/features";

/*
 * Laid out for the task (user, 23 Dec 2026: "revamp the whole page"): the signals first, a compact row a stock that opens
 * its details; My bucket and the picks beside them, or as tabs under 1360 px; the rules folded under the list.
 *
 * RSI 60 board (server: aitrader/rsi60.py, /api/rsi60/live). The user's rules (18 Dec 2026): NIFTY 500 stocks whose
 * monthly, weekly, daily and 5-minute RSI 14 are all above 60, with the day's open above ₹200. Watch only: not
 * backtested, no entry / stop / exit yet, never traded.
 */

interface Row {
  sym: string;
  name: string;
  open: number;
  now: number;
  chg: number;
  rsi_m: number;
  rsi_w: number;
  rsi_d: number;
  rsi_5: number;
  all: boolean;
  since: string | null;
  first: string | null;
  miss: string[];
  time: string;
  entry?: number;
  sl?: number;
  target?: number;
  risk_pct?: number;
  hit?: "sl" | "target" | null;
  hit_at?: string | null;
  r_now?: number;
  /** every signal of the day, oldest first (none on a board saved before 23 Dec 2026) */
  today?: DaySignal[];
  /** history of the same rule (aitrader/rsi60_odds.json): target first, stop first, neither by the close */
  p_target?: number;
  p_sl?: number;
  p_none?: number;
  p_n?: number;
  p_avg_r?: number;
  p_basis?: string;
  p_sessions?: number;
  /** the same with the 5-minute RSI above 55 (the page's switch): passing, SINCE, levels and odds */
  r5_55?: Partial<Row>;
  /** the same with the 5-minute RSI above 50 (the switch's third setting) */
  r5_50?: Partial<Row>;
  /** the 5-minute RSI on its last 30 finished candles, oldest first (the trend beside the 5-min column) */
  spark?: number[];
  /** the ORB · RVOL ≥ 2 book's levels for a buy on this stock today (null until the 09:15–09:30 range is done) */
  orb2?: Orb2 | null;
  /** today's R1, R2, S1, S2 (yesterday's high, low and close); shown only */
  piv?: Pivots | null;
  /** the 52-week high before this week, last week's low, and this week's own; shown only */
  wk?: Weekly | null;
}

interface Orb2 {
  hi: number;
  lo: number;
  color: "green" | "red" | "flat";
  entry: number;
  sl: number;
  lock: number;
  step: number;
  risk_pct: number;
  atr: number | null;
  capped: boolean;
  first: "up" | "down" | "both" | null;
  state: "wait" | "in" | "stopped" | "locked" | "eod" | "late";
  in_at?: string;
  fill?: number;
  locked_r?: number | null;
  stop_now?: number;
  out_at?: string;
  exit?: number;
  r?: number;
}

/** The fields that depend on the 5-minute RSI level: swapped for the "> 55" version on the switch. */
const LEVEL_FIELDS = ["all", "since", "first", "miss", "entry", "sl", "target", "risk_pct", "hit", "hit_at", "r_now", "today",
  "p_target", "p_sl", "p_none", "p_n", "p_avg_r", "p_basis", "p_sessions"] as const;

/** A row at the pulse's last price (publisher.py: every 20 s, Groww): Now, today's %, and R now for each level's
 *  signal. The RSI, SINCE and the SL / target hits stay the board's (its 5-minute candles, every 5 minutes). */
function withPulse(x: Row, q: Pulse | undefined, day: string | undefined): Row {
  const p = q && q.day === day ? q.px[x.sym] : undefined;
  if (!p) return x;
  const last = p[0];
  const r = (v: Partial<Row>) =>
    v.entry != null && v.sl != null && v.entry > v.sl && !v.hit
      ? { r_now: Math.round((100 * (last - v.entry)) / (v.entry - v.sl)) / 100 }
      : {};
  return {
    ...x,
    now: last,
    chg: Math.round(10_000 * (last / x.open - 1)) / 100,
    ...r(x),
    r5_55: x.r5_55 ? { ...x.r5_55, ...r(x.r5_55) } : x.r5_55,
    r5_50: x.r5_50 ? { ...x.r5_50, ...r(x.r5_50) } : x.r5_50,
  };
}

/** The version of the row for the switch's 5-minute RSI level ("> 55" / "> 50" swap in their own fields). */
const altOf = (x: Row, r5: R5) => (r5 === "55" ? x.r5_55 : r5 === "50" ? x.r5_50 : undefined);

function atLevel(x: Row, r5: R5): Row {
  const alt = altOf(x, r5);
  if (!alt) return x;
  const out = { ...x } as Record<string, unknown>;
  for (const k of LEVEL_FIELDS) delete out[k];
  return { ...(out as unknown as Row), ...alt } as Row;
}

interface Rsi60Response {
  ok: boolean;
  loading?: boolean;
  error?: string;
  session?: string;
  computed?: string;
  shortlist?: number;
  passing?: number;
  passing_55?: number;
  passing_50?: number;
  rows?: Row[];
  rules?: { level: number; min_open: number; pre: number; list: string };
  /** Mr. Green, the live helper: the top 5 followed with a hold / tighten / exit call (aitrader/rsi60_green.py) */
  green?: Green;
  /** the record book: the board traded on paper, 5 slots, ₹2,00,000 (aitrader/rsi60_book.py) */
  book?: Book;
  /** the next (or this) session's stocks to watch, from closing data */
  picks?: Picks;
  /** Groww's live feed building the 5-minute candles, compared with Yahoo's (aitrader/rsi60_live.py; shadow for now) */
  live?: {
    mode?: string;
    n?: number;
    ticks?: number;
    at?: string;
    close_exact?: number;
    close_near?: number;
    high_near?: number;
    low_near?: number;
    rsi_same?: number;
    max_close_pct?: number;
    error?: string;
  };
}

type View = "all" | "near" | "list";
/** stocks on one page of the list */
const PAGE_SIZE = 20;
type Board = "stocks" | "indexes";
type Tab = "signals" | "picks" | "bucket";
/** "rsi": the server's order (passing first, then 5-minute RSI); the rest: a column (tap its header) or a delta */
type Sort =
  | "rsi"
  | "delta_pct"
  | "delta_rs"
  | "sym"
  | "open"
  | "now"
  | "rsi_m"
  | "rsi_w"
  | "rsi_d"
  | "rsi_5"
  | "since"
  | "entry"
  | "sl"
  | "target"
  | "odds";
type Dir = "asc" | "desc";
const SORTS: readonly Sort[] = ["rsi", "delta_pct", "delta_rs", "sym", "open", "now", "rsi_m", "rsi_w", "rsi_d",
  "rsi_5", "since", "entry", "sl", "target", "odds"];
/** the first tap on a header: A→Z and earliest time first for text, biggest first for numbers */
const FIRST_DIR: Partial<Record<Sort, Dir>> = { rsi: "asc", sym: "asc", since: "asc" };
type R5 = "60" | "55" | "50";

/** The gap from entry to target, in % or ₹ (null without levels: sorted last). */
function delta(x: Row, by: Sort): number | null {
  if (!x.all || x.entry == null || x.target == null) return null;
  return by === "delta_rs" ? x.target - x.entry : (100 * (x.target - x.entry)) / x.entry;
}

/** What a column sorts on (null: no value, always last). "Now" sorts on today's % change, "Odds" on target first. */
function sortValue(x: Row, by: Sort): number | string | null {
  switch (by) {
    case "delta_pct":
    case "delta_rs":
      return delta(x, by);
    case "sym":
      return x.sym;
    case "open":
      return x.open;
    case "now":
      return x.chg;
    case "rsi_m":
    case "rsi_w":
    case "rsi_d":
    case "rsi_5":
      return x[by];
    case "since":
      return x.all ? x.since : null;
    case "entry":
    case "sl":
    case "target":
      return x.all ? (x[by] ?? null) : null;
    case "odds":
      return x.all ? (x.p_target ?? null) : null;
    default:
      return null;
  }
}

/** What the list can be sorted by, beside the "Sort" menu's first three (5-min RSI, delta % and ₹). */
const COLUMNS: [string, Sort][] = [
  ["Stock", "sym"],
  ["Open", "open"],
  ["Now", "now"],
  ["Monthly", "rsi_m"],
  ["Weekly", "rsi_w"],
  ["Daily", "rsi_d"],
  ["5-min", "rsi_5"],
  ["Since", "since"],
  ["Entry", "entry"],
  ["SL", "sl"],
  ["Target", "target"],
  ["Odds", "odds"],
];

const POLL_MS = 60_000;

const MISS: Record<string, string> = {
  monthly: "monthly",
  weekly: "weekly",
  daily: "daily",
  "5-min": "5-min",
  "open ≤ ₹200": "open ≤ ₹200",
};

const rr = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}R`;

function orbStatus(o: Orb2): [string, string] {
  switch (o.state) {
    case "in":
      return [
        o.locked_r != null
          ? tt("Bought {0} at {1} · {2} now · stop locked at {3}R ({4})", {
              0: o.in_at ?? "", 1: price(o.fill ?? o.entry), 2: rr(o.r ?? 0), 3: o.locked_r, 4: price(o.stop_now ?? o.sl),
            })
          : tt("Bought {0} at {1} · {2} now", { 0: o.in_at ?? "", 1: price(o.fill ?? o.entry), 2: rr(o.r ?? 0) }),
        (o.r ?? 0) >= 0 ? "text-gain" : "text-loss",
      ];
    case "stopped":
      return [tt("Bought {0}, stopped {1} at {2} ({3})", { 0: o.in_at ?? "", 1: o.out_at ?? "", 2: price(o.exit ?? o.sl), 3: rr(o.r ?? -1) }), "text-loss"];
    case "locked":
      return [tt("Bought {0}, out {1} at the {2}R lock ({3}, {4})", { 0: o.in_at ?? "", 1: o.out_at ?? "", 2: o.locked_r ?? 2, 3: price(o.exit ?? o.lock), 4: rr(o.r ?? 0) }), "text-gain"];
    case "eod":
      return [tt("Bought {0}, squared off 15:14 at {1} ({2})", { 0: o.in_at ?? "", 1: price(o.exit ?? 0), 2: rr(o.r ?? 0) }), (o.r ?? 0) >= 0 ? "text-gain" : "text-loss"];
    case "late":
      return [tt("No break above the range high by 15:00: no ORB2 buy today"), "opacity-75"];
    default:
      return [tt("Not broken yet: a buy once the price goes above {0} (until 15:00)", { 0: price(o.entry) }), "opacity-75"];
  }
}

/** ⓘ beside the target: the stock's levels by the ORB · RVOL ≥ 2 book's rules (buy side). Opens on hover or tap. */
function OrbInfo({ o }: { o: Orb2 }) {
  const [open, setOpen] = useState(false);
  const [status, cls] = orbStatus(o);
  const risk = Math.round((o.entry - o.sl) * 100) / 100;
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={tt("ORB2 SL and target")}
          onClick={() => setOpen((v) => !v)}
          className="ml-1 inline-flex align-[-2px] text-muted-foreground hover:text-foreground"
        >
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="left" className="max-w-72 text-xs leading-snug">
        <p className="font-semibold">{tt("By the ORB · RVOL ≥ 2 rules (buy)")}</p>
        <p>
          {tt("Range 09:15–09:30: {0}–{1}, {2}", {
            0: price(o.lo),
            1: price(o.hi),
            2: tt(o.color === "green" ? "green" : o.color === "red" ? "red" : "flat"),
          })}
        </p>
        <p>{tt("Entry {0} (0.05 above the range high)", { 0: price(o.entry) })}</p>
        <p>
          {o.capped
            ? tt("SL {0}: 0.5 × ATR ({1}) below the entry, above the range low · risk {2} ({3}%)", {
                0: price(o.sl), 1: price(o.atr ?? 0), 2: price(risk), 3: o.risk_pct,
              })
            : tt("SL {0}: the range low · risk {1} ({2}%)", { 0: price(o.sl), 1: price(risk), 2: o.risk_pct })}
        </p>
        <p>
          {tt("Target: none fixed. At {0} (2R) the stop moves there, then up {1} (0.5R) each step; else squared off 15:14", {
            0: price(o.lock), 1: price(o.step),
          })}
        </p>
        <p className={cn("font-medium", cls)}>{status}</p>
        {o.color !== "green" && (
          <p className="text-mustard">{tt("ORB2 buys only after a green range: with this one it would not buy.")}</p>
        )}
        {o.color === "green" && (o.first === "down" || o.first === "both") && (
          <p className="text-mustard">{tt("The range broke down first: ORB2 skips the stock for the day.")}</p>
        )}
        <p className="opacity-75">
          {tt("ORB2 also picks only F&O stocks with RVOL ≥ 2 and ATR 1.5–6%: these are its levels, not its picks.")}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

/** The 5-minute RSI's trend (user, 22 Dec 2026): the last hour as a small line with the pass level dashed, and the
 *  change over the last 3 candles (15 minutes) with an arrow. */
function RsiTrend({ s, level }: { s?: number[]; level: number }) {
  const pts = (s ?? []).filter((v) => Number.isFinite(v)).slice(-12);
  if (pts.length < 4) return null;
  const d = pts[pts.length - 1] - pts[pts.length - 4];
  const lo = Math.min(level, ...pts) - 2;
  const hi = Math.max(level, ...pts) + 2;
  const W = 48;
  const H = 16;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
  const line = pts.map((v, i) => `${((i / (pts.length - 1)) * W).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const up = d > 0.5;
  const down = d < -0.5;
  return (
    <span
      className="mt-0.5 flex items-center justify-end gap-1"
      title={tt("5-min RSI over the last hour: {0}; {1} over the last 15 minutes", {
        0: pts.map((v) => v.toFixed(0)).join(" → "),
        1: `${d >= 0 ? "+" : ""}${d.toFixed(1)}`,
      })}
    >
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="overflow-visible">
        <line x1="0" x2={W} y1={y(level)} y2={y(level)} stroke="currentColor" strokeOpacity=".35" strokeDasharray="2 2" />
        <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" className={up ? "text-gain" : down ? "text-loss" : "text-muted-foreground"} />
      </svg>
      <span className={cn("text-[0.65rem] font-medium tabular-nums", up ? "text-gain" : down ? "text-loss" : "text-muted-foreground")}>
        {up ? "▲" : down ? "▼" : "▶"} {d >= 0 ? "+" : ""}
        {d.toFixed(1)}
      </span>
    </span>
  );
}

/** The monthly, weekly and daily RSI in one short group, green above the level. */
function Rsi3({ x, level }: { x: Row; level: number }) {
  return (
    <span className="whitespace-nowrap">
      {[x.rsi_m, x.rsi_w, x.rsi_d].map((v, i) => (
        <Fragment key={i}>
          {i > 0 && <span className="text-muted-foreground"> · </span>}
          <span className={v > level ? "text-gain" : "text-muted-foreground"}>{v.toFixed(0)}</span>
        </Fragment>
      ))}
    </span>
  );
}

const tone = (v: number) => (v >= 0 ? "text-gain" : "text-loss");
type FundsNow = ReturnType<typeof useGrowwFunds>;
const canPlace = (x: Row) => x.all && x.entry != null && x.sl != null && x.target != null && !x.hit;

function Order({ x, funds }: { x: Row; funds: FundsNow }) {
  if (!funds || !canPlace(x)) return null;
  return <PlaceButtons s={{ sym: x.sym, entry: x.entry!, sl: x.sl!, target: x.target!, now: x.now }} funds={funds} />;
}

/** Where the signal stands, in a few words with a dot: running, over, or what is still missing. */
function State({ x }: { x: Row }) {
  const [text, dot, cls] = !x.all
    ? [tt("not: {0}", { 0: x.miss.map((m) => tt(MISS[m] ?? m)).join(", ") }), "bg-muted-foreground/40", ""]
    : x.hit === "target"
      ? [tt("target hit {0}", { 0: x.hit_at ?? "" }), "bg-gain", "text-gain"]
      : x.hit === "sl"
        ? [tt("SL hit {0}", { 0: x.hit_at ?? "" }), "bg-loss", "text-loss"]
        : [
            tt("Since {0}", { 0: x.since ?? "—" }) +
              (x.r_now != null ? ` · ${x.r_now >= 0 ? "+" : "−"}${Math.abs(x.r_now).toFixed(2)}R` : ""),
            "bg-gain",
            "",
          ];
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 text-[0.7rem]", cls || "text-muted-foreground")}>
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dot)} />
      <span className="truncate">{text}</span>
    </span>
  );
}

/** What a tap on a row opens: everything that isn't needed to compare the stocks with each other. */
function RowDetails({ x, funds, level, level5, minOpen, phone }: { x: Row; funds: FundsNow; level: number; level5: number; minOpen: number; phone?: boolean }) {
  const q = x.all && x.entry != null ? sizeFor(funds, x.entry, x.sl) : null;
  return (
    <div className="space-y-3 text-xs tabular-nums">
      <dl className="grid grid-cols-3 gap-x-4 gap-y-2.5 md:grid-cols-7">
        <Fact label={tt("Open")} cls={x.open > minOpen ? "" : "text-loss"}>{price(x.open)}</Fact>
        {phone && <Fact label="RSI M·W·D"><Rsi3 x={x} level={level} /></Fact>}
        {phone && <Fact label={tt("5-min RSI")} cls={x.rsi_5 > level5 ? "text-gain" : ""}>{x.rsi_5.toFixed(1)}</Fact>}
        {x.all && x.first && <Fact label={tt("First today")}>{x.first}</Fact>}
        {x.all && x.entry != null && x.sl != null && <Fact label={tt("Risk")} cls="text-loss">{price(x.entry - x.sl)} · {x.risk_pct}%</Fact>}
        {x.all && x.entry != null && x.target != null && <Fact label={tt("Gain at target")} cls="text-gain">{price(x.target - x.entry)}</Fact>}
        {q && (
          <Fact label={tt("Quantity")} cls={q.slot ? "" : "text-loss"}>
            {q.slot ? tt("{0} · max {1}", { 0: q.slot, 1: q.max }) : tt("too costly for a slot · max {0}", { 0: q.max })}
          </Fact>
        )}
        {q && q.slot > 0 && q.risk != null && <Fact label={tt("Loss at SL")} cls="text-loss">{price(Math.round(q.risk))}</Fact>}
        {x.orb2 && <Fact label={tt("ORB2 SL and target")}>{price(x.orb2.sl)} <OrbInfo o={x.orb2} /></Fact>}
      </dl>
      {x.all && x.p_n != null && (
        <p className="max-w-[75ch] leading-relaxed text-muted-foreground">
          {tt("{0} past signals ({1}, last {2} sessions): target first {3}%, SL first {4}%, neither by the close {5}%; average {6}R before charges", {
            0: x.p_n,
            1: x.p_basis ?? "",
            2: x.p_sessions ?? "—",
            3: Math.round((x.p_target ?? 0) * 100),
            4: Math.round((x.p_sl ?? 0) * 100),
            5: Math.round((x.p_none ?? 0) * 100),
            6: (x.p_avg_r ?? 0).toFixed(2),
          })}
        </p>
      )}
      {q && q.slot > 0 && (
        <p className="max-w-[75ch] leading-relaxed text-muted-foreground">
          {tt("Intraday at 5× (balance {0}): a fifth of the buying power, {1} shares for {2} of stock, {3} lost at the SL. With all of it: {4} shares. The droplet checks Groww's exact margin before an order.", {
            0: price(q.bal), 1: q.slot, 2: price(q.cost), 3: q.risk != null ? price(q.risk) : "—", 4: q.max,
          })}
        </p>
      )}
      <LevelsPanel sym={x.sym} v={x.piv} w={x.wk} now={x.now} />
    </div>
  );
}

interface ListProps {
  rows: Row[];
  bucket: Bucket;
  funds: FundsNow;
  level: number;
  level5: number;
  minOpen: number;
  openSym: string | null;
  setOpenSym: (v: string | null) => void;
}

/** One stock of the phone's list: name, state and price, its three levels, and a tap for the rest and the order. */
function SignalList({ rows, bucket, funds, level, level5, minOpen, openSym, setOpenSym }: ListProps) {
  return (
    <ul className="divide-y border-t">
      {rows.map((x) => {
        const open = openSym === x.sym;
        const toggle = () => setOpenSym(open ? null : x.sym);
        return (
          <li key={x.sym} className={cn("tabular-nums", bucket.has(x.sym) && "bg-muted/60")}>
            <div onClick={toggle} className="flex cursor-pointer items-center gap-2 py-2 pr-2 pl-2">
              <span onClick={(e) => e.stopPropagation()}>
                <TickBox on={bucket.has(x.sym)} toggle={() => bucket.toggle(x.sym, x.name, x.now)} label={tt("{0} in my bucket", { 0: x.sym })} />
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center">
                      <StockLink sym={x.sym} className="text-[0.85rem]" />
                      <LevelsDot sym={x.sym} v={x.piv} w={x.wk} now={x.now} />
                      <TodayHits sym={x.sym} list={x.today} now={x.now} over={x.time >= "15:25"} />
                    </div>
                    <State x={x} />
                  </div>
                  <div className="text-right">
                    <p className="text-[0.85rem] font-semibold">{price(x.now)}</p>
                    <p className={cn("text-[0.7rem] font-medium", tone(x.chg))}>{pct(x.chg)}</p>
                  </div>
                </div>
                {x.all && x.entry != null && x.sl != null && x.target != null && (
                  <dl className="grid grid-cols-3 gap-x-3 text-[0.7rem] text-muted-foreground">
                    <div><dt>{tt("Entry")}</dt><dd className="text-foreground">{price(x.entry)}</dd></div>
                    <div><dt>{tt("SL")}</dt><dd className="text-loss">{price(x.sl)}</dd></div>
                    <div><dt>{tt("Target")}</dt><dd className="text-gain">{price(x.target)}</dd></div>
                  </dl>
                )}
              </div>
              <OpenButton sym={x.sym} open={open} toggle={toggle} />
            </div>
            {open && (
              <div className="space-y-3 border-t bg-muted/40 px-4 py-3">
                <RowDetails x={x} funds={funds} level={level} level5={level5} minOpen={minOpen} phone />
                <Order x={x} funds={funds} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function SignalTable({ rows, bucket, funds, level, level5, minOpen, openSym, setOpenSym, sort, dir, tapSort }: ListProps & { sort: Sort; dir: Dir; tapSort: (v: Sort) => void }) {
  const head = (label: string, key: Sort, title = "Sort by this column") => {
    const on = sort === key;
    const Arrow = dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <button
        type="button"
        onClick={() => tapSort(key)}
        title={tt(title)}
        className={cn("inline-flex items-center gap-0.5 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", on && "font-semibold text-foreground")}
      >
        {label}
        {on && <Arrow className="size-3" />}
      </button>
    );
  };
  const by = (...keys: Sort[]) => (keys.includes(sort) ? (dir === "asc" ? "ascending" : "descending") : "none") as "ascending" | "descending" | "none";
  const cols = funds ? 11 : 10;
  return (
    <Table className="border-t">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead className="w-11 p-0"><span className="sr-only">{tt("My bucket")}</span></TableHead>
          <TableHead className={cn(th, "pl-0")} aria-sort={by("sym")}>{head(tt("Stock"), "sym")}</TableHead>
          <TableHead className={cn(th, "text-right")} aria-sort={by("now")}>{head(tt("Now"), "now", "Sort by today's % change")}</TableHead>
          <TableHead className={cn(th, "text-right")} aria-sort={by("rsi_m", "rsi_w", "rsi_d")}>
            <span className="inline-flex items-center gap-1">
              RSI {([["M", "rsi_m", "Monthly"], ["W", "rsi_w", "Weekly"], ["D", "rsi_d", "Daily"]] as const).map(([l, k, full]) => (
                <Fragment key={k}><span className="sr-only">{tt(full)}</span>{head(l, k)}</Fragment>
              ))}
            </span>
          </TableHead>
          <TableHead className={cn(th, "text-right")} aria-sort={by("rsi_5")}>{head(tt("5-min"), "rsi_5")}</TableHead>
          <TableHead className={cn(th, "text-right")} aria-sort={by("entry")}>{head(tt("Entry"), "entry")}</TableHead>
          <TableHead className={cn(th, "text-right")} aria-sort={by("sl")}>{head(tt("SL"), "sl")}</TableHead>
          <TableHead className={cn(th, "text-right")} aria-sort={by("target")}>{head(tt("Target"), "target")}</TableHead>
          <TableHead className={cn(th, "text-right")} aria-sort={by("odds")}>{head(tt("Odds"), "odds", "Sort by the odds of the target first")}</TableHead>
          {funds && <TableHead className={cn(th, "text-right")}>{tt("Order")}</TableHead>}
          <TableHead className="w-10 p-0"><span className="sr-only">{tt("Details")}</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((x) => {
          const open = openSym === x.sym;
          const toggle = () => setOpenSym(open ? null : x.sym);
          const q = x.all && x.entry != null ? sizeFor(funds, x.entry, x.sl) : null;
          const d = delta(x, "delta_pct");
          return (
            <Fragment key={x.sym}>
              <TableRow onClick={toggle} className={rowCls(open, bucket.has(x.sym))}>
                <TableCell className="p-0 pl-2" onClick={(e) => e.stopPropagation()}>
                  <TickBox on={bucket.has(x.sym)} toggle={() => bucket.toggle(x.sym, x.name, x.now)} label={tt("{0} in my bucket", { 0: x.sym })} />
                </TableCell>
                <TableCell className="px-2 py-2 pl-0" title={x.name}>
                  <div className="flex flex-wrap items-center">
                    <StockLink sym={x.sym} className="text-[0.85rem]" />
                    <LevelsDot sym={x.sym} v={x.piv} w={x.wk} now={x.now} />
                    <TodayHits sym={x.sym} list={x.today} now={x.now} over={x.time >= "15:25"} />
                  </div>
                  <State x={x} />
                </TableCell>
                <TableCell className={cell}>
                  <span className="text-[0.85rem] font-semibold">{price(x.now)}</span>
                  <span className={cn(sub, "font-medium", tone(x.chg))}>{pct(x.chg)}</span>
                </TableCell>
                <TableCell className={cell}><Rsi3 x={x} level={level} /></TableCell>
                <TableCell className={cell}>
                  <span className={x.rsi_5 > level5 ? "font-medium text-gain" : "text-muted-foreground"}>{x.rsi_5.toFixed(1)}</span>
                  <RsiTrend s={x.spark} level={level5} />
                </TableCell>
                <TableCell className={cell}>
                  {x.all && x.entry != null ? price(x.entry) : <span className="text-muted-foreground">—</span>}
                  {q && <span className={cn(sub, q.slot ? "font-medium" : "text-loss")}>{q.slot ? tt("qty {0}", { 0: q.slot }) : tt("max {0}", { 0: q.max })}</span>}
                </TableCell>
                <TableCell className={cn(cell, x.all && x.sl != null ? "text-loss" : "text-muted-foreground")}>
                  {x.all && x.sl != null ? price(x.sl) : "—"}
                  {x.all && x.risk_pct != null && <span className={sub}>−{x.risk_pct}%</span>}
                </TableCell>
                <TableCell className={cn(cell, x.all && x.target != null ? "text-gain" : "text-muted-foreground")}>
                  {x.all && x.target != null ? price(x.target) : "—"}
                  {d != null && <span className={sub}>{pct(d)}</span>}
                </TableCell>
                <TableCell className={cell}>
                  {x.all && x.p_target != null ? (
                    <>
                      <span className="text-gain">{tt("target {0}%", { 0: Math.round(x.p_target * 100) })}</span>
                      <span className={cn(sub, "text-loss")}>{tt("SL {0}%", { 0: Math.round((x.p_sl ?? 0) * 100) })}</span>
                    </>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                {funds && (
                  <TableCell className={cell} onClick={(e) => e.stopPropagation()}>
                    {canPlace(x) ? <Order x={x} funds={funds} /> : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                )}
                <TableCell className="p-0 pr-2"><OpenButton sym={x.sym} open={open} toggle={toggle} /></TableCell>
              </TableRow>
              {open && (
                <TableRow className="bg-muted/60 hover:bg-muted/60">
                  <TableCell />
                  <TableCell colSpan={cols - 1} className="py-3 pr-4 pl-0 whitespace-normal">
                    <p className="mb-2.5 text-xs text-muted-foreground">{x.name}</p>
                    <RowDetails x={x} funds={funds} level={level} level5={level5} minOpen={minOpen} />
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function Rsi60() {
  // every minute: the droplet saves the board every 5 minutes in market hours (user, 18 Dec 2026), so the page is
  // at most ~6 minutes behind the last finished candle
  const r = usePoll<Rsi60Response>("/api/rsi60/live", POLL_MS);
  const data = dataOf(r);
  // the last price every 20 s (user, 21 Dec 2026): the publisher's pulse now carries the board's stocks too
  const pulse = useLivePulse();
  const index = useIndexRsi();
  const livePx = !!pulse && pulse.day === data?.session;
  // the owner's Groww intraday balance (user, 22 Dec 2026: "add quantity as per current groww account"): shares for a
  // fifth of it (the record book's 5 slots); null for anyone else
  const funds = useGrowwFunds();
  // the stocks the user ticked in the list (user, 23 Dec 2026): a small card beside the heading
  const bucket = useBucket();
  const [view, setView] = useState<View>("all");
  const wide = useWide();
  const [openSym, setOpenSym] = useState<string | null>(null);
  // below 1360 px the signals, the picks and the bucket take turns (tabs); from there they stand side by side
  const [tab, setTab] = useState<Tab>("signals");
  // the page's own two tabs: the stocks, and NIFTY 50 / BANK NIFTY (user, 23 Dec 2026: "in rsi60 new tab for indexes")
  const [board, setBoardState] = useState<Board>(() => (localStorage.getItem("rsi60:board") === "indexes" ? "indexes" : "stocks"));
  const setBoard = (v: Board) => {
    setBoardState(v);
    localStorage.setItem("rsi60:board", v);
  };
  // a phone keeps the filters behind a button, so the list starts near the top
  const [tools, setTools] = useState(false);
  const [sort, setSortState] = useState<Sort>(() => {
    const v = localStorage.getItem("rsi60:sort") as Sort;
    return SORTS.includes(v) ? v : "rsi";
  });
  const [dir, setDirState] = useState<Dir>(() => (localStorage.getItem("rsi60:sortdir") as Dir) || FIRST_DIR[sort] || "desc");
  const setSort = (v: Sort, d: Dir = FIRST_DIR[v] ?? "desc") => {
    setSortState(v);
    setDirState(d);
    localStorage.setItem("rsi60:sort", v);
    localStorage.setItem("rsi60:sortdir", d);
  };
  // a tap on a header sorts by that column; a second tap on the same one turns the order round
  const tapSort = (v: Sort) => setSort(v, v === sort ? (dir === "asc" ? "desc" : "asc") : (FIRST_DIR[v] ?? "desc"));
  const [r5, setR5State] = useState<R5>(() => (localStorage.getItem("rsi60:r5") as R5) || "60");
  const setR5 = (v: R5) => {
    setR5State(v);
    localStorage.setItem("rsi60:r5", v);
  };
  const level = data?.rules?.level ?? 60;

  // a board saved before the switch existed has no "> 55" version: say so, and show > 60 meanwhile
  // a board saved before a setting existed has no such version: say so, and show > 60 meanwhile
  const no55 = r5 !== "60" && !!data?.rows?.length && !(data?.rows ?? []).some((x) => altOf(x, r5));
  const passing = no55 ? data?.passing : r5 === "55" ? data?.passing_55 : r5 === "50" ? data?.passing_50 : data?.passing;
  // only stocks whose gap from entry to target is at least this much (empty = all); in % or ₹
  const [minDelta, setMinDeltaState] = useState<string>(() => localStorage.getItem("rsi60:mindelta") ?? "");
  const [deltaUnit, setDeltaUnitState] = useState<"delta_pct" | "delta_rs">(
    () => (localStorage.getItem("rsi60:deltaunit") as "delta_pct" | "delta_rs") || "delta_pct",
  );
  const setMinDelta = (v: string) => {
    setMinDeltaState(v);
    localStorage.setItem("rsi60:mindelta", v);
  };
  const setDeltaUnit = (v: "delta_pct" | "delta_rs") => {
    setDeltaUnitState(v);
    localStorage.setItem("rsi60:deltaunit", v);
  };
  const minD = Number(minDelta);
  const deltaOn = minDelta.trim() !== "" && Number.isFinite(minD) && minD > 0;
  const rows = (data?.rows ?? []).map((x) => atLevel(withPulse(x, pulse, data?.session), no55 ? "60" : r5));
  const level5 = no55 ? level : r5 === "55" ? 55 : r5 === "50" ? 50 : level;
  const picked = rows.filter(
    (x) =>
      (view === "all" ? x.all : view === "near" ? !x.all && x.miss.length === 1 : true) &&
      // All is every stock of the board, whatever the delta (user, 24 Dec 2026: "all should show all the stocks right
      // with pagination"): a stock not passing has no entry or target, so the delta filter would hide it
      (view === "list" || !deltaOn || (delta(x, deltaUnit) ?? -Infinity) >= minD),
  );
  // "rsi": the server's order (passing first, then 5-minute RSI), turned round on "desc"; any other: by that value in
  // the chosen direction, rows without one (no levels, not passing) always last
  const shown =
    sort === "rsi"
      ? dir === "asc"
        ? picked
        : [...picked].reverse()
      : [...picked].sort((a, b) => {
          const va = sortValue(a, sort);
          const vb = sortValue(b, sort);
          if (va == null) return vb == null ? 0 : 1;
          if (vb == null) return -1;
          const c = typeof va === "string" ? va.localeCompare(String(vb)) : va - (vb as number);
          return dir === "asc" ? c : -c;
        });
  // each tab counts what it shows, after the filters (user, 24 Dec 2026: "fix the number showing based on filter")
  const kept = (x: (typeof rows)[number]) => !deltaOn || (delta(x, deltaUnit) ?? -Infinity) >= minD;
  const passingN = rows.filter((x) => x.all && kept(x)).length;
  const near = rows.filter((x) => !x.all && x.miss.length === 1 && kept(x)).length;

  // pages of PAGE_SIZE (user, 24 Dec 2026: "in momentum all should show all the stocks right with pagination"); a new
  // view, sort or filter starts again at the first page
  const pageKey = [view, sort, dir, r5, minDelta, deltaUnit].join()
  const [pg, setPg] = useState({ key: pageKey, at: 0 })
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  const at = Math.min(pg.key === pageKey ? pg.at : 0, pages - 1)
  const top = useRef<HTMLDivElement>(null)
  const turn = (p: number) => {
    setPg({ key: pageKey, at: p })
    const y = top.current?.getBoundingClientRect().top
    if (y != null && y < 0) top.current?.scrollIntoView({ block: "start", behavior: "smooth" })
  }
  const list = { rows: shown.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE), bucket, funds, level, level5, minOpen: data?.rules?.min_open ?? 200, openSym, setOpenSym };
  const picksN = data?.picks?.rows.length ?? 0;
  const only = (t: Tab) => (tab === t ? "" : "max-[1359px]:hidden");
  const filtersOn = r5 !== "60" || deltaOn || sort !== "rsi";
  return (
    <>
      <Hero
        bold={tt("RSI 60,")}
        light={tt("every timeframe.")}
        aside={
          <IndexLights
            data={index.v}
            pulse={pulse}
            onOpen={(tf) => {
              if (tf) index.setTf(tf);
              setBoard("indexes");
            }}
          />
        }
      >
        {data?.session
          ? tt("{0} · {1} of {2} on today's shortlist pass · checked {3}", {
              0: data.session, 1: passing ?? 0, 2: data.shortlist ?? 0, 3: data.computed?.slice(0, 5) ?? "—",
            }) +
            (livePx ? ` · ${tt("prices live {0}", { 0: pulse.at })}` : "") +
            (funds?.mis_available
              ? ` · ${tt("Groww {0} × 5 = {1} intraday → {2} a stock", {
                  0: price(funds.mis_available),
                  1: price(funds.mis_available * LEVERAGE),
                  2: price((funds.mis_available * LEVERAGE) / 5),
                })}`
              : "")
          : tt("Watch only")}
      </Hero>

      <div className="mb-5">
        <Segmented<Board>
          value={board}
          onChange={setBoard}
          options={[
            ["stocks", tt("Stocks")],
            ["indexes", tt("Index")],
          ]}
        />
      </div>
      {board === "indexes" && <IndexRsi board={index} pulse={pulse} />}
      <div className={cn(board === "indexes" && "hidden")}>

      {/* the owner's real orders placed from this board today (Place / Instant on a passing row) */}
      {funds && <div className="mb-5 empty:hidden"><ManualTrades /></div>}

      <div className="mb-4 min-[1360px]:hidden">
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            ["signals", `${tt("Signals")} ${passingN}`],
            ...(picksN ? ([["picks", `${tt("Picks")} ${picksN}`]] as const) : []),
            ["bucket", `${tt("My bucket")} ${bucket.items.length}`],
          ]}
        />
      </div>

      <div className="grid items-start gap-5 min-[1360px]:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="rsi60-signals" className={cn("mc-card min-w-0 overflow-hidden", only("signals"))}>
          <h2 id="rsi60-signals" className="px-4 pt-4 font-heading text-base leading-tight font-semibold">
            {tt("Stocks above 60 on every timeframe")}
          </h2>
          <div className="flex flex-wrap items-end gap-x-5 gap-y-3 px-4 pt-3 pb-4">
            <Segmented<View>
              value={view}
              onChange={setView}
              label={tt("Show")}
              options={[
                ["all", tt("Passing {0}", { 0: passingN })],
                ["near", tt("One short {0}", { 0: near })],
                ["list", tt("All {0}", { 0: rows.length })],
              ]}
            />
            <button
              type="button"
              onClick={() => setTools(!tools)}
              aria-expanded={tools}
              aria-label={tt("Filters and sort")}
              className="relative grid size-8 place-items-center rounded-full border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:hidden"
            >
              <SlidersHorizontal className="size-4" />
              {filtersOn && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-gain" />}
            </button>
            <div className={cn("flex flex-wrap items-end gap-x-5 gap-y-3", !tools && "max-md:hidden")}>
              <Segmented<R5>
                value={r5}
                onChange={setR5}
                label={tt("5-min RSI")}
                options={[
                  ["60", "> 60"],
                  ["55", "> 55"],
                  ["50", "> 50"],
                ]}
              />
              <div className="space-y-1.5">
                <span className={FIELD_LABEL}>{tt("Delta at least")}</span>
                <div className="flex items-center gap-1.5">
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step={deltaUnit === "delta_pct" ? 0.1 : 1}
                    value={minDelta}
                    onChange={(e) => setMinDelta(e.target.value)}
                    placeholder={tt("any")}
                    aria-label={tt("Only stocks with a delta of at least")}
                    className="h-8 w-16 tabular-nums"
                  />
                  <Segmented<"delta_pct" | "delta_rs">
                    value={deltaUnit}
                    onChange={setDeltaUnit}
                    options={[
                      ["delta_pct", "%"],
                      ["delta_rs", "₹"],
                    ]}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="rsi60-sort" className={FIELD_LABEL}>{tt("Sort")}</label>
                <div className="flex items-center gap-1.5">
                  <select
                    id="rsi60-sort"
                    value={sort}
                    onChange={(e) => setSort(e.target.value as Sort)}
                    className={cn(FIELD, "min-w-28 px-2 outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:text-base")}
                  >
                    <option value="rsi">{tt("5-min RSI")}</option>
                    <option value="delta_pct">{tt("Delta %")}</option>
                    <option value="delta_rs">{tt("Delta ₹")}</option>
                    {COLUMNS.filter(([, k]) => k !== "rsi_5").map(([h, k]) => (
                      <option key={k} value={k}>{tt(h)}</option>
                    ))}
                    {/* the "5-min" header's own sort: every stock by its RSI, passing or not */}
                    {sort === "rsi_5" && <option value="rsi_5">{tt("5-min")}</option>}
                  </select>
                  <button
                    type="button"
                    onClick={() => tapSort(sort)}
                    aria-label={tt("Reverse the order")}
                    title={tt("Reverse the order")}
                    className="grid size-8 place-items-center rounded-full border text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {dir === "asc" ? <ArrowUp className="size-3.5" /> : <ArrowDown className="size-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>
          {no55 && (
            <p className="px-4 pb-3 text-xs text-loss">
              {tt(
                "This saved board is from before the 5-minute > {0} setting existed, so it shows > 60 for now. The > {0} version comes with the next update (every 5 minutes in market hours, 16:30 after the close).",
                { 0: r5 },
              )}
            </p>
          )}
          {!data ? (
            r.state === "offline" ? (
              <p className="border-t px-4 py-6 text-sm text-loss">{r.error}</p>
            ) : (
              <>
                <p role="status" className="sr-only">{tt("Loading…")}</p>
                <ListSkeleton />
              </>
            )
          ) : data.loading ? (
            <p className="border-t px-4 py-6 text-sm text-muted-foreground">
              {tt(
                "The server is building the board: the daily shortlist from the NIFTY 500 daily candles, then today's 5-minute candles for those stocks (under a minute). This page updates by itself.",
              )}
            </p>
          ) : !data.ok ? (
            <p className="border-t px-4 py-6 text-sm text-loss">{data.error}</p>
          ) : !shown.length ? (
            <p className="border-t px-4 py-6 text-sm text-muted-foreground">
              {deltaOn
                ? tt("No stock with a delta of at least {0}{1}.", { 0: minD, 1: deltaUnit === "delta_pct" ? "%" : " ₹" })
                : tt("No stock right now.")}
            </p>
          ) : (
            <div ref={top} className="scroll-mt-20">
              {wide ? <SignalTable {...list} sort={sort} dir={dir} tapSort={tapSort} /> : <SignalList {...list} />}
              {pages > 1 && (
                <div className="border-t px-4 py-3">
                  <Pager page={at} size={PAGE_SIZE} total={shown.length} onPage={turn} what={tt("stocks")} />
                </div>
              )}
            </div>
          )}
          <div className="border-t"><Notes>
            <div className="max-w-[80ch] space-y-3 px-4 pb-4 text-xs leading-relaxed text-muted-foreground">
              <p>
                {tt(
                  "NIFTY 500 stocks whose monthly, weekly, daily and 5-minute RSI 14 are all above 60 (the switch can lower the 5-minute bar to 55), with the day's open above ₹200. The monthly, weekly and daily RSI are read live, the unfinished candle closing at the price now, as a chart shows them; the 5-minute RSI on the last finished candle. Each signal has an entry, SL and target, with how often past signals reached each. Watch only: nothing here is traded.",
                )}
              </p>
              <p>
                {tt(
                  "Shortlist: monthly, weekly and daily RSI all at least {0} at yesterday's close (built once a day), so a stock crossing {1} today is still caught. \"Since\": the 5-minute candle from which all four have stayed above {1}; \"first\": the first one today. Entry: that candle's close; SL: 0.05 below the lowest low of the 15 minutes up to it; target: 2 × the risk (SL and target in one candle count as SL). Odds: how often this rule's past signals of the same time of day and stop size reached the target or the SL first (hover for the details); history, not a forecast. Shown only, never traded.",
                  { 0: data?.rules?.pre ?? 55, 1: level },
                )}
              </p>
              {data?.ok && data.live && (data.live.n ?? 0) > 0 && (
                <p>
                  {tt(
                    "Live feed ({0}): {1} candles from Groww's stream checked against Yahoo's today · closes exact {2}% (within 0.05%: {3}%) · highs {4}% and lows {5}% within 0.05% · the 5-minute RSI test the same {6}%",
                    {
                      0: data.live.mode === "live" ? tt("in use") : tt("shadow, the board still uses Yahoo"),
                      1: data.live.n,
                      2: data.live.close_exact,
                      3: data.live.close_near,
                      4: data.live.high_near,
                      5: data.live.low_near,
                      6: data.live.rsi_same,
                    },
                  )}
                </p>
              )}
            </div>
          </Notes></div>
        </section>

        <div className={cn("min-w-0 space-y-5", tab === "signals" && "max-[1359px]:hidden")}>
          <div className={only("bucket")}>
            <MyBucket bucket={bucket} rows={rows} ready={!!data?.rows} pulse={pulse} funds={funds} level={level} level5={level5} />
          </div>
          <div className={only("picks")}>
            <MorningPicks picks={data?.picks} session={data?.session} bucket={bucket} pulse={pulse} />
          </div>
        </div>
      </div>

      {PAPER_BOOKS && data?.ok && !data.book?.off && <RecordBook book={data.book} />}
      </div>

      {/* Mr. Green's window is in the layout now (every page): components/mr-green.tsx MrGreenEverywhere */}
      <div aria-hidden className="h-28" />{/* room under the table, so his window never sits on the last row */}
    </>
  );
}
