import { useState } from "react"

import { Switch } from "@/components/ui/switch"
import { tt } from "@/lib/i18n"

const KEY = "index:trend-lines"

/** Trend lines on the RSI of the index charts: off until turned on, kept in this browser, the same on both index pages. */
export function useTrendLines() {
  const [on, setOn] = useState(() => localStorage.getItem(KEY) === "on")
  const set = (v: boolean) => {
    setOn(v)
    localStorage.setItem(KEY, v ? "on" : "off")
  }
  return [on, set] as const
}

export function TrendSwitch({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2 text-xs pointer-coarse:min-h-11">
      <Switch checked={on} onCheckedChange={set} />
      <span><span className="font-medium">{tt("Trend lines")}</span> <span className="text-muted-foreground">{tt("on the RSI")}</span></span>
    </label>
  )
}

/** What the lines are, said while they are on. */
export const trendWords = () =>
  tt("Trend lines: the falling line joins the last two lower highs of the RSI, the rising line its last two higher lows. A triangle marks the candle where the RSI broke a line. A line appears 3 candles after its second point, so old charts look better than live ones. Only to look at: they change no signal.")
