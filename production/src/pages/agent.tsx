import { BookOpen, Calculator, Check, ChevronDown, Flag, ListChecks, Map as MapIcon, Newspaper, RefreshCw, Search, ShieldCheck, Trophy, TrendingUp, Repeat, X } from "lucide-react";
import { type ButtonHTMLAttributes, type ComponentType, useCallback, useEffect, useState } from "react";

import { KungfuMark } from "@/components/kungfu-mark";
import { Hero } from "@/components/layout";
import { Segmented, Tile } from "@/components/mc";
import { Badge } from "@/components/ui/badge";
import { tt } from "@/lib/i18n";
import { type AgentDay, type AgentResult, type AgentSignal, type AgentSource, type AgentView, agentIndex, agentLive, agentView, type IndexAct, type IndexAgentView, type IndexBook, type IndexReal, type RealMode, type RealTrade } from "@/lib/orders";
import { cn } from "@/lib/utils";

/*
 * Dr. Kungfu Panda, the owner's trading agent (user, 24 Dec 2026: "only visible to me ... should show all the levels it
 * is going with traces, two mode paper and live ... use groww capital in shadow not place order"; "in menu section add
 * this agent"). The app's screen: android/src/app/agent.tsx. Server: aitrader/agent/panda.py, panda_live.py.
 * Its index agent (user, 30 Dec 2026: "add one agent for index also who use macd+rsi and only 5 and 15 min signals"):
 * index_agent.py, the same page behind the Stocks / Index switch. Its real trades ("add live ... on human confirmation or auto"):
 * index_live.py, off until switched on.
 * Live is shadow only: it writes down the orders it would send on the Groww cash and never sends one.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dm = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const R = (r: number) => `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}R`;
const rs = (v: number) => `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
const tone = (v: number) => (v > 0 ? "text-gain" : v < 0 ? "text-loss" : "text-muted-foreground");
const SRC: Record<string, string> = { orb5: "Breakout 09:30", orb945: "Breakout 09:45", rsi60: "RSI 60", macd5: "MACD + RSI · 5 min", macd15: "MACD + RSI · 15 min" };
const onIndex = (source: string) => source.startsWith("macd");
const ICON: Record<string, ComponentType<{ className?: string }>> = {
  Scout: Search, Map: MapIcon, Checks: ListChecks, Analyst: Calculator, News: Newspaper, "Risk guard": ShieldCheck, Trade: Repeat, Manager: Flag, Journal: BookOpen, Coach: TrendingUp, Exam: Trophy,
};

export function Agent() {
  const [v, setV] = useState<AgentView>();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState<"stocks" | "index">("stocks");
  const [said, setSaid] = useState("");
  const read = useCallback(() => agentView().then((r) => (r.ok ? (setV(r), setErr("")) : setErr(r.error ?? "refused"))).catch((e: Error) => setErr(e.message)), []);
  const fast = who === "index" && (v?.index?.real?.trades.some((t) => ["offered", "waiting", "open", "exiting"].includes(t.status)) || (v?.index?.real?.mode ?? "off") !== "off");
  // read now, then every 30 s (5 s while real trades can come): the day's signals change as they come
  useEffect(() => {
    let alive = true;
    const go = () => agentView().then((r) => alive && (r.ok ? (setV(r), setErr("")) : setErr(r.error ?? "refused"))).catch((e: Error) => alive && setErr(e.message));
    go();
    const id = window.setInterval(go, fast ? 5_000 : 30_000);
    return () => { alive = false; window.clearInterval(id); };
  }, [fast]);
  const act = async (what: IndexAct) => {
    setBusy(true);
    setSaid("");
    try {
      const r = await agentIndex(what);
      if (r.ok) setV(r);
      setSaid(r.ok ? (r.said ?? "") : (r.error ?? "refused"));
    } catch (e) {
      setSaid(tt("No answer from the server ({0}). Look at the trade below before you tap again.", { 0: (e as Error).message }));
      void read();
    }
    setBusy(false);
  };
  const setLive = async (mode: "auto" | "off") => {
    setBusy(true);
    try {
      const r = await agentLive(mode);
      if (r.ok) setV(r);
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  if (!v)
    return (
      <Hero bold={tt("Dr. Kungfu Panda,")} light={err ? tt("for the owner.") : tt("loading…")}>
        {err ? <>{tt("Only the owner can open this page.")} <span className="text-muted-foreground">({err})</span></> : null}
      </Hero>
    );
  const lv = v.live, pr = v.promote;
  const index = who === "index";
  const a: IndexAgentView | null | undefined = index ? v.index : v;
  const p = a?.paper;
  const books = index ? v.index?.books : undefined;                        // none on a server from before the two books
  return (
    <>
      <Hero bold={tt("Dr. Kungfu Panda,")} light={tt("your trading agent.")} aside={<KungfuMark size={72} />}>
        {tt("It trades by rules during market hours and learns from every trade. Paper from day one; live switches on by itself once paper makes money, and live is a shadow: it writes down the orders it would send on your Groww cash and never sends one.")}
      </Hero>

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented value={who} onChange={setWho} options={[["stocks", tt("Stocks")], ["index", tt("Index")]]} label={tt("Agent")} />
        {index && <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{tt("NIFTY 50 and BANK NIFTY, on MACD + RSI signals from 5 and 15 minutes only.")}</p>}
      </div>
      {!a || !p ? (
        <p className="mb-8 text-sm text-muted-foreground">{tt("The index agent can't be read right now. It starts after the server's next update.")}</p>
      ) : (
      <>
      {index && v.index?.real && <Real r={v.index.real} busy={busy} said={said} onAct={(x) => void act(x)} />}
      <div className={cn("mb-6 grid grid-cols-1 gap-3", !books && "lg:grid-cols-2")}>
        {!books && <Paper p={p} state={tt("trading")} title={!index && v.results ? tt("Paper · all strategies together") : undefined} />}
        {index ? (
        <section className="mc-card p-4">
          <h2 className="mb-3 font-semibold">{tt("How it trades")}</h2>
          <ul className={cn("space-y-2 text-sm text-muted-foreground", books && "lg:columns-2 lg:gap-x-8 lg:[&>li]:break-inside-avoid")}>
            <li>{tt("Only signals the Index tab shows as confirmed, one trade at a time on each index.")}</li>
            {books && <li>{tt("NIFTY 50 and BANK NIFTY each have their own ₹2,00,000, 3 trades a day, scores and rules. One never changes the other.")}</li>}
            {books && <li>{tt("It trades only when three checks agree: price is outside the first 30 minutes' range, ADX is under 25, and the last 30 minutes' futures volume goes the trade's way.")}</li>}
            {books && <li>{tt("At each signal it reads the 1-hour and daily trend and the nearest demand and supply zones, and learns from its results which of them to trust.")}</li>}
            {books && <li>{tt("Fixed rule: it never takes a signal whose SL is closer than 0.2% of the price.")}</li>}
            <li>{books ? tt("After a trade makes 1R (as much as it risked), its SL follows 3 ATR behind the best price and never moves back. It is out by 15:14.") : tt("After a trade makes 1R (as much as it risked), its SL follows 3 ATR behind the best price and never moves back. There is no target; it is out by 15:14.")}</li>
            <li>{books ? tt("It buys 1 lot of a call (buy signal) or put (sell signal) about 1% in the money, and sells it when the index hits the SL. Money is the option's, at Groww's live prices, after charges. R is the index's move.") : tt("Paper results are in points of the index, not an option's premium.")}</li>
            <li>{books ? tt("On real 2020 to 2026 option prices, one lot made money after charges, but nearly all of it in 2020 and 2026, and it could be luck. Not proven: keep it on paper.") : tt("On 2020 to 2026 prices this rule lost after costs: 0.07R a signal on 5 minutes, 0.02R on 15. Paper shows if learning helps.")}</li>
          </ul>
        </section>
        ) : (
        <section className="mc-card p-4">
          <div className="mb-3 flex items-center gap-2">
            <h2 className="flex-1 font-semibold">{tt("Live · shadow")}</h2>
            <Badge variant={lv.on ? "default" : "outline"}>{lv.on ? tt("on") : tt("off")}</Badge>
          </div>
          {lv.on ? (
            <>
              <p className={cn("font-heading text-3xl font-bold tabular-nums", tone(lv.net))}>{rs(lv.net)}</p>
              <p className="mb-3 text-sm text-muted-foreground">{tt("on your Groww cash since {0} · {1} over {2} trades", { 0: lv.since ? dm(lv.since) : "—", 1: R(lv.r), 2: lv.trades })}</p>
              <p className="text-sm text-muted-foreground">{tt("Each trade's order is written in its trace, marked not sent.")}</p>
            </>
          ) : (
            <div className="space-y-2.5">
              <p className="text-sm text-muted-foreground">{lv.mode === "off" ? tt("Switched off by you. Set it to Auto to let it start once paper makes money.") : tt("Starts by itself once paper makes money:")}</p>
              {lv.mode === "auto" && (
                <ul className="space-y-2 text-sm">
                  <Check1 ok={pr.trades >= pr.need_trades} text={tt("{0} of {1} paper trades", { 0: Math.min(pr.trades, pr.need_trades), 1: pr.need_trades })} progress={Math.min(1, pr.trades / pr.need_trades)} />
                  <Check1 ok={pr.r > 0} text={tt("Paper up overall: {0}", { 0: R(pr.r) })} />
                  <Check1 ok={pr.recent_r > 0} text={tt("Up over its last {0} days: {1}", { 0: pr.days, 1: R(pr.recent_r) })} />
                </ul>
              )}
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-3">
            <Segmented value={lv.mode} onChange={(m) => !busy && void setLive(m)} options={[["auto", tt("Auto")], ["off", tt("Off")]]} label={tt("Live")} />
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">{tt("It switches off by itself if live loses {0} over {1} days. It never sends an order.", { 0: `${Math.abs(pr.demote_r)}R`, 1: pr.days })}</p>
          </div>
        </section>
        )}
      </div>

      {!index && v.results && <Results rows={v.results} />}

      <h2 className="mb-1 font-semibold">{tt("Its levels")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{tt("Every signal goes through these, in order. Tap a signal below to see its trace.")}</p>
      <ol className="mb-8 flex flex-wrap items-center gap-2">
        {a.stages.map((s, i) => {
          const Icon = ICON[s] ?? Check;
          return (
            <li key={s} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium", i >= a.stages.indexOf("Journal") ? "bg-[color-mix(in_oklab,var(--line-blue)_10%,transparent)] text-[var(--line-blue)]" : "mc-card-sm")}>
              <Icon className="size-3.5" />
              <span className="tabular-nums text-muted-foreground">{i + 1}</span> {tt(s)}
            </li>
          );
        })}
      </ol>

      {books ? (
        <div className="mb-6 grid grid-cols-1 gap-x-8 gap-y-10 lg:grid-cols-2">{Object.values(books).map((b) => <Book key={b.sym} b={b} onRead={() => void read()} />)}</div>
      ) : <Log key={who} a={a} index={index} onRead={() => void read()} />}
      <p className="text-xs text-muted-foreground">{index ? tt("The agent trades on paper. Real orders go to Groww only while Real trades is on Confirm or Auto.") : tt("Paper only, and live is a shadow: it writes down the orders it would send on your Groww cash and never sends one.")}</p>
      </>
      )}
    </>
  );
}

/** One index: its own capital, trades, rules and lessons (user, 2 Jan 2027: "two section one for nifty 50 and other is bank"). */
function Book({ b, onRead }: { b: IndexBook; onRead: () => void }) {
  const open = b.today?.signals.find((s) => s.taken && s.state === "open");
  return (
    <section aria-label={b.sym} className="min-w-0">
      <h2 className="mb-3 font-heading text-2xl font-bold">{b.sym}</h2>
      <Paper own money={b.options_from != null} p={b.paper} state={open ? tt("in trade") : tt("trading")} />
      {b.before && <p className="mt-3 text-sm text-muted-foreground">{tt("Before options, on index points: {0} trades, {1}. Kept under Days.", { 0: b.before.trades, 1: `${rs(b.before.net)} · ${R(b.before.r)}` })}</p>}
      <p className="mt-3 mb-8 text-sm text-muted-foreground">
        {b.plan === "zone" ? tt("SL and target now: from the demand and supply zones.") : tt("SL and target now: SL from the last 10 candles, no target.")}{" "}
        {tt("It follows the other way too, and changes on a Friday if that made clearly more.")}
      </p>
      <Log a={b} index own money={b.options_from} onRead={onRead} />
    </section>
  );
}

