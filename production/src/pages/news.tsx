import { ChevronLeft, ChevronRight, ExternalLink, Search } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"

import { Stillness } from "@/components/dash/panel"
import { Hero } from "@/components/layout"
import { Segmented, StockLink } from "@/components/mc"
import { dataOf, usePoll } from "@/lib/api"
import { tt } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/*
 * The News page (server: aitrader/news.py, /api/news). The user (23 Dec 2026): "news mode new page, which pull all the
 * important finance, economics whatever is related to stocks over the internet". Headlines from about a dozen finance
 * sites every 10 minutes (no Claude: free), one story kept once with every site that carries it, sorted into topics and
 * tagged with the NIFTY 500 stocks it names. Claude Haiku 5.5 writes a brief from the headlines before the open (08:40)
 * and after the close (16:05) on weekdays, each point citing its headlines.
 */

type Topic = "markets" | "economy" | "world" | "companies" | "ipo" | "commodities" | "rules"
type Impact = "positive" | "negative" | "mixed" | "none"

interface NewsItem {
  id: string
  title: string
  url: string
  sources: string[]
  at: string
  topics: Topic[]
  syms: string[]
  tone: "+" | "-" | ""
  score: number
  major: boolean
}

interface Brief {
  day: string
  kind: "morning" | "evening"
  at: string
  usd: number
  headlines: number
  since: string
  mood: string
  points: { text: string; topic: Topic; impact: Impact; refs: string[] }[]
  watch: { name: string; why: string }[]
  events: string[]
}

interface NewsResponse {
  ok: boolean
  at: string
  day: string
  items: NewsItem[]
  top: string[]
  briefs: Brief[]
  ai: boolean
  sites: string[]
  every_min: number
  times: { morning: string; evening: string }
}

const TOPIC: Record<Topic | "other", string> = {
  markets: tt("Markets"),
  economy: tt("Economy"),
  world: tt("World"),
  companies: tt("Companies"),
  ipo: tt("IPOs"),
  commodities: tt("Commodities"),
  rules: tt("SEBI & rules"),
  other: tt("Other"),
}
type Filter = Topic | "all" | "other" | "stocks"
const FILTERS: readonly (readonly [Filter, string])[] = [
  ["all", tt("All")],
  ["markets", TOPIC.markets],
  ["economy", TOPIC.economy],
  ["world", TOPIC.world],
  ["companies", TOPIC.companies],
  ["stocks", tt("Names a stock")],
  ["ipo", TOPIC.ipo],
  ["commodities", TOPIC.commodities],
  ["rules", TOPIC.rules],
  ["other", TOPIC.other],
]

// headlines a page (user, 23 Dec 2026: "every headline 15 in one page do pagination", then "make it 9 in mobile")
const PER_PAGE = 15
const PER_PAGE_PHONE = 9
const PHONE = "(max-width: 639px)"

/** 9 on a phone-wide screen, 15 wider; follows the window as it is resized or turned. */
function usePerPage(): number {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => {
    const m = window.matchMedia(PHONE)
    const on = () => setPhone(m.matches)
    m.addEventListener("change", on)
    return () => m.removeEventListener("change", on)
  }, [])
  return phone ? PER_PAGE_PHONE : PER_PAGE
}

/** Page numbers with gaps: 1 … 4 5 6 … 20. */
function pageList(at: number, last: number): (number | null)[] {
  const keep = new Set([0, last, at - 1, at, at + 1].filter((p) => p >= 0 && p <= last))
  const out: (number | null)[] = []
  for (const p of [...keep].sort((a, b) => a - b)) {
    if (out.length && p - (out[out.length - 1] ?? -2) > 1) out.push(null)
    out.push(p)
  }
  return out
}

function Pager({ page, pages, go }: { page: number; pages: number; go: (p: number) => void }) {
  if (pages <= 1) return null
  const btn = "inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-full px-2.5 text-sm tabular-nums transition-colors disabled:pointer-events-none disabled:opacity-40"
  return (
    <nav aria-label={tt("Pages")} className="mt-4 flex flex-wrap items-center justify-center gap-1">
      <button type="button" onClick={() => go(page - 1)} disabled={page === 0} className={cn(btn, "hover:bg-muted")}>
        <ChevronLeft className="size-4" aria-hidden />
        {tt("Newer")}
      </button>
      {pageList(page, pages - 1).map((p, k) =>
        p == null ? (
          <span key={`gap${k}`} className="px-1 text-muted-foreground">…</span>
        ) : (
          <button key={p} type="button" onClick={() => go(p)} aria-current={p === page ? "page" : undefined}
            className={cn(btn, p === page ? "bg-foreground font-semibold text-background" : "hover:bg-muted")}>
            {p + 1}
          </button>
        ),
      )}
      <button type="button" onClick={() => go(page + 1)} disabled={page === pages - 1} className={cn(btn, "hover:bg-muted")}>
        {tt("Older")}
        <ChevronRight className="size-4" aria-hidden />
      </button>
    </nav>
  )
}

