// lib/whatsapp/status.ts — the WhatsApp message lifecycle, and Meta's errors.
//
// Two small things that both the dispatcher and the webhook need, kept apart
// from either so they cannot drift:
//
//   waStatusRank()   the lifecycle order, so a status never goes backwards
//   classifyWaError() Meta's numeric error codes → retry / fail / stop
//
// ---------------------------------------------------------------------------
// Why a rank, and not just "write what the webhook said"
// ---------------------------------------------------------------------------
// Webhook events are not ordered and not unique. Meta retries any callback it
// did not get a 200 for, batches several statuses into one POST, and makes no
// promise about the order they arrive in — a `read` can and does land before
// the `delivered` for the same message. Writing each event as it arrives would
// therefore let a message that has been read fall back to "delivered", and the
// campaign's own figures would move backwards while somebody was watching them.
//
// So status is only ever advanced: DELIVERED may overwrite SENT, READ may
// overwrite either, and nothing overwrites a terminal state. FAILED is the one
// exception to "later wins" — see below.

import { WaMessageStatus } from '@prisma/client'

/**
 * Lifecycle order. A higher rank may replace a lower one; the reverse is
 * ignored.
 *
 * FAILED sits ABOVE READ deliberately. A message can be accepted (SENT) and
 * then fail permanently — the handset was never reachable, the user blocked the
 * number — and that failure is the most important thing about it, so it must
 * not be lost to a `delivered` callback that happens to arrive afterwards.
 * SKIPPED is terminal in the same way: it is a decision this app made, and no
 * callback from Meta can un-make it.
 */
const RANK: Record<WaMessageStatus, number> = {
  PENDING: 0,
  CLAIMED: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
  FAILED: 5,
  SKIPPED: 6,
}

export function waStatusRank(status: WaMessageStatus): number {
  return RANK[status] ?? 0
}

/** May `next` replace `current`? */
export function canAdvance(current: WaMessageStatus, next: WaMessageStatus): boolean {
  return waStatusRank(next) > waStatusRank(current)
}

