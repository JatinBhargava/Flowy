import { AnimatePresence, motion } from "motion/react";
import { RuleExplainer } from "@/components/rule-diagram"
import { ChevronDown, ExternalLink, RefreshCw } from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";

import { Ohlc } from "@/components/charts/ohlc";
import { Signed, Stagger, rise } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { FIELD, FIELD_LABEL, RsiBar, Segmented, Tile } from "@/components/mc";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { dataOf, fetchJson, usePoll } from "@/lib/api";
import { useLastPrices } from "@/lib/pulse";
import { pct, price } from "@/lib/format";
import { fromLow, rsiWords, type RiseRule } from "@/lib/rsi";
import { indexMatches, useIndexIntraday } from "@/lib/indices";
import { cn } from "@/lib/utils";
import {
  FRESH_MS,
  age,
  fetchCached,
  load as loadSaved,
  save,
} from "@/lib/store";

import { tt } from "@/lib/i18n"
/*
 * aitrader/gfs15.py: the MTF pullback RSI setup on monthly / weekly / daily candles, timed with a 15-minute RSI cross.
 *   BUY   monthly RSI > 60, weekly > 60, daily 35–45; 15m RSI 14 crosses above its RMA 14 → buy the next 15m open
 *   SELL  the mirror: monthly < 40, weekly < 40, daily 55–65; 15m RSI crosses below → short
 *   RSI 60 exit: a daily close with RSI above 60 (short: below 40)
 */

type State =
  | "buy"
  | "sell"
  | "setup_below"
  | "setup_above"
  | "ssetup_below"
  | "ssetup_above"
  | "near"
  | "snear"
  | "trend"
  | "strend"
  | "none";

interface Signal {
  exit: string;
  day: string;
  time: string;
  side: "long" | "short";
  entry: number;
  now: number;
  ret: number;
  d: number;
  open?: boolean; // still running (the RSI 60 exit has not come yet)
}

/**
 * Stops for the board's plan, with the RSI 60 exit (sell after a daily close with RSI above 60). Backtest 2020–26, buy
 * setups with daily RSI 35–45, 222 F&O stocks, ₹2L in 5 slots (runs/gfs15_stops.py): every stop lowers the result, the
 * tighter the worse, because these pullbacks often dip further before the RSI exit comes.
 */
const STOPS = [
  { pct: 0, label: tt("None"), avg: 3.99, final: 825836, hit: 0 },
  { pct: 20, label: "20%", avg: 3.4, final: 703147, hit: 11 },
  { pct: 15, label: "15%", avg: 3.07, final: 493459, hit: 17 },
  { pct: 10, label: "10%", avg: 2.1, final: 367346, hit: 30 },
] as const;
type StopPct = (typeof STOPS)[number]["pct"];
const TYPICAL_WIN = 7.7; // % the average winning trade made at the RSI 60 exit (the exit is the daily RSI, not a price)

interface GfsPlan {
  kind: "new" | "open" | "wait"; // signal on the last candle · trade running since an earlier signal · setup, no cross yet
  side: "long" | "short";
  entry: number;
  sl: number | null;
  target: number;
  since?: string;
  ret?: number;
}

function gfsPlan(r: LiveRow, stop: StopPct): GfsPlan | null {
  const last = r.signals
    .filter((s) => s.exit === "d60")
    .sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time))
    .at(-1);
  let p: Omit<GfsPlan, "sl" | "target"> | null = null;
  if (r.state === "buy" || r.state === "sell")
    p = {
      kind: "new",
      side: r.state === "buy" ? "long" : "short",
      entry: r.close,
    };
  else if (last?.open)
    p = {
      kind: "open",
      side: last.side,
      entry: last.entry,
      since: `${last.day.slice(5)} ${last.time.slice(-5)}`,
      ret: last.ret,
    };
  else if (r.state === "setup_below" || r.state === "setup_above")
    p = { kind: "wait", side: "long", entry: r.close };
  else if (r.state === "ssetup_below" || r.state === "ssetup_above")
    p = { kind: "wait", side: "short", entry: r.close };
  if (!p) return null;
  const sg = p.side === "short" ? -1 : 1;
  return {
    ...p,
    sl: stop ? p.entry * (1 - (sg * stop) / 100) : null,
    target: p.entry * (1 + (sg * TYPICAL_WIN) / 100),
  };
}

/** Entry · SL · target in one compact cell. */
function PlanCell({ p, ix }: { p: GfsPlan | null; ix?: boolean }) {
  if (!p) return <span className="text-muted-foreground">—</span>;
  const f = (v: number) =>
    ix ? v.toLocaleString("en-IN", { maximumFractionDigits: 0 }) : price(v);
  const buy = p.side === "long";
  return (
    <div
      className={cn(
        "grid grid-cols-[auto_auto] gap-x-2 text-[0.7rem] leading-tight tabular-nums",
        p.kind === "wait" && "text-muted-foreground",
      )}
    >
      <span className="opacity-70">
        {p.kind === "wait"
          ? buy
            ? tt("Buy ≈")
            : tt("Sell ≈")
          : p.kind === "open"
            ? tt("Bought")
            : buy
              ? tt("Buy")
              : tt("Sell")}
        {p.kind === "open" && !buy && tt(" (short)")}
      </span>
      <span className="font-semibold">{f(p.entry)}</span>
      <span className="opacity-70">{tt("SL")}</span>
      <span className="text-loss">{p.sl == null ? "none" : f(p.sl)}</span>
      <span className="opacity-70">{tt("Target ≈")}</span>
      <span className="text-gain">{f(p.target)}</span>
    </div>
  );
}

export interface LiveRow {
  is_index?: boolean; // NIFTY / BANK / FIN (aitrader/index_intraday.py)
  passes?: boolean; // indices only: whether it would pass the page's filters
  sym: string;
  name: string;
  time: string;
  day: string;
  close: number;
  m: number | null;
  w: number | null;
  d: number | null;
  d_prev: number | null;
  rsi: number;
  ma: number;
  state: State;
  trend: boolean;
  strend: boolean;
  signals: Signal[];
  today: boolean;
  spark: [(number | null)[], (number | null)[]];
  spark_setup: boolean[];
  spark_ssetup?: boolean[];
}
interface Live {
  ok: boolean;
  error?: string;
  loading?: boolean; // the server is building the board for the first time (LiveCache)
  waited?: number;
  refreshing?: boolean; // a background refresh is running; this answer is the previous one
  age?: number; // seconds since this board was computed
  computed?: string;
  source: string;
  as_of: string;
  rows: LiveRow[];
  missing: string[];
  daily_to: string;
}

