import { Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink } from "react-router";

import { NumberTicker } from "@/components/ui/number-ticker";
import { dataOf, usePoll } from "@/lib/api";
import { tt } from "@/lib/i18n";
import { CLOUD } from "@/lib/cloud";
import { ORDERS_AVAILABLE, walletFunds, type Funds } from "@/lib/orders";
import type { PicksResponse } from "@/lib/picks";
import { FRESH_MS } from "@/lib/store";
import { cn } from "@/lib/utils";
import { PAPER_BOOKS } from "@/lib/features";

/** The owner's real Groww cash, refreshed every 30 s; null for everyone else (the order service refuses them). */
function useGrowwCash(): Funds | null {
  const [f, setF] = useState<Funds | null>(null);
  useEffect(() => {
    if (!CLOUD || !ORDERS_AVAILABLE) return;
    let alive = true;
    const load = () =>
      walletFunds()
        .then((x) => alive && setF(x.ok ? x : null))
        .catch(() => alive && setF(null));
    load();
    const t = window.setInterval(load, 30_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, []);
  return f;
}

/** The wallet in the nav: for the owner, the real Groww cash (every 30 s); else the paper Monthly 5 portfolio. */
export function WalletChip() {
  const pf = dataOf(usePoll<PicksResponse>(PAPER_BOOKS ? "/api/picks" : null, FRESH_MS))?.portfolio;   // paper off: no call
  const groww = useGrowwCash();
  if (groww?.cash != null)
    return (
      <NavLink
        to="/me"
        title={tt("Your Groww cash · intraday available {0} · updated {1}", {
          0: `₹${Math.round(groww.mis_available ?? 0).toLocaleString("en-IN")}`,
          1: groww.at ?? "",
        })}
        className="hidden items-center gap-2 rounded-full border border-[#15803d]/30 bg-white py-1 pr-3 pl-1 text-sm hover:border-[#15803d]/60 lg:flex dark:border-[#15803d]/40 dark:bg-card"
      >
        <span className="grid size-6 place-items-center rounded-full bg-[#15803d] text-white">
          <Wallet className="size-3.5" aria-hidden />
        </span>
        <span className="hidden text-[#6b6b6b] min-[1400px]:inline dark:text-muted-foreground">Groww</span>
        <span className="font-medium text-[#0b0b0c] tabular-nums dark:text-foreground">
          ₹
          <NumberTicker
            value={Math.round(groww.cash)}
            startValue={Math.round(groww.cash)}
          />
        </span>
      </NavLink>
    );
  if (!pf) return null;
  const ret = pf.ret;
  return (
    <NavLink
      to="/picks"
      title={`${tt("Paper wallet")}: Monthly 5 · ${tt("started")} ${pf.started} ${tt("with")} ₹${pf.capital.toLocaleString("en-IN")}`}
      className="hidden items-center gap-2 rounded-full border border-black/[0.08] bg-white py-1 pr-3 pl-1 text-sm hover:border-black/20 lg:flex dark:border-white/10 dark:bg-card"
    >
      <span className="grid size-6 place-items-center rounded-full bg-[#0b0b0c] text-white dark:bg-white dark:text-[#0b0b0c]">
        <Wallet className="size-3.5" aria-hidden />
      </span>
      <span className="hidden text-[#6b6b6b] 2xl:inline dark:text-muted-foreground">
        {tt("Paper wallet")}
      </span>
      <span className="font-medium text-[#0b0b0c] dark:text-foreground">
        ₹
        <NumberTicker
          value={Math.round(pf.value)}
          startValue={Math.round(pf.capital * 0.98)}
        />
      </span>
      <span
        className={cn(
          "text-xs tabular-nums",
          ret > 0
            ? "text-[#15803d]"
            : ret < 0
              ? "text-[#c2410c]"
              : "text-[#6b6b6b]",
        )}
      >
        {ret > 0 ? "▲" : ret < 0 ? "▼" : "■"} {Math.abs(ret).toFixed(1)}%
      </span>
    </NavLink>
  );
}