/** ``money``: the book trades options, so its ₹ counts and not R. */
function Paper({ p, state, own, money, title }: { p: AgentView["paper"]; state: string; own?: boolean; money?: boolean; title?: string }) {
  const Head = own ? "h3" : "h2";
  return (
    <section className="mc-card p-4">
      <div className="mb-3 flex items-center gap-2">
        <Head className="flex-1 font-semibold">{title ?? (money ? tt("Paper · options") : tt("Paper"))}</Head>
        <Badge variant="secondary">{state}</Badge>
      </div>
      <p className={cn("font-heading text-3xl font-bold tabular-nums", tone(p.net))}>{rs(p.equity)}</p>
      <p className="mb-3 text-sm text-muted-foreground">{money ? tt("from {0}: {1} after charges", { 0: rs(p.capital), 1: rs(p.net) }) : tt("from {0}: {1} · {2}", { 0: rs(p.capital), 1: rs(p.net), 2: R(p.r) })}</p>
      <div className="grid grid-cols-3 gap-2">
        <Tile value={p.trades} label={tt("Trades")} />
        <Tile value={p.win_rate != null ? `${p.win_rate}%` : "—"} label={tt("Won")} />
        <Tile value={p.trades ? <span className="text-lg tracking-tight sm:text-[length:inherit]">{money ? rs(p.net / p.trades) : R(p.r / p.trades)}</span> : "—"} label={tt("Per trade")} />
      </div>
    </section>
  );
}

