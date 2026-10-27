// lib/reports/service.ts — every number the /reports screen shows.
//
// ───────────────────────────────────────────────────────────────────────────
// Two decisions that run through all of it
// ───────────────────────────────────────────────────────────────────────────
//
// 1. **Test-mode sends are excluded, everywhere.** A diverted message reached
//    the tester, not the contact, and its opens and clicks are the tester's.
//    Counting them would make a 200-recipient dry run look like a campaign with
//    a 100% open rate. The excluded count is reported alongside, so the
//    exclusion is visible rather than silent.
//
// 2. **Time buckets are in the configured sending timezone, and exactly so.**
//    SQL aggregates into 15-minute UTC buckets; those get folded into local
//    days, hours and weekdays in JavaScript with the same `zonedParts` helper
//    the throttle uses. Fifteen minutes is the grain because every real IANA
//    offset is a whole multiple of it (India is +5:30, Nepal +5:45), so a
//    bucket never straddles a local hour boundary — and because it keeps DST
//    correct, which `DATE_ADD(sent_at, INTERVAL <offset> MINUTE)` does not.
//    A year of sending is about 35,000 buckets, which is a cheap GROUP BY.

import { BounceMatch, BounceType, MessageStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'
import { dayBucket, zonedParts } from '@/lib/sending/throttle'

/** Seconds per SQL bucket. See the note above. */
const BUCKET_SECONDS = 900

export interface ReportRange {
  /** Inclusive. */
  from: Date
  /** Exclusive. */
  to: Date
  days: number
  timezone: string
}

/** Resolve `?days=30` into an absolute range on local day boundaries. */
export async function resolveRange(days: number): Promise<ReportRange> {
  const timezone = await getSetting('sendTimezone')
  const span = Math.max(1, Math.min(730, Math.floor(days) || 30))
  const to = new Date()
  // Start at midnight local on the first day of the window, so "last 30 days"
  // means 30 whole local days and not 30 × 24h ending at an arbitrary minute.
  const startOfToday = localMidnightUtc(to, timezone)
  const from = new Date(startOfToday.getTime() - (span - 1) * 86_400_000)
  return { from, to, days: span, timezone }
}

/** The UTC instant of local midnight on the local day containing `date`. */
function localMidnightUtc(date: Date, timezone: string): Date {
  const p = zonedParts(date, timezone)
  // Walk back from the instant by its own local wall-clock time. Exact for
  // every offset, and for DST, because zonedParts does the zone arithmetic.
  return new Date(date.getTime() - (p.hour * 3_600_000 + p.minute * 60_000) - (date.getSeconds() * 1000 + date.getMilliseconds()))
}

const n = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : Number(v ?? 0))

// ---------------------------------------------------------------------------
// Headline totals
// ---------------------------------------------------------------------------

export interface Totals {
  sent: number
  /**
   * sent − the number of MESSAGES that bounced. The closest this app can get to
   * "delivered" over SMTP.
   *
   * Message-level, not report-level, and the distinction is not academic: one
   * address can produce four soft-bounce reports from four retries, and
   * subtracting reports would say four messages failed when one did. Rates
   * therefore come from `messages.bounced_at`; the bounce *reports* are counted
   * separately below because "how many reports arrived, and what did they say"
   * is a different question.
   */
  delivered: number
  /** Messages whose worst report was hard / soft. One per message. */
  hardBouncedMessages: number
  softBouncedMessages: number
  opened: number
  totalOpens: number
  clickers: number
  totalClicks: number
  unsubscribed: number
  /** Bounce REPORTS received in the window. Several can refer to one message. */
  hardBounces: number
  softBounces: number
  /** Bounces recorded but not tied to a send firmly enough to act on. */
  bouncesNeedingReview: number
  /** Test-mode messages left out of every number above. */
  excludedTestSends: number
  campaigns: number
}

/** `status = SENT AND diverted_to IS NULL`, within the range. */
function sentWhere(range: ReportRange): Prisma.MessageWhereInput {
  return {
    status: MessageStatus.SENT,
    divertedTo: null,
    sentAt: { gte: range.from, lt: range.to },
  }
}

