import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { ArrowRight, ChevronDown, Menu, Moon, Sun, X } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Link, NavLink, Outlet, useLocation } from "react-router"

import { TooltipProvider } from "@/components/ui/tooltip"
import { TickerTape } from "@/components/nav/ticker"
import { WalletChip } from "@/components/nav/wallet"
import { AutoSectionBar } from "@/components/nav/section-bar"
import { Breath, EASE, SPRING } from "@/components/dash/motion"
import { MrGreenEverywhere } from "@/components/mr-green"
import { dataOf, usePoll, type SignalStatus } from "@/lib/api"
import { CLOUD } from "@/lib/cloud"
import { FRESH_MS } from "@/lib/store"
import { cn } from "@/lib/utils"

import { LANGS, lang, setLang, tt } from "@/lib/i18n"
import { WhatsNew } from "@/components/whats-new"
import { PAPER_BOOKS } from "@/lib/features"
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
  { to: "/", label: tt("Overview"), group: "product" },
  ...(PAPER_BOOKS ? [{ to: "/picks", label: tt("Watchlist"), group: "product" as const }] : []),
  { to: "/scanner", label: "ORB", full: tt("ORB Breakout: opening range breakout"), group: "strategy" },
  { to: "/srsi", label: tt("RSI Reversal"), group: "strategy" },
  { to: "/rsi60", label: tt("RSI 60"), full: tt("RSI 60: monthly, weekly, daily and 5-minute RSI above 60"), group: "strategy" },
  { to: "/index-ema", label: tt("Index EMA"), full: tt("Index EMA: EMA 9/21 or MACD 9/21/9 crossing together with RSI on NIFTY 50 and BANK NIFTY"), group: "strategy" },
  { to: "/levels", label: tt("Levels"), full: tt("Levels for the day: how far NIFTY 50 and BANK NIFTY usually go, and the lines traders watch"), group: "product" },
  { to: "/option-plan", label: tt("Planner"), full: tt("Option planner: drag the SL and target, see the lots for your loss limit"), group: "product" },
  { to: "/world", label: tt("Global"), full: tt("Global markets: GIFT Nifty, India VIX, FII and DII, world indexes"), group: "product" },
  { to: "/news", label: tt("News"), full: tt("Market news: headlines from finance sites and Claude's briefs"), group: "product" },
  { to: "/analysis", label: tt("Analysis"), full: tt("One-stock analysis"), group: "product" },
  ...(PAPER_BOOKS ? [{ to: "/lab", label: tt("Lab"), full: tt("Lab: paper experiments, apart from the Watchlist"), group: "product" as const }] : []),
] as const
type NavItem = (typeof NAV)[number]
const fullName = (n: NavItem) => ("full" in n ? n.full : undefined)

const navItem = (on: boolean) =>
  cn(
    "relative rounded-full px-2.5 py-1.5 text-[0.82rem] whitespace-nowrap min-[1400px]:px-3 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#16a34a]",
    on ? "font-medium text-[#0b0b0c] dark:text-white" : "text-[#6b6b6b] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:text-foreground",
  )
