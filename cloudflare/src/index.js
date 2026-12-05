// Flowy's clock (paper only). Every 15 minutes on weekdays Cloudflare calls scheduled(); in IST this starts:
//   live   09:15–11:30 every 15 min (new ORB ideas), then every 30 min to 15:15 (tracking open paper trades)
//   daily  16:30 (the daily board, after the close)
// It only asks GitHub to run .github/workflows/jobs.yml; the work happens there.

export function jobFor(date) {
  const ist = new Date(date.getTime() + 330 * 60_000) // UTC → IST
  const day = ist.getUTCDay()
  if (day === 0 || day === 6) return null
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

export default {
  async scheduled(event, env, ctx) {
    const job = env.FORCE_JOB || jobFor(new Date(event.scheduledTime)) // FORCE_JOB: only for a one-off test deploy
    if (job) ctx.waitUntil(dispatch(env, job))
  },
  // GET / shows what the clock would do now; nothing is started from the web
  async fetch() {
    const now = new Date()
    return Response.json({ now: now.toISOString(), job_now: jobFor(now) })
  },
}
