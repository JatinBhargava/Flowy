import { ChevronDown, RefreshCw, Search } from "lucide-react";
import { RuleExplainer } from "@/components/rule-diagram";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { SrsiChart, type SrsiChartData } from "@/components/charts/srsi-chart";

import { Signed, Stagger } from "@/components/dash/motion";
import { Panel } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { Pager, Segmented, StockLink } from "@/components/mc";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { fetchJson } from "@/lib/api";
import { usePulse } from "@/lib/pulse";
import { CLOUD } from "@/lib/cloud";
import { pct, price } from "@/lib/format";
import { FRESH_MS, age, fetchCached, load, save } from "@/lib/store";
import { cn } from "@/lib/utils";

import { tt } from "@/lib/i18n";
/*
 * Smoothed RSI board (server: aitrader/srsi.py, /api/srsi/live). The user's rules: RSI 14 crossing its smoothed MA
 * (RMA 14), first on 5-minute then on 15-minute candles, in 30–40 to buy and 60–70 to sell. Watch only: backtested on
 * 222 F&O stocks 2020–26 with no tradeable edge (runs/srsi_study.py). Every filter here works on the loaded data, so
 * switching is instant; the data itself is re-downloaded at most every 15 minutes.
 */

type Side = "buy" | "sell";
interface Sig {
  side: Side;
  w: 15 | 60; // 15 = the 5-minute cross inside the same 15-minute candle; 60 = up to an hour before
  at: string;
  at5: string;
  rsi5: number | null;
  rsi15: number | null;
  entry: number;
  ret: number;
  stop: number | null; // 0.05 beyond the signal 15-minute candle's low (buy) / high (sell)
  target: number | null; // 2 × the risk
  risk_pct: number | null;
  hit: "stop" | "target" | "15:15" | null; // the first level touched today since the entry
  hit_at: string | null;
}
interface Row {
  sym: string;
  name: string;
  time: string;
  day: string;
  price: number;
  chg: number | null;
  rsi5: number | null;
  ma5: number | null;
  rsi15: number | null;
  ma15: number | null;
  signals: Sig[];
  pending: { side: Side; at5: string; rsi5: number | null; mins: number }[];
  zone: Side | null;
  /** weekly and monthly RSI 14 as of yesterday's close (null when the daily file is missing) */
  rsi_w?: number | null;
  rsi_m?: number | null;
}
interface Live {
  ok?: boolean;
  loading?: boolean;
  error?: string;
  as_of?: string;
  computed?: string;
  source?: string;
  rows?: Row[];
  missing?: string[];
}

const KEY = "srsi:live";
const URL = "/api/srsi/live";
const good = (d: Live) => !!d?.ok && Array.isArray(d.rows);

/** The board from the browser's store at once, refreshed when older than 15 minutes; "still building" answers are retried. */
function useLive() {
  const [data, setData] = useState<Live>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const timer = useRef<number>(undefined);

  const fetchNow = useCallback(async (force = false, tries = 0) => {
    setBusy(true);
    try {
      const d = await fetchJson<Live>(
        force && !CLOUD ? `${URL}?force=1` : URL,
        {},
        60_000,
      );
      if (good(d)) {
        setData(d);
        setError(undefined);
        void save(KEY, d);
      } else if (d?.loading && tries < 30) {
        timer.current = window.setTimeout(
          () => void fetchNow(false, tries + 1),
          10_000,
        ); // the server is downloading candles
        return;
      } else setError(d?.error ?? "No data yet");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    let alive = true;
    let id: number | undefined;
    void (async () => {
      const s = await load<Live>(KEY);
      if (!alive) return;
      if (s && good(s.value)) setData(s.value);
      if (!s || age(s) >= FRESH_MS) void fetchNow();
      id = window.setInterval(() => void fetchNow(), FRESH_MS);
    })();
    return () => {
      alive = false;
      window.clearInterval(id);
      window.clearTimeout(timer.current);
    };
  }, [fetchNow]);

  return { data, busy, error, refresh: () => void fetchNow(true) };
}

interface Charts {
  ok?: boolean;
  error?: string;
  loading?: boolean;
  charts?: Record<string, SrsiChartData>;
}

/** One stock's chart, from the board's chart bundle (downloaded once, the first time a chart opens; kept 15 minutes). */
function StockChart({ r }: { r: Row }) {
  const [d, setD] = useState<SrsiChartData | null>();
  const [err, setErr] = useState<string>();
  useEffect(() => {
    let alive = true;
    fetchCached<Charts>(
      "/api/srsi/charts",
      FRESH_MS,
      120_000,
      (v) => !!v?.ok && !!v.charts,
    )
      .then(
        (v) =>
          alive &&
          (v.charts
            ? setD(v.charts[r.sym] ?? null)
            : setErr(
                v.error ??
                  (v.loading
                    ? "The charts are still being built; try again in a minute."
                    : "No chart data"),
              )),
      )
      .catch(
        (e) => alive && setErr(e instanceof Error ? e.message : String(e)),
      );
    return () => {
      alive = false;
    };
  }, [r.sym]);
  if (err)
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">{err}</p>
    );
  if (d === undefined)
    return (
      <p className="py-10 text-center text-xs text-muted-foreground">
        Loading the chart…
      </p>
    );
  if (d === null)
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        No chart for {r.sym}.
      </p>
    );
  return <SrsiChart d={d} signals={r.signals} />;
}

