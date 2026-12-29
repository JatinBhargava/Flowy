import { type ReactNode, useState } from "react"
import { Link, useSearchParams } from "react-router"

import { Fact, Notes } from "@/components/board"
import { Hero } from "@/components/layout"
import { Segmented } from "@/components/mc"
import { PriceLadder } from "@/components/price-ladder"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { dataOf, usePoll } from "@/lib/api"
import { pct } from "@/lib/format"
import { tt } from "@/lib/i18n"
import { dm, istDay, pts } from "@/lib/index-signal"
import { atMoney, type Chain, clampSl, clampTarget, isLive, LOTS, MIN_ENTRY, plan, START, STEP, type Under } from "@/lib/option-plan"
import { cn } from "@/lib/utils"

/*
 * Option planner (user, 29 Dec 2026): drag the SL and the target of a NIFTY or BANK NIFTY option and see how many lots
 * keep the loss inside 1 or 2 % of the trading money. It only calculates: the order is placed in Groww by hand.
 * The premium is live (user, 30 Dec 2026: "auto calculate with live data"; server: index_chain.py, every 5 s) and the sums
 * follow it, the SL and target keeping their %. Typing or fixing the entry stops that and shows the price now against it.
 * The money and the limit stay in this browser. An index signal's option opens here filled in (index-signals.tsx).
 */
const KEY = "option-plan"
/** An SL less than 10 % under the entry gets a warning: it makes the lots look many (our own mark, not tested). */
const CLOSE = 0.9
type Risk = "1" | "2"
interface Kept { money?: string; risk?: Risk }
function kept(): Kept {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {}
  } catch {
    return {}
  }
}
const rs = (v: number) => `₹${Math.round(v).toLocaleString("en-IN")}`
const num = (s: string) => Number(s.replace(/[^\d.]/g, "")) || 0

export function OptionPlan() {
  const [q] = useSearchParams()
  // another option opened from a signal starts afresh
  return (
    <>
      <Hero bold={tt("Option planner,")} light={tt("your loss decided first.")}>
        {tt("Drag the SL and the target of a NIFTY or BANK NIFTY option and see how many lots keep the loss inside your limit. It only calculates: you place the order in Groww.")}
      </Hero>
      <Planner key={q.toString()} q={q} />
    </>
  )
}

function Field({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {note && <span className="block text-xs text-muted-foreground">{note}</span>}
    </label>
  )
}

const BOX = "h-9 tabular-nums pointer-coarse:h-11"

/** An exact price for a line: what is typed is taken as soon as it is a possible one. */
function PriceBox({ label, value, cls, ok, wrong, onPrice }: { label: string; value: number; cls: string; ok: (v: number) => boolean; wrong: string; onPrice: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const bad = draft != null && !ok(num(draft))
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className={cn("block text-xs font-medium", cls)}>{label}</span>
      <Input
        inputMode="decimal"
        value={draft ?? value.toFixed(2)}
        aria-invalid={bad}
        onChange={(e) => {
          setDraft(e.target.value)
          if (ok(num(e.target.value))) onPrice(num(e.target.value))
        }}
        onBlur={() => setDraft(null)}
        className={BOX}
      />
      {bad && <span role="alert" className="block text-xs text-loss">{wrong}</span>}
    </label>
  )
}

