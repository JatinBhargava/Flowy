import { tt } from "@/lib/i18n"

/*
 * "How the rule reads a chart": one annotated, hand-drawn example per strategy (not live data). Price on top, the
 * indicator underneath, the rule's lines and zones drawn in, and numbered steps where the rule acts. Shapes are in a
 * 640 × 330 box; colours: ink = price, green = buy / target / gain, red-orange = stop / sell, violet = RSI, amber =
 * its average, blue / amber = fast / slow EMA. Used on each strategy page and in the guide.
 */

export type Rule = "orb" | "gfs15" | "rsidiv" | "ema" | "srsi" | "golden"

const C = {
  ink: "currentColor",
  mute: "var(--muted-foreground)",
  line: "var(--border)",
  gain: "#15803d",
  loss: "#c2410c",
  rsi: "#7048c4",
  ma: "#d97706",
  fast: "#2563eb",
  slow: "#d97706",
  band: "rgba(21,128,61,0.10)",
  bandSell: "rgba(194,65,12,0.10)",
  zone: "rgba(37,99,235,0.08)",
}

type Bar = [number, number, number, number] // open, high, low, close in pixels (y grows downward)

function Candles({ bars, x0, step }: { bars: Bar[]; x0: number; step: number }) {
  return (
    <g>
      {bars.map(([o, h, l, c], i) => {
        const x = x0 + i * step
        const up = c <= o
        const col = up ? C.gain : C.loss
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={h} y2={l} stroke={col} strokeWidth={1.2} />
            <rect x={x - step * 0.3} width={step * 0.6} y={Math.min(o, c)} height={Math.max(1.5, Math.abs(o - c))} fill={col} rx={1} />
          </g>
        )
      })}
    </g>
  )
}

const Path = ({ d, color, dash, w = 2 }: { d: string; color: string; dash?: string; w?: number }) => (
  <path d={d} fill="none" stroke={color} strokeWidth={w} strokeDasharray={dash} strokeLinecap="round" strokeLinejoin="round" />
)

function HLine({
  y,
  x1 = 40,
  x2 = 620,
  color,
  dash = "5 4",
  label,
  at = "end",
}: {
  y: number
  x1?: number
  x2?: number
  color: string
  dash?: string
  label?: string
  at?: "start" | "end"
}) {
  return (
    <g>
      <line x1={x1} x2={x2} y1={y} y2={y} stroke={color} strokeWidth={1.4} strokeDasharray={dash} />
      {label && (
        <text x={at === "end" ? x2 : x1} y={y - 5} textAnchor={at} fontSize={12} fill={color} fontWeight={600}>
          {label}
        </text>
      )}
    </g>
  )
}

/** A numbered callout: a dot on the chart and its number in a circle beside it. */
function Step({ n, x, y, dx = 14, dy = -14, color = C.ink }: { n: number; x: number; y: number; dx?: number; dy?: number; color?: string }) {
  return (
    <g>
      <circle cx={x} cy={y} r={4.5} fill={color} stroke="var(--card)" strokeWidth={1.5} />
      <circle cx={x + dx} cy={y + dy} r={9} fill="var(--card)" stroke={color} strokeWidth={1.4} />
      <text x={x + dx} y={y + dy + 3.8} textAnchor="middle" fontSize={12} fontWeight={700} fill={color}>
        {n}
      </text>
    </g>
  )
}

const PaneLabel = ({ y, text }: { y: number; text: string }) => (
  <text x={42} y={y} fontSize={12} fill={C.mute} fontWeight={600}>
    {text}
  </text>
)

/** Indicator pane frame from y1 to y2 with value guides (0–100 scale mapped by `v`). */
function Pane({ y1, y2, guides, v, children }: { y1: number; y2: number; guides: number[]; v: (x: number) => number; children: React.ReactNode }) {
  return (
    <g>
      <line x1={40} x2={620} y1={y1 - 8} y2={y1 - 8} stroke={C.line} />
      {guides.map((g) => (
        <g key={g}>
          <line x1={40} x2={620} y1={v(g)} y2={v(g)} stroke={C.line} strokeDasharray={g === 50 ? "2 3" : undefined} />
          <text x={626} y={v(g) + 3.5} fontSize={10.5} fill={C.mute}>
            {g}
          </text>
        </g>
      ))}
      {children}
      <line x1={40} x2={620} y1={y2} y2={y2} stroke="transparent" />
    </g>
  )
}

