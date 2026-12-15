// lib/whatsapp/throttle.ts — the WhatsApp rate budget.
//
// Same ledger table as email (`send_counters`), different scopes:
//
//   scope "wa-hour"  bucket "2026-12-11T14"
//   scope "wa-day"   bucket "2026-12-11"
//
// Separate scopes rather than a shared counter, because the two channels have
// nothing to do with each other: 300 emails an hour and 1,000 WhatsApp
// messages a day are limits on different accounts, and spending one must not
// consume the other. The time-bucket arithmetic, the quiet-hours window and the
// atomic INSERT … ON DUPLICATE KEY UPDATE are all reused from
// lib/sending/throttle, so "what hour is it in Asia/Kolkata" has exactly one
// implementation.
//
// ---------------------------------------------------------------------------
// Why there is no per-domain cap, and what replaces it
// ---------------------------------------------------------------------------
// Email throttles per recipient DOMAIN to protect inbox placement at Gmail.
// WhatsApp has no domains: there is one recipient pool and one sending number,
// and the thing being protected is that number's quality rating. The analogous
// protection is the DAILY cap, which must stay under the WABA's messaging
// limit tier (1K / 10K / 100K unique recipients per rolling 24 hours). Going
// over does not queue — Meta rejects the sends, and a burst of rejections is
// itself a quality signal.
//
// `waMaxPerDay` is therefore not a politeness setting. It is the one number in
// Settings that has to agree with reality at Meta, which is why
// getPhoneNumberInfo() reports the tier on the Settings screen.

import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'
import {
  bumpCounter,
  dayBucket,
  hourBucket,
  inQuietHours,
  parseQuietHours,
  quietHoursEnd,
  readCounter,
  zonedParts,
  type QuietHours,
} from '@/lib/sending/throttle'

/** Scope values used in `send_counters.scope` for this channel. */
export const WA_COUNTER_SCOPE = {
  hour: 'wa-hour',
  day: 'wa-day',
} as const

export interface WaThrottle {
  delayMs: number
  maxPerHour: number
  maxPerDay: number
  maxAttempts: number
  quietHours: QuietHours | null
  timezone: string
  testMode: boolean
  testNumbers: string[]
}

/** Per-campaign overrides. The caps are deliberately not overridable. */
export interface WaThrottleOverrides {
  delayMs?: number
}

export async function getWaThrottle(): Promise<WaThrottle> {
  const [delayMs, maxPerHour, maxPerDay, maxAttempts, quietHours, timezone, testMode, testNumbers] = await Promise.all([
    getSetting('waDelayMs'),
    getSetting('waMaxPerHour'),
    getSetting('waMaxPerDay'),
    getSetting('waMaxAttempts'),
    getSetting('waQuietHours'),
    // Shared with email on purpose: "what time is it here" is a property of the
    // business, not of a channel.
    getSetting('sendTimezone'),
    getSetting('waTestMode'),
    getSetting('waTestNumbers'),
  ])

  return {
    delayMs: Math.max(0, delayMs),
    maxPerHour: maxPerHour > 0 ? maxPerHour : Number.POSITIVE_INFINITY,
    maxPerDay: maxPerDay > 0 ? maxPerDay : Number.POSITIVE_INFINITY,
    maxAttempts: Math.max(1, maxAttempts),
    quietHours: parseQuietHours(quietHours),
    timezone: validZone(timezone),
    testMode,
    testNumbers: testNumbers.map((n) => n.trim()).filter(Boolean),
  }
}

function validZone(tz: string): string {
  const candidate = tz.trim()
  if (candidate === '') return 'UTC'
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: candidate })
    return candidate
  } catch {
    return 'UTC'
  }
}

