import { type ReactNode, useState } from "react";

import { Fact, Notes, useWide } from "@/components/board";
import { ClaudeMark } from "@/components/claude-mark";
import { Ohlc } from "@/components/charts/ohlc";
import { SignalTable } from "@/components/index-signals";
import { Hero } from "@/components/layout";
import { Segmented } from "@/components/mc";
import { TrendSwitch, trendWords, useTrendLines } from "@/components/trend-switch";
import { dataOf, usePoll } from "@/lib/api";
import { pct } from "@/lib/format";
import { tt } from "@/lib/i18n";
import { current, dated, dm, dmy, FEW, type IndexSignal, opened, outcome, pts, type Side, stateWords, swing, type Tf, tfName, TFS, tone } from "@/lib/index-signal";
import { useLivePulse } from "@/lib/pulse";
import { cn } from "@/lib/utils";

/*
 * Index EMA (user, 25 Dec 2026): NIFTY 50 and BANK NIFTY, a buy when EMA 9 crosses above EMA 21 and RSI 14 crosses above
 * its SMA, a sell when both cross below (server: aitrader/index_ema.py, saved every 5 minutes). Watch only. The two
 * crosses may be any number of candles apart; each EMA cross gives one signal at most (user, 28 Dec 2026).
 * A switch shows the same with MACD 9/21/9 and its signal line in place of the EMAs (user, 29 Dec 2026: "one more combo in
 * index tab, rsi with its sma and macd(9,21,9)"; server: aitrader/index_macd.py): its signals wait for a gap in the same way.
 */
type Sig = IndexSignal & { rsi: number; rsi_at: string };
/** a pair's last cross: which way, when, how many candles ago */
interface Turn {
  side: Side;
  day: string;
  at: string;
  ago: number;
}
interface Frame {
  at: string;
  /** the day of its last finished candle: on 1 day, yesterday until the close */
  day?: string;
  rsi: number;
  ma: number;
  /** EMA 9 and EMA 21, and their last cross; or MACD's and its signal line's */
  fast?: number;
  slow?: number;
  ema?: Turn | null;
  macd_turn?: Turn | null;
  osc: Turn | null;
  signals: Sig[];
  chart: {
    t: string[]; o: number[]; h: number[]; l: number[]; c: number[];
    fast?: number[]; slow?: number[]; macd?: number[]; macd_sig?: number[]; rsi: (number | null)[]; ma: (number | null)[]; marks: [number, Side, IndexSignal["state"]?][];
  };
}
/** [signals, average %, ± 95 %] / [signals, % target first, % SL first] */
type Past = Partial<Record<Tf, Record<Side, [number, number, number]>>>;
interface Row {
  name: string;
  day: string;
  price: number;
  prev: number | null;
  chg: number | null;
  tf: Partial<Record<Tf, Frame>>;
  test?: Past | null;
  odds?: Past | null;
}
interface Answer {
  ok: boolean;
  error?: string;
  session?: string;
  computed?: string;
  /** the gap asked for, in ATRs, and the candles a signal may wait */
  gap?: number;
  patience?: number;
  rows?: Row[];
}

const PULSE: Record<string, string> = { "NIFTY 50": "NIFTY", "BANK NIFTY": "BANKNIFTY" };

/** When a line crossed, in the list: the candle's time, with its date on 4 hours and 1 day, and when it was another day than the signal's. */
const turned = (day: string | undefined, at: string, tf: Tf, of?: string) => (swing(tf) && day ? dm(day) : day && of && day !== of ? `${dm(day)} ${opened(at, tf)}` : opened(at, tf));

