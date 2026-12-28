import { useState } from "react"

import { fromLow, rsiWords, type RiseRule } from "@/lib/rsi"
import { trendLines } from "@/lib/trend-lines"

import { tt } from "@/lib/i18n"
/**
 * A plain candle chart with optional overlay lines, horizontal levels, markers and an RSI pane.
 * Up candles in gain, down candles in loss; overlay lines are told apart by dash and a legend, not by colour alone.
 */
export interface OhlcProps {
  t: string[]
  o: number[]
  h: number[]
  l: number[]
  c: number[]
  lines?: { label: string; values: (number | null)[]; dash?: string; stroke?: string }[]
  levels?: { label: string; value: number; stroke: string; dash?: string }[]
  marks?: { i: number; label?: string; at?: "high" | "low" }[]
  /** straight lines between two candles, on the price pane or the RSI pane (a divergence: price falls while RSI rises) */
  trends?: { i1: number; v1: number; i2: number; v2: number; color: string; label?: string; pane?: "price" | "rsi" }[]
  /** `fromLow`: mark the last RSI low in the window and draw the move up from it */
  /** `share`: the RSI pane's part of the height (default 0.3); `range`: the RSI values shown, e.g. [20, 80] to spread them out */
  rsi?: { values: (number | null)[]; ma?: (number | null)[]; guides?: number[]; fromLow?: RiseRule; share?: number; range?: [number, number]; /** its falling and rising trend lines (lib/trend-lines.ts) */ trend?: boolean }
  /** MACD and its signal line, in a pane of their own under the RSI's; the bars are the first less the second */
  macd?: { values: number[]; signal: number[] }
  height?: number
  /** viewBox width: raise it for full-width charts so they keep a wide, short shape */
  width?: number
}

const PAD = { l: 6, r: 84, t: 8, b: 18 }
const MACD_H = 84 // the MACD pane, 14 of it for its name; and 6 between it and the RSI's