const IMPACT: Record<Impact, string> = {
  positive: "bg-gain",
  negative: "bg-loss",
  mixed: "bg-mustard",
  none: "bg-muted-foreground/40",
}
const IMPACT_NAME: Record<Impact, string> = {
  positive: tt("Positive"),
  negative: tt("Negative"),
  mixed: tt("Mixed"),
  none: tt("Neutral"),
}

/** "16:05", or "Tue 15:50" when not today. */
function when(at: string, today: string): string {
  const d = new Date(at)
  const hm = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" })
  if (at.slice(0, 10) === today) return hm
  return `${d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "Asia/Kolkata" })} ${hm}`
}

function Sites({ it }: { it: NewsItem }) {
  const [first, ...rest] = it.sources
  return (
    <span title={it.sources.join(", ")} className="whitespace-nowrap">
      {first}
      {rest.length > 0 && <span className="ml-1 rounded-full bg-mustard/25 px-1.5 text-[0.65rem] font-semibold">+{rest.length}</span>}
      {!it.major && <span className="ml-1.5 text-[0.65rem] italic opacity-70">{tt("small site")}</span>}
    </span>
  )
}

function Headline({ it, today, big }: { it: NewsItem; today: string; big?: boolean }) {
  return (
    <li className={cn("flex gap-3", big ? "rounded-xl border border-border bg-card p-3.5" : "py-2.5")}>
      <span
        aria-label={it.tone === "+" ? tt("Positive") : it.tone === "-" ? tt("Negative") : undefined}
        className={cn(
          "mt-[0.45rem] size-1.5 shrink-0 rounded-full",
          it.tone === "+" ? "bg-gain" : it.tone === "-" ? "bg-loss" : "bg-transparent",
        )}
      />
      <div className="min-w-0 flex-1">
        <a
          href={it.url}
          target="_blank"
          rel="noreferrer noopener"
          className={cn("leading-snug [text-wrap:pretty] hover:underline", big ? "font-medium" : "text-[0.9rem]")}
        >
          {it.title}
        </a>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          <span className="tabular-nums">{when(it.at, today)}</span>
          <Sites it={it} />
          {it.topics.slice(0, 2).map((t) => (
            <span key={t}>{TOPIC[t]}</span>
          ))}
          {it.syms.map((s) => (
            <StockLink key={s} sym={s} className="rounded bg-muted px-1.5 py-px text-[0.7rem] text-foreground" />
          ))}
        </div>
      </div>
    </li>
  )
}