type Show = "signals" | "waiting" | "zone" | "all";
type Win = "strict" | "hour";
type SideF = "both" | Side;

const sideOk = (f: SideF, s: Side) => f === "both" || f === s;

/** Weekly / monthly RSI rule (runs/srsi_htf.py). Off, or the stock's longer trend must agree with the signal. */
type Trend = "off" | "w50" | "wm50" | "wm60";
const TRENDS: Trend[] = ["off", "w50", "wm50", "wm60"];
function trendOk(r: Row, t: Trend, s: Side) {
  const w = r.rsi_w,
    m = r.rsi_m;
  if (t === "off" || w == null) return true; // no daily data: not filtered (the column shows —)
  const up = s === "buy";
  if (t === "w50") return up ? w > 50 : w < 50;
  if (m == null) return true;
  if (t === "wm50") return up ? w > 50 && m > 50 : w < 50 && m < 50;
  return up ? w > 60 && m > 60 : w < 40 && m < 40;
}

/** What the row shows under the filters: its latest signal, else a waiting 5-minute cross, else the zone. */
function view(r: Row, win: Win, side: SideF, trend: Trend) {
  const ok = (s: Side) => sideOk(side, s) && trendOk(r, trend, s);
  const sigs = r.signals.filter(
    (s) => ok(s.side) && (win === "hour" || s.w === 15),
  );
  const sig = sigs.length ? sigs[sigs.length - 1] : undefined;
  const wait = r.pending
    .filter((p) => ok(p.side))
    .sort((a, b) => a.mins - b.mins)[0];
  const zone = r.zone && ok(r.zone) ? r.zone : null;
  return { sig, sigs, wait, zone };
}

/** Hover card for one option of the side, 5-minute cross and show switches: a heading, what it does, and a note. */
function OptionHint({ head, body, note }: { head: string; body: string; note?: string }) {
  return (
    <span className="block max-w-64 whitespace-normal">
      <span className="font-heading block text-xs font-semibold">{head}</span>
      <span className="mt-0.5 block text-[0.7rem] leading-snug">{body}</span>
      {note && (
        <span className="mt-1 block text-[0.68rem] leading-snug text-muted-foreground">
          {note}
        </span>
      )}
    </span>
  );
}

/** Hover card for one weekly / monthly option: the RSI range each timeframe must be in, for a buy and a sell. */
function TrendHint({
  buy,
  sell,
  note,
}: {
  buy?: [string, string];
  sell?: [string, string];
  note: string;
}) {
  return (
    <span className="block">
      {buy && sell && (
        <span className="mb-1.5 grid grid-cols-[auto_auto_auto] gap-x-4 gap-y-0.5 text-xs tabular-nums">
          <span />
          <span className="text-muted-foreground">{tt("Weekly RSI")}</span>
          <span className="text-muted-foreground">{tt("Monthly RSI")}</span>
          <span className="font-semibold text-gain">{tt("Buy")}</span>
          <span>{buy[0]}</span>
          <span>{buy[1]}</span>
          <span className="font-semibold text-loss">{tt("Sell")}</span>
          <span>{sell[0]}</span>
          <span>{sell[1]}</span>
        </span>
      )}
      <span className="block max-w-60 text-[0.7rem] leading-snug whitespace-normal text-muted-foreground">
        {note}
      </span>
    </span>
  );
}

