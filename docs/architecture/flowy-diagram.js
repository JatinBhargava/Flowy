/*
 * Flowy (AITrader) system design as Excalidraw elements: one source for the page (index.html draws it with rough.js)
 * and for flowy-architecture.excalidraw (node docs/architecture/build.mjs). Paper only: no component places orders.
 * Shapes: [id, kind, x, y, w, h, fill, lines]; arrows: [id, from, to, points, label, opts].
 */
;(function () {
  const NODES = [
    ["client", "rectangle", 40, 330, 360, 230, "#a5d8ff", ["Client", "Browser · React app", "keeps a copy in IndexedDB", "re-downloads after 15 min"]],
    ["cdn", "rectangle", 620, 60, 400, 170, "#b2f2bb", ["Vercel CDN", "static site: HTML, JS, fonts", "redeploys on every push"]],
    ["api", "rectangle", 620, 330, 400, 230, "#ffec99", ["API Gateway", "Supabase REST + Storage", "public anon key: read-only", "row-level security"]],
    ["pg", "ellipse", 1180, 250, 380, 240, "#d0bfff", ["Postgres", "snapshots table", "key = page URL → JSON"]],
    ["store", "rectangle", 1180, 550, 380, 170, "#d0bfff", ["Storage", "flowy: big files (public)", "state: journals (private)"]],
    ["cron", "rectangle", 40, 830, 360, 230, "#ffc9c9", ["Scheduler", "Cloudflare Worker cron", "every 15 min, Mon–Fri", "skips NSE holidays"]],
    ["svc", "rectangle", 620, 800, 520, 290, "#ffd8a8", ["Run Scan Service", "GitHub Actions: aitrader cloud", "live: ORB · GFS 15m · Smoothed RSI", "EMA scan · indices · picks", "daily 16:30: the board"]],
    ["cache", "rectangle", 660, 1170, 440, 120, "#e9ecef", ["Actions cache", "candles kept between runs"]],
    ["broker", "rectangle", 1700, 780, 400, 230, "#e9ecef", ["Broker: Groww API", "5-min candles · TOTP login", "market data only", "never places orders"]],
    ["yahoo", "rectangle", 1700, 1090, 400, 130, "#e9ecef", ["Yahoo Finance", "daily candles"]],
  ]
  // points are absolute; the first and last touch the shapes they connect
  const ARROWS = [
    ["a1", "client", "cdn", [[402, 350], [616, 190]], "① loads app"],
    ["a2", "client", "api", [[402, 445], [616, 445]], "② reads data"],
    ["a3", "api", "pg", [[1022, 405], [1182, 380]], "SELECT"],
    ["a4", "api", "store", [[1022, 500], [1176, 610]], "files"],
    ["a5", "cron", "svc", [[402, 945], [616, 945]], "③ starts job"],
    ["a6", "cron", "api", [[220, 826], [220, 690], [820, 690], [820, 564]], "closed today?", { dashed: true }],
    ["a7", "svc", "broker", [[1142, 885], [1696, 885]], "④ fetch candles (read-only)"],
    ["a8", "svc", "yahoo", [[1142, 1040], [1696, 1150]], "daily candles"],
    ["a9", "svc", "store", [[1000, 796], [1290, 724]], "⑤ files, journals"],
    ["a10", "svc", "pg", [[1142, 825], [1630, 825], [1630, 370], [1562, 370]], "⑤ upsert snapshots"],
    ["a11", "svc", "cache", [[880, 1094], [880, 1166]], "", { both: true }],
  ]
  const NOTES = [
    ["title", -40, 40, "Flowy · system design", 40, "#1e1e1e"],
    ["paper", 1700, 1250, "✗ no order API is ever called", 20, "#e03131"],
    ["cachelbl", 892, 1120, "restore / save", 16, "#1e1e1e"],
  ]

  let seed = 1000
  const next = () => (seed = (seed * 48271) % 2147483647)
  const base = (id, type, x, y, w, h) => ({
    id, type, x, y, width: w, height: h, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
    fillStyle: "hachure", strokeWidth: 2, strokeStyle: "solid", roughness: 1, opacity: 100, groupIds: [], frameId: null,
    roundness: null, seed: next(), version: 1, versionNonce: next(), isDeleted: false, boundElements: [], updated: 1796465723025,
    link: null, locked: false,
  })
  const textEl = (id, x, y, text, size, color, containerId) => {
    const lines = text.split("\n")
    const w = Math.max(...lines.map((l) => l.length)) * size * 0.55
    const h = lines.length * size * 1.25
    return {
      ...base(id, "text", x - (containerId ? w / 2 : 0), y - (containerId ? h / 2 : 0), w, h),
      strokeColor: color, text, originalText: text, fontSize: size, fontFamily: 5, textAlign: containerId ? "center" : "left",
      verticalAlign: containerId ? "middle" : "top", containerId: containerId ?? null, autoResize: true, lineHeight: 1.25, boundElements: null,
    }
  }
  const mid = (pts) => {
    const segs = pts.slice(1).map((p, i) => [pts[i], p, Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1])])
    let half = segs.reduce((a, s) => a + s[2], 0) / 2
    for (const [a, b, len] of segs) {
      if (half <= len) return [a[0] + ((b[0] - a[0]) * half) / len, a[1] + ((b[1] - a[1]) * half) / len]
      half -= len
    }
    return pts[0]
  }

  function elements() {
    seed = 1000
    const out = []
    const shapes = {}
    for (const [id, kind, x, y, w, h, fill, lines] of NODES) {
      const s = { ...base(id, kind, x, y, w, h), backgroundColor: fill, roundness: kind === "rectangle" ? { type: 3 } : { type: 2 } }
      shapes[id] = s
      out.push(s)
      const t = textEl(`${id}-text`, x + w / 2, y + h / 2, lines.join("\n"), 20, "#1e1e1e", id)
      s.boundElements.push({ id: t.id, type: "text" })
      out.push(t)
    }
    for (const [id, from, to, pts, label, o = {}] of ARROWS) {
      const [x0, y0] = pts[0]
      const a = {
        ...base(id, "arrow", x0, y0, Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0])),
          Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]))),
        strokeStyle: o.dashed ? "dashed" : "solid", roundness: pts.length > 2 ? null : { type: 2 },
        points: pts.map(([x, y]) => [x - x0, y - y0]), lastCommittedPoint: null,
        startBinding: { elementId: from, focus: 0, gap: 4 }, endBinding: { elementId: to, focus: 0, gap: 4 },
        startArrowhead: o.both ? "arrow" : null, endArrowhead: "arrow", elbowed: false,
      }
      shapes[from].boundElements.push({ id, type: "arrow" })
      shapes[to].boundElements.push({ id, type: "arrow" })
      out.push(a)
      if (label) {
        const [mx, my] = mid(pts)
        const t = textEl(`${id}-label`, mx, my, label, 16, "#1e1e1e", id)
        a.boundElements.push({ id: t.id, type: "text" })
        out.push(t)
      }
    }
    for (const [id, x, y, text, size, color] of NOTES) out.push(textEl(id, x, y, text, size, color))
    return out
  }

  const api = {
    NODES, ARROWS, NOTES, elements,
    clipboard: () => JSON.stringify({ type: "excalidraw/clipboard", elements: elements(), files: {} }),
    file: () => JSON.stringify({ type: "excalidraw", version: 2, source: "https://excalidraw.com", elements: elements(),
      appState: { viewBackgroundColor: "#ffffff", gridSize: 20 }, files: {} }, null, 1),
  }
  if (typeof module !== "undefined") module.exports = api
  globalThis.FLOWY = api
})()