const pts = (xs: number[], ys: number[]) => xs.map((x, i) => `${i ? "L" : "M"}${x},${ys[i]}`).join(" ")

function Orb() {
  // 16 five-minute candles; the first three make the opening range (high 128, low 168)
  const bars: Bar[] = [
    [150, 128, 168, 140],
    [140, 132, 160, 155],
    [155, 134, 166, 146],
    [146, 136, 160, 150],
    [150, 138, 162, 142],
    [142, 112, 146, 116],
    [116, 100, 124, 104],
    [104, 92, 112, 96],
    [96, 84, 104, 90],
    [90, 76, 98, 82],
    [82, 70, 92, 78],
    [78, 62, 86, 66],
    [66, 54, 74, 60],
    [60, 46, 68, 52],
    [52, 44, 60, 48],
    [48, 40, 56, 44],
  ]
  const x0 = 70,
    step = 34
  return (
    <g>
      <rect x={x0 - 14} y={128} width={step * 3 - 6} height={40} fill={C.zone} rx={3} />
      <text x={x0 - 12} y={182} fontSize={12} fill={C.fast} fontWeight={600}>
        {tt("Opening range 09:15–09:30")}
      </text>
      <Candles bars={bars} x0={x0} step={step} />
      <HLine y={126} x1={x0 + step * 4} color={C.ink} label={tt("Entry: just above the range high")} />
      <HLine y={168} x1={x0 + step * 4} color={C.loss} label={tt("Stop: the range low (risk = 1R)")} />
      <HLine y={42} x1={x0 + step * 4} color={C.gain} label={tt("Target: 2R")} at="start" />
      <line x1={612} x2={612} y1={30} y2={200} stroke={C.mute} strokeDasharray="3 4" />
      <text x={608} y={214} textAnchor="end" fontSize={12} fill={C.mute}>
        {tt("squared off 15:14")}
      </text>
      <Step n={1} x={x0 + step} y={128} dx={-2} dy={-22} color={C.fast} />
      <Step n={2} x={x0 + step * 5} y={116} dx={18} dy={-4} />
      <Step n={3} x={x0 + step * 15} y={44} dx={-22} dy={-2} color={C.gain} />
      {/* volume: the first bars far above their usual level */}
      <PaneLabel y={240} text={tt("Volume vs the usual for that time")} />
      {[70, 64, 58, 40, 34, 46, 38, 30, 26, 24, 22, 20, 18, 18, 16, 16].map((h, i) => (
        <rect
          key={i}
          x={x0 + i * step - 8}
          width={16}
          y={318 - h}
          height={h}
          rx={1.5}
          fill={i < 3 ? C.fast : "var(--muted-foreground)"}
          opacity={i < 3 ? 0.85 : 0.3}
        />
      ))}
      <line x1={50} x2={610} y1={304} y2={304} stroke={C.mute} strokeDasharray="4 3" />
      <text x={612} y={300} textAnchor="end" fontSize={12} fill={C.mute}>
        {tt("usual")}
      </text>
      <text x={x0 + step * 3 + 4} y={256} fontSize={12} fill={C.fast} fontWeight={600}>
        {tt("≥ 5× usual: the stock is in play")}
      </text>
    </g>
  )
}

