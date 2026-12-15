// lib/sending/throttle.ts — the rate budget, quiet hours and the SendCounter ledger.
//
// Everything that decides "may another email go out right now?" lives here, so
// the dispatcher reads as a sequence of questions rather than a pile of clock
// arithmetic. The runners never touch this directly.
//
// Time zone: every bucket and the quiet-hours window are measured in the
// `sendTimezone` setting, NOT in the process's local time. A VPS in IST and a
// serverless function in UTC must agree on what "300 per hour" and "no sending
// after 22:00" mean, and they only do if the zone is explicit.
//
// The ledger is a table rather than an in-process counter because two runners
// (or 40 serverless invocations) have to share one budget. Increments go
// through a single INSERT … ON DUPLICATE KEY UPDATE, which is atomic in MySQL,
// so no count is ever lost to a race.

import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'

/** A claimed row older than this is assumed orphaned and goes back to PENDING. */
export const STALE_CLAIM_MINUTES = 10

/**
 * The stale-claim window, in minutes.
 *
 * Ten minutes is the operational value (docs/PLAN.md section 4): long enough
 * that a slow-but-alive serverless invocation is never robbed of its work,
 * short enough that a killed worker's queue is moving again quickly. It is read
 * from the environment rather than hardcoded only so the reclaim path can be
 * exercised in seconds during testing — it is not a per-user setting.
 */
export function staleClaimMinutes(): number {
  const raw = Number.parseInt(process.env.SEND_STALE_CLAIM_MINUTES ?? '', 10)
  return Number.isFinite(raw) && raw > 0 ? raw : STALE_CLAIM_MINUTES
}

/** Scope values used in `send_counters.scope`. */
export const COUNTER_SCOPE = {
  hour: 'hour',
  day: 'day',
  domainMinute: 'domain-minute',
} as const

export interface QuietHours {
  /** Hour the quiet window opens (0–23). */
  start: number
  /** Hour it closes (0–23). Wraps past midnight when end <= start. */
  end: number
}

export interface Throttle {
  delayMs: number
  batchSize: number
  maxPerHour: number
  maxPerDay: number
  perDomainPerMinute: number
  maxAttempts: number
  quietHours: QuietHours | null
  timezone: string
  testMode: boolean
  testEmails: string[]
}

/** Per-campaign overrides. Caps are deliberately not overridable. */
export interface ThrottleOverrides {
  delayMs?: number
  batchSize?: number
}

export async function getThrottle(): Promise<Throttle> {
  const [
    delayMs,
    batchSize,
    maxPerHour,
    maxPerDay,
    perDomainPerMinute,
    maxAttempts,
    quietHours,
    timezone,
    testMode,
    testEmails,
  ] = await Promise.all([
    getSetting('sendDelayMs'),
    getSetting('sendBatchSize'),
    getSetting('sendMaxPerHour'),
    getSetting('sendMaxPerDay'),
    getSetting('sendPerDomainPerMinute'),
    getSetting('sendMaxAttempts'),
    getSetting('sendQuietHours'),
    getSetting('sendTimezone'),
    getSetting('sendTestMode'),
    getSetting('sendTestEmails'),
  ])

  return {
    delayMs: Math.max(0, delayMs),
    batchSize: Math.max(1, batchSize),
    // 0 or a negative value would mean "never send"; treat it as "no cap set"
    // rather than silently stalling every campaign.
    maxPerHour: maxPerHour > 0 ? maxPerHour : Number.POSITIVE_INFINITY,
    maxPerDay: maxPerDay > 0 ? maxPerDay : Number.POSITIVE_INFINITY,
    perDomainPerMinute: perDomainPerMinute > 0 ? perDomainPerMinute : Number.POSITIVE_INFINITY,
    maxAttempts: Math.max(1, maxAttempts),
    quietHours: parseQuietHours(quietHours),
    timezone: validTimezone(timezone),
    testMode,
    testEmails,
  }
}

/** Apply a campaign's JSON overrides on top of the global throttle. */
export function withOverrides(throttle: Throttle, overrides: unknown): Throttle {
  if (!overrides || typeof overrides !== 'object') return throttle
  const o = overrides as ThrottleOverrides
  return {
    ...throttle,
    delayMs: typeof o.delayMs === 'number' && o.delayMs >= 0 ? o.delayMs : throttle.delayMs,
    batchSize: typeof o.batchSize === 'number' && o.batchSize >= 1 ? Math.floor(o.batchSize) : throttle.batchSize,
  }
}

// ---------------------------------------------------------------------------
// Time zone handling
// ---------------------------------------------------------------------------