const Dot = () => <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[#16a34a] shadow-[0_0_0_3px_rgba(22,163,74,0.15)]" />
/** A link's text, with the white pill that glides to the current page. */
function NavLabel({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <>
      {on && (
        <motion.span
          layoutId="nav-pill"
          className="absolute inset-0 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.08),0_4px_12px_-4px_rgba(0,0,0,0.14)] ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:ring-white/10"
          transition={{ type: "spring", stiffness: 420, damping: 34 }}
        />
      )}
      <span className="relative z-10 flex items-center gap-1.5">
        {on && <Dot />}
        {children}
      </span>
    </>
  )
}

/**
 * The strategies under one button, named after the open one. Ten links in a row ran under the owner's Groww cash
 * (user, 31 Dec 2026: "fix the navigation bar").
 */
function StrategyMenu() {
  const { pathname } = useLocation()
  const all = NAV.filter((n) => n.group === "strategy")
  const here = all.find((n) => n.to === pathname)
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className={cn(navItem(!!here), "group cursor-pointer")}>
        <NavLabel on={!!here}>
          {here?.label ?? tt("Strategies")}
          <ChevronDown aria-hidden className="size-3.5 transition-transform duration-150 group-data-[state=open]:rotate-180" />
        </NavLabel>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={10}
          className="z-50 w-80 rounded-2xl border border-black/[0.07] bg-white p-1.5 shadow-[0_24px_48px_-24px_rgba(0,0,0,0.35)] dark:border-white/10 dark:bg-[#111113]"
        >
          {all.map((n) => (
            <DropdownMenu.Item key={n.to} asChild>
              <Link
                to={n.to}
                aria-current={n === here ? "page" : undefined}
                className={cn("block rounded-xl px-3 py-2.5 outline-none data-[highlighted]:bg-black/[0.04] dark:data-[highlighted]:bg-white/[0.08]", n === here && "bg-[#f0fdf4] dark:bg-white/[0.06]")}
              >
                <span className="flex items-center gap-2 text-sm font-medium text-[#0b0b0c] dark:text-foreground">
                  {n === here && <Dot />}
                  {n.label}
                </span>
                {fullName(n) && <span className="mt-0.5 block text-xs leading-snug text-[#6b6b6b] dark:text-muted-foreground">{fullName(n)!.replace(/^[^:]*:\s*/, "")}</span>}
              </Link>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** The frame every page shares: brand, page links, server status, theme; the page goes in the middle. */
export function Layout() {
  const [dark, toggle] = useTheme()
  // live: never shown from the saved copy. The website (CLOUD) has no server: its status is the saved data, checked rarely
  const statusR = usePoll<SignalStatus>("/api/signals/status", CLOUD ? FRESH_MS : 30_000, false)
  const status = dataOf(statusR)
  const home = useLocation().pathname === "/" // the landing page sells the method: no price ticker over it
  const page = useRef<HTMLDivElement>(null)

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={150}>
        {!home && <TickerTape />}
        <header className="sticky top-0 z-40 border-b border-black/[0.07] bg-white/80 backdrop-blur-md supports-[backdrop-filter]:bg-white/70 dark:border-white/10 dark:bg-background/80">
          <nav
            className="mx-auto flex h-14 max-w-[1360px] items-center gap-x-5 px-4 sm:h-16 sm:px-6"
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
            <div className="hidden min-w-0 flex-1 xl:flex">
              {/* a segmented control: a soft track, and a white pill that glides to the current page */}
              <div className="inline-flex items-center gap-0.5 rounded-full bg-[#eceff3] p-1 ring-1 ring-black/[0.04] ring-inset dark:bg-white/[0.06] dark:ring-white/[0.06]">
                {NAV.filter((n) => n.group === "product").map((n) => (
                  <Fragment key={n.to}>
                    <NavLink to={n.to} end title={fullName(n)} className={({ isActive }) => navItem(isActive)}>
                      {({ isActive }) => <NavLabel on={isActive}>{n.label}</NavLabel>}
                    </NavLink>
                    {n.to === "/" && <StrategyMenu />}
                  </Fragment>
                ))}
              </div>
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-2 xl:ml-0">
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
              <WhatsNew />
              <LangSwitch className="hidden sm:flex" />
              <ThemeButton dark={dark} toggle={toggle} className="hidden sm:grid" />
              <NavLink
                to="/guide"
                className="hidden rounded-full bg-[#0b0b0c] px-4 py-1.5 text-sm font-medium text-white hover:bg-black/80 md:inline-flex dark:bg-white dark:text-[#0b0b0c]"
              >
                {tt("How it works")}
              </NavLink>
              <MobileMenu dark={dark} toggle={toggle} />
            </div>
          </nav>
        </header>
        <div className="mx-auto max-w-[1360px] px-4 pt-4 pb-16 sm:px-6 sm:pt-6">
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
                  <code className="rounded bg-muted px-1.5 py-0.5 text-xs">uv run aitrader scan dashboard</code>{" "}
                  {tt("in the AITrader/server folder; this page picks it up within 30 seconds.")}
                </>
              )}
            </motion.div>
          )}

          {!home && <AutoSectionBar root={page} />}
          <div ref={page} className={home ? undefined : "pt-1"}>
            <Outlet />
          </div>

          <SiteFooter />
        </div>
        {/* Mr. Green: his window in the corner on every page; the owner's positions, everyone's picks */}
        <MrGreenEverywhere />
      </TooltipProvider>
    </MotionConfig>
  )
}

function LangSwitch({ className }: { className?: string }) {
  return (
    <div role="radiogroup" aria-label="Language / भाषा" className={cn("flex rounded-full border border-black/[0.08] p-0.5 dark:border-white/10", className)}>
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
  )
}

