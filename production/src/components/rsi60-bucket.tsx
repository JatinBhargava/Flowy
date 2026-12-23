import { ChevronDown, X } from "lucide-react";
import { type ReactNode, useState } from "react";

import { StockLink } from "@/components/mc";
import { PlaceButtons } from "@/components/place-order";
import type { Bucket, BucketItem } from "@/lib/bucket";
import { pct, price } from "@/lib/format";
import { sizeFor, type useGrowwFunds } from "@/lib/funds";
import { tt } from "@/lib/i18n";
import type { Pulse } from "@/lib/scanner";
import { cn } from "@/lib/utils";

/*
 * "My bucket" on the RSI 60 page (user, 23 Dec 2026): the stocks ticked in the board's list, the ones the user means to
 * trade. A small card beside the signals, like a broker's watchlist (user: "small cozy small section like groww"):
 * a short row a stock (name, state, price, today's change); a tap opens its levels, size, odds, note and order buttons.
 * A stock stays here when it leaves the day's shortlist.
 */

/** the board's row, at the page's 5-minute RSI setting and the live price (pages/rsi60.tsx Row) */
export interface BucketRow {
  sym: string;
  name: string;
  now: number;
  chg: number;
  rsi_m: number;
  rsi_w: number;
  rsi_d: number;
  rsi_5: number;
  all: boolean;
  since: string | null;
  miss: string[];
  entry?: number;
  sl?: number;
  target?: number;
  risk_pct?: number;
  hit?: "sl" | "target" | null;
  hit_at?: string | null;
  r_now?: number;
  p_target?: number;
  p_sl?: number;
}

/** the user's rule for a trade worth taking (23 Dec 2026, "target under 50 not 1.5%"): the target at least ₹50 above the
 *  entry; under it the row says so and has no order buttons (the signals list keeps its own) */
const MIN_RS = 50;
const SHUT = "rsi60:bucket-shut";

const deltaOf = (x?: BucketRow) =>
  x?.all && x.entry != null && x.target != null ? (100 * (x.target - x.entry)) / x.entry : null;
const far = (x?: BucketRow) =>
  !!x?.all && x.entry != null && x.target != null && Math.round((x.target - x.entry) * 100) / 100 >= MIN_RS;
const tone = (v: number) => (v >= 0 ? "text-gain" : "text-loss");

/** The stock's state in a few words, its dot's colour, and its place in the list (lower first). */
function status(x: BucketRow | undefined, ready: boolean): [string, string, number] {
  if (!x) return [ready ? tt("Not on today's shortlist") : "…", "bg-muted-foreground/30", 5];
  if (x.all && x.hit === "target") return [tt("target hit {0}", { 0: x.hit_at ?? "" }), "bg-gain", 2];
  if (x.all && x.hit === "sl") return [tt("SL hit {0}", { 0: x.hit_at ?? "" }), "bg-loss", 2];
  if (x.all)
    return far(x)
      ? [tt("Passes since {0}", { 0: x.since ?? "—" }), "bg-gain", 0]
      : [tt("Passes, target under ₹{0}", { 0: MIN_RS }), "bg-gain/50", 1];
  return [tt("not: {0}", { 0: x.miss.map((m) => tt(m)).join(", ") }), "bg-muted-foreground/30", x.miss.length === 1 ? 3 : 4];
}

function Fact({ label, cls, children }: { label: string; cls?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[0.65rem] text-muted-foreground">{label}</p>
      <p className={cn("truncate font-medium", cls)}>{children}</p>
    </div>
  );
}

