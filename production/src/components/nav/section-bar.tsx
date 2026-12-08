import { useEffect, useRef, useState, type RefObject } from "react"

import { tt } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/*
 * "On this page": a sticky row of pills under the header that jumps between a page's sections and marks the one in
 * view. The home page passes its sections; every other page gets them read from its own headings (AutoSectionBar), so
 * a new panel shows up in the bar without touching it. A section may carry data-nav="Short label" (data-nav="" leaves
 * it out); headings outside tagged sections are used as they are.
 */

type Section = readonly [id: string, label: string]

/** Height of whatever sticks at the top (the header and this bar), so a jump lands just under it. */
function stickyOffset() {
  const hdr = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0
  const bar = document.querySelector<HTMLElement>("[data-section-bar]")?.getBoundingClientRect().height ?? 0
  return Math.max(0, hdr) + bar + 12
}

export function SectionBar({ sections, className }: { sections: readonly Section[]; className?: string }) {
  const [at, setAt] = useState<string>(sections[0]?.[0] ?? "")
  const bar = useRef<HTMLDivElement>(null)
  const key = sections.map((s) => s[0]).join("|")

  useEffect(() => {
    // the current section is the last one whose top has passed just under the sticky bars; at the very bottom, the last
    let raf = 0
    const pick = () => {
      raf = 0
      const line = Math.max(stickyOffset() + 40, window.innerHeight * 0.3)
      let cur = sections[0]?.[0] ?? ""
      for (const [id] of sections) {
        const el = document.getElementById(id)
        if (el && el.getBoundingClientRect().top <= line) cur = id
      }
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4 && sections.length)
        cur = sections[sections.length - 1][0]
      setAt(cur)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(pick)
    }
    pick()
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", onScroll)
    return () => {
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  useEffect(() => {
    // keep the current pill in view inside the bar, without moving the page
    const b = bar.current
    const pill = b?.querySelector<HTMLElement>(`[data-id="${CSS.escape(at)}"]`)
    if (b && pill) b.scrollTo({ left: pill.offsetLeft - b.clientWidth / 2 + pill.offsetWidth / 2, behavior: "smooth" })
  }, [at])

  const go = (id: string) => {
    const el = document.getElementById(id)
    if (!el) return
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - stickyOffset(), behavior: reduce ? "auto" : "smooth" })
    setAt(id)
  }

  if (sections.length < 2) return null
  return (
    <nav
      data-section-bar
      aria-label={tt("On this page")}
      className={cn(
        "sticky top-14 z-30 -mx-4 border-b border-black/[0.06] bg-[#f4f6f9]/85 px-4 py-2 backdrop-blur-md sm:top-16 sm:-mx-6 sm:px-6 dark:border-white/10 dark:bg-[#0b0b0c]/85",
        className,
      )}
    >
      <div ref={bar} className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {sections.map(([id, label]) => (
          <a
            key={id}
            data-id={id}
            href={`#${id}`}
            onClick={(e) => {
              e.preventDefault()
              go(id)
            }}
            aria-current={at === id ? "true" : undefined}
            className={cn(
              "max-w-[16rem] shrink-0 truncate rounded-full px-3.5 py-1.5 text-[0.8rem] font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#16a34a]",
              at === id
                ? "bg-[#0b0b0c] text-white dark:bg-white dark:text-[#0b0b0c]"
                : "text-[#6b6b6b] hover:bg-black/[0.04] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:bg-white/[0.06] dark:hover:text-foreground",
            )}
          >
            {label}
          </a>
        ))}
      </div>
    </nav>
  )
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)

/**
 * The bar for a data page: its sections are the page's own h2 headings (panel titles, a selected stock's chart), read
 * again whenever the page's content changes, since most panels appear only once their data arrives.
 */
export function AutoSectionBar({ root }: { root: RefObject<HTMLElement | null> }) {
  const [sections, setSections] = useState<Section[]>([])
  useEffect(() => {
    const el = root.current
    if (!el) return
    let t = 0
    const scan = () => {
      t = 0
      const seen = new Set<string>()
      const list: Section[] = []
      el.querySelectorAll<HTMLElement>("[data-nav], h2").forEach((h, i) => {
        if (!h.offsetParent || h.closest("[data-section-bar]")) return // hidden, or inside the bar itself
        let label: string
        let target: HTMLElement
        if (h.hasAttribute("data-nav")) {
          // a tagged section: its own short label; an empty one opts out (and covers the headings inside it)
          label = h.dataset.nav ?? ""
          target = h
          if (h.parentElement?.closest("[data-nav]")) return // a section inside a tagged one belongs to it
        } else {
          if (h.closest("[data-nav]")) return
          label = (h.textContent ?? "").replace(/\s+/g, " ").trim()
          target = (h.closest("section") as HTMLElement | null) ?? h
        }
        if (!label) return
        if (!target.id) target.id = `s-${slug(label) || i}`
        if (seen.has(target.id)) return
        seen.add(target.id)
        list.push([target.id, label.length > 34 ? `${label.slice(0, 32)}…` : label])
      })
      setSections((old) => (old.map((s) => s.join("=")).join("|") === list.map((s) => s.join("=")).join("|") ? old : list))
    }
    const later = () => {
      if (!t) t = window.setTimeout(scan, 300)
    }
    scan()
    const mo = new MutationObserver(later)
    mo.observe(el, { childList: true, subtree: true })
    return () => {
      mo.disconnect()
      if (t) clearTimeout(t)
    }
  }, [root])
  return <SectionBar sections={sections} className="mb-5 sm:mb-6" />
}