function TrendCell({ w, m }: { w?: number | null; m?: number | null }) {
  if (w == null) return <span className="text-muted-foreground">—</span>;
  const tone = (x?: number | null) =>
    x == null ? "text-muted-foreground" : x > 50 ? "text-gain" : "text-loss";
  return (
    <span
      className="tabular-nums"
      title={tt("Weekly and monthly RSI 14 at yesterday's close")}
    >
      <span className={tone(w)}>{w.toFixed(0)}</span>
      <span className="text-muted-foreground"> · </span>
      <span className={tone(m)}>{m == null ? "—" : m.toFixed(0)}</span>
    </span>
  );
}

function RsiCell({ rsi, ma }: { rsi: number | null; ma: number | null }) {
  if (rsi == null) return <span className="text-muted-foreground">—</span>;
  const above = ma != null && rsi > ma;
  return (
    <span
      className="tabular-nums"
      title={
        ma != null
          ? tt("RSI {0} vs its smoothed MA {1}", { 0: rsi, 1: ma })
          : undefined
      }
    >
      <b className={cn(rsi <= 40 ? "text-gain" : rsi >= 60 ? "text-loss" : "")}>
        {rsi.toFixed(1)}
      </b>
      <span className="text-muted-foreground">
        {" "}
        {above ? "▲" : "▼"} {tt("MA")} {ma?.toFixed(1) ?? "—"}
      </span>
    </span>
  );
}

function StateBadge({ v }: { v: ReturnType<typeof view> }) {
  const base =
    "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.7rem] font-semibold whitespace-nowrap";
  if (v.sig)
    return (
      <span
        className={cn(
          base,
          v.sig.side === "buy"
            ? "bg-gain/15 text-gain"
            : "bg-loss/15 text-loss",
        )}
        title={tt(
          "5-min cross {0} (RSI {1}), 15-min cross completed {2} (RSI {3})",
          { 0: v.sig.at5, 1: v.sig.rsi5, 2: v.sig.at, 3: v.sig.rsi15 },
        )}
      >
        {v.sig.side === "buy" ? tt("Buy signal") : tt("Sell signal")} ·{" "}
        {v.sig.at}
        {v.sigs.length > 1 && (
          <span className="font-normal opacity-80">+{v.sigs.length - 1}</span>
        )}
      </span>
    );
  if (v.wait)
    return (
      <span
        className={cn(base, "bg-mustard/25 text-foreground")}
        title={tt(
          "The 5-minute RSI crossed in the band; the 15-minute cross has not followed yet",
        )}
      >
        {v.wait.side === "buy" ? tt("Buy") : tt("Sell")}
        {tt(": 5-min crossed")} {v.wait.at5} {tt("· waiting")}
      </span>
    );
  if (v.zone)
    return (
      <span className={cn(base, "bg-muted text-foreground")}>
        {tt("In the")}{" "}
        {v.zone === "buy" ? tt("buy (30–40)") : tt("sell (60–70)")} {tt("zone")}
      </span>
    );
  return <span className="text-xs text-muted-foreground">—</span>;
}