export async function totals(range: ReportRange): Promise<Totals> {
  const where = sentWhere(range)
  const [agg, opened, clickers, bounced, unsubscribed, needsReview, excluded, campaigns, bouncedMessages] = await Promise.all([
    prisma.message.aggregate({ where, _count: { _all: true }, _sum: { openCount: true, clickCount: true } }),
    prisma.message.count({ where: { ...where, openedAt: { not: null } } }),
    prisma.message.count({ where: { ...where, clickCount: { gt: 0 } } }),
    prisma.bounce.groupBy({
      by: ['type'],
      where: { receivedAt: { gte: range.from, lt: range.to }, type: { in: [BounceType.HARD, BounceType.SOFT] } },
      _count: { _all: true },
    }),
    prisma.unsubscribeToken.count({
      where: { usedAt: { gte: range.from, lt: range.to }, resubscribedAt: null },
    }),
    prisma.bounce.count({
      where: {
        receivedAt: { gte: range.from, lt: range.to },
        type: { in: [BounceType.HARD, BounceType.SOFT] },
        matchedBy: { in: [BounceMatch.RECIPIENT, BounceMatch.NONE] },
      },
    }),
    prisma.message.count({
      where: { status: MessageStatus.SENT, divertedTo: { not: null }, sentAt: { gte: range.from, lt: range.to } },
    }),
    prisma.campaign.count({
      where: { isFollowUp: false, startedAt: { gte: range.from, lt: range.to } },
    }),
    // One row per message, not per report — this is what the rates use.
    prisma.message.groupBy({
      by: ['bounceType'],
      where: { ...where, bouncedAt: { not: null } },
      _count: { _all: true },
    }),
  ])

  const hard = bounced.find((b) => b.type === BounceType.HARD)?._count._all ?? 0
  const soft = bounced.find((b) => b.type === BounceType.SOFT)?._count._all ?? 0
  const hardMsgs = bouncedMessages.find((b) => b.bounceType === BounceType.HARD)?._count._all ?? 0
  const softMsgs = bouncedMessages.find((b) => b.bounceType === BounceType.SOFT)?._count._all ?? 0
  const sent = agg._count._all

  return {
    sent,
    delivered: Math.max(0, sent - hardMsgs - softMsgs),
    hardBouncedMessages: hardMsgs,
    softBouncedMessages: softMsgs,
    opened,
    totalOpens: agg._sum.openCount ?? 0,
    clickers,
    totalClicks: agg._sum.clickCount ?? 0,
    unsubscribed,
    hardBounces: hard,
    softBounces: soft,
    bouncesNeedingReview: needsReview,
    excludedTestSends: excluded,
    campaigns,
  }
}

// ---------------------------------------------------------------------------
// Sends over time
// ---------------------------------------------------------------------------

export interface DayPoint {
  /** Local calendar day, `YYYY-MM-DD`. */
  day: string
  sent: number
  opened: number
  clicked: number
  bounced: number
  unsubscribed: number
}

interface RawBucket {
  bucket: bigint | number
  sent: bigint | number
  opened: bigint | number
  clicked: bigint | number
  bounced: bigint | number
}

/**
 * One row per local day in the range, zero-filled — a chart with gaps where
 * nothing was sent reads as missing data rather than as a quiet Sunday.
 */
export async function sendsOverTime(range: ReportRange): Promise<DayPoint[]> {
  const [buckets, unsubs] = await Promise.all([
    prisma.$queryRaw<RawBucket[]>(Prisma.sql`
      SELECT FLOOR(UNIX_TIMESTAMP(sent_at) / ${BUCKET_SECONDS}) * ${BUCKET_SECONDS} AS bucket,
             COUNT(*)                                  AS sent,
             SUM(opened_at IS NOT NULL)                AS opened,
             SUM(click_count > 0)                      AS clicked,
             SUM(bounced_at IS NOT NULL)               AS bounced
        FROM messages
       WHERE status = 'SENT'
         AND diverted_to IS NULL
         AND sent_at >= ${range.from}
         AND sent_at <  ${range.to}
       GROUP BY bucket`),
    prisma.$queryRaw<{ bucket: bigint | number; n: bigint | number }[]>(Prisma.sql`
      SELECT FLOOR(UNIX_TIMESTAMP(used_at) / ${BUCKET_SECONDS}) * ${BUCKET_SECONDS} AS bucket, COUNT(*) AS n
        FROM unsubscribe_tokens
       WHERE used_at IS NOT NULL
         AND resubscribed_at IS NULL
         AND used_at >= ${range.from}
         AND used_at <  ${range.to}
       GROUP BY bucket`),
  ])

  const byDay = new Map<string, DayPoint>()
  for (let i = 0; i < range.days; i++) {
    const day = dayBucket(new Date(range.from.getTime() + i * 86_400_000), range.timezone)
    byDay.set(day, { day, sent: 0, opened: 0, clicked: 0, bounced: 0, unsubscribed: 0 })
  }
  // A bucket that falls outside the zero-filled window (a clock skew, or a
  // sent_at in the future) is dropped rather than inventing a column for it.
  const point = (bucketSeconds: bigint | number) => byDay.get(dayBucket(new Date(n(bucketSeconds) * 1000), range.timezone))

  for (const row of buckets) {
    const p = point(row.bucket)
    if (!p) continue
    p.sent += n(row.sent)
    p.opened += n(row.opened)
    p.clicked += n(row.clicked)
    p.bounced += n(row.bounced)
  }
  for (const row of unsubs) {
    const p = point(row.bucket)
    if (p) p.unsubscribed += n(row.n)
  }

  return [...byDay.values()]
}