export function Ohlc({ t, o, h, l, c, lines = [], levels = [], marks = [], trends = [], rsi, macd, height = 210, width: W = 640 }: OhlcProps) {
  const [hover, setHover] = useState<number | null>(null)
  const n = c.length
  if (!n) return <p className="py-6 text-center text-xs text-muted-foreground">{tt("No candles.")}</p>

  const bottom = macd ? height - MACD_H - 6 : height // of what is above the MACD pane
  const priceH = rsi ? bottom * (1 - (rsi.share ?? (rsi.fromLow ? 0.45 : 0.3))) : bottom - PAD.b + 2 // without an RSI pane the dates keep their own strip
  const fl = rsi?.fromLow ? fromLow(rsi.values, rsi.fromLow) : null
  const rsiTop = priceH + 6
  const vals = [...h, ...l, ...levels.map((x) => x.value), ...lines.flatMap((x) => x.values.filter((v): v is number => v != null))]
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const span = hi - lo || 1
  // room above and below the candles for the marks and their labels: a mark on the top (or bottom) candle, with its
  // labels stacked, must stay inside the chart. Placed once, then again with the room the first try showed it needs.
  let room = { t: PAD.t, b: 4 }
  let y = (v: number) => room.t + (1 - (v - lo) / span) * (priceH - room.t - room.b)
  const [rLo, rHi] = rsi?.range ?? [0, 100]
  const yr = (v: number) => rsiTop + (1 - (Math.min(rHi, Math.max(rLo, v)) - rLo) / (rHi - rLo)) * (bottom - rsiTop - PAD.b)
  const mTop = bottom - PAD.b + 6
  const mMax = macd ? Math.max(...macd.values.map(Math.abs), ...macd.signal.map(Math.abs)) || 1 : 1
  const ym = (v: number) => mTop + 14 + (MACD_H - 14) / 2 - (v / mMax) * ((MACD_H - 14) / 2 - 3) // 0 in the middle, under the name
  const step = (W - PAD.l - PAD.r) / n
  const x = (i: number) => PAD.l + i * step + step / 2
  const body = Math.max(1.2, Math.min(8, step * 0.62))
  const path = (vs: (number | null)[], f: (v: number) => number) =>
    vs.reduce((acc, v, i) => (v == null ? acc : acc + `${acc && vs[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${f(v).toFixed(1)}`), "")


  // the marks' labels, each moved away from its candle until it is clear of the ones before it
  type Placed = (typeof marks)[number] & { low: boolean; yy: number; ty: number }
  const place = () => {
    const out: Placed[] = []
    for (const m of marks) {
      const low = m.at !== "high"
      const yy = low ? y(l[m.i]) + 10 : y(h[m.i]) - 10
      let ty = low ? yy + 9 : yy - 4
      const wide = (q: { label?: string }) => (q.label?.length ?? 0) * 2.7
      while (out.some((q) => q.label && Math.abs(x(q.i) - x(m.i)) < wide(q) + wide(m) + 2 && Math.abs(q.ty - ty) < 9)) ty += low ? 9 : -9
      out.push({ ...m, low, yy, ty })
    }
    return out
  }
  let placed = place()
  // a high mark's label reaches ~7 above its baseline; a low one's ~3 below; keep 2 clear of each edge
  const over = Math.max(0, ...placed.map((m) => (m.low ? 0 : 9 - m.ty)))
  const under = Math.max(0, ...placed.map((m) => (m.low ? m.ty + 5 - priceH : 0)))
  if (over > 0 || under > 0) {
    room = { t: room.t + over, b: room.b + under }
    y = (v: number) => room.t + (1 - (v - lo) / span) * (priceH - room.t - room.b)
    placed = place()
  }

  // two levels close together: their labels are moved apart, the lines stay where they are
  const labelY = new Map<string, number>()
  let floor = -Infinity
  for (const lv of [...levels].sort((a, b) => b.value - a.value)) {
    floor = Math.max(y(lv.value), floor + 10.5)
    labelY.set(lv.label, floor)
  }

  return (
    <div className="relative">
      {lines.length > 0 && (
        <ul className="mb-1 flex flex-wrap gap-x-3 text-[0.65rem] text-muted-foreground">
          {lines.map((ln) => (
            <li key={ln.label} className="flex items-center gap-1">
              <svg width="16" height="6" aria-hidden>
                <line x1="0" x2="16" y1="3" y2="3" stroke={ln.stroke ?? "var(--foreground)"} strokeWidth="2" strokeDasharray={ln.dash} />
              </svg>
              {ln.label}
            </li>
          ))}
        </ul>
      )}
      <svg
        viewBox={`0 0 ${W} ${height}`}
        className="w-full touch-none select-none"
        role="img"
        aria-label={tt("Candle chart, {0} to {1}", { 0: t[0], 1: t[n - 1] })}
        onPointerMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
          const i = Math.floor((((e.clientX - r.left) / r.width) * W - PAD.l) / step)
          setHover(i >= 0 && i < n ? i : null)
        }}
        onPointerLeave={() => setHover(null)}
      >
        {levels.map((lv) => (
          <g key={lv.label}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(lv.value)} y2={y(lv.value)} stroke={lv.stroke} strokeWidth={1.25} strokeDasharray={lv.dash} />
            <text x={W - PAD.r + 5} y={labelY.get(lv.label)} dy="0.35em" fontSize={9.5} fill="var(--foreground)">
              {lv.label} {lv.value.toFixed(lv.value < 100 ? 2 : 1)}
            </text>
          </g>
        ))}
        {c.map((cl, i) => {
          const col = cl >= o[i] ? "var(--gain)" : "var(--loss)"
          return (
            <g key={i} opacity={hover == null || hover === i ? 1 : 0.5}>
              <line x1={x(i)} x2={x(i)} y1={y(h[i])} y2={y(l[i])} stroke={col} strokeWidth={1} />
              <rect x={x(i) - body / 2} width={body} y={y(Math.max(o[i], cl))} height={Math.max(1, Math.abs(y(o[i]) - y(cl)))} fill={col} rx={0.8} />
            </g>
          )
        })}
        {lines.map((ln) => (
          <path
            key={ln.label}
            d={path(ln.values, y)}
            fill="none"
            stroke={ln.stroke ?? "var(--foreground)"}
            strokeWidth={1.5}
            strokeDasharray={ln.dash}
          />
        ))}
        {trends
          .filter((tr) => (tr.pane ?? "price") === "price" && tr.i1 >= 0 && tr.i2 >= 0)
          .map((tr, k) => {
            const f = y
            const mx = (x(tr.i1) + x(tr.i2)) / 2
            const my = (f(tr.v1) + f(tr.v2)) / 2
            return (
              <g key={`tprice${k}`}>
                <line x1={x(tr.i1)} y1={f(tr.v1)} x2={x(tr.i2)} y2={f(tr.v2)} stroke={tr.color} strokeWidth={2.2} strokeLinecap="round" />
                <circle cx={x(tr.i1)} cy={f(tr.v1)} r={3} fill={tr.color} />
                <circle cx={x(tr.i2)} cy={f(tr.v2)} r={3} fill={tr.color} />
                {tr.label && (
                  <text
                    x={mx}
                    y={my + 14}
                    fontSize={9.5}
                    textAnchor="middle"
                    fill={tr.color}
                    fontWeight={700}
                    stroke="var(--card)"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {tr.label}
                  </text>
                )}
              </g>
            )
          })}
        {rsi && (
          <g>
            <rect x={PAD.l} y={rsiTop} width={W - PAD.l - PAD.r} height={bottom - rsiTop - PAD.b} fill="var(--muted)" opacity={0.5} rx={3} />
            {(rsi.guides ?? [30, 50, 70]).map((g) => (
              <g key={g}>
                <line x1={PAD.l} x2={W - PAD.r} y1={yr(g)} y2={yr(g)} stroke="var(--muted-foreground)" strokeWidth={0.75} strokeDasharray="2 3" />
                <text x={W - PAD.r + 5} y={yr(g)} dy="0.35em" fontSize={9} fill="var(--muted-foreground)">
                  {g}
                </text>
              </g>
            ))}
            {rsi.ma && <path d={path(rsi.ma, yr)} fill="none" stroke="var(--line-red)" strokeWidth={1.25} strokeDasharray="3 2" />}
            <path d={path(rsi.values, yr)} fill="none" stroke="var(--line-blue)" strokeWidth={1.6} />
            {rsi.trend && trendLines(rsi.values).map((ln) => {
              const up = ln.kind === "falling" // the way it breaks
              const by = yr(rsi.values[ln.end] ?? ln.vEnd) + (up ? -5 : 5)
              return (
                <g key={ln.kind}>
                  <line x1={x(ln.i1)} y1={yr(ln.v1)} x2={x(ln.end)} y2={yr(ln.vEnd)} stroke="var(--foreground)" strokeWidth={1.5} strokeLinecap="round" />
                  {[[ln.i1, ln.v1], [ln.i2, ln.v2]].map(([i, v]) => <circle key={i} cx={x(i)} cy={yr(v)} r={2.5} fill="var(--foreground)" />)}
                  {ln.broken && <path d={`M${x(ln.end)},${by + (up ? -7 : 7)}l-4.5,${up ? 7 : -7}h9z`} fill={up ? "var(--gain)" : "var(--loss)"} stroke="var(--card)" strokeWidth={1} />}
                </g>
              )
            })}
            {trends
              .filter((tr) => (tr.pane ?? "price") === "rsi" && tr.i1 >= 0 && tr.i2 >= 0)
              .map((tr, k) => {
                const f = yr
                const mx = (x(tr.i1) + x(tr.i2)) / 2
                const my = (f(tr.v1) + f(tr.v2)) / 2
                return (
                  <g key={`trsi${k}`}>
                    <line x1={x(tr.i1)} y1={f(tr.v1)} x2={x(tr.i2)} y2={f(tr.v2)} stroke={tr.color} strokeWidth={2.2} strokeLinecap="round" />
                    <circle cx={x(tr.i1)} cy={f(tr.v1)} r={3} fill={tr.color} />
                    <circle cx={x(tr.i2)} cy={f(tr.v2)} r={3} fill={tr.color} />
                    {tr.label && (
                      <text
                        x={mx}
                        y={my + -8}
                        fontSize={9.5}
                        textAnchor="middle"
                        fill={tr.color}
                        fontWeight={700}
                        stroke="var(--card)"
                        strokeWidth={3}
                        paintOrder="stroke"
                      >
                        {tr.label}
                      </text>
                    )}
                  </g>
                )
              })}
            {fl && (
              <g>
                {/* the lookback window, the low's level, and the move up from the low to now */}
                <rect
                  x={x(Math.max(0, fl.e - rsi.fromLow!.lookback)) - step / 2}
                  y={rsiTop}
                  width={x(fl.e) - x(Math.max(0, fl.e - rsi.fromLow!.lookback)) + step}
                  height={bottom - rsiTop - PAD.b}
                  fill="var(--mustard)"
                  opacity={0.1}
                />
                <line
                  x1={x(fl.i)}
                  x2={x(fl.e)}
                  y1={yr(fl.low)}
                  y2={yr(fl.low)}
                  stroke="var(--muted-foreground)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                {/* the last lows joined: rising (higher lows) or not */}
                {fl.lows.length > 1 && (
                  <polyline
                    points={fl.lows.map((p) => `${x(p.i)},${yr(p.v)}`).join(" ")}
                    fill="none"
                    stroke={fl.higher ? "var(--gain)" : "var(--loss)"}
                    strokeWidth={1.75}
                    strokeDasharray="6 3"
                  />
                )}
                {/* where the lows are heading: the line through the last two lows, carried on to today */}
                {fl.lows.length > 1 &&
                  (() => {
                    const [p1, p2] = fl.lows.slice(-2)
                    const slope = (p2.v - p1.v) / Math.max(1, p2.i - p1.i)
                    const proj = Math.max(0, Math.min(100, p2.v + slope * (fl.e - p2.i)))
                    return (
                      <g>
                        <line
                          x1={x(p2.i)}
                          y1={yr(p2.v)}
                          x2={x(fl.e)}
                          y2={yr(proj)}
                          stroke={fl.higher ? "var(--gain)" : "var(--loss)"}
                          strokeWidth={1.25}
                          strokeDasharray="1 3"
                          strokeLinecap="round"
                        />
                        <text
                          x={x(fl.e) + 4}
                          y={yr(proj)}
                          dy="0.35em"
                          fontSize={8.5}
                          fill="var(--muted-foreground)"
                          stroke="var(--card)"
                          strokeWidth={3}
                          paintOrder="stroke"
                        >
                          {tt("lows line")} {proj.toFixed(0)}
                        </text>
                      </g>
                    )
                  })()}
                {/* from the latest low to now */}
                <line
                  x1={x(fl.i)}
                  y1={yr(fl.low)}
                  x2={x(fl.e)}
                  y2={yr(fl.now)}
                  stroke={fl.rising ? "var(--gain)" : "var(--loss)"}
                  strokeWidth={2.25}
                  strokeLinecap="round"
                />
                {fl.lows.map((p, k) => (
                  <g key={p.i}>
                    <circle cx={x(p.i)} cy={yr(p.v)} r={6} fill="var(--mustard)" stroke="var(--outline)" strokeWidth={1.25} />
                    <text x={x(p.i)} y={yr(p.v)} dy="0.35em" fontSize={8} textAnchor="middle" fontWeight={700} fill="#2e2419">
                      {k + 1}
                    </text>
                    <text
                      x={x(p.i)}
                      y={yr(p.v) + 15}
                      fontSize={9}
                      textAnchor="middle"
                      fill="var(--foreground)"
                      stroke="var(--card)"
                      strokeWidth={3}
                      paintOrder="stroke"
                    >
                      {p.v.toFixed(1)}
                    </text>
                  </g>
                ))}
                <circle
                  cx={x(fl.e)}
                  cy={yr(fl.now)}
                  r={3.5}
                  fill={fl.rising ? "var(--gain)" : "var(--loss)"}
                  stroke="var(--card)"
                  strokeWidth={1.25}
                />
                {/* label inside the pane, just left of today's point, with a paper halo so the RSI line can't hide it */}
                <text
                  x={x(fl.e) - 8}
                  y={Math.max(rsiTop + 10, yr(fl.now) - 8)}
                  fontSize={9.5}
                  textAnchor="end"
                  fill="var(--foreground)"
                  fontWeight={600}
                  stroke="var(--card)"
                  strokeWidth={3}
                  paintOrder="stroke"
                >
                  {fl.rising ? tt("↗ rising") : tt("– not rising")} ·{" "}
                  {fl.lows.length > 1 ? (fl.higher ? tt("higher lows") : tt("lows not rising")) : tt("1 low")} · {fl.rise >= 0 ? "+" : ""}
                  {fl.rise.toFixed(1)} {tt("from the last low")}
                </text>
              </g>
            )}
            <text x={PAD.l + 4} y={rsiTop + 10} fontSize={9} fill="var(--muted-foreground)">
              {tt("RSI 14 (blue)")}
              {rsi.ma ? tt(" · its average (red, dashed)") : ""}
            </text>
          </g>
        )}
        {macd && (
          <g>
            <rect x={PAD.l} y={mTop} width={W - PAD.l - PAD.r} height={MACD_H} fill="var(--muted)" opacity={0.5} rx={3} />
            <line x1={PAD.l} x2={W - PAD.r} y1={ym(0)} y2={ym(0)} stroke="var(--muted-foreground)" strokeWidth={0.75} strokeDasharray="2 3" />
            <text x={W - PAD.r + 5} y={ym(0)} dy="0.35em" fontSize={9} fill="var(--muted-foreground)">0</text>
            {macd.values.map((v, i) => {
              const d = v - macd.signal[i]
              return <rect key={i} x={x(i) - body / 2} width={body} y={Math.min(ym(0), ym(d))} height={Math.abs(ym(d) - ym(0))} fill={d >= 0 ? "var(--gain)" : "var(--loss)"} opacity={0.45} />
            })}
            <path d={path(macd.signal, ym)} fill="none" stroke="var(--line-red)" strokeWidth={1.25} strokeDasharray="3 2" />
            <path d={path(macd.values, ym)} fill="none" stroke="var(--line-blue)" strokeWidth={1.6} />
            <text x={PAD.l + 4} y={mTop + 10} fontSize={9} fill="var(--muted-foreground)" stroke="var(--card)" strokeWidth={2.5} paintOrder="stroke">
              {tt("MACD 9/21/9 (blue) · its signal line (red, dashed)")}
            </text>
          </g>
        )}
        {/* after the RSI pane: a label under the lowest candle would sit half behind it */}
        {placed.map((m, k) => {
          const { low, yy } = m
          return (
            <g key={k}>
              <path
                d={low ? `M${x(m.i)},${yy - 6} l-4,6 h8 z` : `M${x(m.i)},${yy + 6} l-4,-6 h8 z`}
                fill="var(--mustard)"
                stroke="var(--outline)"
                strokeWidth={1}
              />
              {m.label && (
                <text
                  x={x(m.i)}
                  y={m.ty}
                  fontSize={9}
                  textAnchor="middle"
                  fill="var(--foreground)"
                  fontWeight={600}
                  stroke="var(--card)"
                  strokeWidth={2.5}
                  paintOrder="stroke"
                >
                  {m.label}
                </text>
              )}
            </g>
          )
        })}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={height - PAD.b} stroke="var(--muted-foreground)" strokeDasharray="2 3" />}
        {[0, Math.floor(n / 2), n - 1].map((i, j) => (
          <text
            key={j}
            x={j === 0 ? PAD.l : x(i)}
            y={height - 4}
            fontSize={9.5}
            textAnchor={j === 0 ? "start" : j === 2 ? "end" : "middle"}
            fill="var(--muted-foreground)"
          >
            {t[i]}
          </text>
        ))}
      </svg>
      {hover != null && (
        <Explain
          i={hover}
          side={x(hover) / W > 0.55 ? "left" : "right"}
          leftPct={(x(hover) / W) * 100}
          t={t}
          o={o}
          h={h}
          l={l}
          c={c}
          lines={lines}
          levels={levels}
          rsi={rsi}
          macd={macd}
          fl={fl}
        />
      )}
    </div>
  )
}

