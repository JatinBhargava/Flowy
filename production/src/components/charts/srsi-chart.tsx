import { useState } from "react";

import { tt } from "@/lib/i18n";
/*
 * Smoothed RSI chart: price candles with a trend line (least-squares fit of today's closes) and the signals, then the
 * 5-minute and the 15-minute RSI, each with its smoothed MA (RMA 14), the buy (30–40) and sell (60–70) bands and the
 * points where RSI crosses its MA inside a band. Each line has its own colour and dash, named in the legend.
 */

export interface SrsiChartData {
  t: string[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  r5: (number | null)[];
  m5: (number | null)[];
  r15: (number | null)[];
  m15: (number | null)[];
}
export interface ChartSignal {
  side: "buy" | "sell";
  at: string; // HH:MM, the 15-minute candle's close
  at5: string;
  entry?: number;
  stop?: number | null;
  target?: number | null;
}

const COL = {
  r5: "#7048c4", // violet
  m5: "#e3a92f", // mustard
  r15: "#2f6fb3", // blue
  m15: "#c2477f", // rose
  trend: "var(--olive)",
};

const W = 960;
const PAD = { l: 8, r: 64, t: 10, b: 22 };

function crosses(r: (number | null)[], m: (number | null)[]) {
  const out: { i: number; up: boolean; band: boolean }[] = [];
  for (let i = 1; i < r.length; i++) {
    const a = r[i],
      b = m[i],
      pa = r[i - 1],
      pb = m[i - 1];
    if (a == null || b == null || pa == null || pb == null) continue;
    const up = a > b && pa <= pb;
    const dn = a < b && pa >= pb;
    if (up || dn)
      out.push({ i, up, band: up ? a >= 30 && a <= 40 : a >= 60 && a <= 70 });
  }
  return out;
}

/** Least-squares line through today's closes (the part of the window after the last date change). */
function trend(t: string[], c: number[]) {
  let s = t.findIndex((x) => !x.includes(" "));
  if (s < 0 || c.length - s < 6) s = Math.max(0, c.length - 40);
  const xs = c.slice(s).map((_, k) => k);
  const ys = c.slice(s);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0,
    den = 0;
  xs.forEach((x, k) => {
    num += (x - mx) * (ys[k] - my);
    den += (x - mx) ** 2;
  });
  const slope = den ? num / den : 0;
  const a = my - slope * mx;
  return {
    from: s,
    to: c.length - 1,
    y0: a,
    y1: a + slope * (n - 1),
    pct: ((slope * (n - 1)) / (a || 1)) * 100,
  };
}

export function SrsiChart({
  d,
  signals = [],
}: {
  d: SrsiChartData;
  signals?: ChartSignal[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const n = d.c.length;
  if (!n)
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        No candles.
      </p>
    );

  const H = 540;
  const P1 = { top: PAD.t + 6, bot: 236 }; // price
  const P2 = { top: 258, bot: 382 }; // RSI 5-min
  const P3 = { top: 400, bot: H - PAD.b }; // RSI 15-min
  const step = (W - PAD.l - PAD.r) / n;
  const x = (i: number) => PAD.l + i * step + step / 2;
  const tr = trend(d.t, d.c);
  const lv = signals.flatMap((s) =>
    [s.stop, s.target].filter((v): v is number => v != null),
  ); // keep the levels in view
  const lo = Math.min(...d.l, tr.y0, tr.y1, ...lv);
  const hi = Math.max(...d.h, tr.y0, tr.y1, ...lv);
  const span = hi - lo || 1;
  const yp = (v: number) => P1.top + (1 - (v - lo) / span) * (P1.bot - P1.top);
  // RSI panes show 15–85: the bands (30–40, 60–70) get most of the height; values beyond are pinned to the edge
  const yr = (p: { top: number; bot: number }) => (v: number) =>
    p.top + (1 - (Math.min(85, Math.max(15, v)) - 15) / 70) * (p.bot - p.top);
  const path = (vs: (number | null)[], f: (v: number) => number) =>
    vs.reduce<string>(
      (acc, v, i) =>
        v == null
          ? acc
          : acc +
            `${acc && vs[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${f(v).toFixed(1)}`,
      "",
    );
  const body = Math.max(1.5, Math.min(7, step * 0.6));
  const idxOf = (hhmm: string) => {
    // the candle that ENDS at hh:mm is the one starting 5 minutes earlier; use the last match (today)
    const [hh, mm] = hhmm.split(":").map(Number);
    const start = hh * 60 + mm - 5;
    const label = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
    return d.t.lastIndexOf(label);
  };
  const tickEvery = Math.max(1, Math.round(n / 10));
  const dayStart = d.t.findIndex((t) => !t.includes(" ")); // first candle of today (earlier ones carry a date)

  function RsiPane({
    p,
    r,
    m,
    name,
    cr,
    cm,
  }: {
    p: { top: number; bot: number };
    r: (number | null)[];
    m: (number | null)[];
    name: string;
    cr: string;
    cm: string;
  }) {
    const f = yr(p);
    return (
      <g>
        <rect
          x={PAD.l}
          width={W - PAD.l - PAD.r}
          y={f(40)}
          height={f(30) - f(40)}
          fill="var(--gain)"
          opacity={0.1}
        />
        <rect
          x={PAD.l}
          width={W - PAD.l - PAD.r}
          y={f(70)}
          height={f(60) - f(70)}
          fill="var(--loss)"
          opacity={0.1}
        />
        {[30, 40, 50, 60, 70].map((g) => (
          <g key={g}>
            <line
              x1={PAD.l}
              x2={W - PAD.r}
              y1={f(g)}
              y2={f(g)}
              stroke="var(--border)"
              strokeDasharray={g === 50 ? "2 3" : undefined}
            />
            <text
              x={W - PAD.r + 6}
              y={f(g) + 3}
              className="fill-muted-foreground text-[9px]"
            >
              {g}
            </text>
          </g>
        ))}
        <text
          x={PAD.l + 2}
          y={p.top + 10}
          className="fill-muted-foreground text-[10px] font-semibold"
        >
          {name}
        </text>
        <path
          d={path(m, f)}
          fill="none"
          stroke={cm}
          strokeWidth={1.6}
          strokeDasharray="5 3"
        />
        <path d={path(r, f)} fill="none" stroke={cr} strokeWidth={1.8} />
        {crosses(r, m).map(({ i, up, band }) => {
          const v = r[i]!;
          const cx = x(i),
            cy = f(v);
          return (
            <path
              key={i}
              d={
                up
                  ? `M${cx},${cy - 6} l4,7 h-8 z`
                  : `M${cx},${cy + 6} l4,-7 h-8 z`
              }
              fill={
                band
                  ? up
                    ? "var(--gain)"
                    : "var(--loss)"
                  : "var(--muted-foreground)"
              }
              opacity={band ? 1 : 0.35}
            >
              <title>
                {tt("{0} at {1}, RSI {2}{3}", {
                  0: up ? "Crossed up" : "Crossed down",
                  1: d.t[i],
                  2: v,
                  3: band ? " (inside the band)" : "",
                })}
              </title>
            </path>
          );
        })}
      </g>
    );
  }

  const hv = hover;
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.7rem] text-muted-foreground">
        {[
          ["Trend (today)", COL.trend, "6 3", 2.2],
          ["RSI 5-min", COL.r5, undefined, 2],
          ["Smoothed MA 5-min", COL.m5, "5 3", 2],
          ["RSI 15-min", COL.r15, undefined, 2],
          ["Smoothed MA 15-min", COL.m15, "5 3", 2],
        ].map(([label, stroke, dash, w]) => (
          <li key={label as string} className="flex items-center gap-1.5">
            <svg width="20" height="6" aria-hidden>
              <line
                x1="0"
                x2="20"
                y1="3"
                y2="3"
                stroke={stroke as string}
                strokeWidth={w as number}
                strokeDasharray={dash as string | undefined}
              />
            </svg>
            {label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm bg-gain/30" /> buy
          band 30–40
        </li>
        <li className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm bg-loss/30" /> sell
          band 60–70
        </li>
        <li>▲▼ cross (solid = inside a band)</li>
      </ul>

      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full touch-none select-none"
          onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - box.left) / box.width) * W;
            const i = Math.floor((px - PAD.l) / step);
            setHover(i >= 0 && i < n ? i : null);
          }}
        >
          {/* price */}
          {[0, 0.5, 1].map((k) => {
            const v = lo + span * k;
            return (
              <g key={k}>
                <line
                  x1={PAD.l}
                  x2={W - PAD.r}
                  y1={yp(v)}
                  y2={yp(v)}
                  stroke="var(--border)"
                />
                <text
                  x={W - PAD.r + 6}
                  y={yp(v) + 3}
                  className="fill-muted-foreground text-[9px] tabular-nums"
                >
                  {v.toFixed(v > 1000 ? 0 : 1)}
                </text>
              </g>
            );
          })}
          {d.c.map((c, i) => {
            const up = c >= d.o[i];
            const col = up ? "var(--gain)" : "var(--loss)";
            const top = yp(Math.max(c, d.o[i]));
            return (
              <g key={i}>
                <line
                  x1={x(i)}
                  x2={x(i)}
                  y1={yp(d.h[i])}
                  y2={yp(d.l[i])}
                  stroke={col}
                  strokeWidth={1}
                />
                <rect
                  x={x(i) - body / 2}
                  width={body}
                  y={top}
                  height={Math.max(1, yp(Math.min(c, d.o[i])) - top)}
                  fill={col}
                />
              </g>
            );
          })}
          <line
            x1={x(tr.from)}
            x2={x(tr.to)}
            y1={yp(tr.y0)}
            y2={yp(tr.y1)}
            stroke={COL.trend}
            strokeWidth={2.2}
            strokeDasharray="6 3"
          />
          <text
            x={x(tr.to) - 4}
            y={yp(tr.y1) + (tr.pct >= 0 ? 14 : -6)}
            textAnchor="end"
            className="text-[10px] font-semibold"
            fill={COL.trend}
          >
            {tr.pct >= 0 ? "+" : ""}
            {tr.pct.toFixed(2)}%
          </text>
          {signals.map((s, k) => {
            const i = idxOf(s.at);
            if (i < 0) return null;
            const col = s.side === "buy" ? "var(--gain)" : "var(--loss)";
            return (
              <g key={k}>
                <line
                  x1={x(i)}
                  x2={x(i)}
                  y1={P1.top}
                  y2={P3.bot}
                  stroke={col}
                  strokeDasharray="3 3"
                  strokeWidth={1.2}
                />
                {(
                  [
                    [s.entry, "var(--mustard)", tt("Entry")],
                    [s.stop, "var(--loss)", tt("SL")],
                    [s.target, "var(--gain)", tt("T")],
                  ] as const
                ).map(([v, c, name]) =>
                  v == null ? null : (
                    <g key={name}>
                      <line
                        x1={x(i)}
                        x2={W - PAD.r}
                        y1={yp(v)}
                        y2={yp(v)}
                        stroke={c}
                        strokeWidth={1.3}
                        strokeDasharray={
                          name === tt("Entry") ? undefined : "5 3"
                        }
                      />
                      <text
                        x={W - PAD.r + 3}
                        y={yp(v) + 3}
                        className="text-[9px] font-semibold"
                        fill={c}
                      >
                        {name} {v}
                      </text>
                    </g>
                  ),
                )}
                <rect
                  x={x(i) - 30}
                  y={P1.top}
                  width={60}
                  height={15}
                  rx={7}
                  fill={col}
                />
                <text
                  x={x(i)}
                  y={P1.top + 11}
                  textAnchor="middle"
                  className="text-[9.5px] font-semibold"
                  fill="white"
                >
                  {s.side === "buy" ? "Buy" : "Sell"} {s.at}
                </text>
              </g>
            );
          })}

          {dayStart > 0 && (
            <g>
              <line
                x1={x(dayStart) - step / 2}
                x2={x(dayStart) - step / 2}
                y1={PAD.t}
                y2={P3.bot}
                stroke="var(--foreground)"
                strokeOpacity={0.25}
                strokeDasharray="2 4"
              />
              <text
                x={x(dayStart) - step / 2 - 4}
                y={PAD.t + 4}
                textAnchor="end"
                className="fill-muted-foreground text-[9.5px]"
              >
                {d.t[dayStart - 1].slice(0, 6)}
              </text>
              <text
                x={x(dayStart) - step / 2 + 4}
                y={PAD.t + 4}
                className="fill-foreground text-[9.5px] font-semibold"
              >
                Today
              </text>
            </g>
          )}
          <RsiPane
            p={P2}
            r={d.r5}
            m={d.m5}
            name="RSI 5-min"
            cr={COL.r5}
            cm={COL.m5}
          />
          <RsiPane
            p={P3}
            r={d.r15}
            m={d.m15}
            name="RSI 15-min"
            cr={COL.r15}
            cm={COL.m15}
          />

          {d.t.map((t, i) =>
            i % tickEvery === 0 ? (
              <text
                key={i}
                x={x(i)}
                y={H - 6}
                textAnchor="middle"
                className="fill-muted-foreground text-[9px]"
              >
                {t.slice(-5)}
              </text>
            ) : null,
          )}
          {hv != null && (
            <line
              x1={x(hv)}
              x2={x(hv)}
              y1={P1.top}
              y2={P3.bot}
              stroke="var(--foreground)"
              strokeOpacity={0.35}
            />
          )}
        </svg>

        {hv != null && (
          <div className="pointer-events-none absolute top-1 left-2 rounded-lg border border-border bg-card/95 px-2.5 py-1.5 text-[0.7rem] tabular-nums shadow">
            <p className="font-semibold">{d.t[hv]}</p>
            <p>
              O {d.o[hv]} · H {d.h[hv]} · L {d.l[hv]} · C {d.c[hv]}
            </p>
            <p>
              <span style={{ color: COL.r5 }}>RSI 5m {d.r5[hv] ?? "—"}</span> ·{" "}
              <span style={{ color: COL.m5 }}>MA {d.m5[hv] ?? "—"}</span>
            </p>
            <p>
              <span style={{ color: COL.r15 }}>RSI 15m {d.r15[hv] ?? "—"}</span>{" "}
              · <span style={{ color: COL.m15 }}>MA {d.m15[hv] ?? "—"}</span>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