function ThemeButton({ dark, toggle, className }: { dark: boolean; toggle: () => void; className?: string }) {
  return (
    <button
      onClick={toggle}
      aria-label={dark ? tt("Switch to cream (light)") : tt("Switch to walnut (dark)")}
      className={cn(
        "size-8 place-items-center rounded-full text-[#6b6b6b] hover:bg-black/[0.05] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:bg-white/10 dark:hover:text-foreground",
        className,
      )}
    >
      <motion.span
        key={dark ? "m" : "s"}
        className="grid place-items-center"
        initial={{ rotate: -90, opacity: 0 }}
        animate={{ rotate: 0, opacity: 1 }}
        transition={{ duration: 0.5, ease: EASE }}
      >
        {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
      </motion.span>
    </button>
  )
}

/**
 * Below 1280px the pages don't fit in one row: a menu button opens a sheet under the header with every page by
 * its full name, grouped, plus the language and theme. Closes on a page change, Escape, or a tap outside.
 */
function MobileMenu({ dark, toggle }: { dark: boolean; toggle: () => void }) {
  const [open, setOpen] = useState(false)
  const [top, setTop] = useState(64)
  const btn = useRef<HTMLButtonElement>(null)
  const { pathname } = useLocation()
  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    if (!open) return
    const hdr = btn.current?.closest("header")
    const place = () => setTop(Math.max(0, hdr?.getBoundingClientRect().bottom ?? 64))
    place()
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    window.addEventListener("keydown", onKey)
    window.addEventListener("resize", place)
    const was = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("resize", place)
      document.body.style.overflow = was
    }
  }, [open])

  const row = (n: NavItem) => (
    <NavLink
      key={n.to}
      to={n.to}
      end
      className={({ isActive }) =>
        cn(
          "flex items-center justify-between gap-3 rounded-xl px-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-[#16a34a]",
          isActive ? "bg-[#f0fdf4] dark:bg-white/[0.06]" : "hover:bg-black/[0.03] dark:hover:bg-white/[0.04]",
        )
      }
    >
      {({ isActive }) => (
        <>
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-[0.95rem] font-medium text-[#0b0b0c] dark:text-foreground">
              {isActive && <span aria-hidden className="size-1.5 rounded-full bg-[#16a34a] shadow-[0_0_0_3px_rgba(22,163,74,0.15)]" />}
              {n.label}
            </span>
            {fullName(n) && <span className="mt-0.5 block truncate text-xs text-[#6b6b6b] dark:text-muted-foreground">{fullName(n)}</span>}
          </span>
          <ArrowRight aria-hidden className="size-4 shrink-0 text-[#a1a1aa]" />
        </>
      )}
    </NavLink>
  )

  return (
    <>
      <button
        ref={btn}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="site-menu"
        aria-label={open ? tt("Close menu") : tt("Menu")}
        className="grid size-9 place-items-center rounded-full border border-black/[0.08] text-[#0b0b0c] hover:bg-black/[0.04] xl:hidden dark:border-white/10 dark:text-foreground dark:hover:bg-white/10"
      >
        {open ? <X className="size-4" /> : <Menu className="size-4" />}
      </button>
      {createPortal(
        <AnimatePresence>
          {open && (
            <div className="fixed inset-x-0 bottom-0 z-40 xl:hidden" style={{ top }}>
              <motion.div
                aria-hidden
                onClick={() => setOpen(false)}
                className="absolute inset-0 bg-[#0b0b0c]/30 backdrop-blur-[2px]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
              />
              <motion.nav
                id="site-menu"
                aria-label={tt("Main")}
                className="relative max-h-full overflow-y-auto overscroll-contain border-b border-black/[0.07] bg-white px-4 pt-3 pb-6 shadow-[0_24px_48px_-24px_rgba(0,0,0,0.35)] sm:px-6 dark:border-white/10 dark:bg-[#111113]"
                initial={{ opacity: 0, y: -12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.28, ease: EASE }}
              >
                <div className="mx-auto grid max-w-3xl gap-x-6 gap-y-4 sm:grid-cols-2">
                  <div>
                    <p className="px-3 pb-1 text-xs font-medium text-[#6b6b6b] dark:text-muted-foreground">Flowy</p>
                    {NAV.filter((n) => n.group === "product").map(row)}
                    {row({ to: "/guide", label: tt("How it works"), group: "product" } as unknown as NavItem)}
                  </div>
                  <div>
                    <p className="px-3 pb-1 text-xs font-medium text-[#6b6b6b] dark:text-muted-foreground">{tt("Strategies")}</p>
                    {NAV.filter((n) => n.group === "strategy").map(row)}
                  </div>
                </div>
                <div className="mx-auto mt-4 flex max-w-3xl items-center justify-between gap-3 border-t border-black/[0.07] px-3 pt-4 dark:border-white/10">
                  <LangSwitch />
                  <ThemeButton dark={dark} toggle={toggle} className="grid border border-black/[0.08] dark:border-white/10" />
                </div>
              </motion.nav>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}

/** The foot of every page: what Flowy is, every page by group, and the paper-only promise. */
function SiteFooter() {
  const link = "text-sm text-[#6b6b6b] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:text-foreground"
  return (
    <footer className="mt-24 border-t border-black/[0.08] pt-12 dark:border-white/10">
      <div className="grid grid-cols-2 gap-10 sm:grid-cols-[1.4fr_1fr_1fr]">
        <div className="col-span-2 max-w-sm sm:col-span-1">
          <Link to="/" className="inline-flex items-center gap-2">
            <span className="grid size-7 place-items-center rounded-lg bg-[linear-gradient(135deg,#0b0b0c_40%,#1f6b3a)] text-[#b6f5c8] dark:bg-white dark:text-[#0b0b0c]">
              <svg viewBox="0 0 16 16" className="size-4" aria-hidden>
                <path d="M2 11 L6 7 L9 9.5 L14 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="text-[1.05rem] font-semibold tracking-tight text-[#0b0b0c] dark:text-foreground">Flowy</span>
          </Link>
          <p className="mt-3 text-sm leading-relaxed text-[#6b6b6b] dark:text-muted-foreground">
            {tt("Every stock checked against the few rules that held up on years of real prices. It suggests and keeps paper accounts; it never places an order for you.")}
          </p>
        </div>
        <nav aria-label="Flowy" className="flex flex-col gap-2.5">
          <p className="text-sm font-medium text-[#0b0b0c] dark:text-foreground">Flowy</p>
          {NAV.filter((n) => n.group === "product").map((n) => (
            <Link key={n.to} to={n.to} className={link}>
              {n.label}
            </Link>
          ))}
          <Link to="/guide" className={link}>
            {tt("How it works")}
          </Link>
        </nav>
        <nav aria-label={tt("Strategies")} className="flex flex-col gap-2.5">
          <p className="text-sm font-medium text-[#0b0b0c] dark:text-foreground">{tt("Strategies")}</p>
          {NAV.filter((n) => n.group === "strategy").map((n) => (
            <Link key={n.to} to={n.to} className={link}>
              {fullName(n)?.split(":")[0] ?? n.label}
            </Link>
          ))}
        </nav>
      </div>
      <p className="mt-12 border-t border-black/[0.06] pt-6 pb-2 text-xs leading-relaxed text-[#6b6b6b] dark:border-white/[0.06] dark:text-muted-foreground">
        {CLOUD ? tt("Data saved by scheduled jobs, every 15–30 minutes in market hours.") : tt("Data from the local scanner server.")}{" "}
        {tt("Nothing here is advice, and Flowy never places an order for you.")}
      </p>
    </footer>
  )
}

/** A page's big headline: a bold word and a light italic one, an intro under it (three lines on a phone, then More). */
export function Hero({ bold, light, children, aside }: { bold: string; light: string; children?: ReactNode; aside?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [long, setLong] = useState(false)
  const intro = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = intro.current
    if (!el) return
    const check = () => setLong(el.scrollHeight > el.clientHeight + 2)
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [children])
  return (
    <header className="mb-5 grid gap-3 border-b border-border pb-4 sm:mb-6 sm:gap-4 sm:pb-5 lg:grid-cols-[1fr_auto] lg:items-start">
      <div>
        <motion.h1
          initial={{ y: 16, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ ...SPRING, delay: 0.05 }}
          className="font-display text-[clamp(1.8rem,3.2vw,2.6rem)] leading-[1.05] [text-wrap:balance]"
        >
          {bold} <span className="italic">{light}</span>
        </motion.h1>
        {children && (
          <>
            <div
              ref={intro}
              className={cn(
                "mt-1.5 max-w-[68ch] text-[0.85rem] leading-relaxed text-muted-foreground sm:mt-2",
                !open && "max-sm:line-clamp-3",
              )}
            >
              {children}
            </div>
            {(long || open) && (
              <button
                onClick={() => setOpen((o) => !o)}
                aria-expanded={open}
                className="mt-1 text-[0.8rem] font-medium text-foreground underline underline-offset-2 sm:hidden"
              >
                {open ? tt("Show less") : tt("Read more")}
              </button>
            )}
          </>
        )}
      </div>
      {aside}
    </header>
  )
}
