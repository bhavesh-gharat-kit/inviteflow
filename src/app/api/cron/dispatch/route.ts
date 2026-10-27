// POST|GET /api/cron/dispatch — the serverless runner.
//
// The other half of the pair: identical sending to scripts/worker.ts, because
// both are thin wrappers over the same dispatchChunk(). Here the time budget is
// the constraint rather than a loop — one invocation sends a bounded chunk and
// returns a summary, and the next invocation picks up whatever is left.
//
// Who calls it:
//   • Vercel Cron (needs Pro for per-minute; Hobby runs cron once a DAY, which
//     is useless for sending — see docs/PLAN.md section 4).
//   • Any external pinger — cron-job.org, UptimeRobot, a VPS crontab:
//       curl -X POST https://host/api/cron/dispatch -H "x-cron-secret: $CRON_SECRET"
//
// Authentication is the CRON_SECRET header, NOT a session: this endpoint sends
// email, so it is compared in constant time and refuses to run at all if the
// secret is unset. There is no fallback to "allow if no secret configured".

import { NextResponse } from 'next/server'
import { authoriseCron } from '@/lib/cron-auth'
import { describeDispatch, dispatchChunk } from '@/lib/sending/dispatcher'

/**
 * Vercel's Pro ceiling. The budget below leaves ~10s of headroom so the chunk
 * always finishes and returns its summary rather than being killed mid-send
 * (a killed invocation is survivable — its claims go stale and are reclaimed —
 * but it loses the summary and wastes the remaining delay).
 */
export const maxDuration = 60
const BUDGET_MS = 50_000

async function handle(req: Request): Promise<NextResponse> {
  const denied = authoriseCron(req)
  if (denied) return denied

  const url = new URL(req.url)
  const campaignId = url.searchParams.get('campaignId') ?? undefined
  const budgetMs = Math.min(BUDGET_MS, Number.parseInt(url.searchParams.get('budgetMs') ?? '', 10) || BUDGET_MS)

  const result = await dispatchChunk({ budgetMs, campaignId, runnerId: undefined })
  console.info(`[cron] ${describeDispatch(result)}`)

  return NextResponse.json({ ok: true, runner: 'cron', budgetMs, ...result })
}

export async function POST(req: Request) {
  return handle(req)
}

/** GET as well, because most external pingers only issue GETs. */
export async function GET(req: Request) {
  return handle(req)
}