function Gfs15() {
  const v = (r: number) => 318 - (r - 20) * 1.55 // RSI 20..80 → 318..225
  const xs = [50, 90, 130, 170, 210, 250, 290, 330, 370, 410, 450, 490, 530, 570, 610]
  const price = [150, 138, 124, 110, 98, 92, 104, 122, 134, 128, 112, 96, 82, 70, 62]
  const rsi = [58, 61, 64, 66, 67, 63, 52, 43, 38, 41, 49, 56, 61, 65, 67]
  return (
    <g>
      <g fontSize={12} fontWeight={600}>
        <rect x={44} y={22} width={150} height={20} rx={10} fill={C.band} />
        <text x={56} y={36} fill={C.gain}>
          {tt("Monthly RSI > 60 ✓")}
        </text>
        <rect x={200} y={22} width={142} height={20} rx={10} fill={C.band} />
        <text x={212} y={36} fill={C.gain}>
          {tt("Weekly RSI > 60 ✓")}
        </text>
      </g>
      <Path d={pts(xs, price)} color={C.ink} w={2.2} />
      <text x={262} y={150} fontSize={12} fill={C.mute}>
        {tt("a short dip inside a strong trend")}
      </text>
      <HLine y={196} x1={370} color={C.loss} label={tt("20% stop (a safety guide)")} />
      <PaneLabel y={222} text={tt("Daily RSI")} />
      <Pane y1={230} y2={318} guides={[35, 45, 60]} v={v}>
        <rect x={40} y={v(45)} width={580} height={v(35) - v(45)} fill={C.band} />
        <Path d={pts(xs, rsi.map(v))} color={C.rsi} w={2} />
      </Pane>
      <text x={44} y={v(45) - 4} fontSize={11.5} fill={C.gain} fontWeight={600}>
        {tt("dip zone 35–45")}
      </text>
      <Step n={1} x={370} y={v(38)} dx={0} dy={18} color={C.gain} />
      <text x={392} y={v(38) + 22} fontSize={12} fill={C.gain} fontWeight={600}>
        {tt("15-min RSI crosses its average: buy")}
      </text>
      <Step n={2} x={530} y={v(61)} dx={-2} dy={-18} color={C.loss} />
      <text x={612} y={v(61) + 20} fontSize={12} fill={C.loss} fontWeight={600} textAnchor="end">
        {tt("daily RSI back above 60: sell")}
      </text>
      <line x1={370} x2={370} y1={134} y2={v(38)} stroke={C.gain} strokeDasharray="2 3" />
      <line x1={530} x2={530} y1={82} y2={v(61)} stroke={C.loss} strokeDasharray="2 3" />
    </g>
  )
}

function RsiDiv() {
  const v = (r: number) => 318 - (r - 20) * 1.6
  const xs = [50, 90, 130, 170, 210, 250, 290, 330, 370, 410, 450, 490, 530, 570, 610]
  const price = [60, 82, 108, 140, 152, 128, 118, 136, 160, 166, 140, 116, 96, 80, 68]
  const avg = [70, 76, 88, 104, 120, 126, 128, 132, 140, 146, 144, 136, 124, 112, 102]
  const rsi = [58, 50, 40, 32, 31, 44, 48, 41, 36, 37, 47, 56, 61, 64, 66]
  return (
    <g>
      <Path d={pts(xs, price)} color={C.ink} w={2.2} />
      <Path d={pts(xs.slice(5), avg.slice(5))} color={C.mute} dash="4 4" w={1.6} />
      <text x={612} y={198} fontSize={12} fill={C.mute} textAnchor="end">
        {tt("dashed: 10-week average, the trailing exit")}
      </text>
      <line x1={210} x2={410} y1={152} y2={166} stroke={C.loss} strokeWidth={2} />
      <text x={206} y={192} fontSize={12} fill={C.loss} fontWeight={600}>
        {tt("price: a lower low")}
      </text>
      <Step n={1} x={210} y={152} dx={-16} dy={-14} />
      <Step n={2} x={410} y={166} dx={16} dy={10} />
      <PaneLabel y={222} text={tt("Weekly RSI")} />
      <Pane y1={230} y2={318} guides={[30, 40, 60]} v={v}>
        <Path d={pts(xs, rsi.map(v))} color={C.rsi} w={2} />
        <line x1={210} x2={410} y1={v(31)} y2={v(37)} stroke={C.gain} strokeWidth={2} />
      </Pane>
      <text x={232} y={v(31) + 14} fontSize={12} fill={C.gain} fontWeight={600}>
        {tt("RSI: a higher low, selling is weaker")}
      </text>
      <Step n={3} x={450} y={v(47)} dx={16} dy={-12} color={C.gain} />
      <text x={612} y={v(40) + 13} fontSize={12} fill={C.gain} fontWeight={600} textAnchor="end">
        {tt("RSI back above 40: buy next open")}
      </text>
    </g>
  )
}