function validTimezone(tz: string): string {
  const candidate = tz.trim()
  if (candidate === '') return 'UTC'
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: candidate })
    return candidate
  } catch {
    console.warn(`[throttle] sendTimezone "${candidate}" is not a known zone — falling back to UTC`)
    return 'UTC'
  }
}

export interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

const partsCache = new Map<string, Intl.DateTimeFormat>()

/** Wall-clock parts of `date` as seen in `timezone`. */
export function zonedParts(date: Date, timezone: string): ZonedParts {
  let fmt = partsCache.get(timezone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
    partsCache.set(timezone, fmt)
  }
  const out: Record<string, number> = {}
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = Number.parseInt(p.value, 10)
  }
  // Some ICU builds render midnight as hour 24.
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

export function dayBucket(date: Date, timezone: string): string {
  const p = zonedParts(date, timezone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

export function hourBucket(date: Date, timezone: string): string {
  const p = zonedParts(date, timezone)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}`
}

export function minuteBucket(date: Date, timezone: string): string {
  return `${hourBucket(date, timezone)}:${pad(zonedParts(date, timezone).minute)}`
}

export function domainMinuteBucket(email: string, date: Date, timezone: string): string {
  return `${minuteBucket(date, timezone)}|${domainOf(email)}`
}

export function domainOf(email: string): string {
  const at = email.lastIndexOf('@')
  return at === -1 ? 'unknown' : email.slice(at + 1).toLowerCase()
}

// ---------------------------------------------------------------------------
// Quiet hours
// ---------------------------------------------------------------------------

/** "22-7" → 22:00 to 07:00 (wrapping midnight). Blank or unparseable → null. */
export function parseQuietHours(raw: string): QuietHours | null {
  const m = /^\s*(\d{1,2})\s*[-–]\s*(\d{1,2})\s*$/.exec(raw)
  if (!m) return null
  const start = Number.parseInt(m[1], 10)
  const end = Number.parseInt(m[2], 10)
  if (start > 23 || end > 23) return null
  // start === end would mean a zero-length (or 24-hour) window — ambiguous, so
  // treat it as "no quiet hours" rather than guessing.
  if (start === end) return null
  return { start, end }
}

/**
 * The two fields the quiet-hours maths actually needs.
 *
 * Narrower than `Throttle` on purpose: phase 9's WhatsApp throttle has its own
 * window and its own caps but the same zone-aware, DST-correct arithmetic, and
 * one implementation of "is it 22:30 in Kolkata?" is worth more than two.
 */
export interface QuietHoursConfig {
  quietHours: QuietHours | null
  timezone: string
}

export function inQuietHours(throttle: QuietHoursConfig, now: Date): boolean {
  const q = throttle.quietHours
  if (!q) return false
  const hour = zonedParts(now, throttle.timezone).hour
  return q.start < q.end ? hour >= q.start && hour < q.end : hour >= q.start || hour < q.end
}

/** When the current quiet window ends — for the ETA and the worker's sleep. */
export function quietHoursEnd(throttle: QuietHoursConfig, now: Date): Date | null {
  const q = throttle.quietHours
  if (!q || !inQuietHours(throttle, now)) return null
  // Step hour by hour rather than doing offset arithmetic: correct across DST
  // and across midnight without special cases.
  const probe = new Date(now)
  for (let i = 0; i < 48; i++) {
    probe.setTime(probe.getTime() + 3_600_000)
    if (!inQuietHours(throttle, probe)) {
      // Round down to the top of that hour.
      const p = zonedParts(probe, throttle.timezone)
      const atHour = new Date(probe)
      atHour.setTime(atHour.getTime() - p.minute * 60_000 - (probe.getSeconds() * 1000 + probe.getMilliseconds()))
      return atHour
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

export async function readCounter(scope: string, bucket: string): Promise<number> {
  const row = await prisma.sendCounter.findUnique({ where: { scope_bucket: { scope, bucket } }, select: { count: true } })
  return row?.count ?? 0
}

/**
 * Increment one counter atomically. Prisma's `upsert` is a read-then-write and
 * would lose increments under concurrency, so this is raw SQL.
 *
 * UTC_TIMESTAMP, not NOW(): Prisma stores every DateTime in UTC and MySQL's
 * NOW() answers in the session time zone, so NOW() would write a column that
 * disagrees with every other timestamp in the database.
 */
export async function bumpCounter(scope: string, bucket: string, by = 1): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO send_counters (scope, bucket, count, updated_at)
    VALUES (${scope}, ${bucket}, ${by}, UTC_TIMESTAMP(3))
    ON DUPLICATE KEY UPDATE count = count + ${by}, updated_at = UTC_TIMESTAMP(3)
  `
}

/** Record one delivered message against the hour, day and per-domain-minute budgets. */
export async function recordSend(email: string, throttle: Throttle, now = new Date()): Promise<void> {
  await Promise.all([
    bumpCounter(COUNTER_SCOPE.hour, hourBucket(now, throttle.timezone)),
    bumpCounter(COUNTER_SCOPE.day, dayBucket(now, throttle.timezone)),
    bumpCounter(COUNTER_SCOPE.domainMinute, domainMinuteBucket(email, now, throttle.timezone)),
  ])
}

export type BudgetBlock = 'quiet-hours' | 'hourly-cap' | 'daily-cap'

export interface Budget {
  /** How many more emails may be sent right now. 0 means stop. */
  allowed: number
  /** Why `allowed` is 0. */
  blockedBy?: BudgetBlock
  sentThisHour: number
  sentToday: number
  /** When the block lifts — the next hour boundary, midnight, or the end of quiet hours. */
  retryAt?: Date
}

function nextHourBoundary(now: Date): Date {
  const d = new Date(now)
  d.setTime(d.getTime() + 3_600_000)
  d.setMinutes(0, 0, 0)
  return d
}

/** Read the ledger and say how much of the rate budget is left. */
export async function getBudget(throttle: Throttle, now = new Date()): Promise<Budget> {
  const [sentThisHour, sentToday] = await Promise.all([
    readCounter(COUNTER_SCOPE.hour, hourBucket(now, throttle.timezone)),
    readCounter(COUNTER_SCOPE.day, dayBucket(now, throttle.timezone)),
  ])

  if (inQuietHours(throttle, now)) {
    return { allowed: 0, blockedBy: 'quiet-hours', sentThisHour, sentToday, retryAt: quietHoursEnd(throttle, now) ?? undefined }
  }

  const hourLeft = throttle.maxPerHour - sentThisHour
  const dayLeft = throttle.maxPerDay - sentToday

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

/** How many more may go to this recipient's domain in the current minute. */
export async function domainBudget(email: string, throttle: Throttle, now = new Date()): Promise<number> {
  if (throttle.perDomainPerMinute === Number.POSITIVE_INFINITY) return Number.POSITIVE_INFINITY
  const used = await readCounter(COUNTER_SCOPE.domainMinute, domainMinuteBucket(email, now, throttle.timezone))
  return throttle.perDomainPerMinute - used
}

// ---------------------------------------------------------------------------
// Estimated completion
// ---------------------------------------------------------------------------

export interface CompletionEstimate {
  /** null when the throttle makes the send effectively never finish. */
  finishesAt: Date | null
  /** Emails per hour this campaign can actually achieve, at best. */
  ratePerHour: number
  /** True when the estimate ran into its own horizon rather than finishing. */
  truncated: boolean
}

const ESTIMATE_HORIZON_HOURS = 24 * 90

/**
 * Walk forward hour by hour, spending whatever capacity each hour has, so the
 * estimate honours quiet hours, the hourly cap, the daily cap AND the delay
 * between sends — all four of which bound a real campaign. Simulating is a
 * handful of iterations and is far closer to the truth than remaining/rate.
 */
export function estimateCompletion(
  remaining: number,
  throttle: Throttle,
  options: { from?: Date; sentThisHour?: number; sentToday?: number } = {}
): CompletionEstimate {
  const from = options.from ?? new Date()
  // The delay alone caps throughput: one mail every delayMs.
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
      // Fraction of this hour still ahead of us — the first iteration usually
      // starts part-way through an hour.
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
          // Finish part-way into this hour rather than at its end.
          const perMail = throttle.delayMs > 0 ? throttle.delayMs : 0
          return { finishesAt: new Date(cursor.getTime() + spend * perMail), ratePerHour, truncated: false }
        }
      }
    }

    // Step to the top of the next hour.
    const next = new Date(cursor.getTime() + 3_600_000)
    next.setTime(next.getTime() - zonedParts(next, throttle.timezone).minute * 60_000)
    next.setSeconds(0, 0)
    cursor = next
  }

  return left > 0 ? { finishesAt: null, ratePerHour, truncated: true } : { finishesAt: cursor, ratePerHour, truncated: false }
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

export interface CounterRow {
  scope: string
  bucket: string
  count: number
}

/** The hour and day rows around `now` — what the live campaign view shows. */
export async function currentCounters(throttle: Throttle, now = new Date()): Promise<CounterRow[]> {
  const rows = await prisma.sendCounter.findMany({
    where: {
      OR: [
        { scope: COUNTER_SCOPE.hour, bucket: hourBucket(now, throttle.timezone) },
        { scope: COUNTER_SCOPE.day, bucket: dayBucket(now, throttle.timezone) },
      ],
    },
    select: { scope: true, bucket: true, count: true },
  })
  return rows
}
