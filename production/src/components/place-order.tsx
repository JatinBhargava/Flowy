import { Loader2, X, Zap } from "lucide-react";
import { Dialog, Popover } from "radix-ui";
import { useEffect, useState } from "react";

import { Segmented, StockLink } from "@/components/mc";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { price } from "@/lib/format";
import { LEVERAGE } from "@/lib/funds";
import { tt } from "@/lib/i18n";
import {
  manualCancel,
  manualExit,
  manualList,
  manualPlace,
  manualPreview,
  type Funds,
  type ManualOrder,
  type ManualTrade,
} from "@/lib/orders";
import { cn } from "@/lib/utils";

/*
 * Real orders from the RSI 60 board (user, 22 Dec 2026), owner only (server: aitrader/manual_trades.py on the order
 * service). Place: a box with ⅕ of the balance or all of it, limit or market, SL, target and the 1R rule (breakeven at
 * +1R, then the SL trails 1R behind each further R), reviewed by the server before Confirm. Instant: the saved defaults
 * and the board's levels, one line to confirm. Intraday (MIS), buy side; the droplet places the SL at the exchange on the
 * fill, watches the target and the 1R steps, cancels an unfilled entry at 15:00 and squares off at 15:14.
 */

type Size = "fifth" | "full";
type Kind = "LMT" | "MKT";
interface Defaults {
  size: Size;
  kind: Kind;
  trail: boolean;
}
const KEY = "rsi60:place";

function defaults(): Defaults {
  try {
    return { size: "fifth", kind: "LMT", trail: true, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { size: "fifth", kind: "LMT", trail: true };
  }
}
const remember = (d: Defaults) => localStorage.setItem(KEY, JSON.stringify(d));

export interface Signal {
  sym: string;
  entry: number;
  sl: number;
  target: number;
  now: number;
}

/** Shares for ⅕ of the 5× intraday buying power (the balance), or for all of it less 2 % (charges, a price tick). */
const qtyFor = (f: Funds, size: Size, px: number) =>
  px > 0 ? Math.floor(((f.mis_available ?? 0) * LEVERAGE * (size === "fifth" ? 0.2 : 0.98)) / px) : 0;

function Summary({ o }: { o: ManualOrder }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-muted/50 p-3 text-xs tabular-nums">
      <span className="text-muted-foreground">{tt("Buy")}</span>
      <b>
        {o.qty} {o.sym} · {o.kind === "LMT" ? tt("limit {0}", { 0: price(o.limit) }) : tt("market ≈ {0}", { 0: price(o.ltp) })}
      </b>
      <span className="text-muted-foreground">{tt("Shares worth · margin blocked")}</span>
      <b>
        {price(o.value)}
        {o.margin != null && ` · ${price(o.margin)}`}
      </b>
      <span className="text-muted-foreground">{tt("SL · loss there")}</span>
      <b className="text-loss">
        {price(o.sl)} · −{price(o.loss_at_sl)}
      </b>
      <span className="text-muted-foreground">{tt("Target · gain there")}</span>
      <b className="text-gain">
        {price(o.target)} · +{price(o.gain_at_target)}
      </b>
      <span className="text-muted-foreground">{tt("Reward : risk · 1R rule")}</span>
      <b>
        {o.rr.toFixed(2)} · {o.trail ? tt("on") : tt("off")}
      </b>
    </div>
  );
}

