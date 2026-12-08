import { AnimatePresence, motion } from "motion/react";
import { Check, Info, Search, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";

import { Signed, Stagger, rise } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { FIELD, FIELD_LABEL, RsiBar, Segmented } from "@/components/mc";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { BoardRow } from "@/lib/board";
import {
  Gfs15Analysis,
  OrbAnalysis,
  RulesSummary,
  type RulesResponse,
} from "@/components/analysis/rules";
import { StockChart } from "@/components/analysis/stock-chart";
import { Holdings } from "@/components/analysis/holdings";
import { pct, price } from "@/lib/format";
import { cn } from "@/lib/utils";
import { fetchCached, FRESH_MS } from "@/lib/store";
import { CLOUD } from "@/lib/cloud";

import { tt } from "@/lib/i18n";
/* aitrader/analyze.py analyse_stock: one stock, every view the project has. */

interface Point {
  label: string;
  value: string;
  note: string;
  flag: "good" | "warn" | "info" | string;
}
interface Analysis {
  ok: boolean;
  error?: string;
  sym: string;
  alternatives: { sym: string; name: string }[] | string[];
  row: BoardRow;
  scan?: {
    ok: boolean;
    in_play?: boolean;
    why?: string;
    as_of?: string;
    plan?: {
      side: string;
      status: string;
      state: string;
      entry: number;
      stop: number;
      target: number;
    };
  };
  verdict: {
    trend: string;
    action: string;
    headline: string;
    reasons: string[];
    watch_out: string[];
    levels: Record<string, number>;
  };
  points: { title: string; items: Point[] }[];
  built: string;
}

export function Analysis() {
  const [params, setParams] = useSearchParams();
  const sym = (params.get("sym") ?? "").toUpperCase();
  const view = params.get("view") === "holdings" ? "holdings" : "one";
  const [q, setQ] = useState(sym);
  const [hold, setHold] = useState({
    avg: params.get("avg") ?? "",
    qty: params.get("qty") ?? "",
    side: (params.get("side") === "short" ? "short" : "long") as
      "long" | "short",
  });
  const [names, setNames] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState(false);
  const [data, setData] = useState<Analysis>();
  const [busy, setBusy] = useState(false);
  const reqId = useRef(0);

  useEffect(() => {
    fetchCached<Record<string, string>>(
      "/api/symbols",
      24 * 3600_000,
      30_000,
      (v) => !!v && Object.keys(v).length > 0,
    )
      .then(setNames)
      .catch(() => {});
  }, []);

  // analyse whenever the URL changes: ?sym=…[&avg=…&qty=…&side=…]
  const query = params.toString();
  // The website saves each tracked stock's analysis under ?sym=SYMBOL only: a company name resolves to its symbol
  // here, and advice for a position (avg / qty) needs the server on your computer.
  const fetchQuery = useMemo(() => {
    if (!CLOUD || !sym) return query;
    const t = sym.trim();
    const hit =
      t in names
        ? t
        : Object.entries(names).find(([, n]) =>
            n.toUpperCase().includes(t),
          )?.[0];
    return new URLSearchParams({ sym: hit ?? t }).toString();
  }, [query, sym, names]);
  const positionLocal = CLOUD && Number(params.get("avg")) > 0;
  useEffect(() => {
    if (!sym) return;
    const id = ++reqId.current;
    setBusy(true);
    fetchCached<Analysis>(`/api/analyze?${fetchQuery}`, FRESH_MS, 120_000)
      .then((d) => id === reqId.current && setData(d))
      .catch(
        (e) =>
          id === reqId.current &&
          setData({
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          } as Analysis),
      )
      .finally(() => id === reqId.current && setBusy(false));
  }, [sym, fetchQuery]);

  // ORB + MTF Pullback for the resolved symbol (a company name resolves in the main analysis first)
  const [rules, setRules] = useState<RulesResponse>();
  const resolved = data?.ok ? data.sym : null;
  useEffect(() => {
    setRules(undefined);
    if (!resolved) return;
    let alive = true;
    fetchCached<RulesResponse>(
      `/api/analyze/rules?sym=${encodeURIComponent(resolved)}`,
      FRESH_MS,
      120_000,
    )
      .then((r) => alive && setRules(r))
      .catch(
        (e) =>
          alive &&
          setRules({
            ok: false,
            sym: resolved,
            built: "",
            orb: { ok: false, why: String(e) },
            orb_record: { ok: false, why: String(e) },
            gfs15: { ok: false, why: String(e) },
          }),
      );
    return () => {
      alive = false;
    };
  }, [resolved]);

  const suggestions = useMemo(() => {
    const t = q.trim().toUpperCase();
    if (t.length < 2) return [];
    const out: [string, string][] = [];
    for (const [s, n] of Object.entries(names)) {
      if (s.startsWith(t) || n.toUpperCase().includes(t)) out.push([s, n]);
      if (out.length >= 8) break;
    }
    return out;
  }, [q, names]);

  const go = (s: string) => {
    setQ(s);
    setFocus(false);
    setParams(
      Number(hold.avg) > 0
        ? { sym: s, avg: hold.avg, qty: hold.qty || "0", side: hold.side }
        : { sym: s },
    );
  };

  return (
    <>
      <Hero
        bold={view === "holdings" ? tt("Your holdings,") : tt("One stock,")}
        light={view === "holdings" ? "judged." : tt("every angle.")}
      >
        {view === "holdings"
          ? tt(
              "Each stock you hold ranked against NIFTY 500 on momentum, trend, distance from its high and volatility (rules tested 2010–2026), with a verdict, what to do about size and tax, and a check of the portfolio as a whole. Information, not advice.",
            )
          : tt(
              "Trend, returns against NIFTY, key levels, risk, liquidity, market mood and upcoming events, plus today's ORB and MTF Pullback status. Information, not advice.",
            )}
      </Hero>

      <div className="mb-4">
        <Segmented
          id="an-view"
          value={view}
          onChange={(v) => {
            const p = new URLSearchParams(params);
            if (v === "holdings") p.set("view", "holdings");
            else p.delete("view");
            setParams(p, { replace: true });
          }}
          options={
            [
              ["one", tt("One stock")],
              ["holdings", tt("My holdings")],
            ] as const
          }
        />
      </div>
      {view === "holdings" ? (
        <Holdings />
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim())
                go(
                  suggestions[0]?.[0] && !names[q.trim().toUpperCase()]
                    ? suggestions[0][0]
                    : q.trim().toUpperCase(),
                );
            }}
            className="mc-card relative z-20 mb-4 flex flex-wrap items-end gap-x-3 gap-y-3 px-3.5 py-3"
          >
            <div className="relative w-72 space-y-1">
              <label htmlFor="an-q" className={FIELD_LABEL}>
                {tt("NSE symbol or company name")}
              </label>
              <div className="relative">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id="an-q"
                  value={q}
                  autoComplete="off"
                  placeholder={tt("RELIANCE, Vadilal…")}
                  onFocus={() => setFocus(true)}
                  onBlur={() => setTimeout(() => setFocus(false), 150)}
                  onChange={(e) => setQ(e.target.value)}
                  className={cn(FIELD, "pl-7")}
                />
              </div>
              <AnimatePresence>
                {focus && suggestions.length > 0 && (
                  <motion.ul
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className="mc-card-sm absolute top-full right-0 left-0 mt-1 max-h-72 overflow-auto py-1 text-xs"
                  >
                    {suggestions.map(([s, n]) => (
                      <li key={s}>
                        <button
                          type="button"
                          onMouseDown={() => go(s)}
                          className="flex w-full gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-row-hover"
                        >
                          <b className="font-heading">{s}</b>
                          <span className="truncate text-muted-foreground">
                            {n}
                          </span>
                        </button>
                      </li>
                    ))}
                  </motion.ul>
                )}
              </AnimatePresence>
            </div>
            <span
              aria-hidden
              className="hidden h-8 w-0.5 self-center rounded-full bg-border lg:block"
            />
            <Segmented
              id="hs"
              label={tt("If you hold it")}
              value={hold.side}
              onChange={(side) => setHold({ ...hold, side })}
              options={
                [
                  ["long", tt("Long")],
                  ["short", tt("Short")],
                ] as const
              }
            />
            {(
              [
                ["avg", tt("Your average ₹")],
                ["qty", tt("Quantity")],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="w-24 space-y-1">
                <label htmlFor={`an-${k}`} className={FIELD_LABEL}>
                  {label}
                </label>
                <Input
                  id={`an-${k}`}
                  type="number"
                  min={0}
                  value={hold[k]}
                  onChange={(e) => setHold({ ...hold, [k]: e.target.value })}
                  className={cn(FIELD, "px-2 text-right tabular-nums")}
                />
              </div>
            ))}
            <button
              type="submit"
              className="font-heading mb-0.5 ml-auto flex items-center gap-1.5 rounded-full border border-[var(--outline)] bg-foreground px-4 py-1.5 text-xs font-bold text-background shadow-sm"
            >
              <Search
                aria-hidden
                className={cn("size-3.5", busy && "animate-pulse")}
              />{" "}
              {tt("Analyse")}
            </button>
          </form>

          {positionLocal && (
            <p className="mb-3 text-xs text-muted-foreground">
              {tt(
                "Advice for your own position (average price, quantity) works when AITrader runs on your computer. Here: the stock's analysis as of the last close.",
              )}
            </p>
          )}
          {!sym ? (
            <Stillness>
              {tt(
                "Type a symbol or a company name. Any stock symbol on the other pages opens here too.",
              )}
            </Stillness>
          ) : busy && !data ? (
            <Stillness>
              {tt("Analysing")} {sym}
              {tt("… (a few seconds)")}
            </Stillness>
          ) : data && !data.ok ? (
            <Stillness>
              {data.error ?? tt("Not found.")}
              {Array.isArray(data.alternatives) &&
                data.alternatives.length > 0 && (
                  <span className="mt-2 flex flex-wrap justify-center gap-1.5">
                    {data.alternatives.map((a) => {
                      const s = typeof a === "string" ? a : a.sym;
                      return (
                        <button
                          key={s}
                          onClick={() => go(s)}
                          className="font-heading rounded-full border border-[var(--outline)] px-2.5 py-0.5 text-xs font-semibold hover:bg-mustard hover:text-[var(--on-mustard)]"
                        >
                          {s}
                        </button>
                      );
                    })}
                  </span>
                )}
            </Stillness>
          ) : data ? (
            <Report d={data} busy={busy} rules={rules} />
          ) : null}
        </>
      )}
    </>
  );
}

