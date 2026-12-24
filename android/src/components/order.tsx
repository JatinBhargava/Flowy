import Ionicons from "@expo/vector-icons/Ionicons";
import { useRouter } from "expo-router";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";

import { Watch } from "@/components/logo";
import { Act, atR, Prices, State, Track } from "@/components/trade";
import { Button, cardOf, Choice, Fold, Group, IconButton, NumberBox, Reveal, Rule, Sheet, SheetBody, SIDE, T, Toggle, Turn } from "@/components/ui";
import { type Row, rowAt, useBoards } from "@/lib/boards";
import { price } from "@/lib/format";
import { setHidden, useHidden } from "@/lib/hide";
import { tt } from "@/lib/i18n";
import { type GrowwRow, type Kind, LEVERAGE, type Order, preview, qtyFor, type Said, type Size, type Trade, useOrders } from "@/lib/orders";
import { useTheme } from "@/lib/theme";

export interface Signal { sym: string; entry: number; sl: number; target: number }
/** The website's rule for its buttons: it passes, has its levels and neither was hit; in My bucket also a target `far` enough. */
export const signalOf = (x: Row, far = 0): Signal | undefined =>
  x.all && !x.hit && x.entry != null && x.sl != null && x.target != null && Math.round((x.target - x.entry) * 100) / 100 >= far ? { sym: x.sym, entry: x.entry, sl: x.sl, target: x.target } : undefined;