// aitrader/web/gfs15.html STATE / RANK
const STATE: Record<State, { label: string; rank: number; dot: string }> = {
  buy: { label: tt("Buy now"), rank: 0, dot: "bg-gain" },
  sell: { label: tt("Sell now"), rank: 1, dot: "bg-loss" },
  setup_below: {
    label: tt("Buy setup · RSI under MA"),
    rank: 2,
    dot: "bg-mustard",
  },
  ssetup_above: {
    label: tt("Sell setup · RSI over MA"),
    rank: 3,
    dot: "bg-mustard",
  },
  setup_above: { label: tt("Buy setup · RSI over MA"), rank: 4, dot: "bg-mustard" },
  ssetup_below: {
    label: tt("Sell setup · RSI under MA"),
    rank: 5,
    dot: "bg-mustard",
  },
  near: { label: tt("Near buy (daily 45–52)"), rank: 6, dot: "bg-tan" },
  snear: { label: tt("Near sell (daily 48–55)"), rank: 7, dot: "bg-tan" },
  trend: { label: tt("Up-trend only"), rank: 8, dot: "bg-olive" },
  strend: { label: tt("Down-trend only"), rank: 9, dot: "bg-olive" },
  none: { label: "—", rank: 10, dot: "bg-muted-foreground/40" },
};
const SETUP: State[] = [
  "buy",
  "sell",
  "setup_below",
  "setup_above",
  "ssetup_below",
  "ssetup_above",
];
const BUYISH: State[] = ["buy", "setup_below", "setup_above", "near", "trend"];
const SELLISH: State[] = [
  "sell",
  "ssetup_below",
  "ssetup_above",
  "snear",
  "strend",
];

// The server keeps the live board in memory (LiveCache) and rebuilds it at most every 15 minutes in market hours, hourly
// otherwise. The page keeps the last answer in memory and in the browser's store, so a reload shows it without a download.
let liveCache: { at: number; data: Live } | null = null;
const LIVE_KEY = "gfs15:live";

const marketHours = () => {
  const d = new Date();
  const m = d.getHours() * 60 + d.getMinutes();
  return d.getDay() >= 1 && d.getDay() <= 5 && m >= 555 && m <= 935;
};