function Planner({ q }: { q: URLSearchParams }) {
  const asked = /^\d{4}-\d\d-\d\d$/.test(q.get("x") ?? "") ? q.get("x")! : ""
  const today = istDay()
  const got = dataOf(usePoll<Chain>("/api/index/chain", 5_000, false))
  const chain = got?.idx ? got : undefined // nothing usable: typed by hand, as before the prices were live
  const [under, setUnderState] = useState<Under>(q.get("u") === "NIFTY" ? "NIFTY" : "BANKNIFTY")
  const [kind, setKind] = useState<"CE" | "PE">(q.get("k") === "PE" ? "PE" : "CE")
  const [pickedExpiry, setExpiry] = useState(asked)
  const [picked, setStrike] = useState(q.get("s") ?? "")
  // null: the live premium
  const [typed, setTyped] = useState<string | null>(null)
  // a signal's own premium, until there is a live one; not for any other option
  const [first, setFirst] = useState(q.get("p") ?? "")
  const fresh = () => {
    setTyped(null)
    setFirst("")
    setPickedRisk(null)
  }
  const [typedLot, setLot] = useState<string | null>(q.get("l"))
  const [money, setMoneyState] = useState(() => kept().money ?? "")
  const [typing, setTyping] = useState(false)
  // null: 1 % for an option that expires today, else the limit kept
  const [pickedRisk, setPickedRisk] = useState<Risk | null>(null)
  // kept as parts of the entry, so a new premium keeps the same SL and target in %
  const [slAt, setSlAt] = useState(START.sl)
  const [targetAt, setTargetAt] = useState(START.target)

  // another contract: its own strikes and price
  const setUnder = (v: Under) => {
    setUnderState(v)
    setLot(null)
    setExpiry("")
    setStrike("")
    fresh()
  }
  const part = chain?.idx[under]
  const expiries = (part?.exp ?? []).filter(([e]) => e >= today)
  const [near, rows] = expiries.find(([e]) => e === pickedExpiry) ?? (pickedExpiry ? [] : (expiries[0] ?? []))
  const expiry = pickedExpiry || near || ""
  const lastDay = expiry === today
  const risk: Risk = pickedRisk ?? (lastDay || kept().risk === "1" ? "1" : "2")
  // the strike at the money when the page opened: it does not change under the reader as the index moves
  const spotKey = `${under} ${near ?? ""}`
  const [atm, setAtm] = useState({ key: "", strike: "" })
  if (part && rows?.length && atm.key !== spotKey) setAtm({ key: spotKey, strike: String(atMoney(rows, part.spot)) })
  const strike = picked || (atm.key === spotKey ? atm.strike : "")
  const row = rows?.find(([k]) => String(k) === strike)
  const now = (kind === "CE" ? row?.[1] : row?.[2]) ?? undefined
  const live = !!chain && isLive(chain, today)
  const entryText = typed ?? (now != null ? now.toFixed(2) : first)
  const lotText = typedLot ?? String(part?.lot ?? LOTS[under])
  const keep = (v: Kept) => {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...kept(), ...v }))
    } catch {
      /* private mode: typed again next time */
    }
  }
  const setMoney = (s: string) => {
    const v = s.replace(/\D/g, "").slice(0, 11)
    setMoneyState(v)
    keep({ money: v })
  }
  const setRisk = (v: Risk) => {
    setPickedRisk(v)
    if (!lastDay) keep({ risk: v })
  }

  const entry = num(entryText)
  const lot = Math.floor(num(lotText))
  const ready = entry >= MIN_ENTRY && lot > 0
  const sl = ready ? clampSl(entry * slAt, entry) : 0
  const target = ready ? clampTarget(entry * targetAt, entry) : 0
  const cash = num(money)
  const p = plan({ money: cash, risk: Number(risk), entry, sl, target, lot })
  const sized = ready && cash > 0
  // before the money is known, and when not even one lot fits, the ₹ shown are one lot's
  const n = sized && p.lots ? p.lots : 1
  // the entry fixed: what the trade is worth now
  const since = ready && typed != null && now != null ? now - entry : null
  const each = !sized || !p.lots ? ` ${tt("a lot")}` : ""
  const name = `${under} ${strike ? `${strike} ` : ""}${kind}${expiry ? ` · ${dm(expiry)}` : ""}`
  // the widest SL one lot can have inside the limit
  const tight = clampSl(Math.ceil((entry - p.limit / lot) / STEP - 1e-9) * STEP, entry)

  return (
    <div className="space-y-5">
      {lastDay && (
        <p className="mc-card px-4 py-3 text-sm sm:px-5">{tt("This option expires today: its premium can go to zero within hours. Stay with the 1% limit.")}</p>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <section data-nav="" aria-label={tt("Your trade")} className="mc-card space-y-5 p-4 sm:p-5">
          <h2 className="font-heading text-base leading-tight font-semibold">{tt("Your trade")}</h2>
          <div className="flex flex-wrap gap-x-4 gap-y-3">
            <Segmented<Under> value={under} onChange={setUnder} label={tt("Index")} options={[["NIFTY", "NIFTY"], ["BANKNIFTY", "BANK NIFTY"]]} />
            <Segmented<"CE" | "PE"> value={kind} onChange={(v) => { setKind(v); fresh() }} label={tt("Option")} options={[["CE", tt("Call")], ["PE", tt("Put")]]} />
          </div>
          {expiries.length > 1 && (
            <Segmented value={expiry} onChange={(v) => { setExpiry(v); setStrike(""); fresh() }} label={tt("Expiry")} options={expiries.map(([e]) => [e, e === today ? tt("{0} · today", { 0: dm(e) }) : dm(e)] as [string, string])} />
          )}
          <div className="grid grid-cols-[1.4fr_1.2fr_0.8fr] gap-3">
            {rows?.length ? (
              <div className="min-w-0 space-y-1.5">
                <span id="plan-strike" className="block text-xs font-medium text-muted-foreground">{tt("Strike")}</span>
                <Select value={strike} onValueChange={(v) => { setStrike(v); fresh() }}>
                  <SelectTrigger aria-labelledby="plan-strike" className={cn(BOX, "w-full px-2.5 data-[size=default]:h-9 pointer-coarse:data-[size=default]:h-11")}><SelectValue>{strike}</SelectValue></SelectTrigger>
                  <SelectContent className="max-h-80">
                    {!row && strike && <SelectItem value={strike}>{strike}</SelectItem>}
                    {rows.map(([k, c, x]) => (
                      <SelectItem key={k} value={String(k)} className="tabular-nums">
                        {k}<span className="text-muted-foreground"> · {(kind === "CE" ? c : x) != null ? `₹${pts((kind === "CE" ? c : x)!)}` : "—"}{String(k) === atm.strike ? ` · ${tt("near the index")}` : ""}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <Field label={tt("Strike")}><Input inputMode="numeric" value={picked} placeholder={tt("optional")} onChange={(e) => setStrike(e.target.value.replace(/[^\d.]/g, "").slice(0, 8))} className={BOX} /></Field>
            )}
            <Field label={typed != null && now != null ? tt("Your entry ₹") : tt("Premium ₹")}><Input inputMode="decimal" value={entryText} placeholder="100" onChange={(e) => setTyped(e.target.value.replace(/[^\d.]/g, "").slice(0, 9))} className={BOX} /></Field>
            <Field label={tt("Lot size")}><Input inputMode="numeric" value={lotText} onChange={(e) => setLot(e.target.value.replace(/\D/g, "").slice(0, 5))} className={BOX} /></Field>
          </div>
          {now != null && chain ? (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs tabular-nums">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", live ? "bg-gain" : "bg-muted-foreground/40")} />
                {live ? tt("Live ₹{0} · {1}", { 0: pts(now), 1: chain.at }) : tt("Last price ₹{0} · {1}", { 0: pts(now), 1: chain.day === today ? chain.at : `${dm(chain.day)} ${chain.at.slice(0, 5)}` })}
              </span>
              <button type="button" onClick={() => setTyped(typed == null ? now.toFixed(2) : null)} className="min-h-8 rounded-full border px-3 font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
                {typed == null ? tt("Fix as my entry") : live ? tt("Follow live price") : tt("Use last price")}
              </button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{part && strike ? tt("No live price for this strike: type the premium from Groww.") : tt("No live prices now: type the premium from Groww.")}</p>
          )}
          <div className="space-y-4 border-t pt-4">
            <Field label={tt("Trading money ₹")} note={tt("Kept in this browser only.")}>
              <Input inputMode="numeric" value={typing || !money ? money : Number(money).toLocaleString("en-IN")} placeholder="1,00,000" onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} onChange={(e) => setMoney(e.target.value)} className={BOX} />
            </Field>
            <Segmented<Risk> value={risk} onChange={setRisk} label={tt("Most to lose on one trade")} options={[["1", tt("1% · expiry day")], ["2", tt("2% · other days")]]} />
          </div>
          {ready && (
            <div className="grid grid-cols-2 gap-3 border-t pt-4">
              <PriceBox label={tt("SL")} cls="text-loss" value={sl} ok={(v) => v >= STEP && v <= entry - STEP + 1e-9} wrong={tt("Must be below the entry")} onPrice={(v) => setSlAt(v / entry)} />
              <PriceBox label={tt("Target")} cls="text-gain" value={target} ok={(v) => v >= entry + STEP - 1e-9} wrong={tt("Must be above the entry")} onPrice={(v) => setTargetAt(v / entry)} />
            </div>
          )}
        </section>

        <section data-nav="" aria-label={name} className="mc-card min-w-0 overflow-hidden tabular-nums">
          {ready ? (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 pt-4 sm:px-5">
                <h2 className="font-heading text-base leading-tight font-semibold">{name}</h2>
                <p role="status" className={cn("text-base font-semibold", sized && !p.lots && "text-loss")}>
                  {!sized ? <span className="text-sm font-normal text-muted-foreground">{tt("Enter your trading money to see the lots")}</span>
                    : p.lots === 1 ? tt("Buy at most 1 lot · {0} qty", { 0: lot }) : p.lots ? tt("Buy at most {0} lots · {1} qty", { 0: p.lots.toLocaleString("en-IN"), 1: (p.lots * lot).toLocaleString("en-IN") }) : tt("Not even 1 lot fits")}
                </p>
              </div>
              {since != null && (
                <p className="flex flex-wrap items-center gap-x-2 px-4 pt-2 text-sm sm:px-5">
                  <span aria-hidden className="w-5 border-t-2 border-dashed border-[var(--line-blue)]" />
                  <span>{live ? tt("Now {0}", { 0: pts(now!) }) : tt("Last {0}", { 0: pts(now!) })}</span>
                  <span className={cn("font-medium", since > 0 ? "text-gain" : since < 0 ? "text-loss" : "text-muted-foreground")}>{pct((100 * since) / entry, 1)} · {since < 0 ? "−" : "+"}{rs(Math.abs(since) * lot * n)}{each}</span>
                  {now! <= sl ? <span className="font-medium text-loss">{tt("SL reached")}</span> : now! >= target ? <span className="font-medium text-gain">{tt("Target reached")}</span> : null}
                </p>
              )}
              <div className="px-4 pt-2 sm:px-5">
                <PriceLadder
                  entry={entry}
                  sl={sl}
                  target={target}
                  now={since != null ? now : undefined}
                  onSl={(v) => setSlAt(v / entry)}
                  onTarget={(v) => setTargetAt(v / entry)}
                  slNote={`−${rs(p.lotLoss * n)}${each}`}
                  targetNote={`+${rs(p.lotGain * n)}${each}`}
                />
              </div>
              <div className="border-t px-4 py-4 sm:px-5">
                {sized && (
                  <p className="mb-3 text-sm">
                    {p.lots ? (
                      p.by === "money" ? tt("Your money buys no more than this. The loss stays under your limit of {0}.", { 0: rs(p.limit) }) : tt("One more lot would take the loss past your limit of {0}.", { 0: rs(p.limit) })
                    ) : p.lotCost > cash ? (
                      tt("One lot costs {0}, more than your trading money.", { 0: rs(p.lotCost) })
                    ) : (
                      <>
                        {tt("One lot would lose {0} at this SL; your limit is {1}.", { 0: rs(p.lotLoss), 1: rs(p.limit) })}{" "}
                        {tt("It fits with the SL at {0} or higher. If that is too close, skip the trade.", { 0: pts(tight) })}
                      </>
                    )}
                  </p>
                )}
                {sl > entry * CLOSE && (
                  <p className="mb-3 text-sm font-medium text-loss">{tt("This SL is very close. An option can move this much in moments, and a jump past it costs far more with this many lots.")}</p>
                )}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                  <Fact label={sized && p.lots ? tt("Money needed") : tt("One lot costs")}>{rs(p.lotCost * n)}</Fact>
                  <Fact label={sized && p.lots ? tt("Loss at SL") : tt("Loss at SL, 1 lot")} cls="text-loss">−{rs(p.lotLoss * n)}</Fact>
                  <Fact label={sized && p.lots ? tt("Gain at target") : tt("Gain at target, 1 lot")} cls="text-gain">+{rs(p.lotGain * n)}</Fact>
                  <Fact label={tt("Wins needed to break even")}>{tt("{0} of 100", { 0: p.wins })}</Fact>
                </dl>
                <p className="mt-3 text-xs text-muted-foreground">{tt("Before charges. A fast fall can fill the SL lower, so the loss can be larger.")}</p>
              </div>
            </>
          ) : (
            <div className="space-y-2 px-4 py-10 text-sm sm:px-5">
              <h2 className="font-heading text-base font-semibold">{entry > 0 && entry < MIN_ENTRY ? tt("This premium is too small for an SL") : tt("Enter the option's premium")}</h2>
              <p className="max-w-[60ch] text-muted-foreground">{tt("The SL and target lines appear here, ready to drag. Or press Plan beside an option in today's index signals, and it comes filled in.")}</p>
              <p className="flex flex-wrap gap-x-4 gap-y-2 pt-1 font-medium">
                <Link to="/index-ema" className="underline underline-offset-4 hover:no-underline">{tt("Index EMA")}</Link>
                <Link to="/rsi60" className="underline underline-offset-4 hover:no-underline">{tt("RSI 60")}</Link>
              </p>
            </div>
          )}
        </section>
      </div>
      <section data-nav="" className="mc-card overflow-hidden">
        <Notes>
          <div className="max-w-[80ch] space-y-3 px-4 pb-4 text-xs leading-relaxed text-muted-foreground">
            <p>{tt("Lots = your limit ÷ what one lot loses at the SL, rounded down, and never more than your money can buy. A wider SL means fewer lots, so the most you can lose stays the same.")}</p>
            <p>{tt("The lines start at SL 30% and target 50%. These are starting points, not tested: put the SL where the trade would be proved wrong.")}</p>
            <p>{tt("Place the SL in Groww right after you buy, do not add lots to a losing trade, and stop for the day after two SL hits.")}</p>
            <p>{tt("Premiums are live from Groww, about every 5 seconds in market hours, for 12 strikes on each side of the index. While the price is live, the SL and target keep their % and move with it. After you buy, fix your entry: then they stay, and the dashed line shows the price now.")}</p>
            <p>{tt("The scale shows prices, not the option's past: premiums are not stored here. With the keyboard, choose a line and use the arrow keys.")}</p>
          </div>
        </Notes>
      </section>
    </div>
  )
}
