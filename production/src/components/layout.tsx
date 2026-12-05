import { MotionConfig, motion } from "motion/react"
import { Moon, Sun } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import { NavLink, Outlet } from "react-router"

import { TooltipProvider } from "@/components/ui/tooltip"
import { Backdrop, Boomerang, Starburst } from "@/components/dash/decor"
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

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={150}>
        <div className="print-grain" aria-hidden />
        <Backdrop />
        <div className="mx-auto max-w-[1600px] px-4 pt-4 pb-12 sm:px-6 lg:px-8">
          <nav className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 max-w-full items-center gap-4">
              <motion.div
                initial={{ scale: 0, rotate: -180 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: "spring", stiffness: 110, damping: 10, delay: 0.2 }}
                className="grid size-9 shrink-0 place-items-center rounded-full border-2 border-[var(--outline)] bg-card shadow-[2px_2px_0_0_var(--outline)]"
              >
                <Starburst size={26} />
              </motion.div>
              <span className="font-heading hidden text-lg font-bold tracking-tight sm:inline">{tt("AITrader")}</span>
              <div className="flex max-w-full overflow-x-auto rounded-full border-2 border-[var(--outline)] bg-card p-0.5 [scrollbar-width:none]">
                {NAV.map((n) => (
                  <NavLink key={n.to} to={n.to} end className="relative rounded-full px-3 py-1 outline-none">
                    {({ isActive }) => (
                      <>
                        {isActive && (
                          <motion.span
                            layoutId="nav-pill"
                            className="absolute inset-0 rounded-full bg-mustard"
                            transition={{ type: "spring", stiffness: 380, damping: 30 }}
                          />
                        )}
                        <span
                          className={cn(
                            "font-heading relative text-sm font-semibold whitespace-nowrap",
                            isActive ? "text-[#2e2419]" : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {n.label}
                        </span>
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-2 rounded-full border-2 border-[var(--outline)] bg-card px-3 py-1.5 font-medium text-foreground">
                <Breath live={statusR.state === "ready"} />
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
              {status?.asof && <span className="hidden sm:inline">{tt("daily prices to")} {status.asof}</span>}
              <div role="radiogroup" aria-label="Language / भाषा" className="flex rounded-full border-2 border-[var(--outline)] bg-card p-0.5">
                {LANGS.map((l) => (
                  <button
                    key={l.k}
                    role="radio"
                    aria-checked={lang === l.k}
                    title={l.name}
                    onClick={() => setLang(l.k)}
                    className={cn(
                      "font-heading rounded-full px-2 py-0.5 text-[0.7rem] font-semibold",
                      lang === l.k ? "bg-mustard text-[#2e2419]" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              <button
                onClick={toggle}
                aria-label={dark ? tt("Switch to cream (light)") : tt("Switch to walnut (dark)")}
                className="grid size-8 place-items-center rounded-full border-2 border-[var(--outline)] bg-mustard text-[#2e2419] shadow-[2px_2px_0_0_var(--outline)] transition-transform hover:-translate-x-px hover:-translate-y-px active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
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
            </div>
          </nav>

          {statusR.state === "offline" && (
            <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="mc-card mb-8 px-5 py-4 text-sm">
              {statusR.error.includes("did not answer") ? (
                <>
                  {tt("The scanner server is running but slow to answer: it is probably downloading candles. Pages that need them will wait; others still work.")}
                </>
              ) : (
                <>
                  {tt("The scanner server is not answering on :8766. Start it with")}{" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 text-xs">uv run aitrader scan rsidiv</code> {tt("in the AITrader/server folder; this page picks it up within 30 seconds.")}
                </>
              )}
            </motion.div>
          )}

          <Outlet />

          <footer className="mt-8 flex flex-col items-center gap-2 text-center text-xs text-muted-foreground">
            <div className="flex items-center gap-3">
              <span className="mc-stripe w-16" />
              <Starburst size={22} color="var(--olive)" />
              <span className="mc-stripe w-16" />
            </div>
            <p>
              {CLOUD ? tt("Data saved by scheduled jobs, every 15–30 minutes in market hours.") : tt("Data from the local scanner server.")} {tt("Nothing here is advice, and nothing here places an order.")}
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
