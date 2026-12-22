import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useState } from "react";

import { Panel } from "@/components/dash/panel";
import { StockLink } from "@/components/mc";
import { PlaceButtons } from "@/components/place-order";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Bucket, BucketItem } from "@/lib/bucket";
import { pct, price } from "@/lib/format";
import { sizeFor, type useGrowwFunds } from "@/lib/funds";
import { tt } from "@/lib/i18n";
import type { Pulse } from "@/lib/scanner";
import { cn } from "@/lib/utils";

/*
 * "My bucket" on the RSI 60 page (user, 23 Dec 2026): the stocks ticked in the board's list, the ones the user means to
 * trade. Each with what decides a trade right now: does it pass, the levels, the size, the loss at the SL, the odds, the
 * move since it was added, and the user's own note. A stock stays here when it leaves the day's shortlist.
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

/** the user's rule for a trade worth taking (22 Dec 2026): the target at least 1.5 % above the entry */
const MIN_DELTA = 1.5;
const SHUT = "rsi60:bucket-shut";

const deltaOf = (x?: BucketRow) =>
  x?.all && x.entry != null && x.target != null ? (100 * (x.target - x.entry)) / x.entry : null;

/** The stock's state in a few words, its colour, and its place in the list (lower first). */
function status(x: BucketRow | undefined, ready: boolean): [string, string, number] {
  if (!x && !ready) return ["…", "text-muted-foreground", 5]; // the board isn't in yet
  if (!x) return [tt("Not on today's shortlist"), "bg-muted text-muted-foreground", 5];
  if (x.all && x.hit === "target") return [tt("target hit {0}", { 0: x.hit_at ?? "" }), "bg-gain/15 text-gain", 2];
  if (x.all && x.hit === "sl") return [tt("SL hit {0}", { 0: x.hit_at ?? "" }), "bg-loss/15 text-loss", 2];
  if (x.all)
    return (deltaOf(x) ?? 0) >= MIN_DELTA
      ? [tt("Passes since {0}", { 0: x.since ?? "—" }), "bg-gain/15 text-gain", 0]
      : [tt("Passes, target under {0}%", { 0: MIN_DELTA }), "bg-muted text-foreground", 1];
  return [tt("not: {0}", { 0: x.miss.map((m) => tt(m)).join(", ") }), "bg-muted text-muted-foreground", x.miss.length === 1 ? 3 : 4];
}

