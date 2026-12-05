/*
 * The app's three languages: English (the source text), Hindi and Hinglish (Hindi in Latin script, trading words kept
 * in English). Every fixed UI text goes through tt("English text"); the English text is the key, so anything without
 * a translation yet simply shows in English. Placeholders: tt("{n} stocks", { n: 5 }).
 *
 * The language is read once when the app loads; switching it saves the choice and reloads the page, so labels kept in
 * module-level lists (state names, column headers…) come back in the new language too.
 * Text made by the server (statuses, reasons, warnings) is still English.
 */
import { HI } from "./i18n-hi"
import { HINGLISH } from "./i18n-hinglish"

export type Lang = "en" | "hi" | "hinglish"
export const LANGS: { k: Lang; label: string; name: string }[] = [
  { k: "en", label: "EN", name: "English" },
  { k: "hi", label: "हिं", name: "हिंदी" },
  { k: "hinglish", label: "Hinglish", name: "Hinglish" },
]
const KEY = "lang"

function read(): Lang {
  try {
    const v = localStorage.getItem(KEY)
    return v === "hi" || v === "hinglish" ? v : "en"
  } catch {
    return "en"
  }
}

export const lang: Lang = read()
const DICT: Record<string, string> | null = lang === "hi" ? HI : lang === "hinglish" ? HINGLISH : null
if (typeof document !== "undefined") document.documentElement.lang = lang === "hi" ? "hi" : lang === "hinglish" ? "hi-Latn" : "en"

const norm = (s: string) => s.replace(/\s+/g, " ").trim()

/** The text in the current language (English when there is no translation). */
export function tt(s: string, vars?: Record<string, unknown>): string {   // vars print as a template string would
  let out = s
  if (DICT) {
    const hit = DICT[s] ?? DICT[norm(s)]
    if (hit !== undefined) out = hit // "" drops an English word that has no counterpart (e.g. "the")
  }
  if (vars) for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v))
  return out
}

export function setLang(l: Lang) {
  if (l === lang) return
  try {
    localStorage.setItem(KEY, l)
  } catch {
    /* private mode: the choice can't be kept */
  }
  window.location.reload()
}
