// Flowy's clock (paper only). Every 15 minutes on weekdays Cloudflare calls scheduled(); in IST this starts:
//   live   09:15–11:30 every 15 min (new ORB ideas), then every 30 min to 15:15 (tracking open paper trades)
//   daily  16:30 (the daily board, after the close)
// It only asks GitHub to run .github/workflows/jobs.yml; the work happens there.
// Nothing runs on weekends, on the NSE holidays below, or after a job marked today closed (no candles by 09:45:
// a holiday this list missed; server/aitrader/cloud.py session_closed).
// Nothing runs either while the droplet's publisher (server/aitrader/publisher.py) is alive: it does the same jobs
// every 5 minutes and saves a heartbeat every 5. If its heartbeat is older than 15 minutes, this clock takes over.

// NSE equity trading holidays on weekdays (IST dates). 2027: only the dates every published list agrees on; add the
// rest from NSE's official circular (nseindia.com → Holidays) when it is out, usually in December.
export const HOLIDAYS = new Set([
  "2026-12-25", // Christmas
  "2027-01-26", // Republic Day
  "2027-03-26", // Good Friday
  "2027-10-29", // Diwali (Laxmi Pujan)
])

export const istDay = (date) => new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10)

export function jobFor(date) {
  const ist = new Date(date.getTime() + 330 * 60_000) // UTC → IST
  const day = ist.getUTCDay()
  if (day === 0 || day === 6 || HOLIDAYS.has(istDay(date))) return null
  const m = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  const at = (h, min) => h * 60 + min
  if (m >= at(9, 15) && m <= at(11, 30)) return "live"
  if (m > at(11, 30) && m <= at(15, 15) && m % 30 === 0) return "live"
  if (m === at(15, 15)) return "live"
  if (m === at(16, 30)) return "daily"
  return null
}

async function dispatch(env, job) {
  const r = await fetch(`https://api.github.com/repos/${env.REPO}/actions/workflows/${env.WORKFLOW}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${(env.GITHUB_TOKEN || "").trim()}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "flowy-clock",
    },
    body: JSON.stringify({ ref: "main", inputs: { job } }),
  })
  if (r.status !== 204) throw new Error(`GitHub ${r.status}: ${(await r.text()).slice(0, 300)}`)
}

/** True when a job marked today closed in Supabase. Any failure → false (better one run too many than a lost day). */
async function closedToday(env, date) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return false
  try {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/snapshots?select=data&key=eq.clock:closed`, {
      headers: { apikey: env.SUPABASE_ANON_KEY },
    })
    const rows = r.ok ? await r.json() : []
    return rows[0]?.data?.day === istDay(date)
  } catch {
    return false
  }
}

export const BEAT_FRESH_MS = 15 * 60_000

/** True when the publisher's heartbeat ("clock:publisher") is under 15 minutes old at `date`. */
export function beatFresh(at, date) {
  const t = Date.parse(at ?? "")
  return Number.isFinite(t) && date.getTime() - t >= -60_000 && date.getTime() - t < BEAT_FRESH_MS
}

/** The droplet's publisher is running. Any failure → false (the cloud job runs: better twice than not at all). */
async function publisherAlive(env, date) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return false
  try {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/snapshots?select=data&key=eq.clock:publisher`, {
      headers: { apikey: env.SUPABASE_ANON_KEY },
    })
    const rows = r.ok ? await r.json() : []
    return beatFresh(rows[0]?.data?.at, date)
  } catch {
    return false
  }
}

export default {
  async scheduled(event, env, ctx) {
    const when = new Date(event.scheduledTime)
    const job = env.FORCE_JOB || jobFor(when) // FORCE_JOB: only for a one-off test deploy
    if (!job) return
    ctx.waitUntil(
      (async () => {
        if (!env.FORCE_JOB && (await closedToday(env, when))) return
        if (!env.FORCE_JOB && (await publisherAlive(env, when))) return // the droplet does it
        await dispatch(env, job)
      })(),
    )
  },
  // GET / shows what the clock would do now; nothing is started from the web
  async fetch() {
    const now = new Date()
    return Response.json({ now: now.toISOString(), job_now: jobFor(now) })
  },
}