/** Each strategy's own trades side by side (user, 2 Jan 2027: "show their result also like traded strategy 9.45 and rsi"). */
function Results({ rows }: { rows: Record<string, AgentResult> }) {
  const replayed = Object.values(rows).reduce((a, x) => a + x.replay, 0);
  return (
    <section className="mb-8">
      <h2 className="mb-1 font-semibold">{tt("Results by strategy")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        {tt("Each one has its own ₹2,00,000 and trades on its own: up to 3 a day, risking 1% of its money.")}
        {replayed > 0 && ` ${tt("{0} of these trades were replayed afterwards on real prices, not traded live.", { 0: replayed })}`}
      </p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {Object.entries(rows).map(([k, x]) => (
          <div key={k} className="mc-card p-4">
            <div className="flex items-center gap-2">
              <h3 className="flex-1 font-semibold">{tt(SRC[k] ?? k)}</h3>
              {x.open > 0 && <Badge variant="secondary">{tt("{0} in trade", { 0: x.open })}</Badge>}
            </div>
            <p className={cn("mt-2 font-heading text-2xl font-bold tabular-nums", tone(x.net))}>{x.equity != null ? rs(x.equity) : x.trades ? rs(x.net) : "—"}</p>
            {x.equity != null && x.capital != null && <p className="text-sm tabular-nums text-muted-foreground">{tt("from {0}: {1}", { 0: rs(x.capital), 1: `${x.net > 0 ? "+" : ""}${rs(x.net)}` })}</p>}
            <p className="text-sm tabular-nums text-muted-foreground">
              {x.trades ? tt("{0} trades · {1} won · {2} a trade", { 0: x.trades, 1: x.wins, 2: R(x.r / x.trades) }) : tt("No trade yet")}
            </p>
            <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
              {tt("Tested on 2020 to 2026:")} <span className={cn("font-semibold tabular-nums", tone(x.past))}>{tt("{0} a trade", { 0: R(x.past) })}</span> {tt("after charges")}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** What a book did and learned: today, the closed days, the rules and how they changed. ``own``: one of two side by side. */
function Log({ a, index, own, money, onRead }: { a: Pick<AgentView, "today" | "days" | "sources" | "history">; index: boolean; own?: boolean; money?: string; onRead: () => void }) {
  const Head = own ? "h3" : "h2";
  return (
    <>
      <div className="mb-2 flex items-baseline gap-3">
        <Head className="font-semibold">{tt("Today")}</Head>
        <button type="button" onClick={() => onRead()} className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><RefreshCw className="size-3.5" />{tt("Refresh")}</button>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">{tt("Decided the moment each signal comes; followed on the live price to its stop, target or 15:14.")}</p>
      {a.today?.signals.length ? <div className="mc-card mb-8 overflow-hidden"><Day d={a.today} open live money={money} /></div> : <p className="mb-8 text-sm text-muted-foreground">{index ? tt("No signal yet today. MACD + RSI signals on 5 and 15 minutes, as they are confirmed.") : tt("No signal yet today. Breakouts from 09:30 and 09:50, RSI 60 signals as they come.")}</p>}

      <Head className="mb-1 font-semibold">{tt("Days")}</Head>
      <p className="mb-3 text-sm text-muted-foreground">{tt("Newest first, closed after 16:20.")}</p>
      {a.days.length ? (
        <Days days={a.days} money={money} />
      ) : (
        <p className="mb-8 text-sm text-muted-foreground">{tt("Nothing closed yet: the first day closes after today's close.")}</p>
      )}

      <Head className="mb-1 font-semibold">{tt("Rules")}</Head>
      <p className="mb-3 text-sm text-muted-foreground">{tt("Each source learns on its own. Rules change only after the weekly exam.")}</p>
      <div className={cn("mb-8 grid grid-cols-1 gap-3", !own && (index ? "lg:grid-cols-2" : "lg:grid-cols-3"))}>{Object.entries(a.sources).map(([k, s]) => <Source key={k} id={k} s={s} checked={own} />)}</div>

      <Head className="mb-3 font-semibold">{tt("Rule changes")}</Head>
      {a.history.length ? (
        <ul className="mc-card mb-6 divide-y divide-border">
          {a.history.map((h, i) => (
            <li key={i} className="px-4 py-3 text-sm">
              <p className={cn("text-xs font-semibold", h.adopted ? "text-foreground" : "text-muted-foreground")}>
                {[dm(h.day), h.source ? tt(SRC[h.source]) : h.kind === "plan" ? tt("SL and target") : tt("Live"), h.adopted ? (h.v ? `v${h.v}` : tt("done")) : tt("kept the old rules")].join(" · ")}
              </p>
              <p>{h.why}</p>
              {!!h.exam && <p className="text-xs text-muted-foreground">{tt("Exam")}: {h.exam}</p>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-6 text-sm text-muted-foreground">{tt("No change yet. The first weekly lesson runs on Friday; a rule changes only with enough proof.")}</p>
      )}
    </>
  );
}

const WORD: Record<RealTrade["status"], string> = { offered: "Your answer?", waiting: "buying", open: "in trade", exiting: "selling", closed: "closed", skipped: "not bought", failed: "not bought" };
const LIVE = ["waiting", "open", "exiting"];

/** Real trades from the index agent: the mode, how much one may lose, and each one today with its buttons. Auto asks once more. */
function Real({ r, busy, said, onAct }: { r: IndexReal; busy: boolean; said: string; onAct: (x: IndexAct) => void }) {
  const [ask, setAsk] = useState(false);
  const pick = (m: RealMode) => {
    if (busy) return;
    if (m === "auto" && r.mode !== "auto") return setAsk(true);
    setAsk(false);
    onAct({ do: "mode", mode: m });
  };
  return (
    <section className="mc-card mb-3 p-4">
      <div className="mb-1 flex items-center gap-2">
        <h2 className="flex-1 font-semibold">{tt("Real trades · Groww")}</h2>
        {r.net !== 0 && <span className={cn("font-semibold tabular-nums", tone(r.net))}>{rs(r.net)}</span>}
        <Badge variant={r.mode === "off" ? "outline" : "default"}>{r.mode === "off" ? tt("off") : tt("real money")}</Badge>
      </div>
      <p className="mb-3 max-w-[75ch] text-sm text-muted-foreground">
        {r.mode === "off" ? tt("No order is sent. Switch on to buy 1 lot of the call or put each new signal names, with your Groww balance.")
          : r.mode === "confirm" ? tt("Each signal the agent takes is offered here and on your phone. Nothing is bought until you tap Place, within 3 minutes.")
            : tt("Each signal the agent takes is bought at once, without asking you: 1 lot, at most {0} a day.", { 0: r.most })}
      </p>
      {!r.enabled && <p className="mb-3 text-sm font-medium text-loss">{tt("Real orders are switched off on the server, so nothing can be bought.")}</p>}
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <Segmented value={r.mode} onChange={pick} options={[["off", tt("Off")], ["confirm", tt("Confirm")], ["auto", tt("Auto")]]} label={tt("Mode")} />
        <Segmented value={String(r.risk_pct)} onChange={(x) => !busy && onAct({ do: "mode", risk_pct: Number(x) })} options={r.risks.map((x) => [String(x), `${x}%`] as const)} label={tt("Most a trade may lose, of your balance")} />
      </div>
      {ask && (
        <div role="alertdialog" aria-label={tt("Turn on Auto?")} className="mt-4 rounded-xl border border-loss/40 bg-loss/5 p-3">
          <p className="text-sm font-semibold">{tt("Turn on Auto?")}</p>
          <p className="mb-3 max-w-[75ch] text-sm">{tt("It will buy options with real money without asking you. On 2020 to 2026 prices this rule lost after costs, and a stop is not a guarantee: the loss can be bigger than shown.")}</p>
          <div className="flex flex-wrap gap-2">
            <Btn main onClick={() => { setAsk(false); onAct({ do: "mode", mode: "auto" }); }} disabled={busy}>{tt("Turn on Auto")}</Btn>
            <Btn onClick={() => setAsk(false)}>{tt("Keep {0}", { 0: r.mode === "off" ? tt("Off") : tt("Confirm") })}</Btn>
          </div>
        </div>
      )}
      {!!said && <p role="status" className="mt-3 text-sm font-medium text-loss">{said}</p>}
      {r.trades.length > 0 && <ul className="mt-4 divide-y divide-border border-t border-border">{r.trades.map((t) => <RealRow key={t.id} t={t} busy={busy} onAct={onAct} />)}</ul>}
    </section>
  );
}

function RealRow({ t, busy, onAct }: { t: RealTrade; busy: boolean; onAct: (x: IndexAct) => void }) {
  const open = t.status === "open" && t.last && t.fill && t.filled ? (t.last - t.fill) * t.filled : undefined;
  const end = t.events[t.events.length - 1];
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64 text-sm">
        <p className="flex flex-wrap items-center gap-x-2">
          <b className="font-semibold">{t.option ?? t.sym}</b>
          <span className="text-xs tabular-nums text-muted-foreground">{t.at}</span>
          <span className="text-xs font-semibold">{tt(WORD[t.status])}</span>
        </p>
        <p className="text-muted-foreground tabular-nums">
          {t.status === "offered" ? tt("1 lot about {0} · could lose about {1} · {2} s left", { 0: rs(t.cost ?? 0), 1: rs(t.est_loss ?? 0), 2: t.left_s })
            : t.fill ? tt("bought at ₹{0} · stop ₹{1}", { 0: t.fill, 1: t.sl ?? "—" }) + (t.trail ? ` · ${tt("trailing SL {0}", { 0: t.trail.toLocaleString("en-IN") })}` : "") : (t.why ?? end?.what ?? "")}
        </p>
        {t.status === "closed" && <p className="text-muted-foreground">{t.elsewhere ? tt("Sold in the Groww app: see its result there.") : t.why}</p>}
        {LIVE.includes(t.status) && end && <p className="text-xs text-muted-foreground">{end.at} {end.what}</p>}
      </div>
      {t.status === "closed" && !t.elsewhere && <span className={cn("font-semibold tabular-nums", tone(t.net ?? 0))}>{rs(t.net ?? 0)}</span>}
      {open != null && <span className={cn("font-semibold tabular-nums", tone(open))}>{rs(open)}</span>}
      {t.status === "offered" && (
        <span className="flex gap-2">
          <Btn main onClick={() => onAct({ do: "place", id: t.id })} disabled={busy || t.left_s <= 0}>{tt("Place real order")}</Btn>
          <Btn onClick={() => onAct({ do: "skip", id: t.id })} disabled={busy}>{tt("Skip")}</Btn>
        </span>
      )}
      {(t.status === "open" || t.status === "waiting") && <Btn onClick={() => onAct({ do: "exit", id: t.id })} disabled={busy}>{t.status === "open" ? tt("Exit now") : tt("Cancel")}</Btn>}
    </li>
  );
}

function Btn({ main, ...p }: { main?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={cn("min-h-10 rounded-full px-4 text-sm font-semibold transition-colors disabled:opacity-50", main ? "bg-foreground text-background hover:bg-foreground/85" : "border border-border bg-card hover:bg-muted")} />;
}

function Check1({ ok, text, progress }: { ok: boolean; text: string; progress?: number }) {
  return (
    <li>
      <span className="flex items-center gap-2">
        <span className={cn("grid size-4.5 place-items-center rounded-full", ok ? "bg-gain/15 text-gain" : "bg-muted text-muted-foreground")}>{ok ? <Check className="size-3" /> : null}</span>
        {text}
      </span>
      {progress != null && <span className="mt-1 ml-6.5 block h-1.5 overflow-hidden rounded-full bg-muted"><span className={cn("block h-full rounded-full", ok ? "bg-gain" : "bg-foreground")} style={{ width: `${progress * 100}%` }} /></span>}
    </li>
  );
}

/** The closed days, folded into one line (user, 24 Dec 2026: "days as collapsible"); open, each day folds on its own. */
function Days({ days, money }: { days: AgentDay[]; money?: string }) {
  const [open, setOpen] = useState(false);
  const opts = money == null ? [] : days.filter((d) => d.day >= money);           // their ₹; the days before are index points, in R
  const total = opts.length ? opts.reduce((a, d) => a + d.paper.net, 0) : days.reduce((a, d) => a + d.paper.r, 0);
  return (
    <div className="mc-card mb-8 overflow-hidden">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--row-hover)]">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{tt("{0} days", { 0: days.length })}</span>
          <span className="block text-xs text-muted-foreground">{tt("{0} to {1}", { 0: dm(days[days.length - 1].day), 1: dm(days[0].day) })}</span>
        </span>
        <span className={cn("font-semibold tabular-nums", tone(total))}>{opts.length ? rs(total) : R(total)}</span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="divide-y divide-border border-t border-border">{days.map((d) => <Day key={d.day} d={d} open={false} money={money} />)}</div>}
    </div>
  );
}

function Day({ d, open: first, live, money }: { d: AgentDay; open: boolean; live?: boolean; money?: string }) {
  const won = money != null && d.day >= money ? d.paper.net : undefined;
  const [open, setOpen] = useState(first);
  const taken = d.signals.filter((s) => s.taken).length;
  const running = d.signals.filter((s) => s.taken && s.state === "open").length;
  return (
    <div>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--row-hover)]">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{live ? tt("Today · {0}", { 0: dm(d.day) }) : dm(d.day)}</span>
          <span className="block text-xs text-muted-foreground">
            {tt("{0} signals · {1} traded", { 0: d.signals.length, 1: taken })}
            {d.replay ? ` · ${tt("replayed")}` : ""}
            {running ? ` · ${tt("{0} in trade", { 0: running })}` : ""}
            {d.live.on ? ` · ${tt("live shadow {0}", { 0: R(d.live.r) })}` : ""}
          </span>
        </span>
        <span className={cn("font-semibold tabular-nums", tone(won ?? d.paper.r))}>{won != null ? rs(won) : R(d.paper.r)}</span>
        <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          {d.note && <p className="px-1 text-xs font-semibold">{d.note}</p>}
          {d.signals.map((s, i) => <Signal key={`${s.sym}${s.at}${i}`} s={s} />)}
          {d.exam?.map((x, i) => (
            <div key={i} className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm">
              <Trophy className="mt-0.5 size-4 shrink-0" />
              <div><p className="text-xs font-semibold">{tt("Weekly exam")}{x.source ? ` · ${tt(SRC[x.source])}` : ""}</p><p>{x.why}</p>{!!x.exam && <p className="text-xs text-muted-foreground">{x.exam}</p>}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Signal({ s }: { s: AgentSignal }) {
  const [open, setOpen] = useState(false);
  const watched = !s.taken && (s.why ?? "").startsWith("watched");
  const openNow = s.state === "open";
  const soFar = openNow && s.now != null ? (s.side === "buy" ? s.now - s.entry : s.entry - s.now) / Math.max(0.05, Math.abs(s.entry - s.stop)) : undefined;
  const r = s.r ?? 0;
  const o = s.taken ? s.opt : undefined;                                   // the call or put bought on paper: its ₹ first
  const gain = o ? (o.net ?? (o.now - o.buy) * o.lot) : 0;
  return (
    <div className={cn("overflow-hidden rounded-xl border bg-background", open ? "border-foreground/40" : "border-border")}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <b className="font-semibold">{s.sym}</b>
            <span className={cn("text-xs font-semibold", s.side === "buy" ? "text-gain" : "text-loss")}>{s.side === "buy" ? tt("Buy") : tt("Sell")}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{s.at}</span>
            <Badge variant="outline">{tt(SRC[s.source])}</Badge>
          </span>
          {o && <span className="block text-xs tabular-nums">{o.label} · {o.sell != null ? tt("bought ₹{0}, sold ₹{1}", { 0: o.buy, 1: o.sell }) : tt("bought ₹{0}, now ₹{1}", { 0: o.buy, 1: o.now })}</span>}
          <span className="block truncate text-xs text-muted-foreground">{openNow ? (s.now != null ? (onIndex(s.source) ? `${tt("now {0}", { 0: s.now.toLocaleString("en-IN") })} · ${s.trail ? tt("trailing SL {0}", { 0: s.trail.toLocaleString("en-IN") }) : tt("SL {0}", { 0: s.stop.toLocaleString("en-IN") })}` : tt("now ₹{0}", { 0: s.now }) + (s.trail ? ` · ${tt("trailing SL {0}", { 0: s.trail.toLocaleString("en-IN") })}` : "")) : tt("following the price")) : s.taken ? s.ended : s.why}</span>
        </span>
        <span className="text-right">
          <span className={cn("block font-semibold tabular-nums", openNow && s.taken ? "text-[var(--line-blue)]" : s.taken ? tone(o ? gain : r) : "text-muted-foreground")}>
            {s.taken ? (openNow ? tt("in trade") : o ? rs(gain) : R(r)) : watched ? tt("watched") : tt("skipped")}
          </span>
          {o ? <span className={cn("block text-xs tabular-nums", openNow ? tone(gain) : "text-muted-foreground")}>{openNow ? rs(gain) : R(r)}</span> : openNow && soFar != null ? <span className={cn("block text-xs tabular-nums", tone(soFar))}>{R(soFar)}</span> : !s.taken && !openNow ? <span className="block text-xs tabular-nums text-muted-foreground">{tt("would {0}", { 0: R(r) })}</span> : null}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ol className="px-3 pt-1 pb-3">
          {s.trace.map(([stage, ok, note], i) => (
            <li key={i} className="relative flex gap-3 pb-3 last:pb-0">
              {i < s.trace.length - 1 && <span aria-hidden className="absolute top-6 bottom-0 left-[10px] w-px bg-border" />}
              <span className={cn("z-10 grid size-[21px] shrink-0 place-items-center rounded-full", ok ? "bg-gain/15 text-gain" : "bg-loss/15 text-loss")}>
                {ok ? <Check className="size-3" /> : <X className="size-3" />}
              </span>
              <span className="min-w-0 text-sm">
                <b className={cn("block text-xs font-semibold", !ok && "text-loss")}>{tt(stage)}</b>
                <span className="text-muted-foreground">{note}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Source({ id, s, checked }: { id: string; s: AgentSource; checked?: boolean }) {
  const rows = Object.entries(s.w).sort((a, b) => b[1] - a[1]);
  const most = Math.max(0.05, ...rows.map(([, x]) => Math.abs(x)), Math.abs(s.g));
  const bar = (label: string, x: number, strong?: boolean) => (
    <div key={label} className="grid grid-cols-[9rem_minmax(0,1fr)_3.5rem] items-center gap-2 text-xs">
      <span className={cn("truncate", strong && "font-semibold")}>{label}</span>
      <span className="flex h-2">
        <span className="flex flex-1 justify-end">{x < 0 && <span className="h-2 rounded-full bg-loss" style={{ width: `${(Math.abs(x) / most) * 100}%` }} />}</span>
        <span className="w-px bg-border" />
        <span className="flex-1">{x > 0 && <span className="block h-2 rounded-full bg-gain" style={{ width: `${(x / most) * 100}%` }} />}</span>
      </span>
      <span className="text-right tabular-nums text-muted-foreground">{`${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(2)}`}</span>
    </div>
  );
  return (
    <section className="mc-card p-4">
      <div className="mb-2 flex items-center gap-2">
        <span className={cn("size-2 rounded-full", s.on ? "bg-gain" : "bg-muted-foreground/50")} />
        <h3 className="flex-1 font-semibold">{tt(SRC[id] ?? s.name)}</h3>
        <span className="text-xs font-semibold tabular-nums">v{s.v}</span>
        <Badge variant={s.on ? "secondary" : "outline"}>{s.on ? tt("traded") : tt("watched")}</Badge>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">
        {!s.on ? tt("Journaled with what each signal would make, not traded. Switched on only with +0.05R a signal over 48 signals, then the exam.")
          : s.stop.length ? tt("Skips: {0}", { 0: s.stop.join(", ") }) : s.least ? tt("Takes only signals with a potential (entry to target) over ₹{0} and a score of −0.10R or more. It has its own 3 trades a day.", { 0: s.least }) : checked ? tt("Takes every signal that passes the checks and has a score of −0.10R or more.") : tt("Takes every signal with a score of −0.10R or more.")}
        {id.startsWith("orb") && ` ${id === "orb945" ? tt("The range is the 09:30 to 09:45 candle; breaks count from 09:50.") : tt("The range is 09:15 to 09:30. Its stocks come from the live feed at 09:30, so breaks count at once; if the feed is incomplete, from 09:35.")}`}
        {s.trail && ` ${id === "rsi60" ? tt("From 1R on, its SL follows 1R behind the best price. No target.") : tt("It doesn't sell at 2R: the SL moves there to lock the profit, then up with every further 0.5R.")}`}
      </p>
      {rows.length ? <div className="space-y-1.5">{bar(tt("Average signal"), s.g, true)}{rows.map(([k, x]) => bar(k, x))}</div> : <p className="text-xs text-muted-foreground">{tt("No scores yet: they move after every signal.")}</p>}
    </section>
  );
}