const FLAG = {
  good: { icon: Check, cls: "text-olive" },
  warn: { icon: TriangleAlert, cls: "text-loss" },
  info: { icon: Info, cls: "text-muted-foreground" },
} as const;

function Report({
  d,
  busy,
  rules,
}: {
  d: Analysis;
  busy: boolean;
  rules?: RulesResponse;
}) {
  const r = d.row;
  const action = d.verdict.action;
  // the intraday cards matter on an in-play day or with a MTF pullback setup / signal; otherwise their one-line summaries are enough
  const live =
    !!rules?.orb?.in_play ||
    [
      "buy",
      "sell",
      "setup_below",
      "setup_above",
      "ssetup_below",
      "ssetup_above",
    ].includes(rules?.gfs15?.state ?? "");
  const [showRules, setShowRules] = useState(false);

  return (
    <Stagger
      key={d.sym + d.built}
      className={cn(
        "flex flex-col gap-4 transition-opacity",
        busy && "opacity-60",
      )}
    >
      {/* who, price, verdict */}
      <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr] [&>*]:min-w-0">
        <motion.section
          variants={rise}
          className="mc-card flex flex-col gap-2 p-4"
        >
          <p className="eyebrow">
            {r.industry} {r.lot ? tt("· F&O lot {0}", { 0: r.lot }) : ""}
          </p>
          <h2 className="font-heading text-3xl leading-none font-bold tracking-tight">
            {d.sym}
          </h2>
          <p className="text-sm text-muted-foreground">{r.name}</p>
          <p className="font-heading text-2xl font-semibold tabular-nums">
            {price(r.close)}{" "}
            <Signed value={r.chg} className="text-base">
              {pct(r.chg, 2)}
            </Signed>
          </p>
          <div className="grid grid-cols-3 gap-2 pt-1">
            {(["m", "w", "d"] as const).map((tf) => (
              <div key={tf}>
                <p className="eyebrow !text-[0.55rem]">
                  {tf === "m"
                    ? tt("Monthly")
                    : tf === "w"
                      ? tt("Weekly")
                      : tt("Daily")}{" "}
                  {tt("RSI")}
                </p>
                <RsiBar
                  v={r.gfs?.[tf] ?? null}
                  label={tt("{0} RSI", {
                    0: tf === "m" ? "Monthly" : tf === "w" ? "Weekly" : "Daily",
                  })}
                />
              </div>
            ))}
          </div>
          <p className="mt-auto text-[0.68rem] text-muted-foreground">
            {tt("Close of")} {r.day} {tt("· beta")} {r.beta ?? "—"} ·{" "}
            {pct(r.hi52, 1)} {tt("from the 52-week high · built")} {d.built}
          </p>
        </motion.section>

        <motion.section
          variants={rise}
          className="mc-card flex flex-col gap-2 p-4"
        >
          <div className="flex items-center gap-3">
            <span
              className={cn(
                "font-heading rounded-full border border-[var(--outline)] px-3 py-1 text-sm font-bold tracking-wide shadow-sm",
                action.includes("NO") || action.includes("WAIT")
                  ? "bg-card"
                  : "bg-mustard text-[var(--on-mustard)]",
              )}
            >
              {action}
            </span>
            <span className="eyebrow">
              {tt("trend")} {d.verdict.trend}
            </span>
          </div>
          <p className="font-heading text-lg leading-snug font-semibold">
            {d.verdict.headline}
          </p>
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
            {d.verdict.reasons.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          {d.verdict.watch_out.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-dashed border-loss/60 bg-loss/10 px-3 py-2 text-xs">
              {d.verdict.watch_out.map((x) => (
                <li key={x} className="flex gap-1.5">
                  <TriangleAlert
                    aria-hidden
                    className="mt-0.5 size-3 shrink-0 text-loss"
                  />{" "}
                  {x}
                </li>
              ))}
            </ul>
          )}
          {Object.keys(d.verdict.levels).length > 0 && (
            <p className="flex flex-wrap gap-x-4 text-xs tabular-nums">
              {Object.entries(d.verdict.levels).map(([k, v]) => (
                <span key={k}>
                  <span className="text-muted-foreground">{k}</span> {price(v)}
                </span>
              ))}
            </p>
          )}
        </motion.section>
      </div>

      {/* the stock's chart with RSI, its last three lows and where RSI is moving */}
      <StockChart sym={d.sym} />

      {/* the two intraday rule sets on this stock */}
      <motion.section variants={rise} className="flex flex-col gap-3">
        <div>
          <p className="eyebrow">{tt("Intraday rules · paper only")}</p>
          <h3 className="font-heading text-xl font-bold tracking-tight">
            {tt("ORB and MTF Pullback on")} {d.sym}
          </h3>
        </div>
        <RulesSummary data={rules} />
        {rules && !live && (
          <button
            onClick={() => setShowRules((v) => !v)}
            className="font-heading self-start text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2"
          >
            {showRules
              ? tt("Hide the ORB and MTF Pullback details")
              : tt(
                  "Show the ORB and MTF Pullback details (nothing to act on today)",
                )}
          </button>
        )}
      </motion.section>
      {(live || showRules) && <OrbAnalysis data={rules} />}
      {(live || showRules) && (
        <Gfs15Analysis
          data={rules}
          dailyHist={
            (
              r.gfs as unknown as {
                long?: {
                  swing?: {
                    hist?: {
                      n: number;
                      win: number | null;
                      avg: number | null;
                    };
                  };
                };
              }
            )?.long?.swing?.hist ?? null
          }
        />
      )}

      {/* the points, three across */}
      <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {d.points
          .filter((p) => p.title !== "Seasonality")
          .map((p) => (
            <motion.div key={p.title} variants={rise}>
              <Panel title={p.title}>
                <ul className="space-y-1.5">
                  {p.items.map((it) => {
                    const f = FLAG[it.flag as keyof typeof FLAG] ?? FLAG.info;
                    return (
                      <li key={it.label}>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <p
                              tabIndex={0}
                              className="flex items-baseline justify-between gap-2 text-xs outline-none"
                            >
                              <span className="flex items-center gap-1.5">
                                <f.icon
                                  aria-label={it.flag}
                                  className={cn(
                                    "size-3 shrink-0 translate-y-0.5",
                                    f.cls,
                                  )}
                                />
                                {it.label}
                              </span>
                              <span className="font-medium tabular-nums">
                                {it.value}
                              </span>
                            </p>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-72 text-xs">
                            {it.note}
                          </TooltipContent>
                        </Tooltip>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            </motion.div>
          ))}
      </div>
    </Stagger>
  );
}