function Ema() {
  const v = (r: number) => 318 - (r - 20) * 1.55
  const xs = [50, 90, 130, 170, 210, 250, 290, 330, 370, 410, 450, 490, 530, 570, 610]
  const price = [130, 138, 144, 140, 132, 118, 104, 92, 84, 80, 82, 92, 108, 120, 128]
  const fast = [124, 130, 137, 139, 136, 127, 115, 103, 93, 86, 84, 88, 98, 110, 119]
  const slow = [118, 121, 125, 128, 130, 129, 125, 118, 111, 104, 98, 95, 97, 101, 106]
  const rsi = [48, 44, 41, 45, 51, 58, 63, 66, 64, 60, 55, 46, 40, 36, 35]
  return (
    <g>
      <Path d={pts(xs, price)} color={C.ink} w={2.2} />
      <Path d={pts(xs, fast)} color={C.fast} w={1.8} />
      <Path d={pts(xs, slow)} color={C.slow} w={1.8} dash="6 4" />
      <text x={56} y={110} fontSize={12} fill={C.fast} fontWeight={600}>
        {tt("EMA 5")}
      </text>
      <text x={56} y={98} fontSize={12} fill={C.slow} fontWeight={600}>
        {tt("EMA 15")}
      </text>
      <Step n={1} x={250} y={128} dx={0} dy={-70} color={C.fast} />
      <text x={262} y={60} fontSize={12} fill={C.fast} fontWeight={600}>
        {tt("EMA 5 crosses above EMA 15")}
      </text>
      <HLine y={150} x1={250} x2={470} color={C.loss} label={tt("stop: last 5-candle low, ≥ 1.5% away")} at="start" />
      <Step n={3} x={530} y={97} dx={6} dy={-24} color={C.loss} />
      <text x={612} y={64} fontSize={12} fill={C.loss} fontWeight={600} textAnchor="end">
        {tt("cross back: sell")}
      </text>
      <PaneLabel y={222} text={tt("RSI 14 and its average")} />
      <Pane y1={230} y2={318} guides={[50, 55]} v={v}>
        <Path d={pts(xs, rsi.map(v))} color={C.rsi} w={2} />
        <Path d={pts(xs, [46, 46, 45, 45, 47, 50, 54, 58, 60, 61, 60, 57, 53, 49, 45].map(v))} color={C.ma} w={1.6} dash="5 3" />
      </Pane>
      <Step n={2} x={250} y={v(58)} dx={8} dy={-26} color={C.rsi} />
      <text x={274} y={237} fontSize={12} fill={C.rsi} fontWeight={600}>
        {tt("RSI above its average and over 55; NIFTY agrees")}
      </text>
    </g>
  )
}

function Srsi() {
  const top = (r: number) => 150 - (r - 20) * 1.6 // 5-min pane: y 150 (RSI 20) .. 54 (RSI 80)
  const bot = (r: number) => 318 - (r - 20) * 1.6
  const xs = [50, 90, 130, 170, 210, 250, 290, 330, 370, 410, 450, 490, 530, 570, 610]
  const r5 = [60, 52, 44, 37, 33, 35, 41, 47, 52, 55, 58, 60, 58, 56, 57]
  const m5 = [55, 54, 51, 48, 45, 42, 41, 42, 44, 46, 49, 51, 53, 54, 55]
  const r15 = [62, 58, 52, 46, 40, 36, 35, 39, 45, 50, 54, 57, 58, 58, 59]
  const m15 = [58, 58, 56, 54, 51, 48, 45, 43, 43, 45, 47, 49, 51, 53, 54]
  const band = (f: (r: number) => number) => <rect x={40} y={f(40)} width={580} height={f(30) - f(40)} fill={C.band} />
  return (
    <g>
      <PaneLabel y={28} text={tt("RSI on 5-minute candles")} />
      <text x={612} y={28} textAnchor="end" fontSize={12} fill={C.loss} fontWeight={600}>
        {tt("sell: the mirror, RSI 60–70 crossing down")}
      </text>
      {band(top)}
      <Path d={pts(xs, m5.map(top))} color={C.ma} w={1.6} dash="5 3" />
      <Path d={pts(xs, r5.map(top))} color={C.rsi} w={2} />
      <text x={44} y={top(40) - 4} fontSize={11.5} fill={C.gain} fontWeight={600}>
        {tt("buy zone 30–40")}
      </text>
      <Step n={1} x={290} y={top(41)} dx={8} dy={-46} color={C.rsi} />
      <text x={360} y={52} fontSize={12} fill={C.rsi} fontWeight={600}>
        {tt("5-min RSI crosses its smoothed average")}
      </text>
      <PaneLabel y={196} text={tt("RSI on 15-minute candles")} />
      {band(bot)}
      <Path d={pts(xs, m15.map(bot))} color={C.ma} w={1.6} dash="5 3" />
      <Path d={pts(xs, r15.map(bot))} color={C.rsi} w={2} />
      <Step n={2} x={330} y={bot(39)} dx={8} dy={-58} color={C.rsi} />
      <text x={354} y={226} fontSize={12} fill={C.rsi} fontWeight={600}>
        {tt("then the 15-min RSI does the same")}
      </text>
      <line x1={346} x2={346} y1={40} y2={318} stroke={C.gain} strokeDasharray="3 3" />
      <Step n={3} x={346} y={318} dx={18} dy={-2} color={C.gain} />
      <text x={372} y={322} fontSize={12} fill={C.gain} fontWeight={600}>
        {tt("act when that 15-min candle closes")}
      </text>
    </g>
  )
}