// ---------------------------------------------------------------------------
// Campaign comparison
// ---------------------------------------------------------------------------

export interface CampaignRow {
  id: string
  name: string
  startedAt: Date | null
  status: string
  eventName: string | null
  sent: number
  failed: number
  opened: number
  clickers: number
  unsubscribed: number
  /** MESSAGES that bounced, one per message — what the rates are built from. */
  hardBounces: number
  softBounces: number
  /** Bounce REPORTS received for this campaign. ≥ the message counts above. */
  bounceReports: number
  /** True when this campaign ran with test mode on — its rates mean nothing. */
  wasTestMode: boolean
}

/**
 * The table the screen leads with. Follow-up campaigns are excluded: a
 * sequence step's hidden campaign is not something anyone compares against,
 * and it would triple the row count of the table.
 */
export async function campaignComparison(range: ReportRange, limit = 50): Promise<CampaignRow[]> {
  const campaigns = await prisma.campaign.findMany({
    where: {
      isFollowUp: false,
      OR: [{ startedAt: { gte: range.from, lt: range.to } }, { messages: { some: sentWhere(range) } }],
    },
    orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
    take: limit,
    select: {
      id: true,
      name: true,
      status: true,
      startedAt: true,
      isTestMode: true,
      event: { select: { name: true } },
    },
  })
  if (campaigns.length === 0) return []
  const ids = campaigns.map((c) => c.id)

  const [byStatus, opened, clickers, unsubs, bouncedMessages, bounceReports] = await Promise.all([
    prisma.message.groupBy({
      by: ['campaignId', 'status'],
      where: { campaignId: { in: ids }, divertedTo: null },
      _count: { _all: true },
    }),
    prisma.message.groupBy({
      by: ['campaignId'],
      where: { campaignId: { in: ids }, divertedTo: null, openedAt: { not: null } },
      _count: { _all: true },
    }),
    prisma.message.groupBy({
      by: ['campaignId'],
      where: { campaignId: { in: ids }, divertedTo: null, clickCount: { gt: 0 } },
      _count: { _all: true },
    }),
    prisma.unsubscribeToken.groupBy({
      by: ['campaignId'],
      where: { campaignId: { in: ids }, usedAt: { not: null }, resubscribedAt: null },
      _count: { _all: true },
    }),
    // Message-level, so a single address that bounced four times counts once.
    prisma.message.groupBy({
      by: ['campaignId', 'bounceType'],
      where: { campaignId: { in: ids }, divertedTo: null, bouncedAt: { not: null } },
      _count: { _all: true },
    }),
    // Report-level, shown as a separate figure rather than mixed into the rates.
    prisma.bounce.groupBy({
      by: ['campaignId'],
      where: { campaignId: { in: ids }, type: { in: [BounceType.HARD, BounceType.SOFT] } },
      _count: { _all: true },
    }),
  ])

  const pick = <T extends { campaignId: string | null; _count: { _all: number } }>(rows: T[], id: string) =>
    rows.find((r) => r.campaignId === id)?._count._all ?? 0

  return campaigns.map((c) => ({
    id: c.id,
    name: c.name,
    status: c.status,
    startedAt: c.startedAt,
    eventName: c.event?.name ?? null,
    sent: byStatus.find((r) => r.campaignId === c.id && r.status === MessageStatus.SENT)?._count._all ?? 0,
    failed: byStatus.find((r) => r.campaignId === c.id && r.status === MessageStatus.FAILED)?._count._all ?? 0,
    opened: pick(opened, c.id),
    clickers: pick(clickers, c.id),
    unsubscribed: pick(unsubs, c.id),
    hardBounces: bouncedMessages.find((r) => r.campaignId === c.id && r.bounceType === BounceType.HARD)?._count._all ?? 0,
    softBounces: bouncedMessages.find((r) => r.campaignId === c.id && r.bounceType === BounceType.SOFT)?._count._all ?? 0,
    bounceReports: pick(bounceReports, c.id),
    wasTestMode: c.isTestMode,
  }))
}