type Buy = (x: Row, far?: number) => void;
const BuyCtx = createContext<Buy | undefined>(undefined);
/** Opens the order panel of a stock. Undefined for everyone but the owner, who alone sees Buy. */
export const useBuy = () => useContext(BuyCtx);
/** One order panel for the whole app, over whatever page the Buy was tapped on. */
export function BuyProvider({ children }: { children: ReactNode }) {
  const { balance } = useOrders();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<{ x: Row; s: Signal; far: number; n: number }>();
  const buy = useCallback<Buy>((x, far = 0) => {
    const s = signalOf(x, far);
    if (!s) return;
    setSel((was) => ({ x, s, far, n: (was?.n ?? 0) + 1 }));
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const owner = balance != null;
  return (
    <BuyCtx.Provider value={owner ? buy : undefined}>
      {children}
      {owner && sel && <Panel key={sel.n} {...sel} open={open} onClose={close} />}
    </BuyCtx.Provider>
  );
}
function Panel({ x: first, s, far, open, onClose }: { x: Row; s: Signal; far: number; open: boolean; onClose: () => void }) {
  const { stocks, pulse, r5 } = useBoards();
  const raw = stocks.data?.rows?.find((x) => x.sym === s.sym);
  const x = raw ? rowAt(raw, r5, pulse.data, stocks.data?.session) : undefined;
  return (
    <Sheet raw open={open} title={tt("Buy {0}", { 0: s.sym })} sub={tt("Real order on your Groww account")} onClose={onClose}>
      {/* closed: gone at once, so that an answer that comes later is said on the page */}
      {open ? <OrderBox s={s} now={x?.now ?? first.now} over={!x || !signalOf(x, far)} onDone={onClose} /> : <View style={{ height: 320 }} />}
    </Sheet>
  );
}

/**
 * A REAL order (the website's Instant and Place in one): it opens on the saved size and entry with the signal's levels, already
 * checked by the server, so that Confirm is the next tap; Edit opens every field. `now`: the live price. `over`: the signal has
 * ended meanwhile, so nothing more can be sent.
 */
function OrderBox({ s, now, over, onDone }: { s: Signal; now: number; over: boolean; onDone: () => void }) {
  const th = useTheme();
  const { balance: live = 0, place, tell, defaults, remember } = useOrders();
  const router = useRouter();
  const [instant, setInstant] = useState(true);
  const [balance] = useState(live);
  const [size, setSize] = useState<Size>(defaults.size);
  const [kind, setKind] = useState<Kind>(defaults.kind);
  const [trail, setTrail] = useState(defaults.trail);
  const [limit, setLimit] = useState(s.entry);
  const [sl, setSl] = useState(s.sl);
  const [target, setTarget] = useState(s.target);
  const [qty, setQty] = useState(() => qtyFor(balance, defaults.size, defaults.kind === "LMT" ? s.entry : now));
  const [review, setReview] = useState<{ order: Order; code: string; until: number }>();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said>();
  const [sent, setSent] = useState(false); // tried once: a second try starts from a new box
  const [clock, setClock] = useState(0);
  const lock = useRef(false); // two quick taps are one
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => void (shown.current = false);
  }, []);
  useEffect(() => {
    if (!review) return;
    const id = setInterval(() => setClock(Date.now()), 500);
    return () => clearInterval(id);
  }, [review]);

  const once = async (f: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await f();
    } finally {
      lock.current = false;
      if (shown.current) setBusy(false);
    }
  };
  const check = useCallback(async (o: { qty: number; kind: Kind; limit: number; sl: number; target: number; trail: boolean }) => {
    setSaid(undefined);
    setReview(undefined);
    try {
      const r = await preview({ sym: s.sym, ...o, limit: o.kind === "LMT" ? o.limit : null });
      if (!shown.current) return;
      if (r.ok && r.order && r.code) {
        const t = Date.now();
        setClock(t);
        setReview({ order: r.order, code: r.code, until: t + (r.expires_in ?? 60) * 1000 });
      } else setSaid({ ok: false, text: r.error ?? tt("Not accepted") });
    } catch (e) {
      if (shown.current) setSaid({ ok: false, text: (e as Error).message });
    }
  }, [s.sym]);
  // instant: the board's levels and the saved size and entry, asked again at every change, so Confirm sends what is shown
  const quick = (z: Size, k: Kind) => {
    setSize(z);
    setKind(k);
    if (z !== defaults.size || k !== defaults.kind) remember({ size: z, kind: k });
    void once(() => check({ qty: qtyFor(balance, z, k === "LMT" ? s.entry : now), kind: k, limit: s.entry, sl: s.sl, target: s.target, trail }));
  };
  const begun = useRef(false);
  useEffect(() => {
    if (!instant || begun.current) return;
    begun.current = true;
    quick(size, kind);
  });
  const send = () => once(async () => {
    if (!review || sent) return;
    setSent(true);
    const r = await place(review.code, s.sym);
    if (r.ok) remember({ size, kind, trail });
    if (!shown.current) return tell(r); // the box was closed meanwhile: said on the page
    setReview(undefined);
    setSaid(r);
  });

  const px = kind === "LMT" ? limit || s.entry : now;
  const resize = (z: Size, k: Kind) => {
    setSize(z);
    setKind(k);
    setQty(qtyFor(balance, z, k === "LMT" ? limit || s.entry : now));
  };
  const left = review ? Math.max(0, Math.ceil((review.until - clock) / 1000)) : 0;
  const o = review?.order;
  if (sent && said) {
    return (
      <SheetBody foot={<><View style={{ flex: 1 }}><Button quiet text={tt("View orders")} onPress={() => { onDone(); router.navigate("/"); }} /></View><View style={{ flex: 1 }}><Button text={tt("Done")} onPress={onDone} /></View></>}>
        <View style={{ alignItems: "center", gap: 12, paddingVertical: 12 }}>
          <Ionicons name={said.ok ? "checkmark-circle" : "alert-circle"} size={44} color={said.ok ? th.gain : th.loss} />
          <T b accessibilityLiveRegion="assertive" c={said.ok ? th.gain : th.loss} style={{ textAlign: "center" }}>{said.text}</T>
        </View>
      </SheetBody>
    );
  }
  const main = o
    ? left > 0 || busy ? <Button buy busy={busy || over} text={busy ? tt("Sending…") : tt("Confirm & place ({0}s)", { 0: left })} onPress={() => void send()} />
      : <Button text={tt("Expired: check again")} busy={over} onPress={() => (instant ? quick(size, kind) : void once(() => check({ qty, kind, limit, sl, target, trail })))} />
    : instant ? <Button busy={busy || over} text={busy ? tt("Checking…") : tt("Check again")} onPress={() => quick(size, kind)} />
    : <Button busy={busy || over || qty < 1} text={busy ? tt("Checking…") : tt("Review order")} onPress={() => void once(() => check({ qty, kind, limit, sl, target, trail }))} />;
  const edit = () => {
    if (instant) setQty(qtyFor(balance, size, kind === "LMT" ? s.entry : now));
    setInstant(false);
    setReview(undefined);
    setSaid(undefined);
  };
  const side = (label: string, at: number, sum: string, c: string, bg: string) => (
    <View style={{ flex: 1, gap: 2, padding: 12, borderRadius: 16, backgroundColor: bg }}><T s={12} c={th.quiet}>{label} {price(at)}</T><T s={16} b c={c}>{sum}</T></View>
  );
  const kinds = [["LMT", tt("Limit")], ["MKT", tt("Market")]] as const;
  const sizes = [["fifth", tt("⅕ of balance")], ["full", tt("Full balance")]] as const;
  return (
    <SheetBody foot={<>{(instant || o) && !sent && <View style={{ flex: 1 }}><Button quiet busy={busy} text={tt("Edit")} onPress={edit} /></View>}<View style={{ flex: 2 }}>{main}</View></>}>
      {instant && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }} pointerEvents={busy || sent ? "none" : "auto"}>
          <Choice<Size> value={size} onChange={(z) => quick(z, kind)} options={sizes} />
          <Choice<Kind> value={kind} onChange={(k) => quick(size, k)} options={kinds} />
        </View>
      )}
      {o ? (
        <>
          <View><T s={28} b>{o.qty} × {price(o.kind === "LMT" ? o.limit : o.ltp)}</T><T soft>{o.kind === "LMT" ? tt("Limit") : tt("Market")} · {price(o.value)}{o.margin != null ? ` · ${tt("uses {0} of your balance", { 0: price(o.margin) })}` : ""}</T></View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {side(tt("Stop loss"), o.sl, `−${price(o.loss_at_sl)}`, th.loss, th.lossBg)}
            {side(tt("Target"), o.target, `+${price(o.gain_at_target)}`, th.gain, th.gainBg)}
          </View>
          <Fold label={tt("What happens next")} end={<T s={12} soft>{tt("Trailing stop loss")} {o.trail ? tt("on") : tt("off")}</T>}>
            <T soft>{tt("When your order fills, the stop loss and the target are placed at Groww; when one is hit, the other is cancelled. If Groww refuses that, the stop loss goes to the exchange and our server watches the target. An order not filled by 15:00 is cancelled. Anything still open is sold at 15:14.")}</T>
          </Fold>
        </>
      ) : instant ? (busy && <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 160, justifyContent: "center" }}><ActivityIndicator color={th.brand} /><T soft>{tt("Checking…")}</T></View>) : (
        <>
          <T s={12} soft>{tt("Intraday · balance {0} · buying power {1}", { 0: price(balance), 1: price(balance * LEVERAGE) })}</T>
          <Group label={tt("Entry")}>
            <Choice<Kind> value={kind} onChange={(k) => resize(size, k)} options={kinds} />
            {kind === "LMT" ? <NumberBox label={tt("Limit price")} value={limit} unit="₹" onChange={setLimit} /> : <T s={12} soft>{tt("at the market price, now about {0}", { 0: price(now) })}</T>}
          </Group>
          <Group label={tt("Size")}>
            <Choice<Size> value={size} onChange={(z) => resize(z, kind)} options={sizes} />
            {/* the key: a new size must also replace a number still being typed */}
            <NumberBox key={`${size}${kind}`} label={tt("Quantity")} value={qty} onChange={(v) => setQty(Math.floor(v))} />
          </Group>
          <View style={{ flexDirection: "row", gap: 12 }}>
            <NumberBox label={tt("Stop loss")} value={sl} unit="₹" onChange={setSl} />
            <NumberBox label={tt("Target")} value={target} unit="₹" onChange={setTarget} />
          </View>
          <Toggle label={tt("Trailing stop loss")} note={tt("Once the gain equals your risk, the stop loss moves up to your entry. After that it follows the price up, one step behind. It never moves down.")} value={trail} onChange={setTrail} />
          <T s={12} soft>{tt("{0} shares ≈ {1} · loss at stop loss {2} · gain at target {3}", { 0: qty, 1: price(qty * px), 2: price(Math.max(0, qty * (px - sl))), 3: price(Math.max(0, qty * (target - px))) })}</T>
        </>
      )}
      {over && !sent && <T c={th.loss}>{tt("This signal has ended, so no order can be sent.")}</T>}
      {said && <T b accessibilityLiveRegion="assertive" c={said.ok ? th.gain : th.loss}>{said.text}</T>}
    </SheetBody>
  );
}

