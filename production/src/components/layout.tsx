import { MotionConfig, motion } from "motion/react"
import { Moon, Sun } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { NavLink, Outlet, useLocation } from "react-router"

import { TooltipProvider } from "@/components/ui/tooltip"
import { Backdrop, Boomerang, Starburst } from "@/components/dash/decor"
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
  { to: "/picks", label: tt("Picks") },
  { to: "/scanner", label: "ORB" },
  { to: "/emascan", label: tt("EMA scan") },
  { to: "/gfs15", label: tt("GFS 15m") },
  { to: "/srsi", label: tt("Smoothed RSI") },
  { to: "/rsidiv", label: tt("RSI-Div") },
  { to: "/analysis", label: tt("Analysis") },
]

/** The frame every page shares: brand, page links, server status, theme; the page goes in the middle. */
export function Layout() {
  const [dark, toggle] = useTheme()
  // live: never shown from the saved copy. The website (CLOUD) has no server: its status is the saved data, checked rarely
  const statusR = usePoll<SignalStatus>("/api/signals/status", CLOUD ? FRESH_MS : 30_000, false)
  const status = dataOf(statusR)
  // the home page is a clean white landing page (components/home); the other pages keep the cream workroom look
  const home = useLocation().pathname === "/"
  useEffect(() => {
    document.documentElement.classList.toggle("home-white", home)
  }, [home])

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={150}>
        {!home && <div className="print-grain" aria-hidden />}
        {!home && <Backdrop />}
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
            <div className="order-last -mx-2 flex min-w-0 basis-full items-center gap-1 overflow-x-auto pt-1 pb-2.5 [scrollbar-width:none] sm:order-none sm:mx-0 sm:flex-1 sm:basis-auto sm:py-2.5">
              {NAV.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  end
                  className={({ isActive }) =>
                    cn(
                      "relative rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#0b0b0c]",
                      isActive
                        ? "font-medium text-[#0b0b0c] dark:text-foreground"
                        : "text-[#6b6b6b] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:text-foreground",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {n.label}
                      {isActive && (
                        <motion.span
                          layoutId="nav-underline"
                          className="absolute inset-x-2.5 -bottom-1.5 h-0.5 rounded-full bg-[#0b0b0c] dark:bg-foreground"
                          transition={{ type: "spring", stiffness: 420, damping: 34 }}
                        />
                      )}
                    </>
                  )}
                </NavLink>
              ))}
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
        <div className="mx-auto max-w-[1600px] px-4 pt-6 pb-12 sm:px-6 lg:px-8">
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
            {!home && (
              <div className="flex items-center gap-3">
                <span className="mc-stripe w-16" />
                <Starburst size={22} color="var(--olive)" />
                <span className="mc-stripe w-16" />
              </div>
            )}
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
    <header className="mb-5 grid gap-4 lg:grid-cols-[1fr_auto] lg:items-end">
      <div>
        <h1 className="font-heading relative inline-block text-3xl leading-none font-bold tracking-tight sm:text-4xl">
          <motion.span className="inline-block" initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ ...SPRING, delay: 0.1 }}>
            {bold}
          </motion.span>{" "}
          <motion.span
            className="relative inline-block font-light italic"
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ ...SPRING, delay: 0.22 }}
          >
            {light}
            <motion.span
              aria-hidden
              className="absolute -bottom-1 left-0 h-1.5 w-full origin-left rounded-full bg-mustard"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ type: "spring", stiffness: 70, damping: 13, delay: 0.7 }}
            />
          </motion.span>
          <motion.span
            aria-hidden
            className="absolute -top-3 -right-16 hidden w-14 sm:block"
            initial={{ x: 40, rotate: 30, opacity: 0 }}
            animate={{ x: 0, rotate: -6, opacity: 1 }}
            transition={{ type: "spring", stiffness: 60, damping: 10, delay: 0.9 }}
          >
            <Boomerang color="var(--olive)" className="w-full" />
          </motion.span>
        </h1>
        {children && <div className="mt-2.5 max-w-3xl text-xs leading-relaxed text-muted-foreground">{children}</div>}
      </div>
      {aside}
    </header>
  )
}