export function Gfs15() {
  const [live, setLive] = useState<Live | undefined>(liveCache?.data);
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState<"setup" | "near" | "trend" | "all">("trend");
  const [side, setSide] = useState<"both" | "long" | "short">("both");
  const [stop, setStop] = useState<StopPct>(() => {
    const v = Number(localStorage.getItem("gfs15:stop") ?? 20);
    return (STOPS.find((x) => x.pct === v)?.pct ?? 20) as StopPct;
  });
  useEffect(() => localStorage.setItem("gfs15:stop", String(stop)), [stop]);
  const [q, setQ] = useState("");
  const [auto, setAuto] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  // 15m RSI moving up from its last lowest point (lib/rsi.ts), on the 50 candles each row carries
  const [riseOn, setRiseOn] = useState(true);
  const [riseRule, setRiseRule] = useState<
    Required<Pick<RiseRule, "lookback" | "minRise" | "count" | "higherLows">>
  >({
    lookback: 49,
    minRise: 3,
    count: 3,
    higherLows: true,
  });

  const [waited, setWaited] = useState<number | null>(null);
  const timer = useRef<number | undefined>(undefined);

  // force = ask the server to rebuild now (it answers at once with the board it has, marked "refreshing")
  const load = useCallback(async (force = false) => {
    window.clearTimeout(timer.current);
    setBusy(true);
    try {
      const d = await fetchJson<Live>(
        `/api/gfs15/live${force ? "?force=1" : ""}`,
        {},
        30_000,
      );
      if (d.loading) {
        // first build after a server start: ask again in 5 s
        setWaited(d.waited ?? 0);
        timer.current = window.setTimeout(() => load(), 5000);
        return;
      }
      setWaited(null);
      if (d.ok) {
        liveCache = { at: Date.now(), data: d };
        void save(LIVE_KEY, d);
      }
      setLive(d);
      // a refresh is running in the background: pick up its result when it lands
      if (d.refreshing) timer.current = window.setTimeout(() => load(), 15_000);
    } catch (e) {
      setWaited(null);
      setLive((prev) =>
        prev?.ok
          ? prev
          : ({
              ok: false,
              error: e instanceof Error ? e.message : String(e),
            } as Live),
      );
    } finally {
      setBusy(false);
    }
  }, []);

  // on open: the board in memory or saved in the browser, at once; a download only when it is older than 15 minutes
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (liveCache && Date.now() - liveCache.at < FRESH_MS) return;
      const saved = liveCache ? undefined : await loadSaved<Live>(LIVE_KEY);
      if (!alive) return;
      if (saved) {
        liveCache = { at: saved.at, data: saved.value };
        setLive(saved.value);
        if (age(saved) < FRESH_MS) return;
      }
      void load();
    })();
    return () => {
      alive = false;
      window.clearTimeout(timer.current);
    };
  }, [load]);
  // every 15 minutes in market hours (one new 15-minute candle each time)
  useEffect(() => {
    if (!auto) return;
    // the server refreshes on its own schedule; this just picks up its latest board
    const id = window.setInterval(() => marketHours() && load(), 900_000);
    return () => window.clearInterval(id);
  }, [auto, load]);

  const ixR = useIndexIntraday<LiveRow>();
  const ixRows = dataOf(ixR)?.gfs15 ?? [];

  const rows = useMemo(() => {
    if (!live?.ok) return { ix: [] as LiveRow[], stocks: [] as LiveRow[] };
    const allow: State[] | null =
      keep === "setup"
        ? SETUP
        : keep === "near"
          ? [...SETUP, "near", "snear"]
          : keep === "trend"
            ? [...SETUP, "near", "snear", "trend", "strend"]
            : null;
    const passes = (r: LiveRow) =>
      (!allow || allow.includes(r.state)) &&
      (side === "both" ||
        (side === "long"
          ? BUYISH.includes(r.state) || r.state === "none"
          : SELLISH.includes(r.state) || r.state === "none")) &&
      (!riseOn || fromLow(r.spark[0], riseRule)?.rising === true);
    const order = (a: LiveRow, b: LiveRow) =>
      STATE[a.state].rank - STATE[b.state].rank ||
      (a.strend ? (b.d ?? 0) - (a.d ?? 0) : (a.d ?? 0) - (b.d ?? 0));
    // indices in their own section: all three always (only the search narrows them), each saying whether it passes the
    // filters; search understands "BANKNIFTY", "FINNIFTY", "index"
    const ix = ixRows
      .filter((r) => indexMatches(q, r.sym))
      .map((r) => ({ ...r, passes: passes(r) }));
    return {
      ix,
      stocks: live.rows
        .filter((r) => (!q || r.sym.includes(q)) && passes(r))
        .sort(order),
    };
  }, [live, ixRows, keep, side, q, riseOn, riseRule]);

  const count = (...s: State[]) =>
    live?.rows?.filter((r) => s.includes(r.state)).length ?? 0;
  const today = (live?.rows ?? []).flatMap((r) =>
    r.signals
      .filter((s) => s.exit === "d60" && s.day === r.day)
      .map((s) => ({ ...s, sym: r.sym })),
  );
  const last = live?.ok
    ? live.rows.reduce(
        (a, r) => (r.day + " " + r.time > a ? r.day + " " + r.time : a),
        "",
      )
    : "";

  return (
    <>
      <Hero bold={tt("MTF pullback,")} light={tt("timed.")}>
        {tt("Buy when monthly and weekly RSI are both above 60 and daily RSI has pulled back to 35–45, then wait for the 15-minute RSI to cross above its RMA 14 and buy the next 15-minute open; sell after a daily close with RSI above 60. Selling is the mirror (below 40, daily 55–65). The backtest below says how much of the result the 15-minute timing adds.")}
      </Hero>

      <section className="mc-card mb-4 flex flex-wrap items-end gap-x-3 gap-y-3 px-3.5 py-3">
        <Segmented
          id="keep"
          label={tt("Show")}
          value={keep}
          onChange={setKeep}
          options={
            [
              ["setup", tt("Setups")],
              ["near", tt("+ near")],
              ["trend", tt("+ trend only")],
              ["all", tt("All")],
            ] as const
          }
        />
        <Segmented
          id="side"
          label={tt("Side")}
          value={side}
          onChange={setSide}
          options={
            [
              ["both", tt("Both")],
              ["long", tt("Buy")],
              ["short", tt("Sell")],
            ] as const
          }
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <div>
              <Segmented
                id="stop"
                label={tt("Stop loss")}
                value={String(stop)}
                onChange={(v) => setStop(Number(v) as StopPct)}
                options={STOPS.map((x) => [String(x.pct), x.label] as const)}
              />
            </div>
          </TooltipTrigger>
          <TooltipContent className="max-w-80 px-3 py-2 text-xs leading-snug">
            <p className="font-semibold">
              {tt("Stop below the entry, with the RSI 60 exit (sell after a daily close with RSI above 60).")}
            </p>
            <table className="w-full tabular-nums">
              <thead className="opacity-70">
                <tr>
                  <th className="text-left font-normal">{tt("Stop")}</th>
                  <th className="text-right font-normal">{tt("Avg a trade")}</th>
                  <th className="text-right font-normal">{tt("Stopped")}</th>
                  <th className="text-right font-normal">{tt("₹2L became")}</th>
                </tr>
              </thead>
              <tbody>
                {STOPS.map((x) => (
                  <tr
                    key={x.pct}
                    className={x.pct === stop ? "font-semibold" : ""}
                  >
                    <td>{x.label}</td>
                    <td className="text-right">+{x.avg.toFixed(2)}%</td>
                    <td className="text-right">{x.hit}%</td>
                    <td className="text-right">
                      ₹{(x.final / 1e5).toFixed(2)}L
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="opacity-80">
              {tt("Backtest 2020–26, buy setups, 222 F&O stocks, ₹2L in 5 slots. Every stop costs profit (a 5% stop with a 15% target: ₹2.36L), so 20% is a disaster stop, not a tight one. Target ≈ the typical winning exit (+")}{TYPICAL_WIN}{tt("%); the real exit is the daily RSI. Sell setups lost money with every exit tested.")}
            </p>
          </TooltipContent>
        </Tooltip>
        <div className="w-28 space-y-1">
          <label htmlFor="g15-q" className={FIELD_LABEL}>
            {tt("Symbol")}
          </label>
          <Input
            id="g15-q"
            value={q}
            placeholder={tt("Search")}
            onChange={(e) => setQ(e.target.value.toUpperCase())}
            className={FIELD}
          />
        </div>
        <div className={cn("flex flex-wrap items-end gap-2", !riseOn && "opacity-50")}>
          <div className="space-y-1">
            <span className={FIELD_LABEL}>{tt("15m RSI up from lows")}</span>
            <Switch
              checked={riseOn}
              onCheckedChange={setRiseOn}
              aria-label={tt("15m RSI rising from its last low")}
              className="mb-1.5 block"
            />
          </div>
          {(
            [
              ["count", tt("Lows"), 1, 5],
              ["lookback", tt("In bars"), 5, 49],
              ["minRise", tt("Up ≥"), 0, 50],
            ] as const
          ).map(([k, label, min, max]) => (
            <div key={k} className="w-14 space-y-1">
              <label htmlFor={`g15-${k}`} className={FIELD_LABEL}>
                {label}
              </label>
              <Input
                id={`g15-${k}`}
                type="number"
                min={min}
                max={max}
                value={riseRule[k]}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v))
                    setRiseRule({
                      ...riseRule,
                      [k]: Math.max(
                        min,
                        Math.min(max, k === "minRise" ? v : Math.round(v)),
                      ),
                    });
                }}
                className={cn(
                  FIELD,
                  "px-2 text-right font-medium tabular-nums",
                )}
              />
            </div>
          ))}
          <label
            className="mb-1.5 flex items-center gap-1.5 text-xs"
            title={tt("Each of the last lows higher than the one before")}
          >
            <Switch
              checked={riseRule.higherLows}
              onCheckedChange={(v) =>
                setRiseRule({ ...riseRule, higherLows: v })
              }
            />{" "}
            {tt("Higher lows")}
          </label>
        </div>
        <p className="self-center text-[0.7rem] text-muted-foreground">
          {live?.ok
            ? `${live.source === "groww" ? "Groww" : "Yahoo"} · last 15m candle ${last.slice(11)} on ${last.slice(0, 10)} · daily to ${live.daily_to} · candles fetched ${live.as_of}` +
              (live.computed ? ` · board built ${live.computed}` : "") +
              (live.refreshing ? " · refreshing in the background" : "")
            : ""}
        </p>
        <div className="mb-0.5 ml-auto flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-[0.7rem] text-muted-foreground">
            <Switch checked={auto} onCheckedChange={setAuto} /> {tt("Every 15 min, market hours")}
          </label>
          <button
            onClick={() => load(true)}
            disabled={busy || waited != null}
            className="font-heading flex items-center gap-1.5 rounded-full border border-[var(--outline)] bg-foreground px-3.5 py-1.5 text-xs font-bold text-background shadow-sm disabled:opacity-70"
          >
            <RefreshCw
              aria-hidden
              className={cn(
                "size-3.5",
                (busy || waited != null || live?.refreshing) && "animate-spin",
              )}
            />{" "}
            {waited != null
              ? tt("Loading…")
              : live?.refreshing
                ? tt("Refreshing…")
                : tt("Refresh")}
          </button>
        </div>
      </section>

      {waited != null && !live?.ok && (
        <Stillness>
          {tt("The server is loading today's 15-minute candles for every F&O stock (")}
          {waited} {tt("s so far; usually 1–3 minutes, longer if Groww is rate-limiting). This page checks every 5 seconds.")}
        </Stillness>
      )}
      {busy && waited == null && !live && (
        <Stillness>{tt("Asking the server…")}</Stillness>
      )}
      {live && !live.ok && (
        <div className="mc-card mb-4 border-dashed px-4 py-3 text-sm">
          {tt("Could not load the live board:")} {live.error}
        </div>
      )}

      {live?.ok && (
        <Stagger className="flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {[
              {
                v: count("buy"),
                k: tt("Buy now"),
                n: "15m cross on the latest candle",
              },
              {
                v: count("setup_below", "setup_above"),
                k: tt("Buy setups"),
                n: "M & W > 60, daily 35–45",
              },
              { v: count("sell"), k: tt("Sell now"), n: "mirror cross, F&O" },
              {
                v: count("ssetup_below", "ssetup_above"),
                k: tt("Sell setups"),
                n: "M & W < 40, daily 55–65",
              },
              {
                v: live.rows.filter((r) => r.trend).length,
                k: tt("Up-trend"),
                n: `${live.rows.filter((r) => r.strend).length} in a down-trend`,
              },
            ].map((t) => (
              <motion.div key={t.k} variants={rise}>
                <Tile value={t.v} label={t.k} note={t.n} />
              </motion.div>
            ))}
          </div>

          {today.length > 0 && (
            <motion.div variants={rise}>
              <Panel eyebrow={tt("Paper only · RSI 60 exit")} title={tt("Signals today")}>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {today.map((s) => (
                    <div
                      key={s.sym + s.time}
                      className="mc-card-sm px-3 py-2 text-xs"
                    >
                      <p className="font-heading text-sm font-bold">
                        {s.time.slice(-5)} {s.sym}{" "}
                        {s.side === "short" ? "SELL" : "BUY"}
                      </p>
                      <p className="tabular-nums">
                        {tt("Entry")} {price(s.entry)} {tt("· now")} {price(s.now)}{" "}
                        <Signed value={s.ret}>{pct(s.ret, 2)}</Signed>
                      </p>
                      <p className="tabular-nums">
                        {tt("SL")}{" "}
                        <span className="text-loss">
                          {stop
                            ? price(
                                s.entry *
                                  (1 -
                                    ((s.side === "short" ? -1 : 1) * stop) /
                                      100),
                              )
                            : "none"}
                        </span>{" "}
                        {tt("· target ≈")}{" "}
                        <span className="text-gain">
                          {price(
                            s.entry *
                              (1 +
                                ((s.side === "short" ? -1 : 1) * TYPICAL_WIN) /
                                  100),
                          )}
                        </span>
                      </p>
                      <p className="text-muted-foreground">
                        {tt("daily RSI")} {s.d} ·{" "}
                        {s.side === "short"
                          ? tt("cover after a daily close with RSI below 40")
                          : tt("sell after a daily close with RSI above 60")}
                      </p>
                    </div>
                  ))}
                </div>
              </Panel>
            </motion.div>
          )}

          {rows.ix.length > 0 && (
            <motion.div variants={rise}>
              <Panel
                eyebrow={tt("Indices · same rules, never backtested on indices · trade through futures or options")}
                title={tt("NIFTY, BANK NIFTY, FIN NIFTY")}
                nav={tt("Indices")}
                dot="tan"
                aside={
                  <p className="text-[0.7rem] text-muted-foreground">
                    {tt("Click a row for its 15-minute chart")}
                  </p>
                }
              >
                <RowsTable
                  rows={rows.ix}
                  open={open}
                  onOpen={setOpen}
                  rule={riseRule}
                  stop={stop}
                  first="Index"
                />
              </Panel>
            </motion.div>
          )}

          <motion.div variants={rise}>
            <Panel
              eyebrow={tt("{0} F&O stocks{1}", { 0: live.rows.length, 1: live.missing.length ? ` · ${live.missing.length} without data` : "" })}
              title={tt("{0} stocks shown", { 0: rows.stocks.length })}
              nav={tt("Stocks")}
              aside={
                <p className="text-[0.7rem] text-muted-foreground">
                  {tt("Click a row for its 15-minute chart")}
                </p>
              }
            >
              {rows.stocks.length === 0 ? (
                <Stillness>
                  {riseOn
                    ? tt("No stock in these states has its 15m RSI moving up from its last {0} lows right now. Turn the rise filter off to see them all.", { 0: riseRule.count })
                    : tt("No stock in these states right now.")}
                </Stillness>
              ) : (
                <RowsTable
                  rows={rows.stocks}
                  open={open}
                  onOpen={setOpen}
                  rule={riseRule}
                  stop={stop}
                />
              )}
              <p className="text-[0.7rem] text-muted-foreground">
                {tt("Bars: dot = RSI now; tick = the 60 (or 40) line the monthly and weekly RSI must clear; shaded = the daily RSI zone. Sparkline: 15m RSI (blue) and its RMA 14 (red, dashed); shaded candles were in a setup; mustard dots are the last RSI lows, the dashed line joins them and the solid line runs from the latest low to now (teal = rising).")}
              </p>
            </Panel>
          </motion.div>

          <motion.div variants={rise}>
            <Backtest />
          </motion.div>
        </Stagger>
      )}
      <div className="mt-6">
        <RuleExplainer rule="gfs15" title={tt("A strong stock, a short dip")}>
          {tt("Both the monthly and weekly RSI must be above 60: the stock is strong. When the daily RSI dips into 35–45, the board waits for the 15-minute RSI to turn up through its average, and buys the next candle. It sells after a day closes with the daily RSI back above 60.")}
        </RuleExplainer>
      </div>
      {!live && !busy && <Stillness>{tt("No data yet.")}</Stillness>}
    </>
  );
}