/** Meta's webhook status strings → ours. Unknown strings are ignored, not guessed. */
export function parseWebhookStatus(value: string): WaMessageStatus | null {
  switch (value.toLowerCase()) {
    case 'sent':
      return WaMessageStatus.SENT
    case 'delivered':
      return WaMessageStatus.DELIVERED
    case 'read':
      return WaMessageStatus.READ
    case 'failed':
      return WaMessageStatus.FAILED
    // "deleted" exists and means the sender deleted it; there is nothing
    // sensible to record and pretending it failed would be wrong.
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

export interface WaClassified {
  /** Worth another attempt after a backoff. */
  retryable: boolean
  /**
   * This chunk must stop. Not "this message failed" but "every further send
   * would fail the same way" — an expired token, a paused template, a
   * de-registered number. Sending 400 more messages into that is pure waste.
   */
  fatal: boolean
  /**
   * The recipient cannot receive WhatsApp at all. Added to the opt-out list as
   * UNDELIVERABLE, because every further attempt costs money and pushes the
   * number's quality rating down for a message that cannot arrive.
   */
  undeliverable: boolean
  reason: string
}

/**
 * Meta's error codes, grouped by what a sender should DO about them.
 *
 * Classified on the CODE, never the message text: the text is localised,
 * reworded between API versions, and occasionally just prose. Codes are from
 * the Cloud API error reference; anything unlisted falls through to "retryable
 * but bounded by maxAttempts", which is the safe default — a permanent failure
 * misread as retryable costs two extra attempts, while a transient one misread
 * as permanent silently drops a recipient.
 */

/** Transient: rate limits, capacity, unknown internal errors. */
const RETRYABLE = new Set([
  0, // AuthException / unknown, often transient at the edge
  1, // API unknown
  2, // API service — Meta is having a bad minute
  4, // too many calls (app-level rate limit)
  80007, // rate limit hit
  130429, // Cloud API message throughput reached
  131000, // something went wrong (Meta's own catch-all)
  131016, // service unavailable
  131053, // media upload error
  133016, // too many registration attempts (not a send, but transient)
])

/** The whole chunk must stop: credentials, the number, or the template. */
const FATAL = new Set([
  190, // access token expired / invalid
  3, // capability or permission missing
  10, // permission denied
  200, // permission error
  368, // temporarily blocked for policy violations
  131031, // account has been locked
  131042, // business eligibility: payment issue
  132000, // template param count mismatch — the TEMPLATE is wrong, not this row
  132001, // template does not exist / not approved in this language
  132005, // template text too long after translation
  132007, // template format policy violation
  132012, // template parameter format mismatch
  132015, // template is paused
  132016, // template is disabled
  133010, // phone number not registered
  133005, // two-step verification pin mismatch
])

/** This recipient cannot receive the message, now or later. */
const UNDELIVERABLE = new Set([
  131026, // message undeliverable — commonly "not a WhatsApp user"
  131051, // unsupported message type for this recipient
  131052, // media download error at the recipient
])

/**
 * Per-user marketing frequency limits. Meta refuses to deliver more marketing
 * to this particular person right now, as "healthy ecosystem engagement".
 * Retrying would be both futile and exactly the behaviour the limit exists to
 * discourage, so the row is skipped rather than failed or retried.
 */
const PER_USER_LIMIT = new Set([
  131049, // not delivered to maintain healthy ecosystem engagement
  471, // same, older code
])

export interface WaErrorShape {
  code?: number | null
  httpStatus?: number
  describe?: () => string
  message?: string
}

export function classifyWaError(err: unknown): WaClassified & { perUserLimit: boolean } {
  const e = err as WaErrorShape
  const reason = typeof e?.describe === 'function' ? e.describe() : (e?.message ?? String(err))
  const code = typeof e?.code === 'number' ? e.code : null
  const http = typeof e?.httpStatus === 'number' ? e.httpStatus : null

  if (code !== null) {
    if (FATAL.has(code)) return { retryable: false, fatal: true, undeliverable: false, perUserLimit: false, reason }
    if (UNDELIVERABLE.has(code)) return { retryable: false, fatal: false, undeliverable: true, perUserLimit: false, reason }
    if (PER_USER_LIMIT.has(code)) return { retryable: false, fatal: false, undeliverable: false, perUserLimit: true, reason }
    if (RETRYABLE.has(code)) return { retryable: true, fatal: false, undeliverable: false, perUserLimit: false, reason }
  }

  // HTTP shape, when there is no code to go on.
  // 0 is this app's marker for a transport failure (DNS, TLS, timeout).
  if (http === 0 || http === 429 || (http !== null && http >= 500)) {
    return { retryable: true, fatal: false, undeliverable: false, perUserLimit: false, reason }
  }
  if (http === 401 || http === 403) {
    return { retryable: false, fatal: true, undeliverable: false, perUserLimit: false, reason }
  }

  return { retryable: true, fatal: false, undeliverable: false, perUserLimit: false, reason }
}

/** Human wording for a failure code, for the failures list on the campaign screen. */
export function describeWaCode(code: number | null | undefined): string | null {
  switch (code) {
    case 131026:
      return 'not a WhatsApp user, or cannot receive messages'
    case 131049:
    case 471:
      return 'Meta is limiting marketing messages to this person right now'
    case 132001:
      return 'the template does not exist or is not approved in this language'
    case 132000:
      return 'the template’s parameter count does not match'
    case 132015:
      return 'the template is paused at Meta'
    case 132016:
      return 'the template is disabled at Meta'
    case 130429:
    case 80007:
    case 4:
      return 'rate limited by Meta'
    case 190:
      return 'the access token has expired'
    case 133010:
      return 'the sending number is not registered'
    default:
      return null
  }
}