/** The Place box: size, entry, SL, target, the 1R rule; Review (the server checks it) → Confirm (real order). */
function PlaceDialog({ s, funds, open, onOpenChange }: { s: Signal; funds: Funds; open: boolean; onOpenChange: (v: boolean) => void }) {
  const d = defaults();
  const [size, setSize] = useState<Size>(d.size);
  const [kind, setKind] = useState<Kind>(d.kind);
  const [trail, setTrail] = useState(d.trail);
  const [limit, setLimit] = useState(String(s.entry));
  const [sl, setSl] = useState(String(s.sl));
  const [target, setTarget] = useState(String(s.target));
  const px = kind === "LMT" ? Number(limit) || s.entry : s.now || s.entry;
  const [qty, setQty] = useState(String(qtyFor(funds, d.size, px)));
  const [review, setReview] = useState<{ order: ManualOrder; code: string; until: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(0);                         // the clock for the code's 60 s, read in the timer
  useEffect(() => {
    if (!review) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [review]);
  const resize = (v: Size, k: Kind = kind, l: string = limit) => {
    setSize(v);
    setQty(String(qtyFor(funds, v, k === "LMT" ? Number(l) || s.entry : s.now || s.entry)));
  };
  const edit = () => {
    setReview(null);
    setMsg(null);
  };
  const n = Number(qty) || 0;
  const loss = n * (px - (Number(sl) || 0));
  const gain = n * ((Number(target) || 0) - px);
  const left = review ? Math.max(0, Math.round((review.until - nowMs) / 1000)) : 0;

  const doReview = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await manualPreview({ sym: s.sym, qty: n, kind, limit: kind === "LMT" ? Number(limit) : null, sl: Number(sl), target: Number(target), trail });
      if (r.ok && r.order && r.code) {
        const t0 = Date.now();
        setNowMs(t0);
        setReview({ order: r.order, code: r.code, until: t0 + (r.expires_in ?? 60) * 1000 });
      }
      else setMsg({ ok: false, text: r.error ?? tt("Not accepted") });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const doPlace = async () => {
    if (!review) return;
    setBusy(true);
    try {
      const r = await manualPlace(review.code);
      if (r.ok) {
        remember({ size, kind, trail });
        setMsg({ ok: true, text: tt("Sent to Groww: {0}. The droplet puts the SL in when it fills.", { 0: r.trade?.id ?? "" }) });
        setReview(null);
      } else setMsg({ ok: false, text: r.error ?? tt("Not placed") });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-2xl border bg-card p-5 shadow-2xl">
          <header className="flex items-start justify-between gap-3">
            <div>
              <Dialog.Title className="font-heading text-lg font-semibold">
                {tt("Buy {0}", { 0: s.sym })}
              </Dialog.Title>
              <Dialog.Description className="text-xs text-muted-foreground">
                {tt("Real order on your Groww account · intraday 5× · balance {0}, buying power {1}", {
                  0: price(funds.mis_available ?? 0),
                  1: price((funds.mis_available ?? 0) * LEVERAGE),
                })}
              </Dialog.Description>
            </div>
            <Dialog.Close className="rounded-md p-1 hover:bg-muted" aria-label={tt("Close")}>
              <X className="size-4" />
            </Dialog.Close>
          </header>

          {!review ? (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-end gap-4">
                <Segmented<Size>
                  value={size}
                  onChange={(v) => resize(v)}
                  label={tt("Size")}
                  options={[
                    ["fifth", tt("⅕ of balance")],
                    ["full", tt("Full balance")],
                  ]}
                />
                <label className="space-y-1">
                  <span className="block text-xs text-muted-foreground">{tt("Quantity")}</span>
                  <Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} className="h-8 w-24 tabular-nums" />
                </label>
              </div>
              <div className="flex flex-wrap items-end gap-4">
                <Segmented<Kind>
                  value={kind}
                  onChange={(v) => {
                    setKind(v);
                    resize(size, v);
                  }}
                  label={tt("Entry")}
                  options={[
                    ["LMT", tt("Limit")],
                    ["MKT", tt("Market")],
                  ]}
                />
                {kind === "LMT" ? (
                  <label className="space-y-1">
                    <span className="block text-xs text-muted-foreground">{tt("Limit price")}</span>
                    <Input type="number" step="0.05" value={limit} onChange={(e) => setLimit(e.target.value)} className="h-8 w-28 tabular-nums" />
                  </label>
                ) : (
                  <span className="pb-1.5 text-xs text-muted-foreground">{tt("at the market price, now about {0}", { 0: price(s.now) })}</span>
                )}
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="space-y-1">
                  <span className="block text-xs text-loss">{tt("SL")}</span>
                  <Input type="number" step="0.05" value={sl} onChange={(e) => setSl(e.target.value)} className="h-8 w-28 tabular-nums" />
                </label>
                <label className="space-y-1">
                  <span className="block text-xs text-gain">{tt("Target")}</span>
                  <Input type="number" step="0.05" value={target} onChange={(e) => setTarget(e.target.value)} className="h-8 w-28 tabular-nums" />
                </label>
              </div>
              <label className="flex items-start gap-2.5 rounded-lg border p-2.5">
                <Switch checked={trail} onCheckedChange={setTrail} className="mt-0.5" />
                <span className="text-xs">
                  <b>{tt("1R rule")}</b>
                  <span className="block text-muted-foreground">
                    {tt("At +1R the SL moves to your entry; at +2R to +1R; and so on, one R behind as it climbs. Up only.")}
                  </span>
                </span>
              </label>
              <p className="text-xs tabular-nums text-muted-foreground">
                {tt("{0} shares ≈ {1} · loss at SL {2} · gain at target {3}", {
                  0: n,
                  1: price(n * px),
                  2: price(Math.max(0, loss)),
                  3: price(Math.max(0, gain)),
                })}
              </p>
              <button
                type="button"
                disabled={busy || n < 1}
                onClick={() => void doReview()}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-foreground py-2 text-sm font-semibold text-background disabled:opacity-50"
              >
                {busy && <Loader2 className="size-4 animate-spin" />}
                {tt("Review order")}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <Summary o={review.order} />
              <p className="text-xs text-muted-foreground">
                {tt("When the entry fills, the SL and the target go to Groww as one OCO order (one cancels the other; both show in your Groww app). If Groww refuses it, the SL goes in at the exchange and the droplet watches the target. The 1R rule moves the SL up; an unfilled entry is cancelled at 15:00; anything open is squared off at 15:14.")}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={edit} className="flex-1 rounded-lg border py-2 text-sm">
                  {tt("Change")}
                </button>
                <button
                  type="button"
                  disabled={busy || left === 0}
                  onClick={() => void doPlace()}
                  className="flex flex-[2] items-center justify-center gap-2 rounded-lg bg-gain py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  {left ? tt("Confirm & place ({0}s)", { 0: left }) : tt("Expired: change and review again")}
                </button>
              </div>
            </div>
          )}
          {msg && <p className={cn("text-xs font-medium", msg.ok ? "text-gain" : "text-loss")}>{msg.text}</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A small two-way switch for the Instant line. */
function Toggle<T extends string>({ value, options, onChange, disabled }: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <span className="inline-flex rounded-md border p-0.5">
      {options.map(([k, label]) => (
        <button
          key={k}
          type="button"
          disabled={disabled}
          onClick={() => k !== value && onChange(k)}
          className={cn(
            "rounded px-2 py-0.5 text-[0.7rem] font-medium disabled:opacity-60",
            k === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </span>
  );
}

/** Instant: the saved defaults and the board's levels; one line to confirm (entry type and size switchable there). */
function InstantButton({ s, funds }: { s: Signal; funds: Funds }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ order?: ManualOrder; code?: string; error?: string; done?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<{ kind: Kind; size: Size }>(() => ({ kind: defaults().kind, size: defaults().size }));
  // ask the droplet again whenever the entry type or the size changes (user, 22 Dec 2026), so Confirm sends what's shown
  const go = async (kind: Kind = pick.kind, size: Size = pick.size) => {
    setOpen(true);
    setBusy(true);
    setState(null);
    setPick({ kind, size });
    const d = defaults();
    remember({ ...d, kind, size });
    const px = kind === "LMT" ? s.entry : s.now || s.entry;
    try {
      const r = await manualPreview({ sym: s.sym, qty: qtyFor(funds, size, px), kind, limit: kind === "LMT" ? s.entry : null, sl: s.sl, target: s.target, trail: d.trail });
      setState(r.ok ? { order: r.order, code: r.code } : { error: r.error ?? tt("Not accepted") });
    } catch (e) {
      setState({ error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!state?.code) return;
    setBusy(true);
    try {
      const r = await manualPlace(state.code);
      setState(r.ok ? { done: tt("Sent to Groww ({0})", { 0: r.trade?.id ?? "" }) } : { error: r.error ?? tt("Not placed") });
    } catch (e) {
      setState({ error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const o = state?.order;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            const d = defaults();                                       // the latest saved choice (the Place box too)
            void go(d.kind, d.size);
          }}
          title={tt("Instant: your saved size and entry, the board's SL and target")}
          className="inline-flex items-center gap-1 rounded-md bg-gain px-2 py-1 text-[0.7rem] font-semibold text-white hover:opacity-90"
        >
          <Zap className="size-3" />
          {tt("Instant")}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="left" sideOffset={6} className="z-50 w-80 rounded-xl border bg-card p-3 text-xs shadow-xl">
          {!state?.done && (
            <div className="mb-2.5 flex flex-wrap items-center gap-2">
              <Toggle<Kind>
                value={pick.kind}
                disabled={busy}
                onChange={(k) => void go(k, pick.size)}
                options={[
                  ["LMT", tt("Limit")],
                  ["MKT", tt("Market")],
                ]}
              />
              <Toggle<Size>
                value={pick.size}
                disabled={busy}
                onChange={(z) => void go(pick.kind, z)}
                options={[
                  ["fifth", tt("⅕ qty")],
                  ["full", tt("Max")],
                ]}
              />
            </div>
          )}
          {busy && !o && (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> {tt("Checking…")}
            </p>
          )}
          {state?.error && <p className="font-medium text-loss">{state.error}</p>}
          {state?.done && <p className="font-medium text-gain">{state.done}</p>}
          {o && (
            <div className="space-y-2">
              <p className="tabular-nums">
                {tt("Buy {0} {1} ≈ {2} · loss at SL {3}", { 0: o.qty, 1: o.sym, 2: price(o.value), 3: price(o.loss_at_sl) })}
                <span className="block text-muted-foreground">
                  {o.kind === "LMT" ? tt("limit {0}", { 0: price(o.limit) }) : tt("market")} · SL {price(o.sl)} · {tt("target")}{" "}
                  {price(o.target)} · 1R {o.trail ? tt("on") : tt("off")}
                </span>
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setOpen(false)} className="flex-1 rounded-md border py-1.5">
                  {tt("Cancel")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void confirm()}
                  className="flex flex-[2] items-center justify-center gap-1.5 rounded-md bg-gain py-1.5 font-semibold text-white disabled:opacity-50"
                >
                  {busy && <Loader2 className="size-3.5 animate-spin" />}
                  {tt("Confirm")}
                </button>
              </div>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The two buttons on a passing row (owner only: ``funds`` is the owner's Groww balance). */
export function PlaceButtons({ s, funds }: { s: Signal; funds: Funds }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-md border px-2 py-1 text-[0.7rem] font-semibold hover:bg-muted"
      >
        {tt("Place")}
      </button>
      <InstantButton s={s} funds={funds} />
      {open && <PlaceDialog s={s} funds={funds} open={open} onOpenChange={setOpen} />}
    </span>
  );
}

const STATUS: Record<ManualTrade["status"], string> = {
  waiting: "bg-mustard/25",
  open: "bg-gain/15 text-gain",
  closed: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
  failed: "bg-loss/15 text-loss",
};

/** Today's trades placed from the board, every 10 s, with Cancel (a waiting entry) and Exit now (an open trade). */
export function ManualTrades() {
  const [trades, setTrades] = useState<ManualTrade[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      manualList()
        .then((r) => alive && r.ok && setTrades(r.trades ?? []))
        .catch(() => undefined);
    load();
    const t = window.setInterval(load, 10_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  if (!trades?.length) return null;
  const act = async (id: string, fn: (id: string) => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(id);
    try {
      const r = await fn(id);
      if (!r.ok) window.alert(r.error);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-1.5 rounded-xl border p-3">
      <p className="eyebrow">{tt("Your orders today (real)")}</p>
      {trades.map((t) => {
        const pnl = t.pnl ?? (t.last != null && t.fill != null ? (t.last - t.fill) * (t.filled ?? 0) : null);
        return (
          <div key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b py-1.5 text-xs tabular-nums last:border-0">
            <span className="w-8 text-muted-foreground">{t.id}</span>
            <StockLink sym={t.sym} />
            <span className={cn("rounded-full px-1.5 py-0.5 text-[0.65rem] font-semibold", STATUS[t.status])}>
              {t.status}
              {t.why ? ` · ${t.why}` : ""}
            </span>
            {t.status === "open" && t.exits && (
              <span className="text-[0.65rem] text-muted-foreground">
                {t.exits === "oco" ? tt("OCO at Groww") : tt("SL at exchange · target watched")}
              </span>
            )}
            {t.status === "open" && t.unprotected && (
              <span className="rounded-full bg-loss px-1.5 py-0.5 text-[0.65rem] font-bold text-white">
                {tt("UNPROTECTED: no SL at Groww, retrying")}
              </span>
            )}
            <span>
              {t.filled ?? t.qty} × {price(t.fill ?? t.entry)}
            </span>
            {t.status === "open" && (
              <span>
                SL <b className="text-loss">{price(t.sl_now ?? t.sl)}</b>
                {t.locked_r != null && ` (${t.locked_r === 0 ? tt("entry") : `+${t.locked_r}R`})`} · {tt("target")}{" "}
                <b className="text-gain">{price(t.target)}</b>
              </span>
            )}
            {pnl != null && <b className={pnl >= 0 ? "text-gain" : "text-loss"}>{`${pnl >= 0 ? "+" : "−"}₹${Math.abs(Math.round(pnl))}`}</b>}
            <span className="ml-auto">
              {t.status === "waiting" && (
                <button type="button" disabled={busy === t.id} onClick={() => void act(t.id, manualCancel)} className="rounded-md border px-2 py-0.5">
                  {tt("Cancel entry")}
                </button>
              )}
              {t.status === "open" && (
                <button type="button" disabled={busy === t.id} onClick={() => void act(t.id, manualExit)} className="rounded-md bg-loss px-2 py-0.5 font-semibold text-white">
                  {tt("Exit now")}
                </button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