const f2 = (v: number) => v.toLocaleString("en-IN", { maximumFractionDigits: 2 })
const sgn = (v: number, d = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(d)}`

/** The hover card: the candle in words, then each line, level and the RSI, each with what it means. */
function Explain({
  i,
  side,
  leftPct,
  t,
  o,
  h,
  l,
  c,
  lines,
  levels,
  rsi,
  macd,
  fl,
}: {
  i: number
  side: "left" | "right"
  leftPct: number
  t: string[]
  o: number[]
  h: number[]
  l: number[]
  c: number[]
  lines: NonNullable<OhlcProps["lines"]>
  levels: NonNullable<OhlcProps["levels"]>
  rsi: OhlcProps["rsi"]
  macd: OhlcProps["macd"]
  fl: ReturnType<typeof fromLow>
}) {
  const prev = i > 0 ? c[i - 1] : null
  const chg = prev ? ((c[i] - prev) / prev) * 100 : null
  const up = c[i] >= o[i]
  const r = rsi?.values[i]
  const rPrev = i > 0 ? rsi?.values[i - 1] : null
  const ma = rsi?.ma?.[i]
  return (
    <div
      className="mc-card-sm pointer-events-none absolute top-5 z-10 w-64 px-3 py-2 text-[0.7rem] leading-snug"
      style={side === "right" ? { left: `calc(${leftPct}% + 14px)` } : { right: `calc(${100 - leftPct}% + 14px)` }}
    >
      <p className="font-heading text-xs font-bold">{t[i]}</p>
      <p className="mt-0.5">
        {up ? tt("Up candle") : tt("Down candle")}
        {tt(": opened")} {f2(o[i])}
        {tt(", closed")} {f2(c[i])}
        {chg != null && (
          <>
            {" "}
            (<b>{sgn(chg)}%</b> {tt("vs the candle before)")}
          </>
        )}
        .
      </p>
      <p className="text-muted-foreground">
        {tt("Range: low")} {f2(l[i])} {tt("to high")} {f2(h[i])} ({(((h[i] - l[i]) / l[i]) * 100).toFixed(2)}
        {tt("% wide)")}
      </p>

      {lines.map((ln) => {
        const v = ln.values[i]
        if (v == null) return null
        return (
          <p key={ln.label} className="mt-1">
            <b>{ln.label}</b> {f2(v)}
            {tt(": price is")} <b>{c[i] >= v ? "above" : "below"}</b> {tt("it by")} {Math.abs(((c[i] - v) / v) * 100).toFixed(2)}%
          </p>
        )
      })}
      {lines.length >= 2 &&
        lines[0].label.startsWith("EMA") &&
        lines[1].label.startsWith("EMA") &&
        lines[0].values[i] != null &&
        lines[1].values[i] != null && (
          <p className="text-muted-foreground">
            {lines[0].label} {tt("is")} {lines[0].values[i]! > lines[1].values[i]! ? "above" : "below"} {lines[1].label}
            {tt(": short-term trend")} {lines[0].values[i]! > lines[1].values[i]! ? "up" : "down"}.
          </p>
        )}

      {levels.length > 0 && (
        <div className="mt-1">
          {levels.map((lv) => (
            <p key={lv.label}>
              <b>{lv.label}</b> {f2(lv.value)}: {sgn(((lv.value - c[i]) / c[i]) * 100)}
              {tt("% from this close")}
            </p>
          ))}
        </div>
      )}

      {r != null && (
        <div className="mt-1.5 border-t border-border pt-1.5">
          <p>
            <b>
              {tt("RSI")} {r.toFixed(1)}
            </b>
            : {rsiWords(r)}
            {rPrev != null && (
              <span className="text-muted-foreground">
                {" "}
                · {r >= rPrev ? "up" : "down"} {Math.abs(r - rPrev).toFixed(1)} {tt("from the candle before")}
              </span>
            )}
          </p>
          {ma != null && (
            <p className="text-muted-foreground">
              {tt("Its average")} {ma.toFixed(1)}
              {tt(": RSI is")} <b className="text-foreground">{r >= ma ? "above" : "below"}</b> {tt("it, so momentum is")}{" "}
              {r >= ma ? tt("picking up") : "fading"}.
            </p>
          )}
          {fl && fl.lows.some((p) => p.i === i) && (
            <p className="text-muted-foreground">
              {tt("RSI low")} {fl.lows.findIndex((p) => p.i === i) + 1} {tt("of the last")} {fl.lows.length} {tt("(numbered dots).")}{" "}
              {fl.lows.length > 1 &&
                (fl.higher
                  ? tt("Each low is higher than the one before: buyers step in earlier each time.")
                  : tt("The lows are not each higher than the last."))}
            </p>
          )}
          {fl && i > fl.i && !fl.lows.some((p) => p.i === i) && (
            <p className="text-muted-foreground">
              {sgn(r - fl.low, 1)} {tt("points above the last low of")} {fl.low.toFixed(1)} ({i - fl.i} {tt("bars earlier).")}
            </p>
          )}
        </div>
      )}
      {macd && (
        <p className="mt-1.5 border-t border-border pt-1.5">
          <b>MACD {macd.values[i].toFixed(1)}</b>{" "}
          <span className="text-muted-foreground">
            {macd.values[i] >= macd.signal[i] ? tt("above its signal line {0}", { 0: macd.signal[i].toFixed(1) }) : tt("below its signal line {0}", { 0: macd.signal[i].toFixed(1) })}
          </span>
        </p>
      )}
    </div>
  )
}
