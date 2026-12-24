import { ChevronDown, Sparkles } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { byDay, byVersion, CHANGES, textOf, type Where } from "@/lib/changelog"
import { lang, tt } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const SEEN = "changelog:seen" // how many changes the user has opened the list with

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const dayName = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`
const whereName = (w: Where, app?: string) =>
  w === "site" ? tt("Website") : w === "app" ? `${tt("App")}${app ? ` ${app}` : ""}` : `${tt("Website and app")}${app ? ` · ${app}` : ""}`

function seen(): number {
  try {
    return Number(localStorage.getItem(SEEN) ?? 0) || 0
  } catch {
    return CHANGES.length
  }
}

/**
 * "What's new" in the header (user, 24 Dec 2026: "add changelog in app and site dropdown scrollable and collapsible"): a
 * button with a dot while there are changes the user has not opened yet, and under it a list that scrolls, by day, each
 * day folding; the newest is open.
 */
export function WhatsNew() {
  const [open, setOpen] = useState(false)
  const [fresh, setFresh] = useState(() => Math.max(0, CHANGES.length - seen()))
  const [shut, setShut] = useState<Set<string>>(() => new Set(byDay().slice(1).map(([d]) => d)))
  const [shutV, setShutV] = useState<Set<string>>(() => new Set())
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    document.addEventListener("pointerdown", away)
    document.addEventListener("keydown", esc)
    return () => {
      document.removeEventListener("pointerdown", away)
      document.removeEventListener("keydown", esc)
    }
  }, [open])

  const toggle = () => {
    if (!open && fresh) {
      try {
        localStorage.setItem(SEEN, String(CHANGES.length))
      } catch {
        /* private mode: the dot comes back next time */
      }
      setFresh(0)
    }
    setOpen(!open)
  }
  const fold = (d: string) => setShut((s) => {
    const n = new Set(s)
    if (n.has(d)) n.delete(d)
    else n.add(d)
    return n
  })

  const foldV = (k: string) => setShutV((s) => {
    const n = new Set(s)
    if (n.has(k)) n.delete(k)
    else n.add(k)
    return n
  })

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={fresh ? tt("What's new: {0} new", { 0: fresh }) : tt("What's new")}
        title={tt("What's new")}
        className="relative grid size-8 place-items-center rounded-full text-[#6b6b6b] hover:bg-black/[0.05] hover:text-[#0b0b0c] dark:text-muted-foreground dark:hover:bg-white/10 dark:hover:text-foreground"
      >
        <Sparkles className="size-4" aria-hidden />
        {fresh > 0 && <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-[#16a34a] ring-2 ring-white dark:ring-background" />}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={tt("What's new")}
          className="absolute top-full right-0 z-50 mt-2 flex max-h-[min(70vh,560px)] w-[400px] flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl max-sm:fixed max-sm:inset-x-2 max-sm:top-14 max-sm:mt-0 max-sm:w-auto"
        >
          <div className="flex items-baseline justify-between border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">{tt("What's new")}</h2>
            <span className="text-xs text-muted-foreground">{tt("{0} changes", { 0: CHANGES.length })}</span>
          </div>
          <div className="overflow-y-auto overscroll-contain px-2 py-1">
            {byDay().map(([d, list]) => {
              const closed = shut.has(d)
              return (
                <section key={d} className="border-b border-border/60 last:border-0">
                  <button
                    type="button"
                    onClick={() => fold(d)}
                    aria-expanded={!closed}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left text-sm font-medium hover:bg-muted/60"
                  >
                    <span className="flex-1">{dayName(d)}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{list.length}</span>
                    <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", !closed && "rotate-180")} aria-hidden />
                  </button>
                  {!closed && (
                    <div className="divide-y divide-border/60 px-2 pb-2">
                      {byVersion(list).map(([ver, items]) => {
                        const vk = `${d}|${ver}`
                        const vClosed = shutV.has(vk)
                        const where = items.every((c) => c.where === "both") ? tt("Website and app") : items.every((c) => c.where === "site") ? tt("Website") : tt("App")
                        return (
                          <div key={vk} className="py-1">
                            <button
                              type="button"
                              onClick={() => foldV(vk)}
                              aria-expanded={!vClosed}
                              className="flex w-full items-baseline gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-muted/60"
                            >
                              <span className="text-[0.8rem] font-semibold tabular-nums">{ver ? `v${ver}` : tt("Website")}</span>
                              {ver && <span className="text-xs text-muted-foreground">{where}</span>}
                              <span className="ml-auto text-xs text-muted-foreground tabular-nums">{items.length}</span>
                              <ChevronDown className={cn("size-3.5 self-center text-muted-foreground transition-transform", !vClosed && "rotate-180")} aria-hidden />
                            </button>
                            {!vClosed && (
                              <ul className="space-y-2 pt-0.5 pr-1.5 pb-2 pl-1.5">
                                {items.map((c, i) => (
                                  <li key={i} className="flex gap-2.5 text-sm leading-snug">
                                    <span aria-hidden className="mt-[0.45rem] size-1 shrink-0 rounded-full bg-muted-foreground/60" />
                                    <span>
                                      {textOf(c, lang)}
                                      {ver && c.where !== items[0].where && <span className="ml-1 text-xs text-muted-foreground">· {whereName(c.where)}</span>}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
