import { useEffect, useState } from "react";

import { Stillness } from "@/components/dash/panel";
import { Hero } from "@/components/layout";
import { dataOf, usePoll } from "@/lib/api";
import { pct } from "@/lib/format";
import { tt } from "@/lib/i18n";
import type { LabResponse } from "@/lib/picks";
import { FRESH_MS } from "@/lib/store";
import { cn } from "@/lib/utils";
import { IntradayPanel } from "@/pages/picks";
import { ExitTests } from "@/components/lab/exit-tests";
import { OptionsTests } from "@/components/lab/options-tests";
import { rupees } from "@/components/picks/trade-log";

type Exp = "nifty" | "breakeven" | "breakeven2";
const EXPS: Exp[] = ["nifty", "breakeven", "breakeven2"];
const ERR_KEY: Record<Exp, string> = {
  nifty: "nifty_orb",
  breakeven: "breakeven",
  breakeven2: "breakeven2",
};

/**
 * The Lab: paper experiments kept apart from the Watchlist (server: aitrader/lab.py, GET /api/lab). Nothing here feeds
 * the picks or the Watchlist's portfolios; each experiment has its own state and its own update step.
 */
export function Lab() {
  const r = usePoll<LabResponse>("/api/lab", FRESH_MS);
  const data = dataOf(r);
  const [exp, setExpState] = useState<Exp>(
    () => (localStorage.getItem("lab:exp") as Exp) || "nifty",
  );
  const setExp = (e: Exp) => {
    setExpState(e);
    localStorage.setItem("lab:exp", e);
  };
  useEffect(() => {
    if (!EXPS.includes(exp)) setExp("nifty");
  }, [exp]);

  const tabs: {
    k: Exp;
    label: string;
    kind: string;
    value?: number;
    ret?: number;
  }[] = [
    {
      k: "nifty",
      label: tt("NIFTY ORB"),
      kind: tt("from a YouTube backtest · 1 lot"),
      value: data?.nifty_orb?.equity,
      ret: data?.nifty_orb?.ret,
    },
    {
      k: "breakeven",
      label: tt("ORB · Breakeven"),
      kind: tt("ORB · RVOL 5 with the stop at entry after 1R"),
      value: data?.breakeven?.equity,
      ret: data?.breakeven?.ret,
    },
    {
      k: "breakeven2",
      label: tt("ORB · RVOL 2 · Breakeven"),
      kind: tt("ORB · RVOL 2 with the stop at entry after 1R"),
      value: data?.breakeven2?.equity,
      ret: data?.breakeven2?.ret,
    },
  ];
  const err = data?.errors?.[ERR_KEY[exp]];

  return (
    <>
      <Hero bold={tt("The lab,")} light={tt("experiments.")}>
        {tt(
          "Ideas being tried on paper before they earn a place on the Watchlist. Each one runs on its own: nothing here changes the picks or the Watchlist's portfolios, and a problem here can't reach them.",
        )}
      </Hero>

      <div
        role="tablist"
        aria-label={tt("Experiments")}
        className="mb-4 grid gap-2 sm:grid-cols-3 lg:max-w-5xl"
      >
        {tabs.map((t) => (
          <button
            key={t.k}
            role="tab"
            aria-selected={exp === t.k}
            onClick={() => setExp(t.k)}
            className={cn(
              "mc-card-sm flex items-center justify-between gap-2 px-3 py-2 text-left transition-colors",
              exp === t.k
                ? "bg-mustard text-[var(--on-mustard)]"
                : "bg-card hover:bg-accent",
            )}
          >
            <span className="min-w-0">
              <span className="font-heading block truncate text-sm font-bold">
                {t.label}
              </span>
              <span className="block truncate text-[0.65rem] opacity-75">
                {t.kind} {tt("· ₹2L paper")}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              <span className="font-heading block text-sm font-bold">
                {t.value == null ? "—" : rupees(t.value)}
              </span>
              {t.ret != null && (
                <span className="block text-[0.65rem]">{pct(t.ret, 1)}</span>
              )}
            </span>
          </button>
        ))}
      </div>

      {err && (
        <p className="mb-3 text-xs text-loss">
          {tt("Last update failed: {0}", { 0: err })}
        </p>
      )}

      {!data ? (
        <Stillness>
          {r.state === "offline" ? r.error : tt("Loading the lab…")}
        </Stillness>
      ) : exp === "nifty" ? (
        data.nifty_orb ? (
          <IntradayPanel
            p={data.nifty_orb}
            title={tt("NIFTY ORB · 60-minute range · 1 lot of futures")}
            source={tt("), Groww 1-minute candles, futures costs:")}
            empty={
              data.nifty_orb.today?.status
                ? tt("NIFTY today: {0}", { 0: data.nifty_orb.today.status })
                : tt(
                    "Each trading day from 10:15: NIFTY's 09:15–10:15 range, a trade only when it is wider than 0.5% of the open and NIFTY closes a 1-minute candle beyond it before 12:00.",
                  )
            }
          />
        ) : (
          <Stillness>{tt("Starts with the first trading session.")}</Stillness>
        )
      ) : exp === "breakeven2" ? (
        data.breakeven2 ? (
          <IntradayPanel
            p={data.breakeven2}
            be
            title={tt(
              "ORB · RVOL 2 · Breakeven · the ORB · RVOL 2 trades, stop at entry after 1R",
            )}
            empty={tt(
              "No plan yet: the same 5 as ORB · RVOL 2, chosen after the opening range (from 09:35 on trading days).",
            )}
          />
        ) : (
          <Stillness>{tt("Starts with the first trading session.")}</Stillness>
        )
      ) : data.breakeven ? (
        <IntradayPanel
          p={data.breakeven}
          be
          title={tt(
            "ORB · Breakeven · the ORB · RVOL 5 trades, stop at entry after 1R",
          )}
          empty={tt(
            "No plan yet: the same 5 as ORB · RVOL 5, chosen after the opening range (from 09:35 on trading days).",
          )}
        />
      ) : (
        <Stillness>{tt("Starts with the first trading session.")}</Stillness>
      )}
      <div className="mt-6">
        <ExitTests
          live={[
            { label: tt("ORB · Breakeven"), book: data?.breakeven },
            { label: tt("ORB · RVOL 2 · Breakeven"), book: data?.breakeven2 },
          ]}
        />
      </div>
      <div className="mt-6">
        <OptionsTests />
      </div>
    </>
  );
}