// ---------------------------------------------------------------------------
// Bounces
// ---------------------------------------------------------------------------

export interface BounceReasonRow {
  type: BounceType
  statusCode: string | null
  count: number
  example: string | null
}

export interface BounceSummary {
  hard: number
  soft: number
  autoReplies: number
  unreadable: number
  suppressed: number
  needsReview: number
  byReason: BounceReasonRow[]
  byFormat: { format: string; count: number }[]
}

export async function bounceSummary(range: ReportRange): Promise<BounceSummary> {
  const window = { receivedAt: { gte: range.from, lt: range.to } }
  const [byType, suppressed, needsReview, byReason, byFormat] = await Promise.all([
    prisma.bounce.groupBy({ by: ['type'], where: window, _count: { _all: true } }),
    prisma.bounce.count({ where: { ...window, suppressed: true } }),
    prisma.bounce.count({
      where: { ...window, type: { in: [BounceType.HARD, BounceType.SOFT] }, matchedBy: { in: [BounceMatch.RECIPIENT, BounceMatch.NONE] } },
    }),
    prisma.$queryRaw<{ type: string; status_code: string | null; n: bigint | number; example: string | null }[]>(Prisma.sql`
      SELECT type, status_code, COUNT(*) AS n, MIN(diagnostic) AS example
        FROM bounces
       WHERE received_at >= ${range.from}
         AND received_at <  ${range.to}
         AND type IN ('HARD', 'SOFT')
       GROUP BY type, status_code
       ORDER BY n DESC, type ASC
       LIMIT 40`),
    prisma.bounce.groupBy({ by: ['format'], where: window, _count: { _all: true } }),
  ])

  const count = (t: BounceType) => byType.find((r) => r.type === t)?._count._all ?? 0
  return {
    hard: count(BounceType.HARD),
    soft: count(BounceType.SOFT),
    autoReplies: count(BounceType.AUTO_REPLY),
    unreadable: count(BounceType.UNKNOWN),
    suppressed,
    needsReview,
    byReason: byReason.map((r) => ({
      type: r.type as BounceType,
      statusCode: r.status_code,
      count: n(r.n),
      example: r.example ? r.example.slice(0, 200) : null,
    })),
    byFormat: byFormat.map((r) => ({ format: r.format, count: r._count._all })).sort((a, b) => b.count - a.count),
  }
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export interface EventRow {
  id: string
  name: string
  startsAt: Date
  capacity: number | null
  invited: number
  viewed: number
  accepted: number
  declined: number
  waitlisted: number
  /** INVITED, i.e. mail went out and nothing came back. */
  noResponse: number
}

export async function eventResponseRates(range: ReportRange, limit = 25): Promise<EventRow[]> {
  const events = await prisma.event.findMany({
    where: { invitations: { some: { createdAt: { gte: range.from, lt: range.to } } } },
    orderBy: { startsAt: 'desc' },
    take: limit,
    select: { id: true, name: true, startsAt: true, capacity: true },
  })
  if (events.length === 0) return []

  const counts = await prisma.invitation.groupBy({
    by: ['eventId', 'status'],
    where: { eventId: { in: events.map((e) => e.id) } },
    _count: { _all: true },
  })
  const at = (eventId: string, status: string) => counts.find((c) => c.eventId === eventId && c.status === status)?._count._all ?? 0

  return events.map((e) => {
    const viewed = at(e.id, 'VIEWED')
    const accepted = at(e.id, 'ACCEPTED')
    const declined = at(e.id, 'DECLINED')
    const waitlisted = at(e.id, 'WAITLISTED')
    const noResponse = at(e.id, 'INVITED')
    return {
      id: e.id,
      name: e.name,
      startsAt: e.startsAt,
      capacity: e.capacity,
      invited: viewed + accepted + declined + waitlisted + noResponse,
      viewed,
      accepted,
      declined,
      waitlisted,
      noResponse,
    }
  })
}

// ---------------------------------------------------------------------------
// Best send times
// ---------------------------------------------------------------------------

export interface TimeSlot {
  /** 0–23 in the sending timezone. */
  hour: number
  sent: number
  opened: number
  clicked: number
}

export interface WeekdaySlot {
  /** 0 = Monday, matching how the chart is labelled. */
  weekday: number
  sent: number
  opened: number
  clicked: number
}

export interface SendTimes {
  byHour: TimeSlot[]
  byWeekday: WeekdaySlot[]
  /** Hours that carry enough sends for a rate to mean anything. */
  minimumSample: number
}

/**
 * When did the mail that got engaged with go out?
 *
 * The honest caveats, which the UI repeats rather than hiding:
 *   • this is a record of *our own* sending, not an experiment. Quiet hours and
 *     the hourly cap decide most of the shape of the histogram, so a 4 a.m.
 *     slot with two sends and one click is not a finding.
 *   • opens are the weak signal from §9f (Apple Mail Privacy Protection
 *     inflates, image blocking deflates); clicks are what to read.
 */
export async function bestSendTimes(range: ReportRange): Promise<SendTimes> {
  const rows = await prisma.$queryRaw<RawBucket[]>(Prisma.sql`
    SELECT FLOOR(UNIX_TIMESTAMP(sent_at) / ${BUCKET_SECONDS}) * ${BUCKET_SECONDS} AS bucket,
           COUNT(*)                     AS sent,
           SUM(opened_at IS NOT NULL)   AS opened,
           SUM(click_count > 0)         AS clicked,
           0                            AS bounced
      FROM messages
     WHERE status = 'SENT'
       AND diverted_to IS NULL
       AND sent_at >= ${range.from}
       AND sent_at <  ${range.to}
     GROUP BY bucket`)

  const byHour: TimeSlot[] = Array.from({ length: 24 }, (_, hour) => ({ hour, sent: 0, opened: 0, clicked: 0 }))
  const byWeekday: WeekdaySlot[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, sent: 0, opened: 0, clicked: 0 }))

  for (const row of rows) {
    const at = new Date(n(row.bucket) * 1000)
    const parts = zonedParts(at, range.timezone)
    const slot = byHour[parts.hour]
    if (slot) {
      slot.sent += n(row.sent)
      slot.opened += n(row.opened)
      slot.clicked += n(row.clicked)
    }
    // The weekday of the *local* date, derived from the local Y-M-D so the zone
    // is honoured rather than the server's own clock.
    const localNoonUtc = Date.UTC(parts.year, parts.month - 1, parts.day, 12)
    const jsDay = new Date(localNoonUtc).getUTCDay() // 0 = Sunday
    const index = (jsDay + 6) % 7 // 0 = Monday
    const wd = byWeekday[index]
    if (wd) {
      wd.sent += n(row.sent)
      wd.opened += n(row.opened)
      wd.clicked += n(row.clicked)
    }
  }

  return { byHour, byWeekday, minimumSample: 30 }
}

// ---------------------------------------------------------------------------
// The whole screen in one call
// ---------------------------------------------------------------------------

export interface ReportData {
  range: { from: Date; to: Date; days: number; timezone: string }
  totals: Totals
  overTime: DayPoint[]
  campaigns: CampaignRow[]
  bounces: BounceSummary
  events: EventRow[]
  sendTimes: SendTimes
}

export async function buildReport(days: number): Promise<ReportData> {
  const range = await resolveRange(days)
  const [t, overTime, campaigns, bounces, events, sendTimes] = await Promise.all([
    totals(range),
    sendsOverTime(range),
    campaignComparison(range),
    bounceSummary(range),
    eventResponseRates(range),
    bestSendTimes(range),
  ])
  return {
    range: { from: range.from, to: range.to, days: range.days, timezone: range.timezone },
    totals: t,
    overTime,
    campaigns,
    bounces,
    events,
    sendTimes,
  }
}