function Note({ item, save }: { item: BucketItem; save: (v: string) => void }) {
  return (
    <input
      key={item.note ?? ""}
      defaultValue={item.note ?? ""}
      maxLength={200}
      placeholder={tt("Add a note")}
      aria-label={tt("Note for {0}", { 0: item.sym })}
      onBlur={(e) => save(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className="w-36 border-b border-transparent bg-transparent text-xs outline-none placeholder:text-muted-foreground/60 hover:border-border focus:border-foreground"
    />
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
  const setShut = (v: boolean) => {
    setShutState(v);
    localStorage.setItem(SHUT, v ? "1" : "0");
  };
  const by = new Map(rows.map((x) => [x.sym, x]));
  const list = bucket.items
    .map((item) => {
      const x = by.get(item.sym);
      return { item, x, st: status(x, ready), now: x?.now ?? pulse?.px[item.sym]?.[0] ?? null };
    })
    .sort((a, b) => a.st[2] - b.st[2] || (b.x?.rsi_5 ?? 0) - (a.x?.rsi_5 ?? 0) || a.item.sym.localeCompare(b.item.sym));
  const passing = list.filter((v) => v.st[2] <= 1).length;
  const wide = list.filter((v) => v.st[2] === 0).length;
  const saved =
    bucket.state === "saved" ? tt("saved to your account") : bucket.state === "saving" ? tt("saving…") : tt("saved in this browser only");
  return (
    <Panel
      className="mb-6"
      eyebrow={list.length ? `${tt("{0} stocks", { 0: list.length })} · ${saved}` : undefined}
      title={tt("My bucket")}
      aside={
        list.length > 0 && (
          <button
            type="button"
            onClick={() => setShut(!shut)}
            aria-expanded={!shut}
            aria-label={shut ? tt("Open my bucket") : tt("Fold my bucket")}
            title={shut ? tt("Open my bucket") : tt("Fold my bucket")}
            className="grid size-8 shrink-0 place-items-center rounded-full border text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {shut ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
          </button>
        )
      }
    >
      {!list.length ? (
        <p className="text-sm text-muted-foreground">
          {tt("Tick the box beside a stock in the list below to add it here. Your bucket stays until you remove a stock.")}
        </p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground tabular-nums">
            {tt("{0} of {1} pass now · {2} with a target at least {3}% away", {
              0: passing, 1: list.length, 2: wide, 3: MIN_DELTA,
            })}
          </p>
          {!shut && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {([["Stock"], ["Status"], ["Now", 1], ["Since added", 1], ["RSI M · W · D · 5m", 1], ["Entry", 1], ["SL", 1],
                      ["Target", 1], ["Odds", 1], ["Note"]] as [string, number?][]).map(([h, right]) => (
                      <TableHead key={h} className={cn("eyebrow h-7 whitespace-nowrap", right && "text-right")}>
                        {tt(h)}
                      </TableHead>
                    ))}
                    {funds && <TableHead className="eyebrow h-7 text-right">{tt("Order")}</TableHead>}
                    <TableHead className="h-7 w-8" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map(({ item, x, st, now }) => {
                    const live = x?.all ? x : undefined;
                    const d = deltaOf(x);
                    const q = live?.entry != null ? sizeFor(funds, live.entry, live.sl) : null;
                    const moved = now != null && item.added_price ? 100 * (now / item.added_price - 1) : null;
                    return (
                      <TableRow key={item.sym} className="text-xs tabular-nums">
                        <TableCell className="whitespace-nowrap">
                          <StockLink sym={item.sym} />
                          <span className="block max-w-[12rem] truncate text-[0.65rem] text-muted-foreground">
                            {x?.name ?? item.name}
                          </span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <span className={cn("rounded-md px-1.5 py-0.5 text-[0.7rem] font-medium", st[1])}>{st[0]}</span>
                          {live && !live.hit && live.r_now != null && (
                            <span className={cn("mt-0.5 block text-[0.65rem]", live.r_now >= 0 ? "text-gain" : "text-loss")}>
                              {tt("{0}R from entry", { 0: `${live.r_now >= 0 ? "+" : ""}${live.r_now.toFixed(2)}` })}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {now != null ? price(now) : "—"}
                          {x && (
                            <span className={cn("block text-[0.65rem]", x.chg >= 0 ? "text-gain" : "text-loss")}>{pct(x.chg)}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {moved != null ? <span className={moved >= 0 ? "text-gain" : "text-loss"}>{pct(moved)}</span> : "—"}
                          <span className="block text-[0.65rem] text-muted-foreground">
                            {new Date(item.added_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                            {item.added_price ? ` · ${price(item.added_price)}` : ""}
                          </span>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {x
                            ? ([[x.rsi_m, level], [x.rsi_w, level], [x.rsi_d, level], [x.rsi_5, level5]] as const).map(([v, bar], i) => (
                                <span key={i}>
                                  {i > 0 && " · "}
                                  <span className={v > bar ? "font-semibold text-gain" : "text-muted-foreground"}>{v.toFixed(0)}</span>
                                </span>
                              ))
                            : "—"}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {live?.entry != null ? price(live.entry) : "—"}
                          {q && q.slot > 0 && (
                            <span className="block text-[0.65rem] font-medium">{tt("qty {0}", { 0: q.slot })}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap text-loss">
                          {live?.sl != null ? price(live.sl) : "—"}
                          {live?.risk_pct != null && (
                            <span className="block text-[0.65rem]">
                              {q && q.slot > 0 && q.risk != null
                                ? tt("lose {0} ({1}%)", { 0: price(Math.round(q.risk)), 1: live.risk_pct })
                                : `−${live.risk_pct}%`}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap text-gain">
                          {live?.target != null ? price(live.target) : "—"}
                          {d != null && <span className="block text-[0.65rem]">{pct(d)}</span>}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {live?.p_target != null ? (
                            <>
                              <span className="text-gain">{tt("target {0}%", { 0: Math.round(live.p_target * 100) })}</span>
                              <span className="block text-[0.65rem] text-loss">
                                {tt("SL {0}%", { 0: Math.round((live.p_sl ?? 0) * 100) })}
                              </span>
                            </>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                        <TableCell>
                          <Note item={item} save={(v) => bucket.setNote(item.sym, v)} />
                        </TableCell>
                        {funds && (
                          <TableCell className="text-right whitespace-nowrap">
                            {live?.entry != null && live.sl != null && live.target != null && !live.hit ? (
                              <PlaceButtons s={{ sym: live.sym, entry: live.entry, sl: live.sl, target: live.target, now: live.now }} funds={funds} />
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        )}
                        <TableCell className="text-right">
                          <button
                            type="button"
                            onClick={() => bucket.toggle(item.sym)}
                            aria-label={tt("Remove {0} from my bucket", { 0: item.sym })}
                            title={tt("Remove {0} from my bucket", { 0: item.sym })}
                            className="grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <X className="size-3.5" />
                          </button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
