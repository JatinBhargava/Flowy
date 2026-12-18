import { useCallback, useEffect, useState, type ReactNode } from "react";

import { Signed } from "@/components/dash/motion";
import { Panel, Stillness } from "@/components/dash/panel";
import { held, rupees } from "@/components/picks/trade-log";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { price } from "@/lib/format";
import { tt } from "@/lib/i18n";
import {
  autoStatus,
  setAuto,
  resumeToday,
  setLossLimit,
  setAlso,
  setRefill,
  setSlots,
  walletFunds,
  type AutoPick,
  type AutoView,
  type Funds,
  type LossSetting,
} from "@/lib/orders";
import { cn } from "@/lib/utils";

/** Every Watchlist strategy; the order server says which ones it can run automatically. */
const ALL: { key: string; label: string }[] = [
  { key: "monthly", label: "Monthly 5" },
  { key: "orb5", label: "ORB · RVOL 5" },
  { key: "orb2", label: "ORB · RVOL 2" },
  { key: "orb2c", label: "ORB · RVOL 2 · close entry" },
  { key: "orb2_10", label: "ORB · RVOL 2 · 10-min range" },
  { key: "orb2_1m", label: "ORB · RVOL 2 · 1-min range" },
  { key: "master", label: "Master · ORB · RVOL 2 + breakeven" },
  { key: "gfs15", label: "MTF Pullback" },
  { key: "srsi", label: "RSI Reversal" },
];
const MODE_LABEL: Record<string, string> = {
  off: "Off",
  shadow: "Shadow",
  live: "Live",
};

/** India time now as "HH:MM" and whether it's a weekday (the order server runs on IST). */
function istNow(): { hm: string; weekday: boolean } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    hm: `${get("hour")}:${get("minute")}`,
    weekday: !["Sat", "Sun"].includes(get("weekday")),
  };
}

/** What the order server does next, from the clock and the mode. */
function nextStep(mode: string, live: boolean, cut = "15:05"): string {
  if (mode === "off") return tt("Nothing runs: choose a strategy and a mode.");
  const { hm, weekday } = istNow();
  if (!weekday) return tt("Weekend: the next plan is at 09:31 on Monday.");
  if (hm < "09:31")
    return tt("Waiting for the 15-minute range: the plan is made at 09:31.");
  if (hm < cut)
    return live
      ? tt("Watching breakouts and open trades every 20 seconds.")
      : tt(
          "Watching breakouts and open trades every 20 seconds, as live (shadow: nothing is sent).",
        );
  if (hm < "15:14")
    return tt(
      "No new entries from {0}; open trades are managed to their exit and squared off at 15:14.",
      { 0: cut },
    );
  if (hm <= "15:20") return tt("Squaring off and closing the day.");
  return tt("Day over: the next plan is at 09:31 on the next trading day.");
}

/** The 15-minute range's colour beside RVOL; struck through once the trade went against it (a buy after a red
 *  range, a sell after a green one: about 0R in the 2020–26 backtest, against +0.09R for trades with the colour). */
function RangeColour({
  colour,
  side,
}: {
  colour?: AutoPick["or_color"];
  side?: AutoPick["side"];
}) {
  if (colour !== "red" && colour !== "green") return null;
  const against = side ? (colour === "red") !== (side === "SHORT") : false;
  return (
    <span
      className={cn("ml-1 whitespace-nowrap", against && "line-through")}
      title={
        against
          ? tt("Against the range colour: about 0R a trade in the backtest")
          : undefined
      }
    >
      ·{" "}
      <span
        className={cn(
          "inline-block size-1.5 rounded-full align-middle",
          colour === "red" ? "bg-loss" : "bg-gain",
        )}
      />{" "}
      {colour === "red" ? tt("red range") : tt("green range")}
    </span>
  );
}

/** The time now in India, "HH:MM": an open trade's time held so far. */
const nowHM = () =>
  new Date().toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

/** The trades table's columns: the paper book's (trade-log.tsx) minus its target, plus Value, Now, Stop now, Status. */
const HEAD: [string, string?, string?][] = [
  ["Stock"],
  ["Qty", "text-right", "Shares; before the entry, the buy / sell sizes"],
  ["Value", "text-right", "Shares × the fill price"],
  ["In", "", "When the entry filled"],
  [
    "Entry",
    "text-right",
    "The fill price, with its trigger level; before the entry, both levels",
  ],
  ["Now", "text-right", "The latest price while the trade is open"],
  [
    "Stop now",
    "",
    "No target: from 2R the stop moves up to lock the profit (2R, then each 0.5R)",
  ],
  ["Out", "", "When the trade closed"],
  ["Exit", "text-right"],
  ["Held"],
  ["Status", "", "Where the trade is, and why"],
  ["R", "text-right", "Profit in units of the risk taken (entry to stop)"],
  ["Charges", "text-right"],
  ["Net P&L", "text-right", "After charges; open trades: the P&L so far"],
];

const STATE_TONE: Record<string, string> = {
  waiting: "bg-[#eef1f5] text-[#475569]",
  pending: "bg-[#fff4dc] text-[#9a6700]",
  open: "bg-[#e8f1ff] text-[#1d4ed8]",
  closed: "bg-[#e7f6ec] text-[#15803d]",
  done: "bg-[#eef1f5] text-[#64748b]",
  skipped: "bg-[#eef1f5] text-[#94a3b8]",
};
const STATE_LABEL: Record<string, string> = {
  waiting: "Planned",
  pending: "Entries placed",
  open: "In the trade",
  closed: "Closed",
  done: "Not entered",
  skipped: "Skipped",
};

