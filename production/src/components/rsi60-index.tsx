import { Minus, Plus } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";

import { CELL, Fact, SUB, TH, useWide } from "@/components/board";
import { Ohlc } from "@/components/charts/ohlc";
import { Segmented } from "@/components/mc";
import { dataOf, usePoll } from "@/lib/api";
import { pct } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { type Levels, RANGE, useLevels } from "@/lib/index-levels";
import ODDS from "@/lib/index-odds.json";
import type { Pulse } from "@/lib/scanner";
import { cn } from "@/lib/utils";

/*
 * The RSI 60 page's index tab (user, 23 Dec 2026): NIFTY 50 and BANK NIFTY, a buy when RSI 14 crosses above its smoothed
 * line and the two meet under 30, a sell when it crosses below and they meet over 60 (server: aitrader/index_rsi.py). Watch only.
 * Each user can set their own two limits (lib/index-levels.ts): withLevels() below picks the signals again from every cross.
 */
type Side = "buy" | "sell";
type Tf = "5" | "15";
/** The call or put an index signal names (server: aitrader/index_options.py), with its premium when first seen and now. */
interface IndexOption {
  under: string;
  kind: "CE" | "PE";
  strike: number;
  expiry: string;
  symbol: string;
  lot: number;
  premium?: number;
  premium_at?: string;
  now?: number;
  now_at?: string;
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "NIFTY 25350 CE · 29 Dec" */
const optionLabel = (o: IndexOption) => `${o.under} ${o.strike} ${o.kind} · ${Number(o.expiry.slice(8, 10))} ${MON[Number(o.expiry.slice(5, 7)) - 1]}`;
interface Sig {
  side: Side;
  day: string;
  at: string;
  price: number;
  rsi: number;
  today: boolean;
  /** none on a signal too late in the day; hit "out": neither by 15:15, left at `exit` */
  sl?: number;
  target?: number;
  hit?: "target" | "sl" | "out" | null;
  hit_at?: string | null;
  exit?: number | null;
  option?: IndexOption;
}
/** candles ago, side, day, at, price, level, SL, target, hit, hit at, exit */
type Cross = [number, Side, string, string, number, number, number | null, number | null, Sig["hit"], string | null, number | null];
interface Frame {
  at: string;
  rsi: number;
  ma: number;
  /** after the last finished candle: close, average gain, average loss, RSI, smoothed line, sum of the last 13 RSIs */
  st?: [number, number, number, number, number, number];
  /** newest first, from about the last month; `rsi` is the level the two lines crossed at */
  signals: Sig[];
  /** newest first: every cross up below 50 and down above 50 */
  crosses?: Cross[];
  /** today's crosses' options, by "13:30:sell" (index_options.py) */
  options?: Record<string, IndexOption>;
  chart: { t: string[]; o: number[]; h: number[]; l: number[]; c: number[]; rsi: (number | null)[]; ma: (number | null)[]; marks: [number, Side][] };
}
interface IndexRow {
  name: string;
  day: string;
  price: number;
  chg: number | null;
  /** yesterday's close */
  prev?: number | null;
  tf: Partial<Record<Tf, Frame>>;
  /** the backtest: signals, average % to 15:15, ± 95 % */
  test: Record<Tf, Record<Side, [number, number, number]>>;
  /** signals, % that reached the target first, % the SL first (2020–26) */
  odds?: Record<Tf, Record<Side, [number, number, number]>>;
}
interface Answer {
  ok: boolean;
  error?: string;
  low: number;
  high: number;
  rows?: IndexRow[];
}

const pts = (v: number) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tone = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
const dm = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** A signal's result in words, and its profit or loss in % (a sell gains when the index falls). */
function outcome(s: Sig, last: number) {
  const out = s.exit ?? last;
  const gain = 100 * (s.side === "buy" ? 1 : -1) * (out / s.price - 1);
  const word =
    s.sl == null ? "—" : s.hit === "target" ? tt("Target {0}", { 0: s.hit_at! }) : s.hit === "sl" ? tt("SL {0}", { 0: s.hit_at! }) : s.hit === "out" ? tt("Neither") : tt("open");
  return { word, gain: s.sl == null ? null : gain, cls: s.hit === "target" ? "text-gain" : s.hit === "sl" ? "text-loss" : "" };
}

const SHOWN = 10; // signals in the table, as the server's
const FEW = 30; // fewer past signals than this say nothing

type Past = Record<string, Record<Tf, Record<Side, Record<string, number[]>>>>;

/** The board as if the server's limits were the user's: signals, chart marks and past results (index-odds.json). */
function withLevels(v: Answer, { low, high }: Levels): Answer {
  return {
    ...v,
    low,
    high,
    rows: v.rows?.map((x) => {
      const past = (ODDS as unknown as Past)[x.name];
      const of = (tf: Tf, a: number, b: number) =>
        Object.fromEntries((["buy", "sell"] as const).map((s) => { const p = past[tf][s][s === "buy" ? low : high]; return [s, [p[a], p[b], p[b + 1]]]; })) as Record<Side, [number, number, number]>;
      return {
        ...x,
        tf: Object.fromEntries(Object.entries(x.tf).map(([k, f]) => {
          const hits = f.crosses!.filter((c) => (c[1] === "buy" ? c[5] < low : c[5] > high)).slice(0, SHOWN);
          const n = f.chart.t.length;
          return [k, {
            ...f,
            signals: hits.map(([, side, day, at, price, rsi, sl, target, hit, hit_at, exit]) => ({
              side, day, at, price, rsi, today: day === x.day, sl: sl ?? undefined, target: target ?? undefined, hit, hit_at, exit,
              option: f.options?.[`${at}:${side}`],
            })),
            chart: { ...f.chart, marks: hits.filter((c) => c[0] < n).map((c): [number, Side] => [n - 1 - c[0], c[1]]) },
          }];
        })),
        test: { "5": of("5", 0, 1), "15": of("15", 0, 1) },
        odds: { "5": of("5", 3, 4), "15": of("15", 3, 4) },
      };
    }),
  };
}

/** the pulse's name for each index */
const PULSE: Record<string, string> = { "NIFTY 50": "NIFTY", "BANK NIFTY": "BANKNIFTY" };
const N = 14;

/** RSI 14 and its smoothed line if the candle now forming ended at `px` (user, 23 Dec 2026: every 20 seconds). */
function liveRsi([close, gain, loss, , , sum]: NonNullable<Frame["st"]>, px: number) {
  const d = px - close;
  const g = (gain * (N - 1) + Math.max(d, 0)) / N;
  const l = (loss * (N - 1) + Math.max(-d, 0)) / N;
  const rsi = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  return { rsi, ma: (sum + rsi) / N }; // SMA 14
}

/** One index on one timeframe with the 20-second price in it: RSI, its line, a cross under way, today's last signal. */
function read(x: IndexRow, tf: Tf, low: number, high: number, pulse?: Pulse) {
  const f = x.tf[tf];
  if (!f) return undefined;
  const px = pulse && pulse.day === x.day ? pulse.px[PULSE[x.name]]?.[0] : undefined;
  // a candle is forming only until 15:30; after it the finished one stands
  const live = px && f.st?.length === 6 && f.at < "15:30" && pulse!.at.slice(0, 5) < "15:30" ? liveRsi(f.st, px) : undefined;
  const { rsi, ma } = live ?? f;
  // where the RSI and its line meet, as on the chart: the server's cross_level() (aitrader/index_rsi.py)
  const [r0, m0] = f.st ? [f.st[3], f.st[4]] : [f.rsi, f.ma];
  const meet = r0 + ((rsi - r0) * (m0 - r0)) / (m0 - r0 + (rsi - ma));
  const forming: Side | undefined =
    !live ? undefined : rsi > ma && r0 <= m0 && meet < low ? "buy" : rsi < ma && r0 >= m0 && meet > high ? "sell" : undefined;
  return { f, px, live, rsi, ma, forming, now: f.signals.find((s) => s.today) };
}

const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const istNow = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }); // "2026-12-23 14:50:00"
const FRESH = 15; // minutes a new signal's light pulses

