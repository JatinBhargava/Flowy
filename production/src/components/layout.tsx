import { MotionConfig, motion } from "motion/react"
import { Moon, Sun } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { NavLink, Outlet } from "react-router"

import { TooltipProvider } from "@/components/ui/tooltip"
import { TickerTape } from "@/components/nav/ticker"
import { WalletChip } from "@/components/nav/wallet"
import { Breath, EASE, SPRING } from "@/components/dash/motion"
import { dataOf, usePoll, type SignalStatus } from "@/lib/api"
import { CLOUD } from "@/lib/cloud"
import { FRESH_MS } from "@/lib/store"
import { cn } from "@/lib/utils"

import { LANGS, lang, setLang, tt } from "@/lib/i18n"
function useTheme() {
  const [dark, setDark] = useState(() => {
    const asked = new URLSearchParams(location.search).get("theme") // ?theme=walnut or ?theme=cream
    return (asked ?? localStorage.getItem("theme")) === "walnut"
  })
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark)
    localStorage.setItem("theme", dark ? "walnut" : "cream")
  }, [dark])
  return [dark, () => setDark((d) => !d)] as const
}

const NAV = [
  { to: "/", label: tt("Overview") },
  { to: "/picks", label: tt("Watchlist") },
  { to: "/scanner", label: "ORB", full: tt("ORB Breakout: opening range breakout") },
  { to: "/emascan", label: tt("EMA Cross"), full: tt("EMA Crossover") },
  { to: "/gfs15", label: tt("Pullback"), full: tt("MTF Pullback: multi-timeframe trend pullback") },
  { to: "/srsi", label: tt("RSI Reversal") },
  { to: "/rsidiv", label: tt("Divergence"), full: tt("Bullish Divergence") },
  { to: "/analysis", label: tt("Analysis"), full: tt("One-stock analysis") },
]