function Fact({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: string;
}) {
  return (
    <div className="mc-card flex min-w-0 flex-col gap-0.5 px-3.5 py-2.5">
      <span className="eyebrow">{label}</span>
      <span
        className={cn(
          "font-heading text-xl leading-tight font-bold tabular-nums",
          tone,
        )}
      >
        {value}
      </span>
      {note && (
        <span className="truncate text-[0.68rem] text-muted-foreground">
          {note}
        </span>
      )}
    </div>
  );
}

/** The stocks next in line: the next 5 by RVOL from the day's scan (the ranks after the day's N, to 25) still inside their range, refreshed by
 *  the order server at each 5-minute close until the last entry time. Shown only: a stopped-out slot stays empty
 *  (the book and its backtests never refill one), so nothing here is ever traded. */
function NextInLine({
  day,
  refill,
  refillOn,
}: {
  day: AutoView["today"];
  refill?: ReactNode;
  refillOn?: boolean;
}) {
  const bench = day?.bench ?? [];
  const rr = day?.rerank;
  const n = day?.caps.slots ?? 5;
  return (
    <Panel
      eyebrow={
        rr
          ? rr.win_min
            ? tt("By RVOL so far ≥ {0}, inside their last {2} minutes · {1}", {
                0: rr.min,
                1: rr.at,
                2: rr.win_min,
              })
            : tt("By RVOL so far ≥ {0}, still in their range · {1}", {
                0: rr.min,
                1: rr.at,
              })
          : day?.bench_at
            ? refillOn
              ? tt("Next 5 by RVOL still in their range · checked {0}", {
                  0: day.bench_at,
                })
              : tt(
                  "Next 5 by RVOL still in their range · checked {0} · shown only",
                  { 0: day.bench_at },
                )
            : refillOn
              ? tt("Ranks {0}–{1} by RVOL", { 0: n + 1, 1: n + 5 })
              : tt("Ranks {0}–{1} by RVOL · shown only, not traded", {
                  0: n + 1,
                  1: n + 5,
                })
      }
      title={tt("Next in line")}
      dot="olive"
      nav={false}
    >
      {refill}
      {!bench.length ? (
        <p className="text-xs text-muted-foreground">
          {day?.bench_out
            ? tt(
                rr?.win_min
                  ? "None left: all {0} on the list are outside their last 15 minutes or fail the colour rules."
                  : "None left: all {0} on the list already left their range or fail the colour rules.",
                { 0: day.bench_out },
              )
            : day
              ? tt("Not in today's plan (planned before this list existed).")
              : tt("Appears with the plan at 09:31.")}
        </p>
      ) : (
        <>
          {rr?.win_min ? (
            <p className="mb-2 text-[0.7rem] text-muted-foreground">
              {tt(
                "Re-ranked at each 5-minute close by RVOL from 09:15 to now (Yahoo, data to {0}). The range moves with time: each stock's high and low over its last {2} minutes, and the colour rules on that window. {1} more on the list are out (price outside that window, or the colour rules).",
                { 0: rr.as_of ?? rr.at, 1: day?.bench_out ?? 0, 2: rr.win_min },
              )}
            </p>
          ) : rr ? (
            <p className="mb-2 text-[0.7rem] text-muted-foreground">
              {tt(
                "Re-ranked at each 5-minute close by RVOL from 09:15 to now (Yahoo, data to {0}); {1} more on that list already left their range or fail the colour rules.",
                { 0: rr.as_of ?? rr.at, 1: day?.bench_out ?? 0 },
              )}
            </p>
          ) : day?.bench_out ? (
            <p className="mb-2 text-[0.7rem] text-muted-foreground">
              {tt(
                "{0} of ranks {1}–25 already left their range (a later entry would chase), so the list moved up.",
                { 0: day.bench_out, 1: n + 1 },
              )}
            </p>
          ) : null}
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {(
                  [
                    ["#"],
                    ["Stock"],
                    ["Buy above", "text-right"],
                    ["Sell below", "text-right"],
                    ["Now", "text-right"],
                  ] as [string, string?][]
                ).map(([h, cls]) => (
                  <TableHead
                    key={h}
                    className={cn("eyebrow h-7 whitespace-nowrap", cls)}
                  >
                    {tt(h)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {bench.map((b) => {
                const up = b.now != null && b.now >= b.sides.LONG.entry;
                const dn = b.now != null && b.now <= b.sides.SHORT.entry;
                return (
                  <TableRow
                    key={b.sym}
                    className="align-top text-xs tabular-nums"
                  >
                    <TableCell className="text-muted-foreground">
                      {b.rank}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <b>{b.sym}</b>
                      <span className="block text-[0.65rem] text-muted-foreground">
                        {rr ? tt("RVOL so far") : "RVOL"} {b.rvol}
                        <RangeColour colour={b.or_color} />
                        {b.win && <span className="block">{b.win}</span>}
                      </span>
                    </TableCell>
                    <TableCell className="text-right text-gain">
                      {price(b.sides.LONG.entry)}
                    </TableCell>
                    <TableCell className="text-right text-loss">
                      {price(b.sides.SHORT.entry)}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {b.now != null ? price(b.now) : "—"}
                      {b.now != null && (
                        <span
                          className={cn(
                            "block text-[0.65rem]",
                            up
                              ? "text-gain"
                              : dn
                                ? "text-loss"
                                : "text-muted-foreground",
                          )}
                        >
                          {up
                            ? tt("above the range")
                            : dn
                              ? tt("below the range")
                              : tt("inside the range")}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </>
      )}
    </Panel>
  );
}

/**
 * The daily loss limit: ₹, % of the cash, the default (the server's setting, else 2% of the cash) or none. Saved on the
 * order server; can be changed any time, mid-day it applies at the next check. Once reached the day stays stopped.
 * Each trade's own stop-loss is not affected.
 */
type LossUnit = "default" | "rs" | "pct" | "off";
/** one look for the page's fields: Strategy, the loss limit and its amount */
const FIELD =
  "h-9 data-[size=default]:h-9 rounded-lg border border-border bg-card text-sm font-medium shadow-none transition-colors hover:border-foreground/25 disabled:opacity-60";
const unitOf = (x?: LossSetting | null): LossUnit =>
  x?.off ? "off" : x?.rs ? "rs" : x?.pct ? "pct" : "default";
const valOf = (x?: LossSetting | null) => String(x?.rs ?? x?.pct ?? "");

function LossLimit({
  v,
  cash,
  onSaved,
}: {
  v: AutoView;
  cash: number | null;
  onSaved: (x: AutoView) => void;
}) {
  const set = v.state.loss ?? null;
  const [unit, setUnit] = useState<LossUnit>(unitOf(set));
  const [val, setVal] = useState(valOf(set));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  const [rs, pc, off] = [set?.rs, set?.pct, set?.off];
  useEffect(() => {
    // the saved setting changed (saved here or elsewhere): show it; the 20-second refresh alone leaves edits alone
    setUnit(unitOf({ rs, pct: pc, off }));
    setVal(valOf({ rs, pct: pc }));
  }, [rs, pc, off]);
  const def = v.loss_default;
  const pct = def?.pct ?? 2;
  const n = Number(val);
  const amount = unit === "rs" || unit === "pct";
  const ok = !amount || (val !== "" && Number.isFinite(n) && n > 0);
  const changed = unit !== unitOf(set) || (amount && val !== valOf(set));
  const defLabel = def?.server_rs
    ? tt("Default ({0})", { 0: rupees(def.server_rs) })
    : tt("Default ({0}% of cash)", { 0: pct });
  const preview =
    unit === "off"
      ? tt("no daily limit: only each trade's stop-loss")
      : unit === "rs" && ok
        ? `≈ ${rupees(n)}`
        : unit === "pct" && ok && cash != null
          ? `≈ ${rupees((cash * n) / 100)}`
          : unit === "default" && cash != null && !def?.server_rs
            ? `≈ ${rupees((cash * pct) / 100)}`
            : null;

  async function save() {
    if (
      unit === "off" &&
      !confirm(
        tt(
          "Turn off the daily loss limit? Entries keep being placed however much the day is down (each trade still has its stop-loss).",
        ),
      )
    )
      return;
    setBusy(true);
    setMsg(undefined);
    try {
      const x = await setLossLimit(
        unit === "default"
          ? null
          : unit === "off"
            ? { off: true }
            : unit === "rs"
              ? { rs: n }
              : { pct: n },
      );
      if (x.ok) onSaved(x);
      else setMsg(x.error ?? "");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-1.5 sm:w-auto">
      <span className="eyebrow">{tt("Daily loss limit")}</span>
      <div className="flex items-center gap-2">
        <Select
          value={unit}
          disabled={busy}
          onValueChange={(x) => setUnit(x as LossUnit)}
        >
          <SelectTrigger
            className={cn(FIELD, "min-w-0 flex-1 px-3 sm:w-52 sm:flex-none")}
            aria-label={tt("Daily loss limit")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" className="min-w-52">
            <SelectItem value="default" className="py-1.5">
              {defLabel}
            </SelectItem>
            <SelectItem value="rs" className="py-1.5">
              {tt("Amount (₹)")}
            </SelectItem>
            <SelectItem value="pct" className="py-1.5">
              {tt("% of cash")}
            </SelectItem>
            <SelectItem value="off" className="py-1.5 text-loss">
              {tt("No limit")}
            </SelectItem>
          </SelectContent>
        </Select>
        {amount && (
          <label
            className={cn(
              FIELD,
              "flex w-24 shrink-0 items-center gap-1.5 px-3 sm:w-32 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
            )}
          >
            {unit === "rs" && <span className="text-muted-foreground">₹</span>}
            <input
              type="number"
              inputMode="decimal"
              min={unit === "rs" ? 100 : 0.25}
              max={unit === "rs" ? 1000000 : 10}
              step={unit === "rs" ? 100 : 0.25}
              value={val}
              disabled={busy}
              onChange={(e) => setVal(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && ok && changed && save()}
              placeholder={unit === "rs" ? "2000" : "2"}
              aria-label={unit === "rs" ? tt("Amount (₹)") : tt("% of cash")}
              className="w-full min-w-0 bg-transparent tabular-nums outline-none [appearance:textfield] placeholder:text-muted-foreground/60 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            {unit === "pct" && <span className="text-muted-foreground">%</span>}
          </label>
        )}
        <button
          disabled={busy || !ok || !changed}
          onClick={save}
          className="h-9 shrink-0 rounded-lg bg-foreground px-4 text-xs font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-30"
        >
          {busy ? tt("Saving…") : tt("Save")}
        </button>
      </div>
      <span
        className={cn(
          "text-[0.7rem]",
          changed
            ? "font-medium text-[#9a6700]"
            : unit === "off"
              ? "text-loss"
              : "text-muted-foreground",
        )}
      >
        {preview && <>{preview} · </>}
        {changed
          ? tt("not saved yet: press Save")
          : tt("saved; mid-day it applies within 20 s")}
      </span>
      {msg && <span className="text-xs text-loss">{msg}</span>}
    </div>
  );
}

/**
 * Stocks a day for real orders (the N loudest at 09:31). Any time: the day is planned once, so a change applies from
 * the next plan. The cash is split over the N slots (cash × 5 ÷ N a position) at 1% risk each.
 */
function StocksADay({
  v,
  onSaved,
}: {
  v: AutoView;
  onSaved: (x: AutoView) => void;
}) {
  const cur = v.slots ?? v.slots_default ?? 5;
  const top = v.slots_max ?? 10;
  const today = v.today?.caps.slots;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  async function save(n: number) {
    setBusy(true);
    setMsg(undefined);
    try {
      const x = await setSlots(n);
      if (x.ok) onSaved(x);
      else setMsg(x.error ?? "");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="eyebrow">{tt("Stocks a day")}</span>
      <Select
        value={String(cur)}
        disabled={busy}
        onValueChange={(x) => save(Number(x))}
      >
        <SelectTrigger
          className={cn(FIELD, "w-32 px-3")}
          aria-label={tt("Stocks a day")}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" className="min-w-32">
          {Array.from({ length: top }, (_, i) => i + 1).map((n) => (
            <SelectItem key={n} value={String(n)} className="py-1.5">
              {tt("{0} a day", { 0: n })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-[0.7rem] text-muted-foreground">
        {today != null && today !== cur
          ? tt("today: {0} · {1} from the next plan (09:31)", {
              0: today,
              1: cur,
            })
          : tt("the loudest at 09:31 · applies from the next plan")}
      </span>
      {msg && <span className="text-xs text-loss">{msg}</span>}
    </div>
  );
}

/**
 * Opt-in: a slot freed before the last entry time (its trade closed, or its entry ended unfilled) goes to the top
 * next-in-line stock whose range is still untouched, at most N a day. Switching on (or raising N) only outside market
 * hours, like the mode; off any time.
 */
function RefillSlots({
  v,
  locked,
  onSaved,
}: {
  v: AutoView;
  locked: boolean;
  onSaved: (x: AutoView) => void;
}) {
  const cur = v.state.refill;
  const on = !!cur?.on;
  const most = cur?.max ?? 3;
  const top = v.refill_max ?? 5;
  const used = v.today?.refill?.on ? v.today.refill : null;
  const shadow = v.state.mode === "shadow";
  const bar = v.rerank_rvol ?? 0.1;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  async function save(nextOn: boolean, nextMax: number) {
    if (
      nextOn &&
      !on &&
      !confirm(
        tt(
          "Switch on refills (shadow only)? A freed slot before the last entry time goes to the top stock by RVOL so far (at least {1}) whose range is still untouched, up to {0} a day. A test: the backtest made ₹6.9L instead of ₹6.18L at {1}, but about nothing at 3 and 4, so it may be luck.",
          { 0: nextMax, 1: bar },
        ),
      )
    )
      return;
    setBusy(true);
    setMsg(undefined);
    try {
      const x = await setRefill(nextOn, nextMax);
      if (x.ok) onSaved(x);
      else setMsg(x.error ?? "");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 rounded-lg border px-3 py-2.5",
        on ? "border-mustard/50 bg-mustard/10" : "border-border bg-muted/30",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold">
          <Switch
            checked={on}
            disabled={busy || (!on && locked)}
            onCheckedChange={(x) => save(x, most)}
          />
          {tt("Refill freed slots")}
        </label>
        <Select
          value={String(most)}
          disabled={busy || !on}
          onValueChange={(x) => save(true, Number(x))}
        >
          <SelectTrigger
            size="sm"
            className={cn(FIELD, "h-8 w-32 px-2.5 text-xs data-[size=sm]:h-8")}
            aria-label={tt("Refills a day")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="end" className="min-w-32">
            {Array.from({ length: top }, (_, i) => i + 1).map((n) => (
              <SelectItem
                key={n}
                value={String(n)}
                disabled={locked && n > most}
                className="py-1.5 text-xs"
              >
                {tt("up to {0} a day", { 0: n })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <span className="text-[0.68rem] leading-snug text-muted-foreground">
        {used
          ? tt("today: {0} of {1} used · ", { 0: used.used, 1: used.max })
          : ""}
        {on
          ? shadow
            ? tt(
                "a freed slot goes to the top stock here · shadow only, a test",
              )
            : tt("on, but refills run in shadow only: real orders never refill")
          : tt("off: a freed slot stays empty · refills run in shadow only")}
        {locked && !on ? ` · ${tt("switch on after 15:40")}` : ""}
      </span>
      {msg && <span className="text-xs text-loss">{msg}</span>}
    </div>
  );
}

/**
 * Shadow only: the day stopped at its loss limit; lift it for the rest of the day. The order server's loop does it at
 * its next check. Stocks that broke out while stopped are not chased; the rest go back on watch until the cut-off.
 */
function ResumeDay({
  halted,
  asked,
  cut,
  onDone,
}: {
  halted: string;
  asked: boolean;
  cut: string;
  onDone: (x: AutoView) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  async function go() {
    setBusy(true);
    setMsg(undefined);
    try {
      const x = await resumeToday();
      if (x.ok) onDone(x);
      else setMsg(x.error ?? "");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mc-card -mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-l-4 border-l-loss px-4 py-2.5">
      <div className="min-w-0 text-xs leading-relaxed">
        <b className="text-loss">
          {tt("Loss limit reached at {0}: no new entries today.", {
            0: halted,
          })}
        </b>{" "}
        <span className="text-muted-foreground">
          {tt(
            "Shadow only: resume to keep testing until {0}. Stocks that broke out meanwhile are not chased; the rest go back on watch. Set a higher limit or No limit first.",
            { 0: cut },
          )}
        </span>
        {msg && <div className="mt-1 text-loss">{msg}</div>}
      </div>
      <button
        disabled={busy || asked}
        onClick={go}
        className="h-9 shrink-0 rounded-lg bg-foreground px-4 text-xs font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {asked
          ? tt("Resuming… (≤ 20 s)")
          : busy
            ? tt("Saving…")
            : tt("Resume today")}
      </button>
    </div>
  );
}

/**
 * Automatic trading of one strategy on the owner's Groww account (server: aitrader/autotrade.py): the controls, what is
 * happening now, today's trades, the activity log and the rules. Refreshes every 20 seconds.
 */
/**
 * Extra strategies run in shadow beside the main one (each its own day, never an order): switches to pick them
 * (adding one only outside market hours, dropping any time) and each one's day in a compact table.
 */
function AlsoShadow({
  v,
  locked,
  onSaved,
}: {
  v: AutoView;
  locked: boolean;
  onSaved: (x: AutoView) => void;
}) {
  const main = v.state.strategy;
  const on = v.state.also ?? [];
  const others = v.strategies.filter((s) => s.key !== main);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  async function toggle(key: string, want: boolean) {
    setBusy(true);
    setMsg(undefined);
    try {
      const x = await setAlso(
        want ? [...on, key] : on.filter((k) => k !== key),
      );
      if (x.ok) onSaved(x);
      else setMsg(x.error ?? "");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      eyebrow={tt(
        "Run beside the main strategy, in shadow: never an order · each with its own day",
      )}
      title={tt("Also in shadow")}
      dot="mustard"
      nav={false}
    >
      <div className="mb-3 flex flex-wrap gap-x-5 gap-y-2">
        {others.map((s) => {
          const checked = on.includes(s.key);
          return (
            <label
              key={s.key}
              className="flex cursor-pointer items-center gap-2 text-xs font-semibold"
              title={s.rule}
            >
              <Switch
                checked={checked}
                disabled={busy || (!checked && locked)}
                onCheckedChange={(x) => toggle(s.key, x)}
              />
              {s.label}
            </label>
          );
        })}
      </div>
      {locked && (
        <p className="mb-2 text-[0.7rem] text-muted-foreground">
          {tt(
            "Adding one waits until after 15:40; switching one off works now.",
          )}
        </p>
      )}
      {msg && <p className="mb-2 text-xs text-loss">{msg}</p>}
      {(v.also ?? []).map((a) => {
        const d = a.today;
        const picks = d?.picks ?? [];
        const closed = picks.reduce(
          (t, p) => t + (p.state === "closed" ? (p.net ?? 0) : 0),
          0,
        );
        const open = picks.reduce(
          (t, p) => t + (p.state === "open" ? (p.open_pnl ?? 0) : 0),
          0,
        );
        return (
          <div key={a.key} className="mt-3 first:mt-0">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <b className="text-xs">{a.label}</b>
              <span className="text-[0.7rem] text-muted-foreground">
                {d
                  ? tt("planned {0} · day {1}", {
                      0: d.planned_at,
                      1: rupees(closed + open),
                    })
                  : tt("plans at its time today")}
              </span>
            </div>
            {picks.length > 0 && (
              <Table>
                <TableBody>
                  {picks.map((p) => (
                    <TableRow key={p.sym} className="align-top text-xs">
                      <TableCell className="whitespace-nowrap">
                        <b>{p.sym}</b>
                        <RangeColour colour={p.or_color} />
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {p.side
                          ? `${p.side === "LONG" ? tt("buy") : tt("sell")} @ ${price(p.fill ?? 0)}`
                          : ""}
                        <span className="block text-[0.65rem]">
                          {p.status ?? p.skip ?? p.state}
                        </span>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums">
                        {p.state === "closed" ? (
                          <Signed value={p.net ?? 0}>
                            {rupees(p.net ?? 0)}
                          </Signed>
                        ) : p.state === "open" ? (
                          <Signed value={p.open_pnl ?? 0}>
                            {rupees(p.open_pnl ?? 0)}
                          </Signed>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        );
      })}
    </Panel>
  );
}

export function AutoTrading() {
  const [v, setV] = useState<AutoView>();
  const [cash, setCash] = useState<Funds | null>(null);
  const [err, setErr] = useState<string>();
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [strategy, setStrategy] = useState<string>("");
  const [, tick] = useState(0);
  const load = useCallback(() => {
    autoStatus()
      .then((x) => {
        if (!x.ok) return setErr(x.error ?? "");
        setV(x);
        setErr(undefined);
      })
      .catch((e) => setErr(String(e.message ?? e)));
    walletFunds()
      .then((f) => setCash(f.ok ? f : null))
      .catch(() => setCash(null));
    tick((n) => n + 1);
  }, []);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 20_000);
    return () => window.clearInterval(t);
  }, [load]);
  const saved = v?.state.strategy ?? "";
  useEffect(() => {
    setStrategy(saved);
  }, [saved]);

  async function choose(mode: string) {
    const label = ALL.find((s) => s.key === strategy)?.label ?? strategy;
    if (
      mode === "live" &&
      !confirm(
        tt(
          "Switch to LIVE? From the next trading morning Flowy places real orders on your Groww account for {0}, within your limits.",
          { 0: label },
        ),
      )
    )
      return;
    setBusy(true);
    setMsg(undefined);
    try {
      const x = await setAuto(strategy || null, mode);
      if (x.ok) setV(x);
      else setMsg(x.error ?? "");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (err)
    return (
      <Stillness>
        {tt("Automatic trading isn't answering: {0}", { 0: err })}
      </Stillness>
    );
  if (!v) return <Stillness>{tt("Loading…")}</Stillness>;
  const can = new Set(v.strategies.map((s) => s.key));
  const mode = v.state.mode;
  const live = mode === "live";
  const locked = !!v.market_hours;
  const day = v.today;
  const picks = day?.picks ?? [];
  const count = (s: string) => picks.filter((p) => p.state === s).length;
  const open = picks.filter((p) => p.state === "open");
  const openPnl = open.reduce((a, p) => a + (p.open_pnl ?? 0), 0);
  const net = day?.net ?? 0;
  const dayPnl = net + openPnl;
  const limit = day?.caps.max_day_loss ?? null;
  const modeTone = live
    ? "text-[#c2410c]"
    : mode === "shadow"
      ? "text-[#9a6700]"
      : "text-muted-foreground";
  const events = [...(day?.events ?? [])].reverse();

  return (
    <div className="flex flex-col gap-4">
      {/* controls */}
      <div className="mc-card flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-4 py-3">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <div className="flex w-full flex-col gap-1.5 sm:w-auto">
            <span className="eyebrow">{tt("Strategy")}</span>
            <Select
              value={strategy}
              disabled={busy || locked}
              onValueChange={setStrategy}
            >
              <SelectTrigger
                className={cn(FIELD, "w-full px-3 sm:w-64")}
                aria-label={tt("Strategy")}
              >
                <SelectValue placeholder={tt("Choose…")} />
              </SelectTrigger>
              <SelectContent position="popper" className="min-w-64">
                {ALL.map((s) => (
                  <SelectItem
                    key={s.key}
                    value={s.key}
                    disabled={!can.has(s.key)}
                    className="py-1.5"
                  >
                    {s.label}
                    {can.has(s.key) ? "" : ` · ${tt("not automatable yet")}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="eyebrow">{tt("Mode")}</span>
            <div className="flex h-9 items-center rounded-full bg-[#eceff3] p-0.5 dark:bg-white/[0.06]">
              {(["off", "shadow", "live"] as const).map((m) => {
                const on = mode === m;
                const shadowOnly =
                  m === "live" &&
                  !!v.strategies.find((s) => s.key === strategy)?.shadow_only;
                const blocked =
                  (m !== "off" && (locked || !strategy)) || shadowOnly;
                return (
                  <button
                    key={m}
                    disabled={busy || on || blocked}
                    onClick={() => choose(m)}
                    title={
                      shadowOnly
                        ? tt("Shadow only: a forward test, never real orders")
                        : blocked
                          ? locked
                            ? tt(
                                "Only outside market hours (before 09:05 or after 15:40)",
                              )
                            : tt("Choose a strategy first")
                          : ""
                    }
                    className={cn(
                      "h-8 rounded-full px-4 text-xs font-semibold transition-colors disabled:cursor-not-allowed",
                      on
                        ? m === "live"
                          ? "bg-[#c2410c] text-white"
                          : m === "shadow"
                            ? "bg-mustard text-[var(--on-mustard)]"
                            : "bg-white text-foreground shadow-sm dark:bg-white/[0.12]"
                        : blocked
                          ? "text-muted-foreground/50"
                          : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tt(MODE_LABEL[m])}
                  </button>
                );
              })}
            </div>
          </div>
          <StocksADay v={v} onSaved={setV} />
          <LossLimit v={v} cash={cash?.cash ?? null} onSaved={setV} />
        </div>
        <p className="max-w-md text-[0.7rem] text-muted-foreground">
          {locked
            ? tt(
                "Market hours: only Off can be chosen now. Switching on or changing the strategy waits until after 15:40.",
              )
            : tt(
                "Outside market hours: you can switch on or change the strategy now.",
              )}
        </p>
        {msg && <p className="w-full text-xs text-loss">{msg}</p>}
      </div>

      {/* what is happening now */}
      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Fact
          label={tt("Mode")}
          value={tt(MODE_LABEL[mode] ?? mode)}
          tone={modeTone}
          note={
            live
              ? tt("real orders")
              : mode === "shadow"
                ? tt("decides, sends nothing")
                : tt("nothing runs")
          }
        />
        <Fact
          label={tt("Strategy")}
          value={
            v.strategies.find((s) => s.key === v.state.strategy)?.label ?? "—"
          }
          note={
            day
              ? tt("planned {0}", { 0: day.planned_at })
              : tt("no plan yet today")
          }
        />
        <Fact
          label={tt("Groww cash")}
          value={cash?.cash != null ? rupees(cash.cash) : "—"}
          note={
            cash?.mis_available != null
              ? tt("intraday {0} · {1}", {
                  0: rupees(cash.mis_available),
                  1: cash.at ?? "",
                })
              : tt("not available")
          }
        />
        <Fact
          label={tt("Today's P&L")}
          value={<Signed value={dayPnl}>{rupees(dayPnl)}</Signed>}
          note={tt("closed {0} · open {1}", {
            0: rupees(net),
            1: rupees(openPnl),
          })}
        />
        <Fact
          label={tt("Trades")}
          value={`${open.length} / ${count("closed")}`}
          note={tt("open / closed · {0} waiting", {
            0: count("pending") + count("waiting"),
          })}
        />
        <Fact
          label={tt("Loss limit")}
          value={
            day?.halted
              ? tt("Reached")
              : day?.caps.loss_set?.off
                ? tt("No limit")
                : limit
                  ? rupees(limit)
                  : "—"
          }
          tone={day?.halted ? "text-loss" : undefined}
          note={
            day?.halted
              ? tt("no new entries since {0}", { 0: day.halted })
              : limit
                ? `${tt("used {0}", { 0: rupees(Math.max(0, -dayPnl)) })}${day?.caps.loss_basis ? ` · ${tt(day.caps.loss_basis)}` : ""}`
                : day?.caps.loss_set?.off
                  ? tt("turned off on the page")
                  : tt("set when the day is planned")
          }
        />
      </div>
      {day?.halted && mode === "shadow" && day.mode === "shadow" && (
        <ResumeDay
          halted={day.halted}
          asked={
            v.state.resume?.day === day.day &&
            v.state.resume.at !== day.resumed_at
          }
          cut={v.strategies.find((s) => s.key === saved)?.last_entry ?? "15:05"}
          onDone={setV}
        />
      )}
      <p className="-mt-1 text-xs text-muted-foreground">
        <b className="text-foreground">{tt("Now")}:</b>{" "}
        {nextStep(
          mode,
          live,
          v?.strategies.find((s) => s.key === saved)?.last_entry,
        )}{" "}
        {v.last_run
          ? tt("Last check by the order server: {0}.", { 0: v.last_run })
          : ""}
        {v.error ? (
          <span className="text-loss">
            {" "}
            {tt("Last run failed: {0}", { 0: v.error })}
          </span>
        ) : null}
      </p>

      {/* today's trades */}
      <Panel
        eyebrow={
          day
            ? tt("{0} · {1} · {2}", {
                0: day.day,
                1: day.label,
                2: tt(MODE_LABEL[day.mode ?? "shadow"]),
              })
            : tt("Today")
        }
        title={tt("Today's trades")}
        dot={live ? "tan" : "mustard"}
        nav={false}
      >
        {/* the paper book's columns (Picks page, ORB · RVOL), without its target (these strategies have none: the
            lock moves the stop instead), plus this page's own: value, price now, stop now and the order status.
            The column labels stay even with no stock: the empty state is a row under them. */}
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                {HEAD.map(([h, cls, title]) => (
                  <TableHead
                    key={h}
                    title={title ? tt(title) : undefined}
                    className={cn("eyebrow h-7 whitespace-nowrap", cls)}
                  >
                    {tt(h)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {!picks.length && (
                <TableRow className="hover:bg-transparent">
                  <TableCell
                    colSpan={HEAD.length}
                    className="py-3 text-center text-xs text-muted-foreground"
                  >
                    {!day
                      ? mode !== "off"
                        ? tt("Today's plan appears at 09:31 on a trading day.")
                        : tt("Choose a strategy and a mode to start.")
                      : (day.note ?? tt("No pick today."))}
                  </TableCell>
                </TableRow>
              )}
              {picks.map((p: AutoPick) => {
                const s = p.side ? p.sides?.[p.side] : undefined;
                const value = p.qty && p.fill ? p.qty * p.fill : null;
                const last = p.exit ?? p.now;
                const risk = s ? Math.abs(s.entry - s.stop) : 0;
                const r =
                  p.fill != null && last != null && risk > 0
                    ? ((p.side === "SHORT" ? -1 : 1) * (last - p.fill)) / risk
                    : null;
                const closed = p.state === "closed";
                return (
                  <TableRow
                    key={p.sym}
                    className="align-top text-xs tabular-nums"
                  >
                    <TableCell className="whitespace-nowrap">
                      <b>{p.sym}</b>
                      {p.refill && (
                        <span
                          className="ml-1.5 rounded bg-mustard/25 px-1 text-[0.6rem] font-semibold text-[#9a6700]"
                          title={tt("Added by refill (rank {0})", {
                            0: p.rank ?? "—",
                          })}
                        >
                          {tt("refill")}
                        </span>
                      )}
                      {p.side && (
                        <span
                          className={cn(
                            "ml-1.5 text-[0.65rem] font-semibold",
                            p.side === "SHORT" ? "text-loss" : "text-gain",
                          )}
                        >
                          {p.side === "SHORT" ? tt("Sell") : tt("Buy")}
                        </span>
                      )}
                      <span className="block text-[0.65rem] text-muted-foreground">
                        RVOL {p.rvol}
                        <RangeColour colour={p.or_color} side={p.side} />
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      {p.qty ??
                        (p.sides
                          ? `${p.sides.LONG.qty} / ${p.sides.SHORT.qty}`
                          : "—")}
                    </TableCell>
                    <TableCell className="text-right">
                      {value ? rupees(value) : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {p.in_at ?? "—"}
                    </TableCell>
                    <TableCell className="text-right font-medium whitespace-nowrap">
                      {p.fill ? (
                        <>
                          {price(p.fill)}
                          <span className="block text-[0.65rem] font-normal text-muted-foreground">
                            {tt("level {0}", { 0: price(s?.entry) })}
                          </span>
                        </>
                      ) : p.sides ? (
                        <>
                          <span className="text-gain">
                            ↑ {price(p.sides.LONG.entry)}
                          </span>
                          <span className="block text-loss">
                            ↓ {price(p.sides.SHORT.entry)}
                          </span>
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {p.now != null && !closed ? price(p.now) : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {p.cur_stop != null ? (
                        <>
                          <span className="text-loss">{price(p.cur_stop)}</span>
                          {p.lock_r ? (
                            <span className="block text-[0.65rem] text-gain">
                              {tt("locked {0}R", { 0: p.lock_r })}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {p.out_at ?? (p.state === "open" ? tt("open") : "—")}
                    </TableCell>
                    <TableCell className="text-right font-medium">
                      {p.exit != null ? price(p.exit) : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {p.in_at
                        ? held(
                            day?.day,
                            p.in_at,
                            closed ? day?.day : null,
                            closed ? p.out_at : nowHM(),
                          )
                        : "—"}
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[0.68rem] font-semibold whitespace-nowrap",
                          STATE_TONE[p.state],
                        )}
                      >
                        {tt(STATE_LABEL[p.state] ?? p.state)}
                      </span>
                      <span className="mt-0.5 block max-w-56 text-[0.65rem] whitespace-normal text-muted-foreground">
                        {p.skip ?? p.why ?? p.status ?? ""}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      {r == null ? (
                        "—"
                      ) : (
                        <Signed
                          value={r}
                        >{`${r > 0 ? "+" : ""}${r.toFixed(2)}R`}</Signed>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">
                      {p.charges != null ? rupees(p.charges) : "—"}
                    </TableCell>
                    <TableCell className="text-right font-semibold">
                      {p.net != null ? (
                        <Signed value={p.net}>{rupees(p.net)}</Signed>
                      ) : p.open_pnl != null ? (
                        <Signed value={p.open_pnl}>{rupees(p.open_pnl)}</Signed>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Panel>

      <AlsoShadow v={v} locked={locked} onSaved={setV} />

      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] [&>*]:min-w-0">
        {/* activity */}
        <Panel
          eyebrow={
            day?.mode === "live"
              ? tt("Orders sent and Groww's replies, newest first")
              : tt("Decisions, newest first (shadow: nothing was sent)")
          }
          title={tt("Activity")}
          dot="olive"
          nav={false}
        >
          {!events.length ? (
            <p className="text-xs text-muted-foreground">
              {tt("Nothing yet today.")}
            </p>
          ) : (
            <ul className="max-h-96 space-y-1.5 overflow-y-auto pr-1 text-xs">
              {events.map((e, i) => (
                <li
                  key={i}
                  className="border-b border-border pb-1.5 last:border-0"
                >
                  <span className="text-muted-foreground tabular-nums">
                    {e.at}
                  </span>{" "}
                  <b>{e.sym}</b> {e.event}
                  {e.sent ? (
                    <span className="block text-[0.68rem] text-muted-foreground">
                      {e.sent}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          {/* the next 5 by RVOL: shown only */}
          <NextInLine
            day={day}
            refill={<RefillSlots v={v} locked={locked} onSaved={setV} />}
            refillOn={!!v.state.refill?.on}
          />
          {/* the rules */}
          <Panel
            eyebrow={tt("What the order server does")}
            title={tt("Rules")}
            dot="mustard"
            nav={false}
          >
            <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed">
              <li>
                {tt(
                  "09:31: runs the strategy's scan (the 15-minute range is complete) and reads your Groww cash.",
                )}
              </li>
              <li>
                {tt(
                  "Sizing: risk 1% of your cash a trade; a position is worth at most cash × 5 ÷ {2} (intraday) and what Groww allows; then your limits: {0} per position, {1} trades a day.",
                  {
                    0:
                      day?.caps.max_value == null
                        ? tt("no limit")
                        : rupees(day.caps.max_value),
                    1:
                      day?.caps.max_per_day ??
                      tt("up to {0}", { 0: day?.caps.slots ?? v.slots ?? 5 }),
                    2: day?.caps.slots ?? v.slots ?? 5,
                  },
                )}
              </li>
              <li>
                {tt(
                  "Entries: a stop order on each side, buy above the range high or sell below the low; the first to fill wins and the other is cancelled. A side already broken when the plan is ready is not chased.",
                )}
              </li>
              {v.strategies.find((s) => s.key === saved)?.colour && (
                <li>
                  {tt(
                    "Range colour: only the side the 15-minute range's colour points to gets an entry, a buy after a green range, a sell after a red one. A flat range is skipped; if the price breaks the other side first, the entry is cancelled and the stock is done for the day.",
                  )}
                </li>
              )}
              {v.strategies.find((s) => s.key === saved)?.red_close != null && (
                <li>
                  {tt(
                    "Strong red only: a sell needs the red range to have closed in its lowest {0}%. A red range that closed off its low (buyers already in by 09:30) is skipped for the day.",
                    {
                      0: Math.round(
                        100 *
                          (v.strategies.find((s) => s.key === saved)
                            ?.red_close ?? 0),
                      ),
                    },
                  )}
                </li>
              )}
              <li>
                {tt(
                  "Stop-loss at the other side of the range (at most half a day's ATR away), placed as soon as the entry fills.",
                )}
              </li>
              <li>
                {tt(
                  "The lock: no target; at 2R in profit the stop moves to 2R, then up 0.5R at a time.",
                )}
              </li>
              <li>
                {tt(
                  "{0}: unfilled entries are cancelled, no new entry after it. 15:14: anything open is squared off at market.",
                  {
                    0:
                      v.strategies.find((s) => s.key === saved)?.last_entry ??
                      "15:05",
                  },
                )}
              </li>
              <li>
                {v.state.refill?.on
                  ? tt(
                      "Refill (on, shadow only, up to {0} a day): a slot freed before {1} (trade closed, or entry ended unfilled) goes to the top stock by RVOL so far (at least {2}, rechecked at each 5-minute close) whose range is still untouched, sized like the first {3}. Real orders never refill. A test: the backtest gain sits at one RVOL bar only.",
                      {
                        0: v.state.refill.max,
                        3: day?.caps.slots ?? v.slots ?? 5,
                        2: v.rerank_rvol ?? 0.1,
                        1:
                          v.strategies.find((s) => s.key === saved)
                            ?.last_entry ?? "15:05",
                      },
                    )
                  : tt(
                      "Refill is off: a stopped-out slot stays empty, as in the backtests (refills lost money there).",
                    )}
              </li>
              <li>
                {tt(
                  "Daily loss limit: once the day is down {0} (closed + open), waiting entries are cancelled and no new ones are placed that day; open trades keep their stop, lock and 15:14 square-off. Change it above any time: mid-day it applies at the next check; once reached the day stays stopped, even if you raise it.",
                  {
                    0: limit ? rupees(limit) : tt("2% of your cash"),
                  },
                )}
              </li>
              <li>
                {tt(
                  "Switching on or changing the strategy only before 09:05 or after 15:40; switching off any time (waiting entries are cancelled, open trades still closed properly).",
                )}
              </li>
            </ol>
          </Panel>
        </div>
      </div>
    </div>
  );
}
