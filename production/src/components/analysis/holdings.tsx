import { AnimatePresence, motion } from "motion/react";
import {
  ArrowDownRight,
  ArrowUpRight,
  CircleAlert,
  ClipboardPaste,
  Minus,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Signed, Stagger, rise } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { FIELD, FIELD_LABEL, Tile } from "@/components/mc";
import { Input } from "@/components/ui/input";
import { fetchJson } from "@/lib/api";
import { CLOUD } from "@/lib/cloud";
import { pct, price } from "@/lib/format";
import { cn } from "@/lib/utils";

import { tt } from "@/lib/i18n";
/*
 * "My holdings": the user's positions judged with rules tested on NIFTY 500 stocks 2010–2026 (aitrader/holdings.py,
 * runs/investor_factors.py). Kept in this browser only (localStorage).
 */

interface Holding {
  sym: string;
  qty: string;
  avg: string;
  buy_date: string;
}
type Verdict = "ADD" | "HOLD" | "REVIEW" | "REDUCE";
interface Row {
  sym: string;
  input: string; // what was typed (a name or an old symbol is matched to an NSE symbol)
  industry: string | null;
  verdict: Verdict;
  headline: string;
  close: number;
  asof: string;
  qty: number;
  avg: number;
  value: number;
  cost: number;
  pnl: number;
  pnl_pct: number | null;
  weight: number | null;
  held_days: number | null;
  factors: {
    mom12_1: number;
    mom_pct: number;
    trend200: number;
    sma200: number;
    from_high: number;
    hi52: number;
    vol: number;
    vol_pct: number;
    ret1y: number;
  };
  reasons: { text: string; tone: "good" | "bad" | "info" }[];
  actions: string[];
  evidence: { excess: [number, number]; crash: [number, number] };
}
interface Result {
  ok: boolean;
  error?: string;
  asof: string | null;
  rows: Row[];
  errors: { input: string; sym: string; error: string }[];
  summary: {
    value: number;
    cost: number;
    pnl: number;
    pnl_pct: number | null;
    stocks: number;
    counts: Record<Verdict, number>;
    by_value: Record<Verdict, number>;
    sectors: Record<string, number>;
    vol: number | null;
    warnings: string[];
  };
  universe: number;
  built: string;
}

const KEY = "holdings:v1";
const EMPTY: Holding = { sym: "", qty: "", avg: "", buy_date: "" };

const VERDICT: Record<
  Verdict,
  { label: string; cls: string; dot: string; word: string }
> = {
  ADD: {
    label: tt("Add"),
    cls: "bg-gain text-white",
    dot: "bg-gain",
    word: "beat",
  },
  HOLD: {
    label: tt("Hold"),
    cls: "bg-olive text-white",
    dot: "bg-olive",
    word: "beat",
  },
  REVIEW: {
    label: tt("Review"),
    cls: "bg-mustard text-[var(--on-mustard)]",
    dot: "bg-mustard",
    word: "trailed",
  },
  REDUCE: {
    label: tt("Reduce"),
    cls: "bg-loss text-white",
    dot: "bg-loss",
    word: "trailed",
  },
};

/** A date typed as YYYY-MM-DD, DD-MM-YYYY or DD/MM/YYYY → YYYY-MM-DD ("" if it isn't one). */
function isoDate(s: string): string {
  const t = s.trim();
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}