function Card({ x, px, trend }: { x: Row; px?: number; trend: boolean }) {
  const wide = useWide();
  // each index has its own timeframe, kept in this browser
  const key = `index-ema:tf:${x.name}`;
  const [tf, setTfState] = useState<Tf>(() => {
    const kept = localStorage.getItem(key) as Tf;
    return TFS.includes(kept) ? kept : "5";
  });
  const setTf = (v: Tf) => {
    setTfState(v);
    localStorage.setItem(key, v);
  };
  const f = x.tf[tf];
  if (!f) return null;
  const last = px ?? x.price;
  const chg = px && x.prev ? 100 * (px / x.prev - 1) : x.chg;
  // the day's last signal; a cancelled one only when there is nothing else
  const now = current(f.signals, tf) ?? f.signals.find((s) => s.today);
  const off = now?.state === "cancelled";
  const p = now?.sl != null ? now : undefined;
  const result = p && outcome(p, last);
  const odds = p && x.odds?.[tf]?.[p.side];
  const t = x.test?.[tf];
  const c = f.chart;
  const line = c.macd?.at(-1) ?? 0;
  const signal = c.macd_sig?.at(-1) ?? 0;
  const since = (v?: Turn | null) => (v ? tt("since {0}", { 0: tf === "1440" ? dmy(v.day) : `${v.day === x.day ? "" : `${dm(v.day)} `}${opened(v.at, tf)}` }) : "");
  return (
    <section data-nav={x.name} aria-label={x.name} className="mc-card min-w-0 overflow-hidden tabular-nums">
      <div className="flex items-start justify-between gap-3 px-4 pt-4">
        <div className="min-w-0">
          <h2 className="font-heading text-base leading-tight font-semibold">{x.name}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", !now || off ? "bg-muted-foreground/40" : now.state === "waiting" ? "bg-amber-400" : now.side === "buy" ? "bg-gain" : "bg-loss")} />
            <span className={cn(now && !off && "font-medium text-foreground")}>
              {now ? (now.side === "buy" ? tt("Buy · {0} candle", { 0: dated(now.day, now.at, tf) }) : tt("Sell · {0} candle", { 0: dated(now.day, now.at, tf) })) : tt("No signal on {0}", { 0: dm(x.day) })}
            </span>
            {now?.claude && <ClaudeMark v={now.claude} />}
          </p>
          {now?.state && <p className="mt-0.5 pl-3 text-xs text-muted-foreground">{stateWords(now, tf)}</p>}
        </div>
        <div className="text-right">
          <p className="font-semibold">{pts(last)}</p>
          {chg != null && <p className={cn("text-xs font-medium", tone(chg))}>{pct(chg)}</p>}
        </div>
      </div>
      {/* every timeframe's last signal of the day (4 hours, 1 day: the one still running), so one on another timeframe is not missed */}
      <div className="flex flex-wrap gap-1.5 px-4 pt-3" role="group" aria-label={tt("Last signal on each timeframe")}>
        {TFS.map((k) => {
          const s = current(x.tf[k]?.signals ?? [], k);
          return (
            <button
              key={k}
              type="button"
              aria-pressed={k === tf}
              onClick={() => setTf(k)}
              className={cn(
                "min-h-8 rounded-full border px-3 text-xs max-sm:px-2.5 whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                k === tf && "border-foreground/40 bg-muted",
              )}
            >
              {tfName(k)}{" "}
              <span className={cn("font-medium", s ? (s.side === "buy" ? "text-gain" : "text-loss") : "text-muted-foreground")}>
                {s ? `${s.side === "buy" ? tt("Buy") : tt("Sell")} ${dated(s.day, s.at, k)}${s.state === "waiting" ? ` · ${tt("Waiting")}` : ""}` : "—"}
              </span>
            </button>
          );
        })}
      </div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-2 px-4 pt-3 text-xs">
        {c.macd ? (
          <Fact label={tt("MACD / its signal")}>
            <span className={line > signal ? "text-gain" : "text-loss"}>{line.toFixed(1)} / {signal.toFixed(1)}</span>
            <span className="block font-normal text-muted-foreground">{since(f.macd_turn)}</span>
          </Fact>
        ) : (
          <Fact label={tt("EMA 9 / 21")}>
            <span className={f.fast! > f.slow! ? "text-gain" : "text-loss"}>{f.fast! > f.slow! ? tt("9 above 21") : tt("9 below 21")}</span>
            <span className="block font-normal text-muted-foreground">{since(f.ema)}</span>
          </Fact>
        )}
        <Fact label={tt("RSI / its SMA")}>
          <span className={f.rsi > f.ma ? "text-gain" : "text-loss"}>{f.rsi.toFixed(1)} / {f.ma.toFixed(1)}</span>
          <span className="block font-normal text-muted-foreground">{since(f.osc)}</span>
        </Fact>
        <Fact label={dm(f.day ?? x.day)}>{tt("candles to {0}", { 0: f.at })}</Fact>
      </dl>
      {p && result && (
        <div className={cn("mx-4 mt-3 rounded-lg border px-3 py-2", p.side === "buy" ? "border-gain/40 bg-gain/5" : "border-loss/40 bg-loss/5")}>
          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <Fact label={tt("Entry")}>{pts(p.price)}</Fact>
            <Fact label={tt("SL")} cls="text-loss">{pts(p.sl!)}</Fact>
            <Fact label={tt("Target")} cls="text-gain">{pts(p.target!)}</Fact>
            <Fact label={tt("Result")} cls={result.cls}>{result.word} {pct(result.gain!)}</Fact>
          </dl>
          {odds && odds[0] >= FEW && (
            <p className="mt-2 text-xs text-muted-foreground">
              {tt("Odds")}: <span className="font-medium text-gain">{tt("target {0}%", { 0: odds[1] })}</span> · <span className="font-medium text-loss">{tt("SL {0}%", { 0: odds[2] })}</span> ·{" "}
              {!swing(tf) && <>{tt("neither by 15:15 {0}%", { 0: 100 - odds[1] - odds[2] })} · </>}{tt("{0} past signals", { 0: odds[0] })}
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
          lines={c.fast && [
            { label: "EMA 9", values: c.fast, stroke: "var(--line-blue)" },
            { label: "EMA 21", values: c.slow!, stroke: "var(--foreground)", dash: "5 3" },
          ]}
          marks={c.marks.map(([i, side, state]) => ({ i, label: state === "cancelled" ? "✕" : `${side === "buy" ? tt("Buy") : tt("Sell")}${state === "waiting" ? " …" : ""}`, at: side === "buy" ? "low" : "high" }))}
          levels={p ? [{ label: tt("Target"), value: p.target!, stroke: "var(--gain)" }, { label: tt("SL"), value: p.sl!, stroke: "var(--loss)" }] : undefined}
          rsi={{ values: c.rsi, ma: c.ma, guides: [30, 50, 70], share: c.macd ? 0.45 : 0.36, trend }}
          macd={c.macd && { values: c.macd, signal: c.macd_sig! }}
          height={c.macd ? 420 : 350}
          width={wide ? 640 : 400}
        />
      </div>
      <div className="mt-3 border-t">
        <h3 className="px-4 pt-3 pb-1 text-xs font-medium">{tt("Last signals")}</h3>
        <SignalTable tf={tf} signals={f.signals} price={last} sub={(s) => <><span className="whitespace-nowrap">{s.macd_at ? `MACD ${turned(s.macd_day, s.macd_at, tf, s.day)}` : `EMA ${turned(s.ema_day, s.ema_at!, tf, s.day)}`}</span><span className="max-sm:hidden"> · </span><span className="whitespace-nowrap max-sm:block">RSI {turned(s.rsi_day, s.rsi_at, tf, s.day)}</span>{s.state === "confirmed" && (s.state_at !== s.at || (s.state_day ?? s.day) !== s.day) && <span className="block whitespace-nowrap text-muted-foreground" title={stateWords(s, tf)}><span aria-hidden>✓ {turned(s.state_day, s.state_at!, tf)}</span><span className="sr-only">{stateWords(s, tf)}</span></span>}</>} />
      </div>
      {t && (
        <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground">
          {c.macd ? (swing(tf) ? tt("Confirmed signals since {0}: {1} buys averaged {2} and {3} sells {4} to the target or the SL, before charges. The market rose in these years, which helps buys. Use it as information only.", {
            0: tf === "240" ? 2020 : 2007, 1: t.buy[0], 2: pct(t.buy[1]), 3: t.sell[0], 4: pct(t.sell[1]),
          }) : tt("Confirmed signals, 2020–26: {0} buys averaged {1} and {2} sells {3} by 15:15, before charges. No reliable profit, so use it as information only.", {
            0: t.buy[0], 1: pct(t.buy[1]), 2: t.sell[0], 3: pct(t.sell[1]),
          })) : swing(tf) ? tt("Confirmed signals since {0}: {1} buys averaged {2} and {3} sells {4} to the target or the SL, before charges. Too few to rely on, so use it as information only.", {
            0: tf === "240" ? 2020 : 2007, 1: t.buy[0], 2: pct(t.buy[1]), 3: t.sell[0], 4: pct(t.sell[1]),
          }) : tt("Confirmed signals, 2020–26: {0} buys averaged {1} and {2} sells {3} by 15:15, before charges. No reliable profit, so use it as information only.", {
            0: t.buy[0], 1: pct(t.buy[1]), 2: t.sell[0], 3: pct(t.sell[1]),
          })}
        </p>
      )}
    </section>
  );
}

type Rule = "ema" | "macd";
const RULE = "index-ema:rule";

export function IndexEma() {
  const [rule, setRuleState] = useState<Rule>(() => (localStorage.getItem(RULE) === "macd" ? "macd" : "ema"));
  const setRule = (v: Rule) => {
    setRuleState(v);
    localStorage.setItem(RULE, v);
  };
  const macd = rule === "macd";
  return (
    <>
      <Hero bold={macd ? tt("Index MACD,") : tt("Index EMA,")} light={tt("with RSI agreeing.")}>
        {macd ? tt("NIFTY 50 and BANK NIFTY. Buy: MACD 9/21/9 crosses above its signal line and RSI crosses above its SMA. Sell: both cross below.") : tt("NIFTY 50 and BANK NIFTY. Buy: EMA 9 crosses above EMA 21 and RSI crosses above its SMA. Sell: both cross below.")}
      </Hero>
      <Board key={rule} rule={rule} pick={<Segmented<Rule> value={rule} onChange={setRule} label={tt("Signals by")} options={[["ema", "EMA + RSI"], ["macd", "MACD + RSI"]]} />} />
    </>
  );
}

function Board({ rule, pick }: { rule: Rule; pick: ReactNode }) {
  const macd = rule === "macd";
  const got = usePoll<Answer>(`/api/index/${rule}`, 60_000);
  const v = dataOf(got);
  const pulse = useLivePulse();
  const [trend, setTrend] = useTrendLines();
  return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          {pick}
          <TrendSwitch on={trend} set={setTrend} />
          {trend && <p className="max-w-[75ch] text-xs leading-relaxed text-muted-foreground">{trendWords()}</p>}
        </div>
        {v?.rows?.length ? (
          <div className="grid items-start gap-5 lg:grid-cols-2">
            {v.rows.map((x) => (
              <Card key={x.name} x={x} px={pulse && pulse.day === x.day ? pulse.px[PULSE[x.name]]?.[0] : undefined} trend={trend} />
            ))}
          </div>
        ) : (
          <p role="status" className="mc-card px-4 py-6 text-sm text-muted-foreground">
            {got.state === "loading" ? tt("Loading…") : got.state === "offline" ? tt("The index board could not be loaded. Trying again every minute.") : tt("No index candles yet: they come with the next update in market hours.")}
          </p>
        )}
        <section data-nav="" className="mc-card overflow-hidden">
          <Notes>
            <div className="max-w-[80ch] space-y-3 px-4 pb-4 text-xs leading-relaxed text-muted-foreground">
              {macd ? (
                <>
                  <p>{tt("The two crosses seldom land on the same candle. They may be any number of candles apart, in either order, as long as both still hold: the signal is the candle that completes the pair. Each MACD cross gives one signal at most, at any RSI level.")} {tt("Times are the candle's, as on a chart: 11:10–11:15 opened at 11:10, and its signal came at 11:15.")}</p>
                  <p>{tt("A signal then waits until MACD is at least {0} × ATR 14 from its signal line, for up to {1} candles. Waiting: not there yet. Confirmed: act from here; the entry, SL and target count from that candle (✓ in the list). Cancelled (✕ on the chart): the lines crossed back first, or the gap stayed too small.", { 0: v?.gap ?? 0.05, 1: v?.patience ?? 6 })}</p>
                  <p>{tt("On 5-minute candles in 2020–26 this cut the signals that flipped within 6 candles from 35% to 27%. The average result stayed about the same: no reliable profit.")}</p>
                  <p>{tt("The star beside a signal is Claude's analysis of it: ✓ the rest agrees, – mixed, ✕ against. It comes up to a minute after the signal, from the chart, the other timeframes, the big shares, the world's markets and the news. It has no tested record yet.")}</p>
                  <p>{tt("MACD 9/21/9 is EMA 9 less EMA 21, and its signal line is the EMA 9 of that. The bars on the chart are the gap between the two.")}</p>
                </>
              ) : (
                <>
                  <p>{tt("The two crosses seldom land on the same candle. They may be any number of candles apart, in either order, as long as both still hold: the signal is the candle that completes the pair. Each EMA cross gives one signal at most.")} {tt("Times are the candle's, as on a chart: 11:10–11:15 opened at 11:10, and its signal came at 11:15.")}</p>
                  <p>{tt("A signal then waits until EMA 9 and 21 are at least {0} × ATR 14 apart, for up to {1} candles. Waiting: not there yet. Confirmed: act from here; the entry, SL and target count from that candle (✓ in the list). Cancelled (✕ on the chart): the lines crossed back first, or the gap stayed too small.", { 0: v?.gap ?? 0.05, 1: v?.patience ?? 6 })}</p>
                  <p>{tt("On 5-minute candles in 2020–26 this cut the signals that flipped within 6 candles from 25% to 19%. The average result stayed about the same: no reliable profit.")}</p>
                </>
              )}
              <p>{tt("RSI is 14 candles and its SMA is 14. Only finished candles count, so a signal never disappears. The board is updated every 5 minutes in market hours.")}</p>
              <p>{tt("SL: the low (sell: high) of the last 10 candles. Target: twice that risk. Out at 15:15.")} {tt("Watch only: nothing here is traded.")}</p>
              <p>{macd ? tt("4 hours (09:15–13:15, 13:15–15:30) and 1 day: about 40 and 20 signals a year for each index, and they run for days or weeks. They have no 15:15 exit: they stay open until the target or the SL.") : tt("4 hours (09:15–13:15, 13:15–15:30) and 1 day: signals are rare, about 10 to 20 a year, and run for days or weeks. They have no 15:15 exit: they stay open until the target or the SL, and may wait overnight for the gap.")}</p>
            </div>
          </Notes>
        </section>
      </div>
  );
}