/** What a trade is doing, and why it ended; Groww's own reasons stay as they come. */
function status(t: Trade) {
  const word = { waiting: tt("Waiting"), open: tt("Open"), closed: tt("Closed"), cancelled: tt("Cancelled"), failed: tt("Failed") }[t.status];
  const why = t.why && ({ target: tt("Target"), "exit now": tt("Exit now"), "by you": tt("by you") }[t.why] ?? t.why);
  return why ? `${word} · ${why}` : word;
}

/** ₹ made by a trade: final, or at the last price while it is open. A waiting one has made nothing. */
const madeBy = (t: Trade) => (t.status !== "open" && t.status !== "closed" ? null : (t.pnl ?? (t.last != null && t.fill != null ? (t.last - t.fill) * (t.filled ?? 0) : null)));
const rupees = (v: number) => `${v >= 0.5 ? "+" : v <= -0.5 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;

function One({ t }: { t: Trade }) {
  const th = useTheme();
  const { act, tell } = useOrders();
  const [ask, setAsk] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const pnl = madeBy(t);
  const c = Math.abs(pnl ?? 0) < 0.5 ? th.soft : pnl! > 0 ? th.gain : th.loss;
  const levels = { stop: t.sl, entry: t.fill ?? t.entry, target: t.target };
  const what = t.status === "waiting" ? "cancel" : t.status === "open" ? "exit" : undefined;
  const go = async () => {
    if (!what || lock.current) return;
    lock.current = true;
    setBusy(true);
    tell(await act(t.id, what));
    lock.current = false;
    setBusy(false);
    setAsk(false);
  };
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} style={({ pressed }) => ({ flex: 1, minWidth: 0, gap: 8, justifyContent: "center", minHeight: 60, paddingVertical: 12, opacity: pressed ? 0.55 : 1 })}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}><T b s={16} numberOfLines={1}>{t.sym}</T><State text={status(t)} mood={t.status === "waiting" ? "wait" : t.status === "open" ? "live" : t.status === "failed" ? "lost" : (pnl ?? 0) > 0 ? "won" : "off"} /></View>
            {pnl != null ? <T b s={16} c={c}>{rupees(pnl)}</T> : t.status === "waiting" && <View style={{ alignItems: "flex-end" }}><T b>{t.kind === "LMT" ? price(t.limit) : tt("Market")}</T><T s={12} soft>{tt("{0} shares", { 0: t.qty })}</T></View>}
            {!what && <Turn open={open} c={th.soft} />}
          </View>
          {t.status === "open" && t.last != null && <Track levels={levels} r={atR(levels, t.last)} running />}
        </Pressable>
        {what && <View style={{ width: 72 }}><Act text={what === "exit" ? tt("Exit") : tt("Cancel")} label={`${what === "exit" ? tt("Exit now") : tt("Cancel entry")}: ${t.sym}`} c={what === "exit" ? th.loss : th.quiet} bg={what === "exit" ? th.lossBg : th.muted} onPress={() => setAsk(true)} /></View>}
      </View>
      {t.status === "open" && t.unprotected && <View style={{ flexDirection: "row", gap: 8, marginBottom: 12, padding: 12, borderRadius: 14, backgroundColor: th.lossBg }}><Ionicons name="alert-circle" size={18} color={th.loss} /><T b c={th.loss} style={{ flex: 1 }}>{tt("No stop loss at Groww yet. Trying again. Check Groww now.")}</T></View>}
      {open && (
        <Reveal><View style={{ gap: 6, paddingBottom: 12 }}>
          <Prices levels={{ stop: t.sl_now ?? t.sl, entry: t.fill ?? t.entry, target: t.target }} />
          <T s={12} soft>{t.id} · {t.filled ?? t.qty} × {price(t.fill ?? t.entry)}{t.locked_r != null ? ` · ${tt("Stop loss")} ${t.locked_r === 0 ? tt("entry") : `+${t.locked_r}R`}` : ""}{t.status === "open" && t.exits ? ` · ${t.exits === "oco" ? tt("Stop loss and target at Groww") : tt("Stop loss at the exchange, target watched")}` : ""}</T>
        </View></Reveal>
      )}
      {what && ask && (
        <Reveal><View style={{ gap: 10, paddingBottom: 12 }}>
          <T b>{what === "exit" ? tt("Sell {0} {1} at the market price now?", { 0: t.filled ?? t.qty, 1: t.sym }) : tt("Cancel the waiting order for {0}?", { 0: t.sym })}</T>
          <View style={{ flexDirection: "row", gap: 12 }}><View style={{ flex: 1 }}><Button quiet busy={busy} text={tt("Keep it")} onPress={() => setAsk(false)} /></View><View style={{ flex: 2 }}><Button busy={busy} text={what === "exit" ? tt("Sell now") : tt("Cancel order")} onPress={() => void go()} /></View></View>
        </View></Reveal>
      )}
    </View>
  );
}

/** The owner's real orders of today, on Home and above the RSI 60 list. Nothing for anyone else, or on a day without one. */
/** A monthly contract, "FORCEMOT26DEC26750PE" (year 26, December) → "FORCEMOT 26750 PE · Dec"; a future "… FUT · Dec"; anything else as it is. */
function contract(sym: string) {
  const o = /^(.+?)(\d{2})([A-Z]{3})(\d+(?:\.\d+)?)(CE|PE)$/.exec(sym);
  if (o) return `${o[1]} ${o[4]} ${o[5]} · ${o[3][0]}${o[3].slice(1).toLowerCase()}`;
  const f = /^(.+?)(\d{2})([A-Z]{3})FUT$/.exec(sym);
  return f ? `${f[1]} FUT · ${f[3][0]}${f[3].slice(1).toLowerCase()}` : sym;
}
/** A position on the owner's Groww account that Flowy did not place (an option bought in the Groww app): read only. */
function GrowwLine({ r }: { r: GrowwRow }) {
  const th = useTheme();
  const v = r.net ?? r.pnl; // after charges when the server says them
  const c = Math.abs(v) < 0.5 ? th.soft : v > 0 ? th.gain : th.loss;
  const said = r.qty
    ? tt("Open {0} at {1}, now {2}", { 0: `${r.qty > 0 ? "+" : "−"}${Math.abs(r.qty).toLocaleString("en-IN")}`, 1: price(r.avg), 2: r.ltp ? price(r.ltp) : "—" })
    : tt("Bought at {0}, sold at {1} · {2} qty", { 0: price(r.buy_avg), 1: price(r.sell_avg), 2: r.bought.toLocaleString("en-IN") });
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingVertical: 10 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <T b s={16} numberOfLines={1}>{contract(r.sym)}</T>
        <T s={12} soft numberOfLines={1}>{said}</T>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <T b s={16} c={c}>{rupees(v)}</T>
        {r.charges != null && <T s={12} soft>{tt("charges {0}", { 0: rupees(-r.charges).replace("−", "") })}</T>}
      </View>
    </View>
  );
}

export function OrdersToday() {
  const th = useTheme();
  const { balance, trades, groww, stale, notice, tell } = useOrders();
  const hidden = useHidden();
  if (balance == null) return null; // the owner only; for them the card stays, empty until the day's first order (user: "maybe not show the stock but the card?")
  const running = trades.filter((t) => t.status === "open");
  const waiting = trades.filter((t) => t.status === "waiting");
  const over = trades.filter((t) => t.status !== "open" && t.status !== "waiting");
  // the whole Groww account (Flowy's own orders are on it too) when read; its rows that Flowy did not place are listed below
  const flowy = new Set(trades.map((t) => t.sym));
  const elsewhere = (groww?.positions ?? []).filter((r) => !(r.segment === "CASH" && flowy.has(r.sym)));
  // after charges (user: "also show groww amount after charges"), the server's estimate; before them from an older server
  const sums = groww?.positions.length ? [groww.net ?? groww.total] : trades.map(madeBy).filter((v) => v != null);
  const fees = groww?.positions.length && groww.charges != null ? tt("{0} before charges · charges {1}", { 0: rupees(groww.total), 1: rupees(groww.charges).replace("+", "") }) : null;
  const sum = sums.reduce((a, v) => a + v, 0);
  // a problem is said before anything sweet, and also while the amounts are hidden
  const alarm = running.some((t) => t.unprotected);
  const says = alarm ? tt("Please check Groww now") : hidden ? tt("Amounts and orders are hidden") : running.length ? tt("Watching {0} for you", { 0: running.map((t) => t.sym).filter((v, i, a) => a.indexOf(v) === i).join(", ") }) : waiting.length ? tt("Waiting for your price") : trades.length ? tt("All done. Time to rest.") : groww?.open ? tt("{0} open in Groww", { 0: groww.open }) : elsewhere.length ? (groww?.net != null ? tt("Today on Groww, after charges") : tt("Today on Groww, before charges")) : tt("No orders yet today");
  const list = (x: Trade[]) => x.map((t, i) => <View key={t.id}>{i > 0 && <Rule />}<One t={t} /></View>);
  const live = [...running, ...waiting];
  const flip = () => setHidden(!hidden);
  const under = !hidden || stale || !!notice; // hidden: only the head of the card is left
  return (
    <View style={{ ...cardOf(th), marginBottom: SIDE }}>
      <View style={{ flexDirection: "row", minHeight: 104, paddingLeft: 16, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderBottomLeftRadius: under ? 0 : 20, borderBottomRightRadius: under ? 0 : 20, overflow: "hidden", backgroundColor: th.brandBg }}>
        <View style={{ flex: 1, minWidth: 0, justifyContent: "center", paddingVertical: 12, gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <T s={16} round accessibilityRole="header" style={{ flexShrink: 1 }}>{tt("Your orders today")}</T>
            <Pressable accessibilityRole="button" accessibilityLabel={hidden ? tt("Show amounts and orders") : tt("Hide amounts and orders")} onPress={flip} hitSlop={14} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}><Ionicons name={hidden ? "eye-off-outline" : "eye-outline"} size={20} color={th.brand} /></Pressable>
          </View>
          {sums.length > 0 && hidden ? <T s={22} b accessibilityLabel={tt("Hidden")}>₹ ••••</T> : sums.length > 0 && <T s={22} b c={Math.abs(sum) < 0.5 ? th.ink : sum > 0 ? th.gain : th.loss}>{rupees(sum)}</T>}
          {fees && !hidden && <T s={12} soft numberOfLines={1}>{fees}</T>}
          <T s={12} b={alarm} c={alarm ? th.loss : th.quiet} numberOfLines={2}>{says}</T>
        </View>
        {/* a tap on the panda does the same as the eye */}
        <Pressable onPress={flip} accessible={false} importantForAccessibility="no-hide-descendants" aria-hidden style={{ width: 124 }}><View style={{ position: "absolute", right: 4, bottom: -14 }}><Watch size={116} breathe={live.length > 0 && !alarm} shut={hidden} /></View></Pressable>
      </View>
      {under && <View style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
        {stale && <T s={12} c={th.loss} style={{ paddingTop: 8 }}>{tt("Could not update: this may be old. Check Groww.")}</T>}
        {notice && <View style={{ flexDirection: "row", alignItems: "center" }}><T b accessibilityLiveRegion="assertive" c={notice.ok ? th.gain : th.loss} style={{ flex: 1 }}>{notice.text}</T><IconButton icon="close" label={tt("Close")} onPress={() => tell(undefined)} /></View>}
        {!hidden && <Reveal>
        {list(live)}
        {over.length > 0 && <>{live.length > 0 && <Rule />}<Fold label={tt("Finished")} end={<T s={12} soft>{over.length}</T>}>{list(over)}</Fold></>}
        {elsewhere.length > 0 && <>{trades.length > 0 && <Rule />}<T s={12} b soft style={{ paddingTop: 10 }}>{tt("In Groww · not watched by Flowy")}</T>{elsewhere.map((r, i) => <View key={`${r.segment} ${r.sym}`}>{i > 0 && <Rule />}<GrowwLine r={r} /></View>)}</>}
        <T s={12} soft style={{ paddingVertical: 8 }}>{tt("Real orders on your Groww account")}</T>
        </Reveal>}
      </View>}
    </View>
  );
}