function BriefCard({ briefs, items, data }: { briefs: Brief[]; items: Map<string, NewsItem>; data: NewsResponse }) {
  const [i, setI] = useState(0)
  if (!briefs.length)
    return (
      <Stillness>
        {data.ai
          ? tt("Claude's first brief comes at {0} on a weekday, before the open, and the wrap at {1}, after the close.", {
              0: data.times.morning,
              1: data.times.evening,
            })
          : tt("Claude's briefs need the Claude key on the server. The headlines below need nothing.")}
      </Stillness>
    )
  const b = briefs[Math.min(i, briefs.length - 1)]
  const label = (x: Brief) =>
    `${x.kind === "morning" ? tt("Morning brief") : tt("Evening wrap")} · ${new Date(x.day).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          value={String(Math.min(i, briefs.length - 1))}
          options={briefs.slice(0, 4).map((x, k) => [String(k), label(x)] as const)}
          onChange={(v) => setI(Number(v))}
          label={tt("Claude's brief")}
        />
        <span className="text-xs text-muted-foreground">
          {tt("Claude Haiku 5.5 read {0} headlines at {1} · ${2}", { 0: b.headlines, 1: b.at, 2: b.usd.toFixed(4) })}
        </span>
      </div>
      <p className="mt-4 font-display text-[1.35rem] leading-snug [text-wrap:balance]">{b.mood}</p>
      <ol className="mt-4 space-y-3">
        {b.points.map((p, k) => (
          <li key={k} className="flex gap-3">
            <span title={IMPACT_NAME[p.impact]} className={cn("mt-[0.5rem] size-2 shrink-0 rounded-full", IMPACT[p.impact])} />
            <div className="min-w-0">
              <p className="leading-relaxed">
                <span className="mr-2 text-[0.7rem] font-semibold tracking-wide text-muted-foreground uppercase">{TOPIC[p.topic]}</span>
                {p.text}
              </p>
              {p.refs.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  {p.refs.map((r) => {
                    const it = items.get(r)
                    return it ? (
                      <a key={r} href={it.url} target="_blank" rel="noreferrer noopener" title={it.title} className="inline-flex max-w-[22rem] items-center gap-1 truncate hover:text-foreground hover:underline">
                        <ExternalLink className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">{it.sources[0]}: {it.title}</span>
                      </a>
                    ) : null
                  })}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>
      {(b.watch.length > 0 || b.events.length > 0) && (
        <div className="mt-5 grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
          {b.watch.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">{tt("To watch")}</p>
              <ul className="space-y-1.5 text-sm">
                {b.watch.map((w) => (
                  <li key={w.name}>
                    <span className="font-medium">{w.name}</span>
                    {w.why && <span className="text-muted-foreground"> · {w.why}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {b.events.length > 0 && (
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                {b.kind === "morning" ? tt("Due today or tomorrow") : tt("Due next")}
              </p>
              <ul className="space-y-1.5 text-sm">
                {b.events.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <p className="mt-4 text-[0.7rem] text-muted-foreground">
        {tt("Written by Claude from the headlines only, not the articles. Check the linked story before acting; nothing here is advice.")}
      </p>
    </section>
  )
}

export function News() {
  const r = usePoll<NewsResponse>("/api/news", 60_000)
  const data = dataOf(r)
  const [filter, setFilter] = useState<Filter>(() => (localStorage.getItem("news:filter") as Filter) || "all")
  const [q, setQ] = useState("")
  const [page, setPage] = useState(0)
  const per = usePerPage()
  const listTop = useRef<HTMLElement>(null)
  const items = useMemo(() => new Map((data?.items ?? []).map((it) => [it.id, it])), [data])
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase()
    return (data?.items ?? []).filter((it) => {
      if (filter === "stocks" && !it.syms.length) return false
      if (filter === "other" && it.topics.length) return false
      if (filter !== "all" && filter !== "stocks" && filter !== "other" && !it.topics.includes(filter)) return false
      return !words || it.title.toLowerCase().includes(words) || it.syms.some((s) => s.toLowerCase().includes(words))
    })
  }, [data, filter, q])
  const pick = (f: Filter) => {
    setFilter(f)
    setPage(0)
    localStorage.setItem("news:filter", f)
  }
  const pages = Math.max(1, Math.ceil(shown.length / per))
  const at = Math.min(page, pages - 1)
  const go = (p: number) => {
    setPage(p)
    listTop.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  return (
    <>
      <Hero bold={tt("Market news,")} light={tt("in one place.")}>
        {tt(
          "Finance and economy headlines from about a dozen sites, read every {0} minutes, sorted by topic and tagged with the NIFTY 500 stocks they name. A story many sites carry ranks higher. Claude writes a short brief before the open ({1}) and a wrap after the close ({2}) on weekdays.",
          { 0: data?.every_min ?? 10, 1: data?.times.morning ?? "08:40", 2: data?.times.evening ?? "16:05" },
        )}
      </Hero>
      {!data ? (
        <Stillness>{r.state === "loading" ? tt("Loading the news…") : tt("The news isn't saved yet. It is read every 10 minutes from 06:00 to 23:30.")}</Stillness>
      ) : (
        <div className="flex flex-col gap-8">
          <BriefCard briefs={data.briefs} items={items} data={data} />

          {data.top.length > 0 && (
            <section>
              <h2 className="mb-3 font-heading text-lg font-semibold">{tt("Top stories")}</h2>
              <ul className="grid gap-3 sm:grid-cols-2">
                {data.top.map((id) => {
                  const it = items.get(id)
                  return it ? <Headline key={id} it={it} today={data.day} big /> : null
                })}
              </ul>
            </section>
          )}

          <section ref={listTop} className="scroll-mt-20">
            <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
              <div className="flex items-baseline gap-2">
                <h2 className="font-heading text-lg font-semibold">{tt("Every headline")}</h2>
                <span className="text-sm text-muted-foreground">
                  {tt("{0} of {1} · read at {2}", { 0: shown.length, 1: data.items.length, 2: data.at })}
                  {pages > 1 && ` · ${tt("page {0} of {1}", { 0: at + 1, 1: pages })}`}
                </span>
              </div>
              <label className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <input
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value)
                    setPage(0)
                  }}
                  placeholder={tt("Search a word or stock")}
                  aria-label={tt("Search a word or stock")}
                  className="h-8 w-56 rounded-full border border-border bg-card pr-3 pl-8 text-sm outline-none focus-visible:ring-2 focus-visible:ring-mustard"
                />
              </label>
            </div>
            <Segmented value={filter} options={FILTERS} onChange={pick} />
            {shown.length ? (
              <ul className="mt-2 divide-y divide-border">
                {shown.slice(at * per, (at + 1) * per).map((it) => (
                  <Headline key={it.id} it={it} today={data.day} />
                ))}
              </ul>
            ) : (
              <div className="mt-3">
                <Stillness>{tt("No headline matches.")}</Stillness>
              </div>
            )}
            <Pager page={at} pages={pages} go={go} />
            <p className="mt-4 text-xs text-muted-foreground">
              {tt("Sites:")} {data.sites.length > 12 ? `${data.sites.slice(0, 12).join(", ")} ${tt("and {0} more", { 0: data.sites.length - 12 })}` : data.sites.join(", ")}.{" "}
              {tt("The green and red dots are word-based (rise, falls, order win, probe), not a reading of the story.")}
            </p>
          </section>
        </div>
      )}
    </>
  )
}