/** The board's rows: one table, used for the indices and for the stocks. Click a row for its 15-minute chart. */
function RowsTable({
  rows,
  open,
  onOpen,
  rule,
  stop,
  first = "Stock",
}: {
  rows: LiveRow[];
  open: string | null;
  onOpen: (s: string | null) => void;
  rule: RiseRule;
  stop: StopPct;
  first?: string;
}) {
  const live = useLastPrices(); // today: the price column moves with the 20-second live prices
  return (
    <div className="-mx-2 max-h-[38rem] overflow-auto">
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-card [&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
          <TableRow className="hover:bg-transparent">
            {[
              "",
              first,
              tt("Price"),
              tt("Monthly RSI"),
              tt("Weekly RSI"),
              tt("Daily RSI"),
              tt("15m RSI · MA"),
              tt("Last 50 × 15m"),
              tt("State"),
              tt("Entry · SL · target"),
              tt("Last signal"),
            ].map((h, i) => (
              <TableHead
                key={i}
                className={cn("eyebrow h-7", i === 2 && "text-right")}
              >
                {h}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            const st = STATE[r.state];
            const ls = r.signals
              .filter((s) => s.exit === "d60")
              .sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time))
              .at(-1);
            const dZone: [number, number] | undefined = r.strend
              ? [55, 65]
              : [35, 45];
            return (
              <Fragment key={r.sym}>
                <TableRow
                  onClick={() => onOpen(open === r.sym ? null : r.sym)}
                  aria-expanded={open === r.sym}
                  className={cn(
                    "cursor-pointer text-xs hover:bg-row-hover [&>td]:py-1",
                    open === r.sym && "bg-accent/40",
                  )}
                >
                  <TableCell className="w-6">
                    <motion.span
                      className="inline-block"
                      animate={{ rotate: open === r.sym ? 180 : 0 }}
                    >
                      <ChevronDown
                        aria-hidden
                        className="size-3.5 text-muted-foreground"
                      />
                    </motion.span>
                  </TableCell>
                  <TableCell>
                    <span className="font-heading font-semibold tracking-wide">
                      {r.sym}
                    </span>
                    {r.is_index && (
                      <span
                        className="ml-1.5 rounded-full bg-mustard/30 px-1.5 py-px text-[0.58rem] font-semibold tracking-wide ring-1 ring-mustard"
                        title={tt("Index: same rules, never backtested on indices; trade through futures or options")}
                      >
                        {tt("INDEX")}
                      </span>
                    )}
                    {r.is_index && (
                      <span className="ml-1 text-[0.6rem] text-muted-foreground">
                        {r.passes
                          ? tt("· passes the filters")
                          : tt("· fails the filters")}
                      </span>
                    )}
                    <p className="max-w-36 truncate text-[0.65rem] text-muted-foreground">
                      {r.name}
                    </p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.is_index
                      ? r.close.toLocaleString("en-IN", {
                          maximumFractionDigits: 2,
                        })
                      : price(live?.[r.sym] ?? r.close)}
                  </TableCell>
                  <TableCell>
                    <RsiBar
                      v={r.m}
                      tick={r.strend ? 40 : 60}
                      label={tt("Monthly RSI")}
                    />
                  </TableCell>
                  <TableCell>
                    <RsiBar
                      v={r.w}
                      tick={r.strend ? 40 : 60}
                      label={tt("Weekly RSI")}
                    />
                  </TableCell>
                  <TableCell>
                    <RsiBar v={r.d} zone={dZone} label={tt("Daily RSI")} />
                  </TableCell>
                  <TableCell className="tabular-nums whitespace-nowrap">
                    {r.rsi.toFixed(1)}{" "}
                    <span className="text-muted-foreground">
                      · {r.ma.toFixed(1)}
                    </span>{" "}
                    <span className="text-muted-foreground">
                      {r.rsi > r.ma ? "over" : "under"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Spark r={r} rule={rule} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <span className={cn("size-2 rounded-full", st.dot)} />
                      {st.label}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <PlanCell p={gfsPlan(r, stop)} ix={r.is_index} />
                  </TableCell>
                  <TableCell className="text-[0.7rem] whitespace-nowrap text-muted-foreground">
                    {ls ? (
                      <span>
                        {ls.day.slice(5)} {ls.time.slice(-5)}{" "}
                        {ls.side === "short" ? "sell" : "buy"}{" "}
                        <Signed value={ls.ret}>{pct(ls.ret, 1)}</Signed>
                      </span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                </TableRow>
                <AnimatePresence initial={false}>
                  {open === r.sym && (
                    <tr>
                      <td colSpan={11} className="p-0">
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{
                            type: "spring",
                            stiffness: 160,
                            damping: 22,
                          }}
                          className="overflow-hidden"
                        >
                          <Chart15 row={r} rule={rule} stop={stop} />
                        </motion.div>
                      </td>
                    </tr>
                  )}
                </AnimatePresence>
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/** 50 × 15m RSI (solid) and its RMA 14 (dashed), setup candles shaded. Hover a point to read it in words. */
export function Spark({ r, rule }: { r: LiveRow; rule: RiseRule }) {
  const [hv, setHv] = useState<number | null>(null);
  const W = 120;
  const H = 26;
  const [rs, ma] = r.spark;
  const n = rs.length;
  const vals = [...rs, ...ma].filter((v): v is number => v != null);
  const lo = Math.min(...vals) - 2;
  const hi = Math.max(...vals) + 2;
  const x = (i: number) => (W * i) / Math.max(1, n - 1);
  const y = (v: number) => H - (H * (v - lo)) / (hi - lo || 1);
  const line = (a: (number | null)[]) =>
    a.reduce(
      (acc, v, i) =>
        v == null
          ? acc
          : acc +
            `${i && a[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`,
      "",
    );
  const fl = fromLow(rs, rule);
  const i = hv ?? n - 1;
  const v = rs[i];
  const m = ma[i];
  const ago = n - 1 - i;
  return (
    <Tooltip open={hv != null}>
      <TooltipTrigger asChild>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width={W}
          height={H}
          preserveAspectRatio="none"
          role="img"
          aria-label={
            fl
              ? tt("15m RSI {0}: {1}{2} from its low {3} candles ago", { 0: fl.rising ? "rising" : "not rising", 1: fl.rise >= 0 ? "+" : "", 2: fl.rise.toFixed(1), 3: fl.bars })
              : tt("15m RSI")
          }
          className="cursor-crosshair rounded-sm bg-muted/40"
          onClick={(e) => e.stopPropagation()}
          onPointerMove={(e) => {
            const b = (
              e.currentTarget as SVGSVGElement
            ).getBoundingClientRect();
            setHv(
              Math.max(
                0,
                Math.min(
                  n - 1,
                  Math.round(((e.clientX - b.left) / b.width) * (n - 1)),
                ),
              ),
            );
          }}
          onPointerLeave={() => setHv(null)}
        >
          {r.spark_setup.map(
            (on, k) =>
              on && (
                <rect
                  key={`b${k}`}
                  x={x(k) - W / n / 2}
                  width={W / n}
                  height={H}
                  fill="var(--mustard)"
                  opacity={0.35}
                />
              ),
          )}
          {(r.spark_ssetup ?? []).map(
            (on, k) =>
              on && (
                <rect
                  key={`s${k}`}
                  x={x(k) - W / n / 2}
                  width={W / n}
                  height={H}
                  fill="var(--tan)"
                  opacity={0.5}
                />
              ),
          )}
          <path
            d={line(ma)}
            fill="none"
            stroke="var(--line-red)"
            strokeWidth={1.1}
            strokeDasharray="3 2"
          />
          <path
            d={line(rs)}
            fill="none"
            stroke="var(--line-blue)"
            strokeWidth={1.4}
          />
          {fl && (
            <>
              {fl.lows.length > 1 && (
                <polyline
                  points={fl.lows.map((p) => `${x(p.i)},${y(p.v)}`).join(" ")}
                  fill="none"
                  stroke={fl.higher ? "var(--gain)" : "var(--loss)"}
                  strokeWidth={1.1}
                  strokeDasharray="3 2"
                />
              )}
              <line
                x1={x(fl.i)}
                y1={y(fl.low)}
                x2={x(fl.e)}
                y2={y(fl.now)}
                stroke={fl.rising ? "var(--gain)" : "var(--loss)"}
                strokeWidth={1.6}
              />
              {fl.lows.map((p) => (
                <circle
                  key={p.i}
                  cx={x(p.i)}
                  cy={y(p.v)}
                  r={2.4}
                  fill="var(--mustard)"
                  stroke="var(--outline)"
                  strokeWidth={0.8}
                />
              ))}
            </>
          )}
          {hv != null && v != null && (
            <>
              <line
                x1={x(hv)}
                x2={x(hv)}
                y1={0}
                y2={H}
                stroke="var(--foreground)"
                strokeWidth={0.75}
              />
              <circle
                cx={x(hv)}
                cy={y(v)}
                r={2.2}
                fill="var(--card)"
                stroke="var(--foreground)"
                strokeWidth={1}
              />
            </>
          )}
        </svg>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-72 text-xs leading-snug">
        <p className="font-semibold">
          {ago === 0
            ? tt("Latest 15-minute candle")
            : tt("{0} candle{1} before the latest ({2} of market time)", { 0: ago, 1: ago > 1 ? "s" : "", 2: (ago * 15) / 60 >= 1 ? `${((ago * 15) / 60).toFixed(1)} h` : `${ago * 15} min` })}
        </p>
        {v != null && (
          <p>
            {tt("15m RSI")} <b>{v.toFixed(1)}</b>: {rsiWords(v)}.
          </p>
        )}
        {v != null && m != null && (
          <p>
            {tt("Its average (red, dashed)")} {m.toFixed(1)}{tt(": RSI is")}{" "}
            <b>{v >= m ? "above" : "below"}</b> {tt("it.")}{" "}
            {i > 0 &&
            rs[i - 1] != null &&
            ma[i - 1] != null &&
            rs[i - 1]! < ma[i - 1]! !== v < m
              ? v >= m
                ? tt("It just crossed above: this is the buy trigger.")
                : tt("It just crossed below: this is the sell trigger.")
              : ""}
          </p>
        )}
        {r.spark_setup[i] && (
          <p>
            {tt("Shaded: the stock was in a buy setup on this candle (M & W RSI > 60, daily 35–45).")}
          </p>
        )}
        {r.spark_ssetup?.[i] && (
          <p>{tt("Shaded: the stock was in a sell setup on this candle.")}</p>
        )}
        {fl && (
          <p className="opacity-80">
            {tt("Mustard dots: the last")} {fl.lows.length} {tt("RSI lows (")}
            {fl.lows.map((p) => p.v.toFixed(1)).join(" → ")}),{" "}
            {fl.lows.length > 1
              ? fl.higher
                ? tt("each higher than the one before")
                : tt("not each higher")
              : tt("only one in the window")}
            {tt("; RSI now")} {fl.now.toFixed(1)}:{" "}
            {fl.rising ? tt("moving up") : tt("not moving up")}.
          </p>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

interface C15 {
  ok: boolean;
  error?: string;
  t: string[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  rsi: (number | null)[];
  ma: (number | null)[];
}

/** Today and recent days on 15-minute candles, with RSI 14 and its RMA 14: the MTF Pullback trigger. */
export function Chart15({
  row,
  rule,
  stop = 20,
}: {
  row: LiveRow;
  rule: RiseRule;
  stop?: StopPct;
}) {
  const plan = gfsPlan(row, stop);
  const [d, setD] = useState<C15>();
  useEffect(() => {
    // the EMA scanner's chart route serves 15m candles with RSI and its RMA 14 (ma=rma14)
    // indices come from their own route; stocks from the EMA scanner's chart route (RSI with its RMA 14)
    const url = row.is_index
      ? `/api/index/chart?name=${encodeURIComponent(row.sym)}`
      : `/api/emascan/chart?sym=${encodeURIComponent(row.sym)}&tf=15&ma=rma14`;
    fetchCached<C15>(url)
      .then(setD)
      .catch((e) =>
        setD({
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        } as C15),
      );
  }, [row.sym, row.is_index]);
  const sigs = row.signals.filter((s) => s.exit === "d60");
  return (
    <div className="border-b-2 border-dashed border-border bg-muted/30 px-3 py-3">
      <div className="mb-2 flex flex-wrap items-end gap-4">
        <div>
          <p className="font-heading text-base leading-tight font-bold">
            {row.sym}
          </p>
          <p className="text-[0.7rem] text-muted-foreground">{row.name}</p>
        </div>
        <p className="text-[0.7rem] text-muted-foreground">
          {tt("RSI monthly")} {row.m ?? "—"} {tt("· weekly")} {row.w ?? "—"} {tt("· daily")}{" "}
          {row.d ?? "—"} {tt("(yesterday")} {row.d_prev ?? "—"}) · 15m {row.rsi} {tt("vs MA")}{" "}
          {row.ma}
        </p>
        {sigs.length > 0 && (
          <p className="text-[0.7rem]">
            {tt("Signals:")}{" "}
            {sigs.slice(-3).map((s) => (
              <span key={s.day + s.time} className="mr-2 tabular-nums">
                {s.day.slice(5)} {s.time.slice(-5)}{" "}
                {s.side === "short" ? "sell" : "buy"} {price(s.entry)}{" "}
                <Signed value={s.ret}>{pct(s.ret, 1)}</Signed>
              </span>
            ))}
          </p>
        )}
        {plan && (
          <p className="text-[0.7rem] tabular-nums">
            <b>
              {plan.kind === "new"
                ? tt("Signal now: ")
                : plan.kind === "open"
                  ? tt("In trade since {0}: ", { 0: plan.since })
                  : tt("Setup, waiting for the 15m cross: ")}
            </b>
            {plan.side === "short" ? "sell" : "buy"}{" "}
            {plan.kind === "wait" ? "≈ " : ""}
            {price(plan.entry)}
            {plan.kind === "new" && tt(" at the next 15-minute open")} {tt("· SL")}{" "}
            {plan.sl == null ? "none" : price(plan.sl)} {tt("· target ≈")}{" "}
            {price(plan.target)} {tt("(real exit:")}{" "}
            {plan.side === "short"
              ? tt("a daily close with RSI below 40")
              : tt("a daily close with RSI above 60")}
            )
          </p>
        )}
        <Link
          to={
            row.is_index ? "/" : `/analysis?sym=${encodeURIComponent(row.sym)}`
          }
          className="font-heading ml-auto flex items-center gap-1 text-xs font-semibold text-muted-foreground underline decoration-mustard decoration-2 underline-offset-2 hover:text-foreground"
        >
          {row.is_index ? tt("Market & sectors on the home page") : tt("Full analysis")}{" "}
          <ExternalLink aria-hidden className="size-3" />
        </Link>
      </div>
      {!d ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          {tt("Loading 15-minute candles…")}
        </p>
      ) : !d.ok ? (
        <p className="py-10 text-center text-xs text-muted-foreground">
          {d.error ?? tt("No candles.")}
        </p>
      ) : (
        <Ohlc
          t={d.t}
          o={d.o}
          h={d.h}
          l={d.l}
          c={d.c}
          rsi={{ values: d.rsi, ma: d.ma, guides: [40, 50, 60], fromLow: rule }}
          levels={
            plan
              ? [
                  {
                    label: plan.kind === "wait" ? "Entry ≈" : "Entry",
                    value: plan.entry,
                    stroke: "var(--mustard)",
                    dash: plan.kind === "wait" ? "4 3" : undefined,
                  },
                  ...(plan.sl != null
                    ? [
                        {
                          label: `SL ${stop}%`,
                          value: plan.sl,
                          stroke: "var(--loss)",
                          dash: "4 3",
                        },
                      ]
                    : []),
                  {
                    label: tt("Target ≈"),
                    value: plan.target,
                    stroke: "var(--gain)",
                    dash: "4 3",
                  },
                ]
              : []
          }
          height={360}
          width={1300}
        />
      )}
    </div>
  );
}

interface Variant {
  name: string;
  range: string;
  side: string;
  trades: number;
  open: number;
  win: number;
  avg: number;
  ci: [number, number];
  days: number;
  vs_any: number;
  vs_any_ci: [number, number];
  vs_day: number;
  vs_day_ci: [number, number];
  pos_years: string;
}
interface Results {
  status: string;
  built?: string;
  period?: [string, string];
  stocks?: number;
  universe?: string;
  variants?: Record<string, Variant>;
  accounts?: Record<
    string,
    { final: number; cagr: number; dd: number; taken: number }
  >;
  groups?: { title: string; side: string; keys: string[] }[];
  nifty?: { final: number; cagr: number; dd: number };
  by_daily?: { bucket: string; trades: number; avg: number; vs_any: number }[];
  by_hour?: { hour: number; trades: number; avg: number; vs_day: number }[];
  recent?: {
    sym: string;
    sig: string;
    entry: number;
    px_out: number;
    t_out: string;
    why: string;
    days: number;
    net: number;
    d: number;
  }[];
}

const ci = (c: [number, number]) => `${pct(c[0], 2)} to ${pct(c[1], 2)}`;
const verdict = (c: [number, number]) =>
  c[0] > 0 ? "above zero" : c[1] < 0 ? "below zero" : "includes zero";

/** The backtest board, closed until clicked; it is only fetched once opened. */
function Backtest() {
  const [open, setOpen] = useState(false);
  if (open) return <BacktestBody onClose={() => setOpen(false)} />;
  return (
    <button
      onClick={() => setOpen(true)}
      aria-expanded={false}
      className="mc-card flex w-full items-center justify-between gap-3 p-4 text-left transition-transform hover:-translate-x-px hover:-translate-y-px"
    >
      <span className="space-y-1">
        <span className="eyebrow flex items-center gap-2">
          <span className="size-2 rounded-full bg-olive" aria-hidden />
          {tt("Backtest · F&O stocks · paper only")}
        </span>
        <span className="font-heading block text-lg leading-tight font-bold">
          {tt("What the backtest says")}
        </span>
      </span>
      <span className="font-heading flex shrink-0 items-center gap-1 rounded-full border border-[var(--outline)] px-3 py-1 text-xs font-semibold">
        {tt("Show")} <ChevronDown aria-hidden className="size-3.5" />
      </span>
    </button>
  );
}

function Hide({ onClose }: { onClose: () => void }) {
  return (
    <button
      onClick={onClose}
      aria-expanded
      className="font-heading flex shrink-0 items-center gap-1 rounded-full border border-[var(--outline)] px-3 py-1 text-xs font-semibold hover:bg-accent"
    >
      {tt("Hide")} <ChevronDown aria-hidden className="size-3.5 rotate-180" />
    </button>
  );
}

/** The backtest, by group; every number is set against a random entry. */
function BacktestBody({ onClose }: { onClose: () => void }) {
  const r = usePoll<Results>("/api/gfs15/results", 30 * 60_000);
  const b = dataOf(r);
  const [g, setG] = useState(0);
  if (!b || b.status !== "ready")
    return (
      <Panel title={tt("Backtest")} nav={tt("Backtest")} aside={<Hide onClose={onClose} />}>
        <Stillness>
          {b?.status === "missing"
            ? tt("No backtest file (runs/gfs15_results.json).")
            : tt("Loading the backtest…")}
        </Stillness>
      </Panel>
    );
  const head = b.variants!.d60;
  const acc = b.accounts?.d60;
  const group = b.groups![g];
  return (
    <Panel
      eyebrow={tt("{0} · {1}–{2} · built {3}", { 0: b.universe, 1: b.period?.[0].slice(0, 4), 2: b.period?.[1].slice(0, 4), 3: b.built })}
      title={tt("What the backtest says")}
      nav={tt("Backtest")}
      dot="olive"
      aside={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Segmented
            id="grp"
            value={String(g)}
            onChange={(v) => setG(Number(v))}
            options={b.groups!.map((x, i) => [String(i), x.title] as const)}
          />
          <Hide onClose={onClose} />
        </div>
      }
    >
      <div className="grid gap-3 md:grid-cols-4">
        {[
          [
            tt("Buy · RSI 60 exit"),
            tt("{0} trades", { 0: head.trades }),
            tt("{0} a trade · {1}% won · {2} years up", { 0: pct(head.avg, 2), 1: head.win, 2: head.pos_years }),
          ],
          [
            tt("vs random entry"),
            pct(head.vs_any, 2),
            tt("same stock, same exit · 95% range {0} ({1})", { 0: ci(head.vs_any_ci), 1: verdict(head.vs_any_ci) }),
          ],
          [
            tt("15m cross vs random time"),
            pct(head.vs_day, 2),
            tt("same setup day · {0} ({1})", { 0: ci(head.vs_day_ci), 1: verdict(head.vs_day_ci) }),
          ],
          acc && b.nifty
            ? [
                "₹2L account",
                `${pct(acc.cagr, 1)}/yr`,
                `worst ${pct(acc.dd, 0)} · NIFTY ${pct(b.nifty.cagr, 1)}/yr, worst ${pct(b.nifty.dd, 0)}`,
              ]
            : null,
        ]
          .filter(Boolean)
          .map((x) => (
            <div key={x![0]} className="rounded-xl bg-muted/60 px-3 py-2">
              <p className="eyebrow !text-[0.55rem]">{x![0]}</p>
              <p className="font-heading text-xl font-bold tabular-nums">
                {x![1]}
              </p>
              <p className="text-[0.68rem] text-muted-foreground">{x![2]}</p>
            </div>
          ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {tt("The setup itself beats a random entry in the same stock (")}
        {verdict(head.vs_any_ci)}{tt("), but the 15-minute cross does")}{" "}
        {head.vs_day_ci[0] > 0
          ? "better"
          : head.vs_day_ci[1] < 0
            ? "worse"
            : tt("no better")}{" "}
        {tt("than buying at a random time on the same setup day: the edge, if any, is in the monthly / weekly / daily RSI, not the timing.")}
      </p>

      <div className="-mx-2 overflow-x-auto">
        <Table>
          <TableHeader className="[&_tr]:border-b-2 [&_tr]:border-[var(--outline)]">
            <TableRow className="hover:bg-transparent">
              {[
                tt("Exit"),
                tt("Daily RSI"),
                tt("Trades"),
                tt("Won"),
                tt("Avg trade"),
                tt("vs random entry"),
                tt("15m vs random time"),
                tt("Days held"),
                tt("Years up"),
                tt("Account"),
              ].map((h) => (
                <TableHead key={h} className="eyebrow h-7">
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {group.keys.map((k) => {
              const v = b.variants![k];
              const a = b.accounts?.[k];
              if (!v) return null;
              return (
                <TableRow key={k} className="text-xs [&>td]:py-1">
                  <TableCell className="font-heading font-semibold">
                    {v.name}
                  </TableCell>
                  <TableCell className="tabular-nums">{v.range}</TableCell>
                  <TableCell className="tabular-nums">
                    {v.trades.toLocaleString("en-IN")}
                  </TableCell>
                  <TableCell className="tabular-nums">{v.win}%</TableCell>
                  <TableCell>
                    <Signed value={v.avg}>{pct(v.avg, 2)}</Signed>
                  </TableCell>
                  <TableCell title={tt("95% range {0}", { 0: ci(v.vs_any_ci) })}>
                    <Signed value={v.vs_any}>{pct(v.vs_any, 2)}</Signed>
                    <span className="ml-1 text-[0.65rem] text-muted-foreground">
                      {verdict(v.vs_any_ci)}
                    </span>
                  </TableCell>
                  <TableCell title={tt("95% range {0}", { 0: ci(v.vs_day_ci) })}>
                    <Signed value={v.vs_day}>{pct(v.vs_day, 2)}</Signed>
                    <span className="ml-1 text-[0.65rem] text-muted-foreground">
                      {verdict(v.vs_day_ci)}
                    </span>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {v.days.toFixed(0)}
                  </TableCell>
                  <TableCell className="tabular-nums">{v.pos_years}</TableCell>
                  <TableCell className="tabular-nums">
                    {a ? `${pct(a.cagr, 1)}/yr · ${pct(a.dd, 0)}` : "—"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div>
          <p className="eyebrow mb-1">
            {tt("By daily RSI at the signal (buy, RSI 60 exit)")}
          </p>
          <MiniBars
            rows={(b.by_daily ?? []).map((x) => ({
              k: x.bucket,
              v: x.vs_any,
              n: x.trades,
              note: tt("avg {0}", { 0: pct(x.avg, 2) }),
              explain: `When the daily RSI was ${x.bucket} at the signal: ${x.trades} trades averaged ${pct(x.avg, 2)} each, which is ${pct(x.vs_any, 2)} compared with buying the same stock at a random time and selling by the same rule.`,
            }))}
            what="vs random entry"
          />
        </div>
        <div>
          <p className="eyebrow mb-1">{tt("By hour of the 15m cross")}</p>
          <MiniBars
            rows={(b.by_hour ?? []).map((x) => ({
              k: `${x.hour}:00`,
              v: x.vs_day,
              n: x.trades,
              note: tt("avg {0}", { 0: pct(x.avg, 2) }),
              explain: `15-minute crosses between ${x.hour}:00 and ${x.hour + 1}:00: ${x.trades} trades averaged ${pct(x.avg, 2)} each, ${pct(x.vs_day, 2)} compared with buying at a random time on the same setup day.`,
            }))}
            what="vs random time"
          />
        </div>
        <div>
          <p className="eyebrow mb-1">{tt("Most recent backtest trades")}</p>
          <ul className="max-h-40 space-y-0.5 overflow-auto text-[0.7rem]">
            {(b.recent ?? []).slice(0, 15).map((t) => (
              <li
                key={t.sym + t.sig}
                className="flex justify-between gap-2 tabular-nums"
              >
                <span>
                  <b className="font-heading">{t.sym}</b>{" "}
                  <span className="text-muted-foreground">
                    {t.sig.slice(0, 10)} · {t.days}d · {t.why}
                  </span>
                </span>
                <Signed value={t.net}>{pct(t.net, 1)}</Signed>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Panel>
  );
}

/** Small diverging bars around zero, each labelled; hover explains the bar. */
function MiniBars({
  rows,
  what,
}: {
  rows: { k: string; v: number; n: number; note: string; explain?: string }[];
  what: string;
}) {
  const max = Math.max(0.1, ...rows.map((r) => Math.abs(r.v)));
  return (
    <ul className="space-y-1 text-[0.7rem]">
      {rows.map((r) => (
        <li key={r.k}>
          <Tooltip>
            <TooltipTrigger asChild>
              <div
                tabIndex={0}
                className="grid grid-cols-[3.5rem_1fr_7rem] items-center gap-2 rounded outline-none hover:bg-accent/50"
              >
                <span className="tabular-nums">{r.k}</span>
                <span className="relative h-2.5">
                  <span className="absolute inset-y-0 left-1/2 w-px bg-muted-foreground" />
                  <motion.span
                    className="absolute inset-y-0 rounded-full"
                    style={{
                      background: r.v >= 0 ? "var(--gain)" : "var(--loss)",
                      [r.v >= 0 ? "left" : "right"]: "50%",
                    }}
                    initial={{ width: 0 }}
                    animate={{ width: `${(Math.abs(r.v) / max) * 50}%` }}
                    transition={{ type: "spring", stiffness: 90, damping: 14 }}
                  />
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {pct(r.v, 2)} · {r.n} {tt("trades")}
                </span>
              </div>
            </TooltipTrigger>
            <TooltipContent className="max-w-72 text-xs leading-snug">
              {r.explain ??
                tt("{0}: {1} trades, {2}; {3} {4}.", { 0: r.k, 1: r.n, 2: r.note, 3: pct(r.v, 2), 4: what })}
              <p className="mt-1 opacity-75">
                {tt("Bar right of the centre line = better than")}{" "}
                {what.replace("vs ", "")}{tt("; left = worse.")}
              </p>
            </TooltipContent>
          </Tooltip>
        </li>
      ))}
    </ul>
  );
}