const num = (s: string) => Number(s.replace(/[₹,\s"]/g, ""));

/**
 * Rows from text pasted from a broker's holdings export or a spreadsheet. With a header line the columns are found by
 * name (instrument / symbol, qty / quantity, avg / average / buy price, date); without one each line is read as
 * "symbol quantity average-price [buy date]".
 */
function parseHoldings(text: string): Holding[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const split = (l: string) =>
    (l.includes("\t")
      ? l.split("\t")
      : l.includes(",")
        ? l.split(",")
        : l.split(/\s+/)
    ).map((x) => x.trim().replace(/^"|"$/g, ""));
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const find = (re: RegExp) => head.findIndex((h) => re.test(h));
  const hasHeader = head.some((h) =>
    /instrument|symbol|stock|scrip|qty|quantity|avg|average/.test(h),
  );
  const out: Holding[] = [];
  if (hasHeader) {
    const iS = find(/instrument|symbol|stock|scrip|name/);
    const iQ = find(/qty|quantity|shares/);
    const iA = find(/avg|average|buy price|cost price/);
    const iD = find(/date/);
    for (const l of lines.slice(1)) {
      const c = split(l);
      const sym = (c[iS] ?? "").replace(/-(EQ|BE|BZ)$/i, "");
      if (!sym || !(num(c[iQ] ?? "") > 0)) continue;
      out.push({
        sym: sym.toUpperCase(),
        qty: String(num(c[iQ])),
        avg: String(num(c[iA] ?? "") || ""),
        buy_date: iD >= 0 ? isoDate(c[iD] ?? "") : "",
      });
    }
    return out;
  }
  for (const l of lines) {
    const c = split(l);
    const nums = c
      .slice(1)
      .filter((x) => !isoDate(x) && Number.isFinite(num(x)));
    const date = c.find((x) => isoDate(x)) ?? "";
    if (!c[0] || nums.length < 2) continue;
    out.push({
      sym: c[0].replace(/-(EQ|BE|BZ)$/i, "").toUpperCase(),
      qty: String(num(nums[0])),
      avg: String(num(nums[1])),
      buy_date: isoDate(date),
    });
  }
  return out;
}

export function Holdings() {
  const [rows, setRows] = useState<Holding[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Holding[];
      return v.length ? v : [{ ...EMPTY }];
    } catch {
      return [{ ...EMPTY }];
    }
  });
  const [paste, setPaste] = useState<string | null>(null);
  const [res, setRes] = useState<Result>();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  useEffect(
    () =>
      localStorage.setItem(
        KEY,
        JSON.stringify(rows.filter((r) => r.sym || r.qty || r.avg)),
      ),
    [rows],
  );

  const set = (i: number, k: keyof Holding, v: string) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const valid = rows.filter((r) => r.sym.trim() && Number(r.qty) > 0);

  async function judge() {
    setBusy(true);
    setErr(undefined);
    try {
      const d = await fetchJson<Result>(
        "/api/holdings",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            holdings: valid.map((r) => ({
              sym: r.sym.trim(),
              qty: Number(r.qty),
              avg: Number(r.avg) || 0,
              buy_date: r.buy_date || null,
            })),
          }),
        },
        180_000,
      );
      if (d.error) throw new Error(d.error);
      setRes(d);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Panel
        eyebrow={tt(
          "Kept in this browser only · paper research, not investment advice",
        )}
        title={tt("Your holdings")}
        aside={
          <button
            onClick={() => setPaste(paste == null ? "" : null)}
            className="font-heading flex items-center gap-1.5 text-xs font-semibold underline decoration-mustard decoration-2 underline-offset-2"
          >
            <ClipboardPaste aria-hidden className="size-3.5" />{" "}
            {tt("Paste from your broker")}
          </button>
        }
      >
        <AnimatePresence initial={false}>
          {paste != null && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="mb-3 overflow-hidden"
            >
              <label htmlFor="h-paste" className={FIELD_LABEL}>
                {tt(
                  'Paste the holdings table (Zerodha / Groww / Upstox export, or a sheet): with a header row, or one stock a line as "SYMBOL quantity average-price [buy date]"',
                )}
              </label>
              <textarea
                id="h-paste"
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                rows={5}
                placeholder={
                  "Instrument,Qty.,Avg. cost\nRELIANCE,50,1250\nINFY,100,1800.5\n\nor\n\nHDFCBANK 300 860 15-01-2023"
                }
                className="mt-1 w-full rounded-lg border border-[var(--outline)] bg-card p-2 font-mono text-xs"
              />
              <div className="mt-1.5 flex items-center gap-3 text-xs">
                <button
                  onClick={() => {
                    const got = parseHoldings(paste);
                    if (got.length) {
                      setRows(got);
                      setPaste(null);
                    }
                  }}
                  className="font-heading rounded-full border border-[var(--outline)] bg-mustard px-3 py-1 font-bold text-[var(--on-mustard)]"
                >
                  {tt("Use these (")}
                  {parseHoldings(paste).length} {tt("found)")}
                </button>
                <span className="text-muted-foreground">
                  {tt("Replaces the table below.")}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left">
                {[
                  tt("Symbol or name"),
                  tt("Quantity"),
                  tt("Average buy price ₹"),
                  tt("Buy date (optional, for tax)"),
                  "",
                ].map((h) => (
                  <th key={h} className={cn(FIELD_LABEL, "pb-1 font-semibold")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="py-0.5 pr-2">
                    <Input
                      aria-label={tt("Symbol")}
                      value={r.sym}
                      onChange={(e) =>
                        set(i, "sym", e.target.value.toUpperCase())
                      }
                      placeholder={tt("RELIANCE")}
                      className={cn(FIELD, "w-40")}
                    />
                  </td>
                  <td className="py-0.5 pr-2">
                    <Input
                      aria-label={tt("Quantity")}
                      inputMode="decimal"
                      value={r.qty}
                      onChange={(e) => set(i, "qty", e.target.value)}
                      placeholder="50"
                      className={cn(FIELD, "w-24")}
                    />
                  </td>
                  <td className="py-0.5 pr-2">
                    <Input
                      aria-label={tt("Average buy price")}
                      inputMode="decimal"
                      value={r.avg}
                      onChange={(e) => set(i, "avg", e.target.value)}
                      placeholder="1250"
                      className={cn(FIELD, "w-32")}
                    />
                  </td>
                  <td className="py-0.5 pr-2">
                    <Input
                      aria-label={tt("Buy date")}
                      type="date"
                      value={r.buy_date}
                      onChange={(e) => set(i, "buy_date", e.target.value)}
                      className={cn(FIELD, "w-40")}
                    />
                  </td>
                  <td className="py-0.5">
                    <button
                      aria-label={tt("Remove {0}", { 0: r.sym || "row" })}
                      onClick={() =>
                        setRows((rs) =>
                          rs.length > 1
                            ? rs.filter((_, j) => j !== i)
                            : [{ ...EMPTY }],
                        )
                      }
                      className="p-1 text-muted-foreground hover:text-loss"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button
            onClick={() => setRows((rs) => [...rs, { ...EMPTY }])}
            className="font-heading flex items-center gap-1 text-xs font-semibold"
          >
            <Plus aria-hidden className="size-3.5" /> {tt("Add a stock")}
          </button>
          <span className="text-[0.7rem] text-muted-foreground">
            {tt(
              "If a stock had a split or bonus since you bought, enter the adjusted average price (as your broker shows it now).",
            )}
          </span>
          <button
            onClick={judge}
            disabled={busy || !valid.length || CLOUD}
            className="font-heading ml-auto rounded-full border border-[var(--outline)] bg-foreground px-4 py-1.5 text-xs font-bold text-background shadow-sm disabled:opacity-60"
          >
            {busy
              ? tt("Judging…")
              : tt("Judge {0} holding{1}", {
                  0: valid.length,
                  1: valid.length === 1 ? "" : "s",
                })}
          </button>
        </div>
        {CLOUD && (
          <p className="mt-2 text-xs text-muted-foreground">
            {tt(
              "Judging holdings works when AITrader runs on your computer: it is worked out from what you type, and the website has no server. Each stock's own analysis is under “One stock”.",
            )}
          </p>
        )}
        {err && <p className="mt-2 text-xs text-loss">{err}</p>}
      </Panel>

      {busy && !res && (
        <Stillness>
          {tt(
            "Reading prices and ranking against NIFTY 500… (stocks outside it are fetched from Yahoo the first time)",
          )}
        </Stillness>
      )}
      {res && <Report r={res} busy={busy} />}
      <Method />
    </div>
  );
}

function Report({ r, busy }: { r: Result; busy: boolean }) {
  const s = r.summary;
  const order: Verdict[] = ["ADD", "HOLD", "REVIEW", "REDUCE"];
  const sectors = Object.entries(s.sectors);
  return (
    <Stagger
      key={r.built}
      className={cn(
        "flex flex-col gap-4 transition-opacity",
        busy && "opacity-60",
      )}
    >
      <motion.div
        variants={rise}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        <Tile
          value={`₹${(s.value / 1e5).toFixed(2)}L`}
          label={tt("Value today")}
          note={tt("{0} stocks · prices to {1}", {
            0: s.stocks,
            1: r.asof ?? "—",
          })}
        />
        <Tile
          value={
            <Signed value={s.pnl}>
              {s.pnl_pct == null ? "—" : pct(s.pnl_pct, 1)}
            </Signed>
          }
          label={tt("Gain / loss")}
          note={`${s.pnl < 0 ? "−" : "+"}₹${Math.abs(Math.round(s.pnl)).toLocaleString("en-IN")} on ₹${Math.round(s.cost).toLocaleString("en-IN")}`}
        />
        <div className="mc-card flex flex-col justify-center gap-1.5 px-3.5 py-2.5">
          <p className="eyebrow">{tt("Money by verdict")}</p>
          <div className="flex h-3 overflow-hidden rounded-full border border-[var(--outline)]">
            {order.map((v) =>
              s.by_value[v] > 0 ? (
                <div
                  key={v}
                  className={VERDICT[v].dot}
                  style={{ width: `${s.by_value[v]}%` }}
                  title={`${VERDICT[v].label} ${s.by_value[v]}%`}
                />
              ) : null,
            )}
          </div>
          <p className="flex flex-wrap gap-x-2 text-[0.68rem] tabular-nums">
            {order.map((v) => (
              <span key={v}>
                <span
                  className={cn(
                    "mr-1 inline-block size-1.5 rounded-full align-middle",
                    VERDICT[v].dot,
                  )}
                />
                {VERDICT[v].label} {s.by_value[v].toFixed(0)}%
              </span>
            ))}
          </p>
        </div>
      </motion.div>

      {(s.warnings.length > 0 || r.errors.length > 0) && (
        <motion.div variants={rise}>
          <Panel
            eyebrow={tt("Portfolio checks")}
            title={
              s.warnings.length
                ? tt("{0} thing{1} to fix", {
                    0: s.warnings.length,
                    1: s.warnings.length > 1 ? "s" : "",
                  })
                : tt("Inputs to check")
            }
            dot="tan"
          >
            <ul className="flex flex-col gap-1.5 text-sm">
              {s.warnings.map((w) => (
                <li key={w} className="flex gap-2">
                  <TriangleAlert
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-loss"
                  />
                  {w}
                </li>
              ))}
              {r.errors.map((e) => (
                <li key={e.input} className="flex gap-2 text-muted-foreground">
                  <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                  {e.input}
                  {e.sym !== e.input.toUpperCase()
                    ? tt(" (read as {0})", { 0: e.sym })
                    : ""}
                  : {e.error}
                </li>
              ))}
            </ul>
            {sectors.length > 1 && (
              <div className="mt-3">
                <p className="eyebrow mb-1">{tt("By industry")}</p>
                <div className="flex flex-col gap-1">
                  {sectors.map(([k, v]) => (
                    <div
                      key={k}
                      className="grid grid-cols-[12rem_1fr_3rem] items-center gap-2 text-xs"
                    >
                      <span className="truncate">{k}</span>
                      <div className="h-2 rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-2 rounded-full",
                            v > 35 ? "bg-loss" : "bg-mustard",
                          )}
                          style={{ width: `${Math.min(100, v)}%` }}
                        />
                      </div>
                      <span className="text-right tabular-nums">
                        {v.toFixed(0)}%
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Panel>
        </motion.div>
      )}

      <motion.div variants={rise} className="grid gap-4 lg:grid-cols-2">
        {r.rows.map((h) => (
          <HoldingCard
            key={h.sym + h.input}
            h={h}
            input={h.input.trim().toUpperCase() !== h.sym ? h.input : undefined}
          />
        ))}
      </motion.div>
    </Stagger>
  );
}

function HoldingCard({ h, input }: { h: Row; input?: string }) {
  const v = VERDICT[h.verdict];
  const f = h.factors;
  const chips = [
    {
      k: tt("Momentum"),
      v:
        f.mom_pct >= 50
          ? `top ${Math.max(1, 100 - f.mom_pct)}%`
          : `bottom ${Math.max(1, f.mom_pct)}%`,
      sub: `${pct(f.mom12_1, 0)} 12-mo`,
      good: f.mom_pct >= 70,
      bad: f.mom_pct <= 30,
    },
    {
      k: tt("vs 200-day"),
      v: pct(f.trend200, 1),
      sub: tt("avg ₹{0}", { 0: f.sma200.toLocaleString("en-IN") }),
      good: f.trend200 > 0,
      bad: f.trend200 < 0,
    },
    {
      k: tt("From 52-wk high"),
      v: `−${f.from_high.toFixed(1)}%`,
      sub: tt("high ₹{0}", { 0: f.hi52.toLocaleString("en-IN") }),
      good: f.from_high <= 15,
      bad: f.from_high >= 30,
    },
    {
      k: tt("Volatility"),
      v: `${f.vol}%`,
      sub: tt("above {0}% of N500", { 0: f.vol_pct }),
      good: f.vol_pct <= 30,
      bad: f.vol_pct >= 80,
    },
  ];
  return (
    <section className="mc-card flex flex-col gap-2.5 p-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow truncate">
            {h.industry ?? tt("Not in NIFTY 500")}
            {input
              ? tt(' · you typed "{0}": check it is the right company', {
                  0: input,
                })
              : ""}
          </p>
          <h3 className="font-heading text-2xl leading-none font-bold tracking-tight">
            {h.sym}
          </h3>
        </div>
        <span
          title={tt(
            "Backtest: stocks rated {0} {1} the average NIFTY 500 stock by {2}% (2010–18) and {3}% (2019–26) over the next 6 months; {4}% and {5}% fell more than 25% at some point.",
            {
              0: v.label,
              1: v.word,
              2: Math.abs(h.evidence.excess[0]).toFixed(1),
              3: Math.abs(h.evidence.excess[1]).toFixed(1),
              4: h.evidence.crash[0].toFixed(0),
              5: h.evidence.crash[1].toFixed(0),
            },
          )}
          className={cn(
            "font-heading shrink-0 cursor-help rounded-full border border-[var(--outline)] px-3 py-1 text-sm font-bold tracking-wide",
            v.cls,
          )}
        >
          {v.label}
        </span>
      </header>
      <p className="text-sm font-medium">{h.headline}</p>
      <dl className="grid grid-cols-4 gap-px overflow-hidden rounded-lg border border-[var(--outline)] bg-[var(--outline)] text-center text-xs">
        {[
          { k: tt("Price"), v: price(h.close) },
          {
            k: tt("Value"),
            v: `₹${Math.round(h.value).toLocaleString("en-IN")}`,
          },
          {
            k: tt("Of portfolio"),
            v: h.weight == null ? "—" : `${h.weight.toFixed(1)}%`,
          },
          {
            k: tt("Gain / loss"),
            v:
              h.pnl_pct == null ? (
                "—"
              ) : (
                <Signed value={h.pnl}>{pct(h.pnl_pct, 1)}</Signed>
              ),
          },
        ].map((x) => (
          <div key={x.k} className="bg-card px-1 py-1">
            <dt className="eyebrow !text-[0.55rem]">{x.k}</dt>
            <dd className="font-heading font-semibold tabular-nums">{x.v}</dd>
          </div>
        ))}
      </dl>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {chips.map((c) => (
          <div
            key={c.k}
            className={cn(
              "rounded-md px-2 py-1 text-[0.68rem] leading-tight",
              c.good ? "bg-gain/12" : c.bad ? "bg-loss/12" : "bg-muted/60",
            )}
          >
            <p className="opacity-70">{c.k}</p>
            <p className="font-heading flex items-center gap-0.5 text-sm font-semibold tabular-nums">
              {c.good ? (
                <ArrowUpRight aria-hidden className="size-3 text-gain" />
              ) : c.bad ? (
                <ArrowDownRight aria-hidden className="size-3 text-loss" />
              ) : (
                <Minus aria-hidden className="size-3 opacity-50" />
              )}
              {c.v}
            </p>
            <p className="truncate opacity-70">{c.sub}</p>
          </div>
        ))}
      </div>
      {h.actions.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-md border border-dashed border-[var(--outline)] px-2.5 py-2 text-xs">
          {h.actions.map((a) => (
            <li key={a} className="flex gap-1.5">
              <span className="font-bold">→</span>
              {a}
            </li>
          ))}
        </ul>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer font-semibold text-muted-foreground">
          {tt("Why")}
        </summary>
        <ul className="mt-1.5 flex flex-col gap-1">
          {h.reasons.map((x) => (
            <li key={x.text} className="flex gap-1.5">
              <span
                className={cn(
                  "mt-1 size-1.5 shrink-0 rounded-full",
                  x.tone === "good"
                    ? "bg-gain"
                    : x.tone === "bad"
                      ? "bg-loss"
                      : "bg-muted-foreground/50",
                )}
              />
              {x.text}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function Method() {
  return (
    <details className="mc-card px-4 py-3 text-xs">
      <summary className="font-heading cursor-pointer text-sm font-bold">
        {tt("How the verdicts are made, and what they leave out")}
      </summary>
      <div className="mt-2 flex flex-col gap-2 leading-relaxed">
        <p>
          {tt(
            "Each holding is ranked against today's NIFTY 500 on four things that have long research records, then checked on NIFTY 500 stocks month by month from 2010 to 2026 (6 months ahead, against the average stock):",
          )}
        </p>
        <ul className="ml-4 list-disc">
          <li>
            <b>{tt("Momentum")}</b>{" "}
            {tt(
              "(12-month return, skipping the last month): the top 20% beat the average by about 5%, the bottom 20% trailed by about 3%, in both 2010–18 and 2019–26.",
            )}
          </li>
          <li>
            <b>{tt("Trend")}</b>{" "}
            {tt(
              "(price vs its 200-day average): the same size of effect, in both periods.",
            )}
          </li>
          <li>
            <b>{tt("Distance from the 52-week high")}</b> {tt("and")}{" "}
            <b>{tt("volatility")}</b>
            {tt(
              ": weak at predicting returns lately, but strong at predicting big falls (high-volatility stocks fell more than 25% about four times as often), so they decide the size warnings.",
            )}
          </li>
        </ul>
        <p>
          <b>{tt("Add")}</b>
          {tt(
            ": above the 200-day, momentum in the top 30%, within 15% of the 52-week high (+4.4% vs the average, both periods).",
          )}{" "}
          <b>{tt("Hold")}</b>
          {tt(
            ": above the 200-day and momentum not in the bottom 30% (+0.4 to +0.8%).",
          )}{" "}
          <b>{tt("Review")}</b>
          {tt(": one of the two weak (−1.6 to −2.6%).")} <b>{tt("Reduce")}</b>
          {tt(
            ": below the 200-day and momentum in the bottom 30% (−2.1 to −3.1%, and a 24–29% chance of falling more than 25%).",
          )}
        </p>
        <p>
          {tt(
            "Then the portfolio: no stock over 20%, no industry over 35%, a volatile stock kept small, at least 8–10 stocks, and India's capital-gains tax (20% short-term under 12 months, 12.5% long-term above ₹1.25 lakh) when a sale is suggested. Your buy price never changes the verdict.",
          )}
        </p>
        <p className="text-muted-foreground">
          {tt(
            'Left out: valuation, earnings, debt, management and news. A cheap, improving business can look weak here before the price turns. The test used today\'s NIFTY 500 list, so delisted losers are missing. Weak stocks often still rise: "Reduce" says where money is likely to do better, not that the price will fall. Research only, not investment advice.',
          )}
        </p>
      </div>
    </details>
  );
}