export function Srsi() {
  const { data, busy, error, refresh } = useLive();
  const [q, setQ] = useState("");
  const [side, setSide] = useState<SideF>("both");
  const [win, setWin] = useState<Win>("strict");
  const [trend, setTrendState] = useState<Trend>(() => {
    const t = localStorage.getItem("srsi-trend") as Trend | null;
    return t && TRENDS.includes(t) ? t : "wm50";
  });
  const setTrend = (t: Trend) => {
    setTrendState(t);
    localStorage.setItem("srsi-trend", t);
  };
  const [show, setShow] = useState<Show>("signals");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const SIZE = 25;

  // today: each row's price and % change move with the droplet's 20-second live prices
  const pulse = usePulse();
  const rows = useMemo(
    () =>
      (data?.rows ?? []).map((r) => {
        const px = pulse?.px[r.sym]?.[0];
        if (px == null || r.day !== pulse?.day) return r;
        const prev = r.chg != null ? r.price / (1 + r.chg / 100) : null;
        return { ...r, price: px, chg: prev ? 100 * (px / prev - 1) : r.chg };
      }),
    [data, pulse],
  );
  const views = useMemo(
    () => rows.map((r) => ({ r, v: view(r, win, side, trend) })),
    [rows, win, side, trend],
  );
  const counts = useMemo(
    () => ({
      signals: views.filter((x) => x.v.sig).length,
      waiting: views.filter((x) => !x.v.sig && x.v.wait).length,
      zone: views.filter((x) => !x.v.sig && !x.v.wait && x.v.zone).length,
      all: views.length,
    }),
    [views],
  );
  const list = useMemo(() => {
    const needle = q.trim().toUpperCase();
    const rank = (x: (typeof views)[number]) =>
      x.v.sig ? 0 : x.v.wait ? 1 : x.v.zone ? 2 : 3;
    return views
      .filter(
        ({ r }) =>
          !needle ||
          r.sym.includes(needle) ||
          r.name.toUpperCase().includes(needle),
      )
      .filter(({ v }) =>
        show === "signals"
          ? !!v.sig
          : show === "waiting"
            ? !v.sig && !!v.wait
            : show === "zone"
              ? !v.sig && !v.wait && !!v.zone
              : true,
      )
      .sort(
        (a, b) =>
          rank(a) - rank(b) ||
          (b.v.sig?.at ?? "").localeCompare(a.v.sig?.at ?? "") ||
          a.r.sym.localeCompare(b.r.sym),
      );
  }, [views, q, show]);
  useEffect(() => setPage(1), [q, side, win, show]);
  const shown = list.slice((page - 1) * SIZE, page * SIZE);
  const day = rows[0]?.day;

  return (
    <>
      <Hero
        bold={tt("RSI reversal,")}
        light={tt("watched.")}
        aside={
          <button
            onClick={refresh}
            disabled={busy}
            className="font-heading flex items-center gap-2 rounded-full border border-[var(--outline)] bg-card px-4 py-2 text-sm font-semibold shadow-sm disabled:opacity-60"
          >
            <RefreshCw
              aria-hidden
              className={cn("size-4", busy && "animate-spin")}
            />{" "}
            {tt("Refresh")}
          </button>
        }
      >
        {tt(
          "RSI crossing its smoothed average, first on 5-minute then on 15-minute candles. Watch only: in testing it had no edge after charges.",
        )}
      </Hero>

      <Stagger className="flex flex-col gap-6">
        <section data-nav={tt("Signals")} className="mc-card flex flex-col gap-4 p-4 sm:gap-5 sm:p-5">
          <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
            <div className="relative min-w-52 flex-1">
              <Search
                aria-hidden
                className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={tt("Search a stock")}
                className="h-8 rounded-full pl-9 text-sm"
              />
            </div>
            <Segmented
              label={tt("Side")}
              value={side}
              onChange={setSide}
              options={[
                [
                  "both",
                  tt("Buy & sell"),
                  <OptionHint
                    key="hint1"
                    head={tt("Both kinds of signal")}
                    body={tt(
                      "Buy: the RSI 14 turns up through its average inside 30–40 (a dip turning up). Sell: it turns down inside 60–70 (a rise turning down).",
                    )}
                  />,
                ],
                [
                  "buy",
                  tt("Buy"),
                  <OptionHint
                    key="hint2"
                    head={tt("Dips turning up only")}
                    body={tt(
                      "The 5-minute, then the 15-minute RSI 14 crosses above its average while inside 30–40.",
                    )}
                    note={tt(
                      "The side the paper book trades (with weekly and monthly RSI above 50).",
                    )}
                  />,
                ],
                [
                  "sell",
                  tt("Sell"),
                  <OptionHint
                    key="hint3"
                    head={tt("Rises turning down only")}
                    body={tt(
                      "The 5-minute, then the 15-minute RSI 14 crosses below its average while inside 60–70.",
                    )}
                    note={tt("Sells lost money in all 7 tested years: watch only.")}
                  />,
                ],
              ]}
            />
            <Segmented
              label={tt("5-min cross")}
              value={win}
              onChange={setWin}
              options={[
                [
                  "strict",
                  tt("Same 15 min"),
                  <OptionHint
                    key="hint4"
                    head={tt("5-minute cross inside the confirming candle")}
                    body={tt(
                      "The 5-minute cross must happen within the 15-minute candle whose RSI cross confirms it.",
                    )}
                    note={tt("The tested rule and the paper book's: fewer, tighter signals.")}
                  />,
                ],
                [
                  "hour",
                  tt("Within 1 hour"),
                  <OptionHint
                    key="hint5"
                    head={tt("5-minute cross up to an hour earlier")}
                    body={tt(
                      "The 5-minute cross may come up to an hour before the 15-minute cross that confirms it.",
                    )}
                    note={tt("More signals; not the tested setting.")}
                  />,
                ],
              ]}
            />
            <Segmented
              label={tt("Weekly · monthly RSI")}
              value={trend}
              onChange={setTrend}
              options={[
                [
                  "off",
                  tt("Off"),
                  <TrendHint
                    key="hint6"
                    note={tt("No weekly or monthly rule: every signal counts.")}
                  />,
                ],
                [
                  "w50",
                  tt("Weekly > 50"),
                  <TrendHint
                    key="hint7"
                    buy={["50 – 100", tt("any")]}
                    sell={["0 – 50", tt("any")]}
                    note={tt(
                      "Only the weekly trend must agree with the signal.",
                    )}
                  />,
                ],
                [
                  "wm50",
                  tt("Both > 50"),
                  <TrendHint
                    key="hint8"
                    buy={["50 – 100", "50 – 100"]}
                    sell={["0 – 50", "0 – 50"]}
                    note={tt(
                      "Weekly and monthly trend must both agree. Tested safest: worst fall −21% instead of −40%.",
                    )}
                  />,
                ],
                [
                  "wm60",
                  tt("Both > 60"),
                  <TrendHint
                    key="hint9"
                    buy={["60 – 100", "60 – 100"]}
                    sell={["0 – 40", "0 – 40"]}
                    note={tt(
                      "Strong trend only, as in MTF pullback. Few signals; sells are rare.",
                    )}
                  />,
                ],
              ]}
            />
          </div>
          <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3 border-t border-border pt-4">
            <Segmented
              label={tt("Show")}
              value={show}
              onChange={setShow}
              options={[
                [
                  "signals",
                  tt("Signals today ({0})", { 0: counts.signals }),
                  <OptionHint
                    key="hint10"
                    head={tt("Confirmed today")}
                    body={tt(
                      "Stocks where both the 5-minute and the 15-minute RSI have crossed today, under the switches above.",
                    )}
                  />,
                ],
                [
                  "waiting",
                  tt("Waiting for 15-min ({0})", { 0: counts.waiting }),
                  <OptionHint
                    key="hint11"
                    head={tt("Half way there")}
                    body={tt(
                      "The 5-minute RSI has crossed; the 15-minute one has not confirmed yet, and may not.",
                    )}
                  />,
                ],
                [
                  "zone",
                  tt("In the zone ({0})", { 0: counts.zone }),
                  <OptionHint
                    key="hint12"
                    head={tt("Inside a zone, no cross yet")}
                    body={tt(
                      "The RSI 14 is inside 30–40 (buy zone) or 60–70 (sell zone), but has not crossed its average yet.",
                    )}
                  />,
                ],
                [
                  "all",
                  tt("All ({0})", { 0: counts.all }),
                  <OptionHint
                    key="hint13"
                    head={tt("Every stock on the board")}
                    body={tt("All F&O stocks, with or without a signal, a cross or a zone.")}
                  />,
                ],
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {data?.rows
                ? tt("{0} · candles to {1} · {2}{3}", {
                    0: day ?? "",
                    1: rows[0]?.time ?? "—",
                    2: data.computed ? `built ${data.computed}` : "",
                    3: data.missing?.length
                      ? ` · ${data.missing.length} without data`
                      : "",
                  })
                : busy
                  ? tt(
                      "Loading… the first load downloads today's candles (1–3 minutes)",
                    )
                  : (error ?? "")}
            </p>
          </div>

          {list.length === 0 ? (
            <p className="rounded-xl border-2 border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
              {!data?.rows
                ? busy
                  ? tt("Loading the board…")
                  : (error ?? tt("No data"))
                : show === "signals"
                  ? tt(
                      "No signal today with these filters. Signals need both crosses inside the band, which is rare: try “Within 1 hour” or “Waiting for 15-min”.",
                    )
                  : tt("Nothing matches these filters.")}
            </p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{tt("Stock")}</TableHead>
                    <TableHead className="text-right">{tt("Price")}</TableHead>
                    <TableHead className="text-right">{tt("Today")}</TableHead>
                    <TableHead>{tt("RSI 5-min")}</TableHead>
                    <TableHead>{tt("RSI 15-min")}</TableHead>
                    <TableHead
                      title={tt(
                        "Weekly and monthly RSI 14 at yesterday's close",
                      )}
                    >
                      {tt("Week · month")}
                    </TableHead>
                    <TableHead>{tt("State")}</TableHead>
                    <TableHead>{tt("Entry · SL · target")}</TableHead>
                    <TableHead className="text-right">
                      {tt("Since signal")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map(({ r, v }) => (
                    <Fragment key={r.sym}>
                      <TableRow
                        onClick={() => setOpen(open === r.sym ? null : r.sym)}
                        aria-expanded={open === r.sym}
                        className={cn(
                          "cursor-pointer",
                          open === r.sym && "bg-row-hover",
                        )}
                      >
                        <TableCell>
                          <span className="flex items-center gap-1.5">
                            <ChevronDown
                              aria-hidden
                              className={cn(
                                "size-3.5 text-muted-foreground transition-transform",
                                open === r.sym && "rotate-180",
                              )}
                            />
                            <StockLink sym={r.sym} />
                          </span>
                          <span className="block max-w-56 truncate pl-5 text-[0.7rem] text-muted-foreground">
                            {r.name}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {price(r.price)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Signed value={r.chg}>{pct(r.chg, 2)}</Signed>
                        </TableCell>
                        <TableCell>
                          <RsiCell rsi={r.rsi5} ma={r.ma5} />
                        </TableCell>
                        <TableCell>
                          <RsiCell rsi={r.rsi15} ma={r.ma15} />
                        </TableCell>
                        <TableCell>
                          <TrendCell w={r.rsi_w} m={r.rsi_m} />
                        </TableCell>
                        <TableCell>
                          <StateBadge v={v} />
                        </TableCell>
                        <TableCell>
                          <Levels s={v.sig} />
                        </TableCell>
                        <TableCell className="text-right">
                          {v.sig ? (
                            <span
                              title={tt("From {0}, the open after the signal", {
                                0: price(v.sig.entry),
                              })}
                            >
                              <Signed value={v.sig.ret}>
                                {pct(v.sig.ret, 2)}
                              </Signed>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                      {open === r.sym && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell
                            colSpan={9}
                            className="bg-card p-3 whitespace-normal"
                          >
                            <StockChart r={r} />
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  ))}
                </TableBody>
              </Table>
              <Pager
                page={page}
                size={SIZE}
                total={list.length}
                onPage={setPage}
                what="stocks"
              />
            </>
          )}
        </section>

        {/* the rules and the backtest: reference, read once; the board above is what is used every day */}
        <div className="grid gap-4 md:grid-cols-3">
          <Panel
            eyebrow={tt("Buy signal")}
            title={tt("Dip turning up")}
            dot="olive"
          >
            <ol className="flex list-decimal flex-col gap-1 pl-4 text-sm leading-relaxed">
              <li>
                {tt(
                  "5-minute RSI is between 30 and 40 and crosses above its smoothed average (RMA 14). The candle closes.",
                )}
              </li>
              <li>
                {tt(
                  "Then the 15-minute RSI, also 30–40, crosses above its smoothed average.",
                )}
              </li>
              <li>{tt("The signal is when that 15-minute candle closes.")}</li>
            </ol>
          </Panel>
          <Panel
            eyebrow={tt("Sell signal")}
            title={tt("Rise turning down")}
            dot="tan"
          >
            <ol className="flex list-decimal flex-col gap-1 pl-4 text-sm leading-relaxed">
              <li>
                {tt(
                  "5-minute RSI is between 60 and 70 and crosses below its smoothed average. The candle closes.",
                )}
              </li>
              <li>
                {tt(
                  "Then the 15-minute RSI, also 60–70, crosses below its smoothed average.",
                )}
              </li>
              <li>{tt("The signal is when that 15-minute candle closes.")}</li>
            </ol>
          </Panel>
          <Panel
            eyebrow={tt("Tested 2020–26 · 222 F&O stocks")}
            title={tt("What it did")}
            dot="mustard"
          >
            <ul className="flex flex-col gap-1.5 text-sm leading-relaxed">
              <li>
                <b>{tt("Intraday buy")}</b>
                {tt(
                  ": beat a random entry by 0.12% a trade, but charges (0.10%) took it all. ₹2L → ₹1.26L.",
                )}
              </li>
              <li>
                <b>{tt("Hold to the sell signal")}</b>
                {tt(
                  ": ₹2L → ₹5.11L, but random buys held as long did better (−0.46% a trade).",
                )}
              </li>
              <li>
                <b>{tt("Short on the sell signal")}</b>
                {tt(": lost in all 7 years.")}
              </li>
              <li>
                <b>{tt("Weekly and monthly RSI above 50")}</b>
                {tt(
                  ": safer, not an edge. Intraday buy ₹2L → ₹1.82L (₹1.29L without it), worst fall −21% instead of −40%; still below charges.",
                )}
              </li>
              <li>
                <b>{tt("Both above 60, held to the sell signal")}</b>
                {tt(
                  ": ₹2L → ₹6.93L, worst fall −29%, but only as good as random buys in the same strong stocks. The trend did the work, not the RSI cross.",
                )}
              </li>
            </ul>
          </Panel>
        </div>

        <RuleExplainer rule="srsi" title={tt("5-minute first, then 15-minute")}>
          {tt(
            "RSI dips into 30–40 and turns up through its smoothed average on the 5-minute chart; the signal counts only when the 15-minute RSI does the same. The sell signal is the mirror image in 60–70. Each signal gets a stop just beyond that 15-minute candle and a 2R target.",
          )}
        </RuleExplainer>

        <p className="text-xs leading-relaxed text-muted-foreground">
          {tt(
            "“Since signal” is the move from the open right after the signal to the last price, in the signal's direction. Updates every 15 minutes in market hours. Paper research only: nothing here is advice or places an order.",
          )}
        </p>
      </Stagger>
    </>
  );
}

/** Entry · stop · target of a signal, and the first level touched since (the trade also ends on the opposite signal or at 15:15). */
function Levels({ s }: { s?: Sig | null }) {
  if (!s) return <span className="text-muted-foreground">—</span>;
  const out =
    s.hit === "target"
      ? {
          cls: "bg-gain/15 text-gain",
          txt: tt("Target hit {0}", { 0: s.hit_at ?? "" }),
        }
      : s.hit === "stop"
        ? {
            cls: "bg-loss/15 text-loss",
            txt: tt("Stopped {0}", { 0: s.hit_at ?? "" }),
          }
        : s.hit === "15:15"
          ? { cls: "bg-muted text-muted-foreground", txt: tt("Closed 15:15") }
          : { cls: "bg-mustard/25 text-foreground", txt: tt("Open") };
  return (
    <div
      className="flex flex-col gap-0.5 text-[0.7rem] leading-tight tabular-nums"
      title={tt(
        "Stop just beyond the signal 15-minute candle's low (buy) or high (sell), target 2 × that risk; the trade also ends on the opposite signal or at 15:15. Backtest 2020–26: no stop / target choice made money after charges; this one lost least.",
      )}
    >
      <span>
        <span className="opacity-70">
          {s.side === "sell" ? tt("Sell") : tt("Buy")}
        </span>{" "}
        <b>{price(s.entry)}</b>
      </span>
      <span>
        <span className="opacity-70">{tt("SL")}</span>{" "}
        <span className="text-loss">
          {s.stop == null ? "—" : price(s.stop)}
        </span>
        <span className="opacity-70"> · {tt("T")}</span>{" "}
        <span className="text-gain">
          {s.target == null ? "—" : price(s.target)}
        </span>
      </span>
      {s.stop != null && (
        <span className={cn("w-fit rounded px-1 py-px font-semibold", out.cls)}>
          {out.txt}
        </span>
      )}
    </div>
  );
}
