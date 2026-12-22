import { ArrowDown, ArrowUp, Info } from "lucide-react";
import { useState } from "react";

import { Panel } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { FIELD_LABEL, Segmented, StockLink } from "@/components/mc";
import { type Green } from "@/components/mr-green";
import { type Book, RecordBook } from "@/components/rsi60-book";
import { MyBucket } from "@/components/rsi60-bucket";
import { MorningPicks, type Picks } from "@/components/rsi60-picks";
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
import { useBucket } from "@/lib/bucket";
import { LEVERAGE, sizeFor, useGrowwFunds } from "@/lib/funds";
import { ManualTrades, PlaceButtons } from "@/components/place-order";
import type { Pulse } from "@/lib/scanner";
import { pct, price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/*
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
const LEVEL_FIELDS = ["all", "since", "first", "miss", "entry", "sl", "target", "risk_pct", "hit", "hit_at", "r_now",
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

/** The table's columns: label, the sort it sets on a tap, alignment. */
const COLUMNS: [string, Sort, string?][] = [
  ["#", "rsi"],
  ["Stock", "sym"],
  ["Open", "open", "text-right"],
  ["Now", "now", "text-right"],
  ["Monthly", "rsi_m", "text-right"],
  ["Weekly", "rsi_w", "text-right"],
  ["Daily", "rsi_d", "text-right"],
  ["5-min", "rsi_5", "text-right"],
  ["Since", "since"],
  ["Entry", "entry", "text-right"],
  ["SL", "sl", "text-right"],
  ["Target", "target", "text-right"],
  ["Odds", "odds", "text-right"],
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

function Rsi({ v, level }: { v: number; level: number }) {
  return (
    <span className={cn("tabular-nums", v > level ? "text-gain font-semibold" : "text-muted-foreground")}>
      {v.toFixed(1)}
    </span>
  );
}

export function Rsi60() {
  // every minute: the droplet saves the board every 5 minutes in market hours (user, 18 Dec 2026), so the page is
  // at most ~6 minutes behind the last finished candle
  const r = usePoll<Rsi60Response>("/api/rsi60/live", POLL_MS);
  const data = dataOf(r);
  // the last price every 20 s (user, 21 Dec 2026): the publisher's pulse now carries the board's stocks too
  const pulse = dataOf(usePoll<Pulse>("/api/orb/pulse", 20_000, false));
  const livePx = !!pulse && pulse.day === data?.session;
  // the owner's Groww intraday balance (user, 22 Dec 2026: "add quantity as per current groww account"): shares for a
  // fifth of it (the record book's 5 slots); null for anyone else
  const funds = useGrowwFunds();
  // the stocks the user ticked in the list (user, 23 Dec 2026): a small card beside the heading
  const bucket = useBucket();
  const [view, setView] = useState<View>("all");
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
      (!deltaOn || (delta(x, deltaUnit) ?? -Infinity) >= minD),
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
  const sortLabel = COLUMNS.find(([, k]) => k === sort)?.[0];
  const near = rows.filter((x) => !x.all && x.miss.length === 1).length;

  return (
    <>
      <Hero
        bold={tt("RSI 60,")}
        light={tt("every timeframe.")}
        aside={<MyBucket bucket={bucket} rows={rows} ready={!!data?.rows} pulse={pulse} funds={funds} level={level} level5={level5} />}
      >
        {tt(
          "NIFTY 500 stocks whose monthly, weekly, daily and 5-minute RSI 14 are all above 60 (the switch can lower the 5-minute bar to 55), with the day's open above ₹200. The monthly, weekly and daily RSI are read live, the unfinished candle closing at the price now, as a chart shows them; the 5-minute RSI on the last finished candle. Each signal has an entry, SL and target, with how often past signals reached each. Watch only: nothing here is traded.",
        )}
      </Hero>

      <MorningPicks picks={data?.picks} session={data?.session} bucket={bucket} pulse={pulse} />

      <Panel
        eyebrow={
          data?.session
            ? tt("{0} · {1} of {2} on today's shortlist pass · checked {3}", {
                0: data.session,
                1: passing ?? 0,
                2: data.shortlist ?? 0,
                3: data.computed ?? "—",
              }) +
              (livePx ? ` · ${tt("prices live {0}", { 0: pulse.at })}` : "") +
              (funds?.mis_available
                ? ` · ${tt("Groww {0} × 5 = {1} intraday → {2} a stock", {
                    0: price(funds.mis_available),
                    1: price(funds.mis_available * LEVERAGE),
                    2: price((funds.mis_available * LEVERAGE) / 5),
                  })}`
                : "")
            : tt("Watch only")
        }
        title={tt("Stocks above 60 on every timeframe")}
        nav={false}
      >
        {/* the owner's real orders placed from this board today (Place / Instant on a passing row) */}
        {funds && <ManualTrades />}
        {/* the controls: their own row under the title (they don't fit beside it) */}
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-xl bg-muted/40 p-3">
            <Segmented<View>
              value={view}
              onChange={setView}
              label={tt("Show")}
              options={[
                ["all", r5 !== "60" ? tt("All pass ({0})", { 0: passing ?? 0 }) : tt("All four > 60 ({0})", { 0: passing ?? 0 })],
                ["near", tt("One short ({0})", { 0: near })],
                ["list", tt("Whole shortlist ({0})", { 0: rows.length })],
              ]}
            />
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
                  className="h-8 w-20 tabular-nums"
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
            <Segmented<Sort>
              value={sort}
              onChange={(v) => setSort(v)}
              label={tt("Sort")}
              options={[
                ["rsi", tt("5-min RSI")],
                ["delta_pct", tt("Delta %")],
                ["delta_rs", tt("Delta ₹")],
                // a column chosen by tapping its header: shown here too, with its direction
                ...(sort !== "rsi" && sort !== "delta_pct" && sort !== "delta_rs" && sortLabel
                  ? ([[sort, `${tt(sortLabel)} ${dir === "asc" ? "↑" : "↓"}`]] as const)
                  : []),
              ]}
            />
          </div>
        {no55 && (
          <p className="text-xs text-loss">
            {tt(
              "This saved board is from before the 5-minute > {0} setting existed, so it shows > 60 for now. The > {0} version comes with the next update (every 5 minutes in market hours, 16:30 after the close).",
              { 0: r5 },
            )}
          </p>
        )}
        {!data ? (
          <p className="text-xs text-muted-foreground">
            {r.state === "offline" ? r.error : tt("Loading…")}
          </p>
        ) : data.loading ? (
          <p className="text-xs text-muted-foreground">
            {tt(
              "The server is building the board: the daily shortlist from the NIFTY 500 daily candles, then today's 5-minute candles for those stocks (under a minute). This page updates by itself.",
            )}
          </p>
        ) : !data.ok ? (
          <p className="text-xs text-loss">{data.error}</p>
        ) : !shown.length ? (
          <p className="text-xs text-muted-foreground">
            {deltaOn
              ? tt("No stock with a delta of at least {0}{1}.", { 0: minD, 1: deltaUnit === "delta_pct" ? "%" : " ₹" })
              : tt("No stock right now.")}
          </p>
        ) : (
          <>
            <p className="text-[0.7rem] text-muted-foreground">
              {tt(
                "Shortlist: monthly, weekly and daily RSI all at least {0} at yesterday's close (built once a day), so a stock crossing {1} today is still caught. \"Since\": the 5-minute candle from which all four have stayed above {1}; \"first\": the first one today. Entry: that candle's close; SL: 0.05 below the lowest low of the 15 minutes up to it; target: 2 × the risk (SL and target in one candle count as SL). Odds: how often this rule's past signals of the same time of day and stop size reached the target or the SL first (hover for the details); history, not a forecast. Shown only, never traded.",
                { 0: data.rules?.pre ?? 55, 1: level },
              )}
            </p>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="eyebrow h-7 w-8" title={tt("Tick a stock to put it in my bucket")}>
                      <span className="sr-only">{tt("My bucket")}</span>
                    </TableHead>
                    {COLUMNS.map(([h, key, cls]) => {
                      const on = sort === key;
                      const Arrow = dir === "asc" ? ArrowUp : ArrowDown;
                      return (
                        <TableHead
                          key={h}
                          className={cn("eyebrow h-7 whitespace-nowrap", cls)}
                          aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : "none"}
                        >
                          <button
                            type="button"
                            onClick={() => tapSort(key)}
                            title={tt(key === "now" ? "Sort by today's % change" : key === "odds" ? "Sort by the odds of the target first" : "Sort by this column")}
                            className={cn(
                              "inline-flex items-center gap-0.5 hover:text-foreground",
                              on && "text-foreground",
                            )}
                          >
                            {tt(h)}
                            {on && <Arrow className="size-3" />}
                          </button>
                        </TableHead>
                      );
                    })}
                    {funds && <TableHead className="eyebrow h-7 text-right">{tt("Order")}</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((x, i) => (
                    <TableRow key={x.sym} className={cn("text-xs tabular-nums", bucket.has(x.sym) && "bg-muted/40")}>
                      <TableCell className="p-0">
                        {/* the whole cell is the target, so it is easy to tap on a phone */}
                        <label className="grid min-h-11 min-w-9 cursor-pointer place-items-center">
                          <input
                            type="checkbox"
                            checked={bucket.has(x.sym)}
                            onChange={() => bucket.toggle(x.sym, x.name, x.now)}
                            aria-label={tt("{0} in my bucket", { 0: x.sym })}
                            className="size-4 cursor-pointer accent-[var(--foreground)]"
                          />
                        </label>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{i + 1}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StockLink sym={x.sym} />
                        <span className="block max-w-[14rem] truncate text-[0.65rem] text-muted-foreground">
                          {x.name}
                        </span>
                      </TableCell>
                      <TableCell
                        className={cn("text-right", x.open > (data.rules?.min_open ?? 200) ? "" : "text-loss")}
                      >
                        {price(x.open)}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {price(x.now)}
                        <span className={cn("block text-[0.65rem]", x.chg >= 0 ? "text-gain" : "text-loss")}>
                          {pct(x.chg)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Rsi v={x.rsi_m} level={level} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Rsi v={x.rsi_w} level={level} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Rsi v={x.rsi_d} level={level} />
                      </TableCell>
                      <TableCell className="text-right">
                        <Rsi v={x.rsi_5} level={level5} />
                        <RsiTrend s={x.spark} level={level5} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[0.7rem]">
                        {x.all ? (
                          <>
                            {x.since}
                            {x.first && x.first !== x.since && (
                              <span className="block text-muted-foreground">
                                {tt("first {0}", { 0: x.first })}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-muted-foreground">
                            {tt("not: {0}", { 0: x.miss.map((m) => tt(MISS[m] ?? m)).join(", ") })}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        {x.all && x.entry != null ? price(x.entry) : "—"}
                        {x.all && x.risk_pct != null && (
                          <span className="block text-[0.65rem] text-muted-foreground">
                            {tt("risk {0}%", { 0: x.risk_pct })}
                          </span>
                        )}
                        {x.all && x.entry != null && (() => {
                          const q = sizeFor(funds, x.entry, x.sl);
                          if (!q) return null;
                          return (
                            <span
                              className={cn("block text-[0.65rem] font-medium", q.slot ? "text-foreground" : "text-loss")}
                              title={tt(
                                "Intraday at 5× (balance {0}): a fifth of the buying power, {1} shares for {2} of stock, {3} lost at the SL. With all of it: {4} shares. The droplet checks Groww's exact margin before an order.",
                                {
                                  0: price(q.bal),
                                  1: q.slot,
                                  2: price(q.cost),
                                  3: q.risk != null ? price(q.risk) : "—",
                                  4: q.max,
                                },
                              )}
                            >
                              {q.slot
                                ? tt("qty {0} · max {1}", { 0: q.slot, 1: q.max })
                                : tt("too costly for a slot · max {0}", { 0: q.max })}
                            </span>
                          );
                        })()}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap text-loss">
                        {x.all && x.sl != null ? price(x.sl) : "—"}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <span className="text-gain">{x.all && x.target != null ? price(x.target) : "—"}</span>
                        {x.orb2 && <OrbInfo o={x.orb2} />}
                        {x.all && x.entry != null && x.target != null && (
                          <span className="block text-[0.65rem] text-gain">
                            {tt("+{0} from entry ({1})", {
                              0: price(Math.round((x.target - x.entry) * 100) / 100),
                              1: pct((100 * (x.target - x.entry)) / x.entry),
                            })}
                          </span>
                        )}
                        {x.all && x.entry != null && (
                          <span
                            className={cn(
                              "block text-[0.65rem]",
                              x.hit === "target" ? "text-gain" : x.hit === "sl" ? "text-loss" : "text-muted-foreground",
                            )}
                          >
                            {x.hit === "target"
                              ? tt("target hit {0}", { 0: x.hit_at ?? "" })
                              : x.hit === "sl"
                                ? tt("SL hit {0}", { 0: x.hit_at ?? "" })
                                : tt("open · {0}R now", { 0: (x.r_now ?? 0).toFixed(2) })}
                          </span>
                        )}
                      </TableCell>
                      <TableCell
                        className="text-right whitespace-nowrap"
                        title={
                          x.all && x.p_n != null
                            ? tt(
                                "{0} past signals ({1}, last {2} sessions): target first {3}%, SL first {4}%, neither by the close {5}%; average {6}R before charges",
                                {
                                  0: x.p_n,
                                  1: x.p_basis ?? "",
                                  2: x.p_sessions ?? "—",
                                  3: Math.round((x.p_target ?? 0) * 100),
                                  4: Math.round((x.p_sl ?? 0) * 100),
                                  5: Math.round((x.p_none ?? 0) * 100),
                                  6: (x.p_avg_r ?? 0).toFixed(2),
                                },
                              )
                            : undefined
                        }
                      >
                        {x.all && x.p_target != null ? (
                          <>
                            <span className="text-gain">{tt("target {0}%", { 0: Math.round(x.p_target * 100) })}</span>
                            <span className="block text-[0.65rem] text-loss">
                              {tt("SL {0}%", { 0: Math.round((x.p_sl ?? 0) * 100) })}
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      {funds && (
                        <TableCell className="text-right whitespace-nowrap">
                          {x.all && x.entry != null && x.sl != null && x.target != null && !x.hit ? (
                            <PlaceButtons s={{ sym: x.sym, entry: x.entry, sl: x.sl, target: x.target, now: x.now }} funds={funds} />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Panel>

      {data?.ok && data.live && (data.live.n ?? 0) > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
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
      {data?.ok && <RecordBook book={data.book} />}

      {/* Mr. Green's window is in the layout now (every page): components/mr-green.tsx MrGreenEverywhere */}
      <div aria-hidden className="h-28" />{/* room under the table, so his window never sits on the last row */}
    </>
  );
}
