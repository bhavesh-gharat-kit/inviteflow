// lib/cron-auth.ts — the CRON_SECRET check shared by every /api/cron/* route.
//
// These endpoints send or enqueue email, so the secret is compared in constant
// time and the route refuses to run at all when it is unset. There is no
// fallback to "allow if no secret configured".

import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  // timingSafeEqual throws on a length mismatch, which would itself leak the
  // length; compare against a same-length buffer and fold the result in.
  if (left.length !== right.length) {
    timingSafeEqual(left, left)
    return false
  }
  return timingSafeEqual(left, right)
}

/** null = authorised; otherwise the response to return. */
export function authoriseCron(req: Request): NextResponse | null {
  const expected = process.env.CRON_SECRET?.trim()
  if (!expected) {
    console.error('[cron] refused: CRON_SECRET is not set')
    return NextResponse.json({ error: 'CRON_SECRET is not configured on this deployment' }, { status: 503 })
  }

  // Vercel Cron sends Authorization: Bearer <CRON_SECRET>; an external pinger
  // is usually easier to configure with a plain header.
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const provided = req.headers.get('x-cron-secret') ?? bearer ?? ''

  if (!provided || !constantTimeEqual(provided, expected)) {
    console.warn('[cron] rejected a cron request with a missing or wrong secret')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return null
}