/** What a tap on a row opens. */
function Details({
  item,
  x,
  moved,
  bucket,
  funds,
  level,
  level5,
}: {
  item: BucketItem;
  x?: BucketRow;
  moved: number | null;
  bucket: Bucket;
  funds: ReturnType<typeof useGrowwFunds>;
  level: number;
  level5: number;
}) {
  const live = x?.all ? x : undefined;
  const d = deltaOf(x);
  const q = live?.entry != null ? sizeFor(funds, live.entry, live.sl) : null;
  return (
    <div className="space-y-2.5 rounded-xl bg-muted/50 p-3 text-xs tabular-nums">
      {live?.entry != null && live.sl != null && live.target != null && (
        <div className="grid grid-cols-3 gap-2">
          <Fact label={tt("Entry")}>{price(live.entry)}</Fact>
          <Fact label={`${tt("SL")} −${live.risk_pct ?? 0}%`} cls="text-loss">{price(live.sl)}</Fact>
          <Fact label={`${tt("Target")} ${d != null ? pct(d) : ""}`} cls="text-gain">{price(live.target)}</Fact>
          {q && q.slot > 0 && <Fact label={tt("Quantity")}>{q.slot}</Fact>}
          {q && q.slot > 0 && q.risk != null && (
            <Fact label={tt("Loss at SL")} cls="text-loss">{price(Math.round(q.risk))}</Fact>
          )}
          {live.p_target != null && (
            <Fact label={tt("Odds: target · SL")}>
              {Math.round(live.p_target * 100)}% · {Math.round((live.p_sl ?? 0) * 100)}%
            </Fact>
          )}
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        {x && (
          <div className="col-span-2 min-w-0">
            <p className="text-[0.65rem] text-muted-foreground">{tt("RSI M · W · D · 5m")}</p>
            <p>
              {([[x.rsi_m, level], [x.rsi_w, level], [x.rsi_d, level], [x.rsi_5, level5]] as const).map(([v, bar], i) => (
                <span key={i}>
                  {i > 0 && <span className="text-muted-foreground"> · </span>}
                  <span className={v > bar ? "font-medium text-gain" : "text-muted-foreground"}>{v.toFixed(0)}</span>
                </span>
              ))}
            </p>
          </div>
        )}
        {moved != null && (
          <Fact
            label={tt("Since {0}", {
              0: new Date(item.added_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
            })}
            cls={tone(moved)}
          >
            {pct(moved)}
          </Fact>
        )}
      </div>
      <input
        key={item.note ?? ""}
        defaultValue={item.note ?? ""}
        maxLength={200}
        placeholder={tt("Add a note")}
        aria-label={tt("Note for {0}", { 0: item.sym })}
        onBlur={(e) => bucket.setNote(item.sym, e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="w-full rounded-lg border bg-card px-2 py-1.5 text-xs outline-none placeholder:text-muted-foreground focus:border-foreground max-sm:text-base"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => bucket.toggle(item.sym)}
          aria-label={tt("Remove {0} from my bucket", { 0: item.sym })}
          className="inline-flex items-center gap-1 py-1 text-muted-foreground hover:text-loss"
        >
          <X className="size-3.5" /> {tt("Remove")}
        </button>
        {funds && live?.entry != null && live.sl != null && live.target != null && !live.hit && far(live) && (
          <PlaceButtons s={{ sym: live.sym, entry: live.entry, sl: live.sl, target: live.target, now: live.now }} funds={funds} />
        )}
      </div>
    </div>
  );
}

export function MyBucket({
  bucket,
  rows,
  ready,
  pulse,
  funds,
  level,
  level5,
}: {
  bucket: Bucket;
  rows: BucketRow[];
  /** the board has loaded: a stock not in ``rows`` really isn't on the shortlist */
  ready: boolean;
  pulse?: Pulse;
  funds: ReturnType<typeof useGrowwFunds>;
  level: number;
  level5: number;
}) {
  const [shut, setShutState] = useState(() => localStorage.getItem(SHUT) === "1");
  const [openSym, setOpenSym] = useState<string | null>(null);
  const setShut = (v: boolean) => {
    setShutState(v);
    localStorage.setItem(SHUT, v ? "1" : "0");
  };
  const by = new Map(rows.map((x) => [x.sym, x]));
  const list = bucket.items
    .map((item) => {
      const x = by.get(item.sym);
      const now = x?.now ?? pulse?.px?.[item.sym]?.[0] ?? null;
      const moved = now != null && item.added_price ? 100 * (now / item.added_price - 1) : null;
      return { item, x, now, moved, st: status(x, ready) };
    })
    .sort((a, b) => a.st[2] - b.st[2] || (b.x?.rsi_5 ?? 0) - (a.x?.rsi_5 ?? 0) || a.item.sym.localeCompare(b.item.sym));
  const passing = list.filter((v) => v.st[2] <= 1).length;
  const moves = list.flatMap((v) => (v.moved == null ? [] : [v.moved]));
  const avg = moves.length ? moves.reduce((a, b) => a + b, 0) / moves.length : null;
  return (
    <section aria-label={tt("My bucket")} className="mc-card w-full overflow-hidden">
      <button
        type="button"
        onClick={() => setShut(!shut)}
        aria-expanded={!shut}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-heading text-sm font-semibold">
            {tt("My bucket")}
            {list.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{list.length}</span>}
          </span>
          {list.length > 0 && (
            <span className="block text-[0.7rem] text-muted-foreground">
              {tt("{0} of {1} pass now", { 0: passing, 1: list.length })}
              {bucket.state === "browser" && ` · ${tt("saved in this browser only")}`}
            </span>
          )}
        </span>
        {avg != null && (
          <span className="text-right tabular-nums">
            <span className={cn("block text-sm font-semibold", tone(avg))}>{pct(avg)}</span>
            <span className="block text-[0.65rem] text-muted-foreground">{tt("avg since added")}</span>
          </span>
        )}
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !shut && "rotate-180")} />
      </button>
      {!shut &&
        (!list.length ? (
          <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            {tt("Tick the box beside a stock in the list to keep it here.")}
          </p>
        ) : (
          <ul className={cn("divide-y overflow-y-auto border-t", openSym ? "max-h-80" : "max-h-56")}>
            {list.map(({ item, x, now, moved, st }) => {
              const open = openSym === item.sym;
              return (
                <li key={item.sym}>
                  <div
                    onClick={() => setOpenSym(open ? null : item.sym)}
                    className="flex cursor-pointer items-center gap-3 px-4 py-1.5 hover:bg-muted/40"
                  >
                    <div className="min-w-0 flex-1">
                      <StockLink sym={item.sym} className="text-[0.8rem]" />
                      <p className="flex items-center gap-1.5 text-[0.7rem] text-muted-foreground">
                        <span className={cn("size-1.5 shrink-0 rounded-full", st[1])} />
                        <span className="truncate">{st[0]}</span>
                      </p>
                    </div>
                    <div className="text-right text-[0.8rem] tabular-nums">
                      <p className="font-medium">{now != null ? price(now) : "—"}</p>
                      {x && <p className={cn("text-[0.7rem]", tone(x.chg))}>{pct(x.chg)}</p>}
                    </div>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={tt("Details of {0}", { 0: item.sym })}
                      className="-mr-2 grid size-7 shrink-0 place-items-center text-muted-foreground"
                    >
                      <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
                    </button>
                  </div>
                  {open && (
                    <div className="px-3 pb-3">
                      <Details item={item} x={x} moved={moved} bucket={bucket} funds={funds} level={level} level5={level5} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ))}
    </section>
  );
}
