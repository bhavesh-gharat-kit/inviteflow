// POST|GET /api/cron/wa-dispatch — the serverless WhatsApp runner.
//
// The WhatsApp half of the pair, and the same shape as /api/cron/dispatch:
// identical sending to scripts/worker.ts because both are thin wrappers over
// dispatchWaChunk(). One invocation sends a bounded chunk and returns a
// summary; the next picks up whatever is left.
//
//   curl -X POST https://host/api/cron/wa-dispatch -H "x-cron-secret: $CRON_SECRET"
//
// Safe to call concurrently: the claim is a single atomic UPDATE, so two
// invocations come away with disjoint rows.

import { NextResponse } from 'next/server'
import { authoriseCron } from '@/lib/cron-auth'
import { describeWaDispatch, dispatchWaChunk } from '@/lib/whatsapp/dispatcher'

export const maxDuration = 60
const BUDGET_MS = 50_000

async function handle(req: Request): Promise<NextResponse> {
  const denied = authoriseCron(req)
  if (denied) return denied

  const url = new URL(req.url)
  const campaignId = url.searchParams.get('campaignId') ?? undefined
  const budgetMs = Math.min(BUDGET_MS, Number.parseInt(url.searchParams.get('budgetMs') ?? '', 10) || BUDGET_MS)

  const result = await dispatchWaChunk({ budgetMs, campaignId })
  console.info(`[cron] wa ${describeWaDispatch(result)}`)

  return NextResponse.json({ ok: true, runner: 'cron', channel: 'whatsapp', budgetMs, ...result })
}

export async function POST(req: Request) {
  return handle(req)
}

/** GET as well, because most external pingers only issue GETs. */
export async function GET(req: Request) {
  return handle(req)
}
