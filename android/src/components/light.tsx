import { type IndexRow, type Indexes, type Pulse, readIndex, TFS } from "@/lib/boards";
import { candle, ist, mins } from "@/lib/format";
import { tt } from "@/lib/i18n";
import type { Mood } from "@/components/trade";

const FRESH = 15; // minutes a signal counts as new

/** The signal light of one index, 5, 15 and 30 minutes together: none today, a cross under way, a buy or a sell. */
export function lightOf(x: IndexRow, d: Indexes, pulse?: Pulse) {
  const now = ist();
  const all = x.day !== now.slice(0, 10) ? [] : TFS.flatMap((tf) => {
    const r = readIndex(x, tf, d.low, d.high, pulse);
    return r ? [{ tf, ...r }] : [];
  });
  const hit = all.filter((r) => r.now).sort((a, b) => b.now!.at.localeCompare(a.now!.at))[0];
  const soon = hit && mins(now.slice(11, 16)) - mins(hit.now!.at) <= FRESH ? undefined : all.find((r) => r.forming);
  const waits = !soon && hit?.now!.state === "waiting"; // the EMA rule: crossed, not confirmed yet
  const side = soon ? soon.forming : hit?.now!.side;
  const text = soon ? (side === "buy" ? tt("Buy forming") : tt("Sell forming")) : hit ? `${side === "buy" ? tt("Buy") : tt("Sell")} ${candle(hit.now!.at, hit.tf)}${waits ? ` · ${tt("Waiting")}` : ""}` : tt("No signal");
  const mood: Mood = soon || waits ? "wait" : side === "buy" ? "won" : side === "sell" ? "lost" : "off";
  return { text, mood, side, tf: (soon ?? hit)?.tf, soon: !!soon || waits };
}
