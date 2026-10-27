// lib/events/rate-limit.ts — fixed-window rate limiting for the public RSVP endpoint.
//
// The RSVP submit route is the first endpoint in this app that a stranger can
// POST to. Two limits apply to every request, and BOTH have to pass:
//
//   per token   one invitee hammering their own link (or a script that got
//               hold of one) cannot churn the row, the uploads or the
//               confirmation mails
//   per IP      one source cannot grind through many tokens, which is the
//               shape a token-guessing attempt would have
//
// Fixed windows rather than a sliding log: the window is encoded in the primary
// key, so a hit is one INSERT … ON DUPLICATE KEY UPDATE (atomic in MySQL, no
// lost increments under concurrency) and expiry needs no cron — an old bucket
// is simply a key nothing writes to again. A burst can straddle a boundary and
// see up to 2× the limit; at these numbers that does not matter.
//
// The store is the `rate_limits` table, deliberately NOT `send_counters`: that
// one is the campaign rate budget and the dispatcher reads every row in its
// scopes, so public-request counters in it would corrupt the send caps.

import { prisma } from '@/lib/prisma'

export const RSVP_LIMITS = {
  /** Submissions per token. An invitee may legitimately change their answer a few times. */
  token: { limit: 10, windowMs: 10 * 60_000 },
  /** Submissions per source address. One college office behind one NAT still fits. */
  ip: { limit: 40, windowMs: 10 * 60_000 },
  /** Page views per source address — much looser; a GET writes nothing but a VIEWED flag. */
  view: { limit: 300, windowMs: 10 * 60_000 },
} as const

export type RateLimitScope = keyof typeof RSVP_LIMITS

export interface RateLimitResult {
  ok: boolean
  /** Seconds until the current window closes — what a Retry-After header wants. */
  retryAfter: number
}

const ALLOW: RateLimitResult = { ok: true, retryAfter: 0 }

/**
 * Count one hit and say whether it is allowed.
 *
 * `key` is hashed into the bucket, never returned anywhere. An IP is personal
 * data, so it is truncated to 180 characters and lives only until its window
 * is swept (`sweep()` below); nothing else reads this table.
 *
 * A database failure ALLOWS the request. A rate limiter is a guard rail, not an
 * authorisation check — the token in the path is the authorisation — and
 * failing closed would turn a database hiccup into "nobody can RSVP".
 */
export async function hit(scope: RateLimitScope, key: string, now = Date.now()): Promise<RateLimitResult> {
  const { limit, windowMs } = RSVP_LIMITS[scope]
  if (!key) return ALLOW

  const window = Math.floor(now / windowMs)
  const bucket = `${key.slice(0, 180)}|${window}`

  try {
    // One statement: insert at 1, or add 1 to whatever is there. The row's
    // count after this statement is this request's position in the window.
    await prisma.$executeRaw`
      INSERT INTO rate_limits (scope, bucket, count, updated_at)
      VALUES (${scope}, ${bucket}, 1, UTC_TIMESTAMP(3))
      ON DUPLICATE KEY UPDATE count = count + 1, updated_at = UTC_TIMESTAMP(3)
    `
    const row = await prisma.rateLimit.findUnique({
      where: { scope_bucket: { scope, bucket } },
      select: { count: true },
    })
    const count = row?.count ?? 1
    if (count <= limit) return ALLOW

    const retryAfter = Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000))
    return { ok: false, retryAfter }
  } catch (err) {
    console.error('[rate-limit] check failed, allowing the request:', err instanceof Error ? err.message : err)
    return ALLOW
  }
}

/**
 * Drop buckets whose window closed long ago.
 *
 * Called opportunistically from the submit path rather than from a cron job, so
 * the table self-maintains on both a VPS and a serverless host. Best effort:
 * the caller never waits for it and never fails because of it.
 */
export async function sweep(olderThanMs = 24 * 60 * 60_000): Promise<void> {
  try {
    await prisma.rateLimit.deleteMany({ where: { updatedAt: { lt: new Date(Date.now() - olderThanMs) } } })
  } catch (err) {
    console.error('[rate-limit] sweep failed:', err instanceof Error ? err.message : err)
  }
}
