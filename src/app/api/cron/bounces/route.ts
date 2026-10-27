// POST|GET /api/cron/bounces — the IMAP bounce poller, serverless runner.
//
// The third of the trio, and the same shape as /api/cron/dispatch and
// /api/cron/sequences: a thin wrapper over one shared function, so a VPS worker
// and a Vercel cron cannot drift apart. It reads the sending mailbox, records
// what bounced, and suppresses the addresses it can prove are dead. It sends
// nothing.
//
//   curl -X POST https://host/api/cron/bounces -H "x-cron-secret: $CRON_SECRET"
//
// Every five minutes is plenty — a bounce report arrives minutes to hours after
// the send, so a faster schedule only adds IMAP logins. On Vercel's Hobby plan
// cron runs once a DAY, which for bounces is merely late rather than useless
// (unlike sending); see docs/RUNBOOK.md.
//
// Safe to call concurrently or twice in a row: the UID cursor bounds the work
// and every Bounce row is keyed on a fingerprint, so a re-read records nothing
// twice. Two overlapping runs do duplicate the IMAP fetch, which is wasted
// bandwidth and nothing worse.

import { NextResponse } from 'next/server'
import { authoriseCron } from '@/lib/cron-auth'
import { describePoll, pollBounces } from '@/lib/bounces/poller'

export const maxDuration = 60
const BUDGET_MS = 45_000

async function handle(req: Request): Promise<NextResponse> {
  const denied = authoriseCron(req)
  if (denied) return denied

  const url = new URL(req.url)
  const budgetMs = Math.min(BUDGET_MS, Number.parseInt(url.searchParams.get('budgetMs') ?? '', 10) || BUDGET_MS)
  const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '', 10)

  const result = await pollBounces({
    budgetMs,
    ...(Number.isFinite(limitParam) && limitParam > 0 ? { limit: Math.min(1000, limitParam) } : {}),
  })
  console.info(`[cron] ${describePoll(result)}`)

  // 200 even for 'imap-error': the request itself was handled, and an external
  // pinger that retries on a 5xx would hammer a mail server that is already
  // refusing us. The stop reason and the error text are in the body, and the
  // same error is on the MailboxCursor row for the Reports screen to show.
  return NextResponse.json({ ok: result.stop !== 'imap-error', runner: 'cron', budgetMs, ...result })
}

export async function POST(req: Request) {
  return handle(req)
}

/** GET as well, because most external pingers only issue GETs. */
export async function GET(req: Request) {
  return handle(req)
}