export function withWaOverrides(throttle: WaThrottle, overrides: unknown): WaThrottle {
  if (!overrides || typeof overrides !== 'object') return throttle
  const o = overrides as WaThrottleOverrides
  return {
    ...throttle,
    delayMs: typeof o.delayMs === 'number' && o.delayMs >= 0 ? o.delayMs : throttle.delayMs,
  }
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

/** Record one accepted message against the hour and day budgets. */
export async function recordWaSend(throttle: WaThrottle, now = new Date()): Promise<void> {
  await Promise.all([
    bumpCounter(WA_COUNTER_SCOPE.hour, hourBucket(now, throttle.timezone)),
    bumpCounter(WA_COUNTER_SCOPE.day, dayBucket(now, throttle.timezone)),
  ])
}

export type WaBudgetBlock = 'quiet-hours' | 'hourly-cap' | 'daily-cap'

export interface WaBudget {
  allowed: number
  blockedBy?: WaBudgetBlock
  sentThisHour: number
  sentToday: number
  retryAt?: Date
}

function nextHourBoundary(now: Date): Date {
  const d = new Date(now)
  d.setTime(d.getTime() + 3_600_000)
  d.setMinutes(0, 0, 0)
  return d
}

export async function getWaBudget(throttle: WaThrottle, now = new Date()): Promise<WaBudget> {
  const [sentThisHour, sentToday] = await Promise.all([
    readCounter(WA_COUNTER_SCOPE.hour, hourBucket(now, throttle.timezone)),
    readCounter(WA_COUNTER_SCOPE.day, dayBucket(now, throttle.timezone)),
  ])

  if (inQuietHours(throttle, now)) {
    return { allowed: 0, blockedBy: 'quiet-hours', sentThisHour, sentToday, retryAt: quietHoursEnd(throttle, now) ?? undefined }
  }

  const dayLeft = throttle.maxPerDay - sentToday
  const hourLeft = throttle.maxPerHour - sentThisHour

  if (dayLeft <= 0) {
    const midnight = new Date(now)
    midnight.setTime(midnight.getTime() + 86_400_000)
    return { allowed: 0, blockedBy: 'daily-cap', sentThisHour, sentToday, retryAt: midnight }
  }
  if (hourLeft <= 0) {
    return { allowed: 0, blockedBy: 'hourly-cap', sentThisHour, sentToday, retryAt: nextHourBoundary(now) }
  }

  return { allowed: Math.min(hourLeft, dayLeft), sentThisHour, sentToday }
}

export interface WaCounterRow {
  scope: string
  bucket: string
  count: number
}

export async function currentWaCounters(throttle: WaThrottle, now = new Date()): Promise<WaCounterRow[]> {
  return prisma.sendCounter.findMany({
    where: {
      OR: [
        { scope: WA_COUNTER_SCOPE.hour, bucket: hourBucket(now, throttle.timezone) },
        { scope: WA_COUNTER_SCOPE.day, bucket: dayBucket(now, throttle.timezone) },
      ],
    },
    select: { scope: true, bucket: true, count: true },
  })
}

// ---------------------------------------------------------------------------
// Estimated completion
// ---------------------------------------------------------------------------

export interface WaCompletionEstimate {
  finishesAt: Date | null
  ratePerHour: number
  truncated: boolean
}

const ESTIMATE_HORIZON_HOURS = 24 * 90

/**
 * Walk forward hour by hour, spending each hour's capacity, so the estimate
 * honours the delay, the hourly cap, the daily cap and quiet hours together.
 *
 * The same shape as the email estimate, and for the same reason: remaining/rate
 * is wrong by hours as soon as a quiet window or a daily cap is involved, and
 * the number is shown to someone deciding whether to press send.
 */
export function estimateWaCompletion(
  remaining: number,
  throttle: WaThrottle,
  options: { from?: Date; sentThisHour?: number; sentToday?: number } = {}
): WaCompletionEstimate {
  const from = options.from ?? new Date()
  const perHourByDelay = throttle.delayMs > 0 ? Math.floor(3_600_000 / throttle.delayMs) : Number.POSITIVE_INFINITY
  const ratePerHour = Math.min(perHourByDelay, throttle.maxPerHour, throttle.maxPerDay)

  if (remaining <= 0) return { finishesAt: from, ratePerHour, truncated: false }
  if (ratePerHour <= 0) return { finishesAt: null, ratePerHour: 0, truncated: false }

  let left = remaining
  let cursor = new Date(from)
  let hourUsed = options.sentThisHour ?? 0
  let dayUsed = options.sentToday ?? 0
  let currentDay = dayBucket(cursor, throttle.timezone)
  let currentHour = hourBucket(cursor, throttle.timezone)

  for (let i = 0; i < ESTIMATE_HORIZON_HOURS && left > 0; i++) {
    const hourKey = hourBucket(cursor, throttle.timezone)
    const dayKey = dayBucket(cursor, throttle.timezone)
    if (dayKey !== currentDay) {
      currentDay = dayKey
      dayUsed = 0
    }
    if (hourKey !== currentHour) {
      currentHour = hourKey
      hourUsed = 0
    }

    if (!inQuietHours(throttle, cursor)) {
      const minuteOffset = i === 0 ? zonedParts(cursor, throttle.timezone).minute : 0
      const fraction = (60 - minuteOffset) / 60
      const capacity = Math.min(
        Math.floor(perHourByDelay * fraction),
        throttle.maxPerHour - hourUsed,
        throttle.maxPerDay - dayUsed
      )
      if (capacity > 0) {
        const spend = Math.min(capacity, left)
        left -= spend
        hourUsed += spend
        dayUsed += spend
        if (left === 0) {
          const perMessage = throttle.delayMs > 0 ? throttle.delayMs : 0
          return { finishesAt: new Date(cursor.getTime() + spend * perMessage), ratePerHour, truncated: false }
        }
      }
    }

    const next = new Date(cursor.getTime() + 3_600_000)
    next.setTime(next.getTime() - zonedParts(next, throttle.timezone).minute * 60_000)
    next.setSeconds(0, 0)
    cursor = next
  }

  return left > 0 ? { finishesAt: null, ratePerHour, truncated: true } : { finishesAt: cursor, ratePerHour, truncated: false }
}