/** The frame every page shares: brand, page links, server status, theme; the page goes in the middle. */
export function Layout() {
  const [dark, toggle] = useTheme()
  // live: never shown from the saved copy. The website (CLOUD) has no server: its status is the saved data, checked rarely
  const statusR = usePoll<SignalStatus>("/api/signals/status", CLOUD ? FRESH_MS : 30_000, false)
  const status = dataOf(statusR)

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={150}>
        <TickerTape />
        <header className="sticky top-0 z-40 border-b border-black/[0.07] bg-white/80 backdrop-blur-md supports-[backdrop-filter]:bg-white/70 dark:border-white/10 dark:bg-background/80">
          <nav
            className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-x-5 gap-y-1 px-4 pt-3 sm:h-16 sm:flex-nowrap sm:px-6 sm:pt-0"
            aria-label={tt("Main")}
          >
            <NavLink to="/" className="flex shrink-0 items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-[#0b0b0c]">
              <span className="grid size-7 place-items-center rounded-lg bg-[linear-gradient(135deg,#0b0b0c_40%,#1f6b3a)] text-[#b6f5c8] dark:bg-white dark:text-[#0b0b0c]">
                <svg viewBox="0 0 16 16" className="size-4" aria-hidden>
                  <path
                    d="M2 11 L6 7 L9 9.5 L14 4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span className="text-[1.05rem] font-semibold tracking-tight text-[#0b0b0c] dark:text-foreground">Flowy</span>
            </NavLink>
            <div className="order-last -mx-1 flex min-w-0 basis-full overflow-x-auto pt-0.5 pb-2.5 [scrollbar-width:none] sm:order-none sm:mx-0 sm:flex-1 sm:basis-auto sm:py-0">
              {/* a segmented control: a soft track, and a white pill that glides to the current page */}
              <div className="inline-flex items-center gap-0.5 rounded-full bg-[#eceff3] p-1 ring-1 ring-black/[0.04] ring-inset dark:bg-white/[0.06] dark:ring-white/[0.06]">
                {NAV.map((n) => (
                  <NavLink
                    key={n.to}
                    to={n.to}
                    end
                    title={"full" in n ? n.full : undefined}
                    className={({ isActive }) =>
                      cn(
                        "relative rounded-full px-2 py-1.5 text-[0.82rem] whitespace-nowrap min-[1400px]:px-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#16a34a]",
                        isActive
                          ? "font-medium text-[#0b0b0c] dark:text-white"
                          : "text-[#6b6b6b] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:text-foreground",
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <motion.span
                            layoutId="nav-pill"
                            className="absolute inset-0 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08),0_4px_12px_-4px_rgba(0,0,0,0.14)] ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:ring-white/10"
                            transition={{ type: "spring", stiffness: 420, damping: 34 }}
                          />
                        )}
                        <span className="relative z-10 flex items-center gap-1.5">
                          {isActive && <span aria-hidden className="size-1.5 rounded-full bg-[#16a34a] shadow-[0_0_0_3px_rgba(22,163,74,0.15)]" />}
                          {n.label}
                        </span>
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2 sm:ml-0">
              <WalletChip />
              <span
                className="flex items-center gap-1.5 text-xs text-[#6b6b6b] dark:text-muted-foreground"
                title={`${statusR.state === "ready" ? (CLOUD ? tt("Saved data") : tt("Scanner server")) : statusR.state === "offline" ? (CLOUD ? tt("Data offline") : tt("Server offline")) : tt("Connecting…")}${status?.asof ? ` · ${tt("daily prices to")} ${status.asof}` : ""}`}
              >
                <Breath live={statusR.state === "ready"} />
                <span className="sr-only">
                  {statusR.state === "ready"
                    ? CLOUD
                      ? tt("Saved data")
                      : tt("Scanner server")
                    : statusR.state === "offline"
                      ? CLOUD
                        ? tt("Data offline")
                        : tt("Server offline")
                      : tt("Connecting…")}
                </span>
              </span>
              <div role="radiogroup" aria-label="Language / भाषा" className="flex rounded-full border border-black/[0.08] p-0.5 dark:border-white/10">
                {LANGS.map((l) => (
                  <button
                    key={l.k}
                    role="radio"
                    aria-checked={lang === l.k}
                    title={l.name}
                    onClick={() => setLang(l.k)}
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[0.7rem] font-medium",
                      lang === l.k
                        ? "bg-[#0b0b0c] text-white dark:bg-white dark:text-[#0b0b0c]"
                        : "text-[#6b6b6b] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:text-foreground",
                    )}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              <button
                onClick={toggle}
                aria-label={dark ? tt("Switch to cream (light)") : tt("Switch to walnut (dark)")}
                className="grid size-8 place-items-center rounded-full text-[#6b6b6b] hover:bg-black/[0.05] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:bg-white/10 dark:hover:text-foreground"
              >
                <motion.span
                  key={dark ? "m" : "s"}
                  initial={{ rotate: -90, opacity: 0 }}
                  animate={{ rotate: 0, opacity: 1 }}
                  transition={{ duration: 0.5, ease: EASE }}
                >
                  {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
                </motion.span>
              </button>
              <NavLink
                to="/guide"
                className="hidden rounded-full bg-[#0b0b0c] px-4 py-1.5 text-sm font-medium text-white hover:bg-black/80 md:inline-flex dark:bg-white dark:text-[#0b0b0c]"
              >
                {tt("How it works")}
              </NavLink>
            </div>
          </nav>
        </header>
        <div className="mx-auto max-w-[1360px] px-4 pt-8 pb-16 sm:px-6">
          {statusR.state === "offline" && (
            <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="mc-card mb-8 px-5 py-4 text-sm">
              {statusR.error.includes("did not answer") ? (
                <>
                  {tt(
                    "The scanner server is running but slow to answer: it is probably downloading candles. Pages that need them will wait; others still work.",
                  )}
                </>
              ) : (
                <>
                  {tt("The scanner server is not answering on :8766. Start it with")}{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-xs">uv run aitrader scan rsidiv</code>{" "}
                  {tt("in the AITrader/server folder; this page picks it up within 30 seconds.")}
                </>
              )}
            </motion.div>
          )}

          <Outlet />

          <footer className="mt-8 flex flex-col items-center gap-2 text-center text-xs text-muted-foreground">
            <p>
              {CLOUD ? tt("Data saved by scheduled jobs, every 15–30 minutes in market hours.") : tt("Data from the local scanner server.")}{" "}
              {tt("Nothing here is advice, and nothing here places an order.")}
            </p>
          </footer>
        </div>
      </TooltipProvider>
    </MotionConfig>
  )
}

/** A page's big headline: a bold word, a light italic word with a mustard underline, a boomerang. */
export function Hero({ bold, light, children, aside }: { bold: string; light: string; children?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="mb-6 grid gap-4 border-b border-border pb-5 lg:grid-cols-[1fr_auto] lg:items-start">
      <div>
        <motion.h1
          initial={{ y: 16, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ ...SPRING, delay: 0.05 }}
          className="font-display text-[clamp(1.9rem,3.2vw,2.6rem)] leading-[1.05] [text-wrap:balance]"
        >
          {bold} <span className="italic">{light}</span>
        </motion.h1>
        {children && <div className="mt-2 max-w-[68ch] text-[0.85rem] leading-relaxed text-muted-foreground">{children}</div>}
      </div>
      {aside}
    </header>
  )
}