/**
 * The page's signal lights, top right on both tabs (user, 23 Dec 2026: "keep signal light if single come make it green
 * ... for both nifty50 and bank"): grey none today, amber a cross under way, green a buy, red a sell, from the 5- and
 * 15-minute candles, whichever signalled last. A tap opens the Index tab on that timeframe.
 */
export function IndexLights({ data, pulse, onOpen }: { data?: Answer; pulse?: Pulse; onOpen: (tf?: Tf) => void }) {
  const [ist, setIst] = useState(istNow);
  useEffect(() => {
    const id = window.setInterval(() => setIst(istNow()), 20_000);
    return () => window.clearInterval(id);
  }, []);
  if (!data?.rows?.length) return null;
  return (
    <div className="flex flex-wrap gap-2" aria-live="polite">
      {data.rows.map((x) => {
        const today = x.day === ist.slice(0, 10); // before the first candle the board is still yesterday's
        const all = (["5", "15"] as const).flatMap((tf) => {
          const r = today ? read(x, tf, data.low, data.high, pulse) : undefined;
          return r ? [{ tf, ...r }] : [];
        });
        const hit = all.filter((r) => r.now).sort((a, b) => b.now!.at.localeCompare(a.now!.at))[0];
        const soon = all.find((r) => r.forming);
        const fresh = !!hit && mins(ist.slice(11, 16)) - mins(hit.now!.at) <= FRESH;
        // a new cross under way shows over an old signal, never over a fresh one
        const amber = soon && !fresh ? soon : undefined;
        const side = amber ? amber.forming : hit?.now?.side;
        const text = amber
          ? side === "buy" ? tt("Buy forming") : tt("Sell forming")
          : hit ? `${side === "buy" ? tt("Buy") : tt("Sell")} ${hit.now!.at}` : tt("No signal");
        const tf = (amber ?? hit)?.tf;
        const dot = amber ? "bg-amber-400" : side === "buy" ? "bg-gain" : side === "sell" ? "bg-loss" : "bg-muted-foreground/40";
        return (
          <button
            key={x.name}
            type="button"
            onClick={() => onOpen(tf)}
            className={cn(
              "flex items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs whitespace-nowrap tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
              !amber && side === "buy" && "border-gain/50 bg-gain/10",
              !amber && side === "sell" && "border-loss/50 bg-loss/10",
            )}
          >
            <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", dot, (amber || fresh) && "motion-safe:animate-pulse")} />
            <span className="font-semibold">{x.name}</span>
            <span className={cn(!tf && "text-muted-foreground")}>
              {text}
              {tf && <span className="text-muted-foreground"> · {tt("{0} min", { 0: tf })}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function IndexCard({ x: saved, tf, low, high, pulse }: { x: IndexRow; tf: Tf; low: number; high: number; pulse?: Pulse }) {
  const wide = useWide();
  const got = read(saved, tf, low, high, pulse);
  if (!got) return null;
  const { f, px, live, rsi, ma, forming, now } = got;
  const x = px ? { ...saved, price: px, chg: saved.prev ? 100 * (px / saved.prev - 1) : saved.chg } : saved;
  const [state, dot] = forming
    ? [forming === "buy" ? tt("Crossing up below {0} now: a buy if this candle ends so", { 0: low }) : tt("Crossing down above {0} now: a sell if this candle ends so", { 0: high }), "bg-mustard"]
    : now
    ? [now.side === "buy" ? tt("Buy signal at {0}", { 0: now.at }) : tt("Sell signal at {0}", { 0: now.at }), now.side === "buy" ? "bg-gain" : "bg-loss"]
    : ma < low && rsi <= ma
      ? [tt("RSI below {0}: a buy comes if it crosses above its line now", { 0: low }), "bg-mustard"]
      : ma > high && rsi >= ma
        ? [tt("RSI above {0}: a sell comes if it crosses below its line now", { 0: high }), "bg-mustard"]
        : [tt("No signal today"), "bg-muted-foreground/40"];
  const c = f.chart;
  const t = x.test[tf];
  const p = now?.sl != null ? now : undefined;
  const odds = p && x.odds?.[tf][p.side];
  return (
    <section data-nav="" aria-label={x.name} className="mc-card min-w-0 overflow-hidden tabular-nums">
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h2 className="font-heading text-base leading-tight font-semibold">{x.name}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dot)} />
            <span className={cn((now || forming) && "font-medium text-foreground")}>{state}</span>
          </p>
        </div>
        <div className="text-right">
          <p className="font-semibold">{pts(x.price)}</p>
          {x.chg != null && <p className={cn("text-xs font-medium", tone(x.chg))}>{pct(x.chg)}</p>}
        </div>
      </div>
      <dl className="flex gap-6 px-4 pt-3 text-xs">
        <Fact label={tt("RSI 14")} cls={rsi < low ? "text-gain" : rsi > high ? "text-loss" : ""}>{rsi.toFixed(1)}</Fact>
        <Fact label={tt("Smoothed")}>{ma.toFixed(1)}</Fact>
        <Fact label={dm(x.day)}>{live ? tt("live {0}", { 0: pulse!.at }) : tt("candles to {0}", { 0: f.at })}</Fact>
      </dl>
      {p && (
        <div className={cn("mx-4 mt-3 rounded-lg border px-3 py-2", p.side === "buy" ? "border-gain/40 bg-gain/5" : "border-loss/40 bg-loss/5")}>
          <dl className="grid grid-cols-3 gap-3 text-xs sm:grid-cols-4">
            <Fact label={tt("Entry")}>{pts(p.price)}</Fact>
            <Fact label={tt("SL")} cls="text-loss">{pts(p.sl!)}</Fact>
            <Fact label={tt("Target")} cls="text-gain">{pts(p.target!)}</Fact>
            <Fact label={tt("Result")} cls={outcome(p, x.price).cls}>{outcome(p, x.price).word} {pct(outcome(p, x.price).gain!)}</Fact>
          </dl>
          {odds && odds[0] >= FEW && (
            <p className="mt-2 text-xs text-muted-foreground">
              {tt("Odds")}: <span className="font-medium text-gain">{tt("target {0}%", { 0: odds[1] })}</span> · <span className="font-medium text-loss">{tt("SL {0}%", { 0: odds[2] })}</span> ·{" "}
              {tt("neither by 15:15 {0}%", { 0: 100 - odds[1] - odds[2] })} · {tt("{0} past signals", { 0: odds[0] })}
            </p>
          )}
        </div>
      )}
      <div className="px-3 pt-3">
        <Ohlc
          t={c.t}
          o={c.o}
          h={c.h}
          l={c.l}
          c={c.c}
          marks={c.marks.map(([i, side]) => ({ i, label: side === "buy" ? tt("Buy") : tt("Sell"), at: side === "buy" ? "low" : "high" }))}
          levels={p ? [{ label: tt("Target"), value: p.target!, stroke: "var(--gain)" }, { label: tt("SL"), value: p.sl!, stroke: "var(--loss)" }] : undefined}
          rsi={{ values: c.rsi, ma: c.ma, guides: [low, high], share: 0.45 }}
          height={330}
          width={wide ? 640 : 400}
        />
      </div>
      <div className="mt-3 border-t">
        <h3 className="px-4 pt-3 pb-1 text-xs font-medium">{tt("Last signals")}</h3>
        {f.signals.length ? (
          <table className="w-full text-xs max-sm:[&_:is(td,th)]:px-[3px] max-sm:[&_:is(td,th):first-child]:pl-3 max-sm:[&_:is(td,th):last-child]:pr-3">
            <thead>
              <tr className="border-b">
                <th className={cn(TH, "pl-4 text-left")}>{tt("When")}</th>
                <th className={cn(TH, "text-left")}>{tt("Signal")}</th>
                <th className={cn(TH, "text-right")}>{tt("Entry")}</th>
                <th className={cn(TH, "text-right")}>{tt("Target / SL")}</th>
                <th className={cn(TH, "text-right max-sm:hidden")}>{tt("Move since")}</th>
                <th className={cn(TH, "pr-4 text-right")}>{tt("Result")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {f.signals.map((s) => {
                const o = outcome(s, x.price);
                const since = pct(100 * (x.price / s.price - 1)); // the index itself, to now (user: "bring back since then %")
                return (
                <Fragment key={`${s.day}${s.at}`}>
                <tr className={cn(s.today && s.option && "border-b-0!")}>
                  <td className="py-1.5 pr-2 pl-4 whitespace-nowrap">{s.today ? tt("today") : dm(s.day)}<span className={SUB}>{s.at}</span></td>
                  <td className={cn("px-2 py-1.5 font-medium", s.side === "buy" ? "text-gain" : "text-loss")}>{s.side === "buy" ? tt("Buy") : tt("Sell")}<span className={cn(SUB, "font-normal whitespace-nowrap")}>{tt("cross {0}", { 0: s.rsi.toFixed(1) })}</span></td>
                  <td className={CELL}>
                    {pts(s.price)}
                    <span className={cn(SUB, "sm:hidden")}>{tt("{0} since", { 0: since })}</span>
                  </td>
                  <td className={CELL}>
                    {s.sl == null ? "—" : <><span className="text-gain">{pts(s.target!)}</span><span className={cn(SUB, "text-loss")}>{pts(s.sl)}</span></>}
                  </td>
                  <td className={cn(CELL, "max-sm:hidden")}>{since}</td>
                  <td className={cn(CELL, "pr-4")}>
                    <span className={cn("font-medium", o.cls)}>{o.word}</span>
                    {o.gain != null && <span className={cn(SUB, tone(o.gain))}>{pct(o.gain)}</span>}
                  </td>
                </tr>
                {/* the option on a line of its own, so it never widens the columns (a long contract name pushed Result out of the card) */}
                {s.today && s.option && (
                  <tr>
                    <td colSpan={6} className="pt-0 pr-4 pb-2 pl-4">
                      <span aria-label={tt("Option: buy {0}", { 0: optionLabel(s.option) })} title={tt("lot {0}", { 0: s.option.lot })}
                        className="flex w-fit max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md bg-muted px-2 py-1 text-[0.7rem] text-foreground">
                        <span className="text-muted-foreground">{tt("Option to buy")}</span>
                        <span className={cn("font-semibold", s.side === "buy" ? "text-gain" : "text-loss")}>{s.option.kind}</span>
                        <span className="font-medium tabular-nums">{s.option.under} {s.option.strike} · {optionLabel(s.option).split(" · ")[1]}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {tt("lot {0}", { 0: s.option.lot })}
                          {s.option.premium != null && ` · ₹${s.option.premium}${s.option.now != null ? ` → ₹${s.option.now}` : ""}`}
                        </span>
                      </span>
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="px-4 pb-3 text-xs text-muted-foreground">{tt("No signal in the last month.")}</p>
        )}
      </div>
      <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground">
        {tt("SL: the low (sell: high) of the last 10 candles. Target: twice that risk. Out at 15:15.")}{" "}
        {Math.min(t.buy[0], t.sell[0]) < FEW ? tt("Only {0} buys and {1} sells at these limits in 2020–26: too few to say how they do. Use it as information only.", { 0: t.buy[0], 1: t.sell[0] }) : tt("Tested on 2020–26 at this setting: {0} buys averaged {1} and {2} sells {3} by 15:15, before charges. No reliable profit, so use it as information only.", {
          0: t.buy[0], 1: pct(t.buy[1]), 2: t.sell[0], 3: pct(t.sell[1]),
        })}
      </p>
    </section>
  );
}

/** The board and the chosen timeframe, held by the page: its lights read them on both tabs. */
export function useIndexRsi() {
  const got = usePoll<Answer>("/api/rsi60/index", 60_000);
  const sent = dataOf(got);
  const { mine, set, state } = useLevels();
  // a board saved before the server sent every cross has only its own limits' signals
  const can = !!sent?.rows?.length && sent.rows.every((x) => Object.values(x.tf).every((f) => f.crosses));
  const v = useMemo(() => (sent && can ? withLevels(sent, mine ?? sent) : sent), [sent, can, mine]);
  const [tf, setTfState] = useState<Tf>(() => (localStorage.getItem("rsi60:index-tf") === "15" ? "15" : "5"));
  const setTf = (x: Tf) => {
    setTfState(x);
    localStorage.setItem("rsi60:index-tf", x);
  };
  const levels = can ? { usual: { low: sent.low, high: sent.high }, mine, set, state } : undefined;
  return { got, v, tf, setTf, levels };
}

const STEP = "grid size-9 place-items-center text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-35 pointer-coarse:size-11";

/** One limit: − and + by 1, or type it (kept on Enter or when leaving the box). */
function Limit({ label, hint, value, range: [min, max], onChange }: { label: string; hint: string; value: number; range: readonly [number, number]; onChange: (v: number) => void }) {
  const [typed, setTyped] = useState<string>();
  const keep = () => {
    const n = Math.round(Number(typed));
    if (typed?.trim() && Number.isFinite(n)) {
      const to = Math.min(max, Math.max(min, n));
      if (to !== value) onChange(to);
    }
    setTyped(undefined);
  };
  return (
    <label className="block text-xs">
      <span className="mb-1 block"><span className="font-medium">{label}</span> <span className="text-muted-foreground">{hint}</span></span>
      <span className="inline-flex items-center overflow-hidden rounded-lg border bg-card focus-within:ring-2 focus-within:ring-ring">
        <button type="button" className={STEP} disabled={value <= min} aria-label={tt("{0}: one less", { 0: label })} onClick={() => onChange(value - 1)}><Minus aria-hidden className="size-3.5" /></button>
        <input
          inputMode="numeric"
          aria-label={tt("{0}, from {1} to {2}", { 0: label, 1: min, 2: max })}
          className="h-9 w-11 bg-transparent text-center text-sm font-semibold tabular-nums outline-none max-sm:text-base pointer-coarse:h-11"
          value={typed ?? value}
          maxLength={3}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setTyped(e.target.value.replace(/[^0-9]/g, ""))}
          onBlur={keep}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur(); // which keeps it
            if (e.key === "Escape") setTyped(undefined);
          }}
        />
        <button type="button" className={STEP} disabled={value >= max} aria-label={tt("{0}: one more", { 0: label })} onClick={() => onChange(value + 1)}><Plus aria-hidden className="size-3.5" /></button>
      </span>
    </label>
  );
}

function Limits({ usual, mine, set, state }: NonNullable<ReturnType<typeof useIndexRsi>["levels"]>) {
  const now = mine ?? usual;
  const own = !!mine && (mine.low !== usual.low || mine.high !== usual.high);
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-2" role="group" aria-label={tt("Your RSI limits")}>
      <Limit label={tt("Lower limit")} hint={tt("buy below")} value={now.low} range={RANGE.low} onChange={(low) => set({ ...now, low })} />
      <Limit label={tt("Upper limit")} hint={tt("sell above")} value={now.high} range={RANGE.high} onChange={(high) => set({ ...now, high })} />
      {own && (
        <div className="text-xs leading-tight">
          <button type="button" className="min-h-9 font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => set(null)}>
            {tt("Back to {0} / {1}", { 0: usual.low, 1: usual.high })}
          </button>
          <p role="status" className="text-muted-foreground">{state === "saved" ? tt("Saved to your account") : state === "saving" ? tt("Saving…") : tt("Saved in this browser only")}</p>
        </div>
      )}
    </div>
  );
}

export function IndexRsi({ board: { got, v, tf, setTf, levels }, pulse }: { board: ReturnType<typeof useIndexRsi>; pulse?: Pulse }) {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <Segmented<Tf> value={tf} onChange={setTf} label={tt("Candles")} options={[["5", tt("{0} min", { 0: 5 })], ["15", tt("{0} min", { 0: 15 })]]} />
        {levels && <Limits {...levels} />}
        <p className="max-w-[75ch] text-xs leading-relaxed text-muted-foreground">
          {tt("Buy: RSI 14 crosses above its smoothed line (SMA 14) and the two meet below {0}. Sell: it crosses below it and they meet above {1}. The price and RSI move every 20 seconds; a signal counts when its candle finishes, and the chart follows every 5 minutes.", { 0: v?.low ?? 30, 1: v?.high ?? 60 })}
          {levels && <> {tt("The limits are yours: the signals, chart, lights and past results here follow them.")}</>}
        </p>
      </div>
      {v?.rows?.length ? (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          {v.rows.map((x) => <IndexCard key={x.name} x={x} tf={tf} low={v.low} high={v.high} pulse={pulse} />)}
        </div>
      ) : (
        <p role="status" className="mc-card px-4 py-6 text-sm text-muted-foreground">
          {got.state === "loading" ? tt("Loading…") : got.state === "offline" ? tt("The index board could not be loaded. Trying again every minute.") : tt("No index candles yet: they come with the next update in market hours.")}
        </p>
      )}
    </div>
  );
}