function Golden() {
  const xs = [50, 90, 130, 170, 210, 250, 290, 330, 370, 410, 450, 490, 530, 570, 610]
  const price = [250, 244, 236, 220, 200, 178, 160, 140, 128, 118, 124, 140, 168, 196, 214]
  const s50 = [240, 238, 234, 226, 214, 200, 184, 168, 152, 140, 134, 134, 142, 156, 172]
  const s200 = [210, 208, 205, 202, 198, 193, 187, 180, 174, 168, 164, 162, 162, 164, 168]
  return (
    <g>
      <text x={44} y={40} fontSize={12} fill={C.mute}>
        {tt("Flowy uses it only as a warning light next to picks, not as a buy signal")}
      </text>
      <Path d={pts(xs, price)} color={C.ink} w={2.2} />
      <Path d={pts(xs, s50)} color={C.fast} w={1.8} />
      <Path d={pts(xs, s200)} color={C.slow} w={1.8} dash="6 4" />
      <text x={56} y={226} fontSize={12} fill={C.fast} fontWeight={600}>
        {tt("50-day average")}
      </text>
      <text x={56} y={196} fontSize={12} fill={C.slow} fontWeight={600}>
        {tt("200-day average")}
      </text>
      <Step n={1} x={300} y={183} dx={0} dy={-60} color={C.gain} />
      <text x={306} y={112} fontSize={12} fill={C.gain} fontWeight={600} textAnchor="end">
        {tt("50 crosses above 200: up-trend")}
      </text>
      <Step n={2} x={600} y={169} dx={0} dy={62} color={C.loss} />
      <text x={612} y={262} fontSize={12} fill={C.loss} fontWeight={600} textAnchor="end">
        {tt("50 crosses below 200: step aside")}
      </text>
    </g>
  )
}

const DRAW: Record<Rule, () => React.ReactNode> = { orb: Orb, gfs15: Gfs15, rsidiv: RsiDiv, ema: Ema, srsi: Srsi, golden: Golden }

export function RuleDiagram({ rule, className }: { rule: Rule; className?: string }) {
  const Draw = DRAW[rule]
  return (
    <figure className={className}>
      <svg
        viewBox="0 0 650 335"
        role="img"
        aria-label={tt("An annotated example of how the rule reads a chart")}
        className="h-auto w-full text-foreground"
      >
        <Draw />
      </svg>
      <figcaption className="mt-1 text-xs text-muted-foreground">
        {tt("A drawn example of the rule, not live data. Numbers mark the order it acts in.")}
      </figcaption>
    </figure>
  )
}

/** The diagram in a card with a title, for the bottom of a strategy page. */
export function RuleExplainer({ rule, title, children }: { rule: Rule; title: string; children?: React.ReactNode }) {
  return (
    <section data-nav={tt("The rule")} className="mc-card grid gap-5 p-4 sm:gap-8 sm:p-6 md:grid-cols-[minmax(0,540px)_minmax(0,1fr)] md:items-center">
      <RuleDiagram rule={rule} className="w-full max-w-[540px]" />
      <div>
        <p className="eyebrow">{tt("How the rule reads a chart")}</p>
        <h3 className="font-display mt-1 text-2xl leading-tight">{title}</h3>
        {children && <div className="mt-3 text-sm leading-relaxed text-muted-foreground">{children}</div>}
      </div>
    </section>
  )
}
