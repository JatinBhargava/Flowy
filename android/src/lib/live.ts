// copied from the website by scripts/strings.mjs (npm run strings): do not edit
/*
 * Live prices from Groww's streaming feed, pushed by the droplet (server/aitrader/live_px.py) on Supabase Realtime every
 * second in market hours (user, 24 Dec 2026: "breakout board and momentum and index also use groww live feed? not 20sec
 * pulse"). Without supabase-js: Realtime's own protocol over a WebSocket, which browsers and phones have built in. One
 * socket for every listener on a page; it opens again by itself, waiting longer each time. The 20-second snapshot stays
 * underneath: each stock's live price is laid over it only when it is newer. The app copies this file
 * (android/scripts/strings.mjs).
 */
export type Px = Record<string, [number, number, number]>
/** What the droplet sends: the prices that changed (everything when `full`), [last, day high, day low]. */
export interface LiveMsg {
  day: string
  at: string
  px: Px
  full?: boolean
  feed?: boolean
}
/** The messages of the day folded together, with the time of each stock's latest. */
export interface Live {
  day: string
  at: string
  px: Px
  t: Record<string, string>
}

export const CHANNEL = "live-prices"
export const EVENT = "px"

type Fn = (m: LiveMsg) => void
interface Conn {
  ws: WebSocket | null
  subs: Set<Fn>
  ref: number
  beat?: ReturnType<typeof setInterval>
  retry?: ReturnType<typeof setTimeout>
  wait: number
}
const conns = new Map<string, Conn>()

/** Listens to the channel's messages until the returned function is called. */
export function listen(base: string, key: string, on: Fn): () => void {
  const id = `${base} ${key}`
  let c = conns.get(id)
  if (!c) {
    c = { ws: null, subs: new Set(), ref: 0, wait: 1000 }
    conns.set(id, c)
  }
  const conn = c
  conn.subs.add(on)
  const send = (o: object) => {
    if (conn.ws?.readyState === 1) conn.ws.send(JSON.stringify({ ...o, ref: String(++conn.ref) }))
  }
  const open = () => {
    if (!conn.subs.size || conn.ws) return
    const ws = new WebSocket(`${base.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${encodeURIComponent(key)}&vsn=1.0.0`)
    conn.ws = ws
    ws.onopen = () => {
      conn.wait = 1000
      send({ topic: `realtime:${CHANNEL}`, event: "phx_join", payload: { config: { broadcast: { self: false }, presence: { key: "" }, private: false } } })
      conn.beat = setInterval(() => send({ topic: "phoenix", event: "heartbeat", payload: {} }), 25_000)
    }
    ws.onmessage = (e) => {
      try {
        const j = JSON.parse(String(e.data))
        if (j.event === "broadcast" && j.payload?.event === EVENT && j.payload.payload?.px) conn.subs.forEach((f) => f(j.payload.payload as LiveMsg))
      } catch {
        /* not ours */
      }
    }
    ws.onclose = () => {
      clearInterval(conn.beat)
      conn.ws = null
      if (conn.subs.size) {
        conn.retry = setTimeout(open, conn.wait)
        conn.wait = Math.min(conn.wait * 2, 30_000)
      }
    }
    ws.onerror = () => ws.close()
  }
  open()
  return () => {
    conn.subs.delete(on)
    if (!conn.subs.size) {
      clearTimeout(conn.retry)
      clearInterval(conn.beat)
      const ws = conn.ws
      conn.ws = null
      ws?.close()
      conns.delete(id)
    }
  }
}

/** One more message on top of the day's. */
export function fold(prev: Live | undefined, m: LiveMsg): Live {
  const t = Object.fromEntries(Object.keys(m.px).map((s) => [s, m.at]))
  if (!prev || prev.day !== m.day) return { day: m.day, at: m.at, px: m.px, t }
  return { day: m.day, at: m.at > prev.at ? m.at : prev.at, px: { ...prev.px, ...m.px }, t: { ...prev.t, ...t } }
}

/** The snapshot with each live price laid over it that is newer than the snapshot. */
export function overlay<P extends { day: string; at: string; px: Px }>(snap: P | undefined, live: Live | undefined): P | undefined {
  if (!snap || !live || live.day !== snap.day || live.at <= snap.at) return snap
  const px = { ...snap.px }
  for (const s in live.px) if (live.t[s] > snap.at) px[s] = live.px[s]
  return { ...snap, at: live.at, px }
}
