import { GoogleButton, Logo } from "@/components/auth-gate";
import { StrategyFan } from "@/components/home/strategies";
import { Faq, Features, Funnel, Promises } from "@/components/home/story";
import { tt } from "@/lib/i18n";

/**
 * What a signed-out visitor sees on the website: what Flowy is, the strategies and their tested results, and a Google
 * sign-in. No live data (picks, boards, prices) is loaded here: that is for signed-in users (supabase/auth.sql).
 */
export function PublicHome() {
  return (
    <div className="min-h-screen bg-[var(--paper)]">
      <header className="sticky top-0 z-30 border-b border-border bg-card/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1360px] items-center justify-between px-4 sm:px-6">
          <span className="flex items-center gap-2.5">
            <Logo size={7} />
            <span className="font-heading text-lg font-bold">Flowy</span>
          </span>
          <GoogleButton />
        </div>
      </header>

      <main className="mx-auto max-w-[1360px] px-4 pt-14 pb-16 sm:px-6">
        <section className="mb-14 max-w-3xl">
          <p className="eyebrow mb-3">
            {tt("Paper-trading research for Indian markets")}
          </p>
          <h1 className="font-display text-[clamp(2.2rem,4.6vw,3.6rem)] leading-[1.05]">
            {tt("Every rule tested on years of real prices,")}{" "}
            <i className="text-muted-foreground">
              {tt("before it earns a place.")}
            </i>
          </h1>
          <p className="mt-4 max-w-2xl text-[0.95rem] leading-relaxed text-muted-foreground">
            {tt(
              "Flowy runs a handful of trading rules on NSE stocks and NIFTY every day, shows which ones still hold up after charges, and lets you follow them on paper. Sign in with Google to see the live boards and keep your own paper portfolio.",
            )}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <GoogleButton />
            <span className="text-xs text-muted-foreground">
              {tt("Free · paper accounts · Flowy never places an order for you")}
            </span>
          </div>
        </section>

        <div className="flex flex-col gap-16">
          <StrategyFan />
          <Funnel />
          <Features />
          <Promises />
          <Faq />
        </div>

        <p className="mt-16 border-t border-border pt-6 text-xs leading-relaxed text-muted-foreground">
          {tt(
            "Research and education only, not investment advice. Results are backtests and paper trades; past results don't promise future ones.",
          )}
        </p>
      </main>
    </div>
  );
}
