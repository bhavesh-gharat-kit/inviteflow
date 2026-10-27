// POST|GET /api/cron/sequences — the follow-up evaluator, serverless runner.
//
// The sibling of /api/cron/dispatch and the same shape: a thin wrapper over one
// shared function (runSequences), so a VPS worker and a Vercel cron cannot
// drift apart. It ENQUEUES Message rows and sends nothing; /api/cron/dispatch
// (or the worker) sends them, honouring quiet hours and the throttle.
//
//   curl -X POST https://host/api/cron/sequences -H "x-cron-secret: $CRON_SECRET"
//
// Once a minute is plenty; nightly also works, it just makes reminders late.
// Safe to call concurrently or twice in a row — see lib/sequences/evaluator.ts.

import { NextResponse } from 'next/server'
import { authoriseCron } from '@/lib/cron-auth'
import { describeSequenceRun, runSequences } from '@/lib/sequences/evaluator'

export const maxDuration = 60
const BUDGET_MS = 45_000

async function handle(req: Request): Promise<NextResponse> {
  const denied = authoriseCron(req)
  if (denied) return denied

  const url = new URL(req.url)
  const budgetMs = Math.min(BUDGET_MS, Number.parseInt(url.searchParams.get('budgetMs') ?? '', 10) || BUDGET_MS)
  const result = await runSequences({ budgetMs, sequenceId: url.searchParams.get('sequenceId') ?? undefined })
  console.info(`[cron] ${describeSequenceRun(result)}`)
  return NextResponse.json({ ok: true, runner: 'cron', budgetMs, ...result })
}

export async function POST(req: Request) {
  return handle(req)
}

/** GET as well, because most external pingers only issue GETs. */
export async function GET(req: Request) {
  return handle(req)
}
