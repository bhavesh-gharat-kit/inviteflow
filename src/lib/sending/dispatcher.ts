// lib/sending/dispatcher.ts — ALL sending logic. There is exactly one of these.
//
// Two runners call it and nothing else does:
//
//   scripts/worker.ts            long-lived loop on a VPS      budgetMs = chunk size
//   /api/cron/dispatch           Vercel cron / external pinger budgetMs ≈ 50s
//
// Because both call the same function, "sends on a VPS" and "sends on Vercel"
// cannot drift apart — there is no second implementation to keep in sync.
// RUNNER_MODE in .env is documentation, not a branch.
//
// ---------------------------------------------------------------------------
// Why it is claim-based rather than a loop over a list
// ---------------------------------------------------------------------------
// A 10,000-recipient campaign cannot be one SMTP session inside a function with
// a 60-second ceiling. So the queue is the `messages` table and a chunk of work
// is *claimed* out of it:
//
//   UPDATE messages SET status='CLAIMED', claimed_by=?, claimed_at=UTC_TIMESTAMP(3)
//    WHERE status='PENDING' AND next_attempt_at <= UTC_TIMESTAMP(3) AND campaign_id IN (…)
//    ORDER BY priority, id LIMIT ?
//
// UTC_TIMESTAMP, never NOW(): Prisma writes every DateTime in UTC, while
// MySQL's NOW() answers in the *session* time zone. On this dev box that is IST,
// so `next_attempt_at <= NOW()` was five and a half hours ahead of the stored
// value and treated every retry as already due — the exponential backoff was
// silently skipped. It would have passed unnoticed on a UTC server.
//
// A single-statement UPDATE is atomic, so any number of runners can race on it
// and each comes away with a disjoint set of rows. Dev runs MariaDB 10.4, which
// has no SELECT … FOR UPDATE SKIP LOCKED — and this does not need it.
//
// The invariants that make "never send twice" true:
//   • (campaignId, contactId) is unique, so a recipient has at most one row.
//   • A row leaves PENDING only through that atomic UPDATE.
//   • The row is written SENT immediately after the SMTP server accepts it,
//     before the next delay — the window for a double send is the gap between
//     "server accepted" and "row written", and nothing else.
//   • A row CLAIMED for longer than STALE_CLAIM_MINUTES goes back to PENDING,
//     which covers a killed worker and a timed-out serverless invocation.
//
// Known limit, stated plainly: if the process dies in that gap between accept
// and write, the reclaim will send that one message a second time. Closing it
// needs a transactional outbox on the SMTP side, which SMTP does not offer.

import { hostname } from 'node:os'
import { randomUUID } from 'node:crypto'
import { CampaignStatus, ContactStatus, MessageStatus, Prisma } from '@prisma/client'
import type { Transporter } from 'nodemailer'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { getSetting } from '@/lib/settings'
import { renderTemplate, type RenderContact } from '@/lib/templates/render'
import { isSuppressed } from '@/lib/sending/suppression'
import { applyTracking, getBaseUrl, prepareTokens, unsubscribeHeaders } from '@/lib/tracking/service'
import { loadCampaignAttachments, type LoadedAttachment } from '@/lib/sending/attachments'
import { ensureInvitation, rsvpUrl } from '@/lib/events/rsvp'
import { buildSmtpMessageId } from '@/lib/bounces/message-id'
import {
  assertSmtpConfigured,
  createSmtpTransport,
  describeMailError,
  getSmtpConfig,
  SmtpNotConfiguredError,
  type SmtpConfig,
} from '@/lib/sending/smtp'
import {
  domainBudget,
  getBudget,
  getThrottle,
  recordSend,
  staleClaimMinutes,
  withOverrides,
  type Budget,
} from '@/lib/sending/throttle'

/** Hard ceiling on one chunk, whatever the budget says — bounds memory and lock time. */
const MAX_CHUNK = 500

/** Initial guess at how long one send takes; replaced by measurement after the first. */
const INITIAL_SEND_MS = 2_000

/** Backoff after a retryable failure: 1 min, 5 min, 25 min, … capped at 2 hours. */
const BACKOFF_BASE_MS = 60_000
const BACKOFF_FACTOR = 5
const BACKOFF_MAX_MS = 2 * 60 * 60 * 1000

export type DispatchStop =
  | 'no-active-campaigns'
  | 'queue-empty'
  | 'quiet-hours'
  | 'hourly-cap'
  | 'daily-cap'
  | 'budget-exhausted'
  | 'chunk-complete'
  | 'aborted'
  | 'smtp-error'

export interface DispatchOptions {
  /** Wall-clock budget. Use Number.POSITIVE_INFINITY for "no deadline". */
  budgetMs: number
  /** Restrict to one campaign. Omitted = every SENDING campaign. */
  campaignId?: string
  /** Identifies the claim owner in `messages.claimed_by`. Generated when absent. */
  runnerId?: string
  /** Cooperative stop. The worker flips `.aborted` on SIGTERM. */
  abort?: { aborted: boolean }
  /** Lower the per-chunk ceiling (tests, manual nudges). */
  maxMessages?: number
}

export interface DispatchResult {
  runnerId: string
  stop: DispatchStop
  /** Rows returned to PENDING because their claim had gone stale. */
  reclaimed: number
  claimed: number
  sent: number
  failed: number
  /** Deliberately not sent: suppressed, archived, no address. */
  skipped: number
  /** Scheduled for another attempt (retryable error, or a per-domain minute cap). */
  retried: number
  /** Claims handed back untouched (budget ran out, campaign paused, abort). */
  released: number
  sentThisHour: number
  sentToday: number
  campaignsCompleted: string[]
  /** When a cap or quiet hours lifts — what a runner should wait for. */
  retryAt: string | null
  durationMs: number
  /** Present when `stop` is 'smtp-error'. */
  error?: string
}

function newRunnerId(): string {
  // Unique per chunk, so "SELECT … WHERE claimed_by = ?" returns exactly the
  // rows this chunk just claimed and nothing a previous one left behind.
  return `${hostname().slice(0, 20)}:${process.pid}:${randomUUID().slice(0, 8)}`.slice(0, 64)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Sleep in slices so an abort or a pause is noticed inside a 10-second delay. */
async function interruptibleSleep(ms: number, abort?: { aborted: boolean }): Promise<void> {
  const slice = 250
  let left = ms
  while (left > 0) {
    if (abort?.aborted) return
    const step = Math.min(slice, left)
    await sleep(step)
    left -= step
  }
}

// ---------------------------------------------------------------------------
// a. Reclaim stale work
// ---------------------------------------------------------------------------

/**
 * Any row still CLAIMED after the stale window goes back to PENDING. This is
 * the only recovery path a crashed worker or a timed-out serverless function
 * needs: nothing is lost, because the work was never in memory to begin with.
 *
 * `attempts` is deliberately NOT incremented — the row may never have reached
 * the SMTP server, and burning an attempt on a worker's death would eventually
 * fail a message that was never actually tried.
 */
export async function reclaimStale(): Promise<number> {
  // The interval is interpolated as a validated integer: MySQL will not take a
  // placeholder inside INTERVAL on every driver.
  const minutes = Prisma.raw(String(Math.max(1, Math.floor(staleClaimMinutes()))))
  return prisma.$executeRaw`
    UPDATE messages
       SET status = 'PENDING', claimed_by = NULL, claimed_at = NULL
     WHERE status = 'CLAIMED'
       AND claimed_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${minutes} MINUTE)
  `
}

// ---------------------------------------------------------------------------
// Campaign state transitions the runner owns
// ---------------------------------------------------------------------------

/** SCHEDULED and its time has come → SENDING. This is what makes scheduling work. */
async function activateDueCampaigns(campaignId?: string): Promise<number> {
  const res = await prisma.campaign.updateMany({
    where: {
      status: CampaignStatus.SCHEDULED,
      scheduledAt: { lte: new Date() },
      ...(campaignId ? { id: campaignId } : {}),
    },
    data: { status: CampaignStatus.SENDING, startedAt: new Date() },
  })
  if (res.count > 0) console.info(`[dispatch] activated ${res.count} scheduled campaign(s)`)
  return res.count
}

/**
 * A SENDING campaign with nothing PENDING or CLAIMED left is finished.
 *
 * Rows still waiting on a retry backoff count as PENDING, so a campaign with
 * failures in flight is not declared complete early.
 */
async function completeFinishedCampaigns(campaignIds: string[]): Promise<string[]> {
  if (campaignIds.length === 0) return []
  const completed: string[] = []

  for (const id of campaignIds) {
    const outstanding = await prisma.message.count({
      where: { campaignId: id, status: { in: [MessageStatus.PENDING, MessageStatus.CLAIMED] } },
    })
    if (outstanding > 0) continue

    // Guarded on status so a campaign paused in the meantime is not completed
    // out from under the person who paused it.
    const res = await prisma.campaign.updateMany({
      // isFollowUp: a sequence step's campaign is never "finished" — the next
      // evaluator pass may enqueue into it, and completing it would strand them.
      where: { id, status: CampaignStatus.SENDING, isFollowUp: false },
      data: { status: CampaignStatus.COMPLETED, completedAt: new Date() },
    })
    if (res.count > 0) {
      const counts = await countsFor(id)
      completed.push(id)
      console.info(`[dispatch] campaign ${id} completed — sent ${counts.SENT ?? 0}, failed ${counts.FAILED ?? 0}, skipped ${counts.SKIPPED ?? 0}`)
      await writeAudit({
        action: 'campaign.complete',
        userId: null,
        entity: 'Campaign',
        entityId: id,
        meta: { sent: counts.SENT ?? 0, failed: counts.FAILED ?? 0, skipped: counts.SKIPPED ?? 0 },
      })
    }
  }
  return completed
}

async function countsFor(campaignId: string): Promise<Partial<Record<MessageStatus, number>>> {
  const rows = await prisma.message.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } })
  const out: Partial<Record<MessageStatus, number>> = {}
  for (const r of rows) out[r.status] = r._count._all
  return out
}

// ---------------------------------------------------------------------------
// c. The atomic claim
// ---------------------------------------------------------------------------

export interface ClaimedMessage {
  id: number
  campaignId: string
  contactId: string
  email: string
  attempts: number
  /** Phase 8: set on a retry, so a resend keeps the Message-ID a bounce quotes. */
  smtpMessageId: string | null
}

/**
 * Claim up to `limit` rows for this runner.
 *
 * Single-table UPDATE … ORDER BY … LIMIT, which MySQL/MariaDB executes
 * atomically. Two runners racing here take row locks in the same order
 * (priority, id), so they serialise rather than deadlock, and the loser
 * re-evaluates `status = 'PENDING'` against committed data and moves past the
 * rows the winner took.
 *
 * NOT "SELECT … FOR UPDATE SKIP LOCKED": dev runs MariaDB 10.4, which does not
 * support it. This is the portable claim and it needs no special isolation.
 */
export async function claimMessages(runnerId: string, campaignIds: string[], limit: number): Promise<ClaimedMessage[]> {
  if (campaignIds.length === 0 || limit <= 0) return []

  // LIMIT is interpolated (as a validated integer) rather than bound: the value
  // is ours, and some MySQL drivers refuse a placeholder there.
  const take = Prisma.raw(String(Math.max(1, Math.min(MAX_CHUNK, Math.floor(limit)))))

  const updated = await prisma.$executeRaw`
    UPDATE messages
       SET status = 'CLAIMED', claimed_by = ${runnerId}, claimed_at = UTC_TIMESTAMP(3)
     WHERE status = 'PENDING'
       AND next_attempt_at <= UTC_TIMESTAMP(3)
       AND campaign_id IN (${Prisma.join(campaignIds)})
     ORDER BY priority, id
     LIMIT ${take}
  `
  if (updated === 0) return []

  return prisma.message.findMany({
    where: { claimedBy: runnerId, status: MessageStatus.CLAIMED },
    orderBy: [{ priority: 'asc' }, { id: 'asc' }],
    select: { id: true, campaignId: true, contactId: true, email: true, attempts: true, smtpMessageId: true },
  })
}

/** Hand a claim back, optionally holding it until `nextAttemptAt`. */
async function release(id: number, nextAttemptAt?: Date): Promise<void> {
  await prisma.message.update({
    where: { id },
    data: {
      status: MessageStatus.PENDING,
      claimedBy: null,
      claimedAt: null,
      ...(nextAttemptAt ? { nextAttemptAt } : {}),
    },
  })
}

async function releaseMany(ids: number[]): Promise<number> {
  if (ids.length === 0) return 0
  const res = await prisma.message.updateMany({
    where: { id: { in: ids }, status: MessageStatus.CLAIMED },
    data: { status: MessageStatus.PENDING, claimedBy: null, claimedAt: null },
  })
  return res.count
}

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

/** Errors that kill the connection rather than reject one recipient. */
const CONNECTION_CODES = new Set(['ECONNECTION', 'ESOCKET', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EDNS', 'EPIPE', 'EAUTH'])

interface Classified {
  retryable: boolean
  /** The connection is gone: stop this chunk rather than failing every remaining row against a dead socket. */
  fatal: boolean
  reason: string
}

function classify(err: unknown): Classified {
  const reason = describeMailError(err)
  if (err instanceof SmtpNotConfiguredError) return { retryable: true, fatal: true, reason }

  const code = (err as { code?: string }).code
  const responseCode = (err as { responseCode?: number }).responseCode

  if (code && CONNECTION_CODES.has(code)) {
    // EAUTH is a configuration problem, not a transient one, but it still has to
    // stop the chunk — every further send would fail the same way.
    return { retryable: code !== 'EAUTH', fatal: true, reason }
  }
  // 4xx is "try again later" per RFC 5321; 5xx is a refusal.
  if (responseCode && responseCode >= 400 && responseCode < 500) return { retryable: true, fatal: false, reason }
  if (responseCode && responseCode >= 500) return { retryable: false, fatal: false, reason }

  // Unknown shape: treat as retryable but not fatal, so it is bounded by maxAttempts.
  return { retryable: true, fatal: false, reason }
}

function backoffFor(attempts: number): Date {
  const ms = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * BACKOFF_FACTOR ** Math.max(0, attempts - 1))
  return new Date(Date.now() + ms)
}

// ---------------------------------------------------------------------------
// The chunk
// ---------------------------------------------------------------------------

interface ActiveCampaign {
  id: string
  name: string
  status: CampaignStatus
  isTestMode: boolean
  fromName: string | null
  fromEmail: string | null
  replyTo: string | null
  throttleOverrides: Prisma.JsonValue
  template: { subject: string; htmlBody: string; textBody: string }
  // Phase 6. Null for a plain bulk campaign; set when the campaign invites
  // people to something, which is what gives {{event.*}} and {{rsvp_url}}
  // their values.
  eventId: string | null
  event: { id: string; name: string; startsAt: Date; venue: string | null } | null
}

const ACTIVE_SELECT = {
  id: true,
  name: true,
  status: true,
  isTestMode: true,
  fromName: true,
  fromEmail: true,
  replyTo: true,
  throttleOverrides: true,
  template: { select: { subject: true, htmlBody: true, textBody: true } },
  eventId: true,
  event: { select: { id: true, name: true, startsAt: true, venue: true } },
} as const

/**
 * Send one bounded chunk of whatever is queued, then return.
 *
 * Never throws for an expected condition — a rate cap, quiet hours, an empty
 * queue, a dead mail host and an abort all come back as a `stop` reason, so both
 * runners can simply look at the result and decide how long to wait.
 */
export async function dispatchChunk(options: DispatchOptions): Promise<DispatchResult> {
  const startedAt = Date.now()
  const runnerId = options.runnerId ?? newRunnerId()
  const deadline = Number.isFinite(options.budgetMs) ? startedAt + options.budgetMs : Number.POSITIVE_INFINITY

  const result: DispatchResult = {
    runnerId,
    stop: 'queue-empty',
    reclaimed: 0,
    claimed: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    retried: 0,
    released: 0,
    sentThisHour: 0,
    sentToday: 0,
    campaignsCompleted: [],
    retryAt: null,
    durationMs: 0,
  }
  const finish = (stop: DispatchStop): DispatchResult => {
    result.stop = stop
    result.durationMs = Date.now() - startedAt
    return result
  }

  // ─── a. stale work first, so this chunk can pick it up ───────────────────
  result.reclaimed = await reclaimStale()
  await activateDueCampaigns(options.campaignId)

  const active = (await prisma.campaign.findMany({
    where: { status: CampaignStatus.SENDING, ...(options.campaignId ? { id: options.campaignId } : {}) },
    select: ACTIVE_SELECT,
  })) as ActiveCampaign[]

  if (active.length === 0) return finish('no-active-campaigns')
  const campaignIds = active.map((c) => c.id)

  // ─── b. the rate budget, before any work is claimed ──────────────────────
  const baseThrottle = await getThrottle()
  let budget: Budget = await getBudget(baseThrottle)
  result.sentThisHour = budget.sentThisHour
  result.sentToday = budget.sentToday
  if (budget.allowed <= 0) {
    result.retryAt = budget.retryAt?.toISOString() ?? null
    result.campaignsCompleted = await completeFinishedCampaigns(campaignIds)
    return finish(budget.blockedBy ?? 'queue-empty')
  }

  // How many fit in the time we have? One send plus the delay that precedes it.
  let estimatedSendMs = INITIAL_SEND_MS
  const perMessageMs = baseThrottle.delayMs + estimatedSendMs
  const byTime = Number.isFinite(options.budgetMs) ? Math.max(1, Math.floor(options.budgetMs / perMessageMs)) : MAX_CHUNK
  const limit = Math.min(budget.allowed, byTime, options.maxMessages ?? MAX_CHUNK, MAX_CHUNK)

  // ─── c. claim ────────────────────────────────────────────────────────────
  const claimed = await claimMessages(runnerId, campaignIds, limit)
  result.claimed = claimed.length
  if (claimed.length === 0) {
    result.campaignsCompleted = await completeFinishedCampaigns(campaignIds)
    return finish('queue-empty')
  }
  console.info(`[dispatch] ${runnerId} claimed ${claimed.length} message(s) (budget ${budget.allowed}, by time ${byTime})`)

  // ─── d. one connection, reused ───────────────────────────────────────────
  let smtp: SmtpConfig
  try {
    smtp = await getSmtpConfig()
    assertSmtpConfigured(smtp)
  } catch (err) {
    result.released += await releaseMany(claimed.map((m) => m.id))
    result.error = describeMailError(err)
    console.error(`[dispatch] cannot send: ${result.error}`)
    return finish('smtp-error')
  }

  let transport: Transporter | null = null
  let sentOnConnection = 0
  const attachmentCache = new Map<string, LoadedAttachment[]>()
  const campaignById = new Map(active.map((c) => [c.id, c]))

  let stop: DispatchStop = 'chunk-complete'
  let trackingBase: string | null = null

  try {
    for (let i = 0; i < claimed.length; i++) {
      const msg = claimed[i]
      const remaining = claimed.slice(i).map((m) => m.id)

      if (options.abort?.aborted) {
        result.released += await releaseMany(remaining)
        stop = 'aborted'
        break
      }

      const campaign = campaignById.get(msg.campaignId)
      if (!campaign) {
        result.released += await releaseMany([msg.id])
        continue
      }
      const throttle = withOverrides(baseThrottle, campaign.throttleOverrides)

      // The delay belongs *between* sends, so it precedes every message but the first.
      if (i > 0 && throttle.delayMs > 0) {
        if (Date.now() + throttle.delayMs + estimatedSendMs > deadline) {
          result.released += await releaseMany(remaining)
          stop = 'budget-exhausted'
          break
        }
        await interruptibleSleep(throttle.delayMs, options.abort)
        if (options.abort?.aborted) {
          result.released += await releaseMany(remaining)
          stop = 'aborted'
          break
        }
      } else if (Date.now() + estimatedSendMs > deadline) {
        result.released += await releaseMany(remaining)
        stop = 'budget-exhausted'
        break
      }

      // ─── pause / cancel takes effect here, between messages ─────────────
      const live = await prisma.campaign.findUnique({ where: { id: msg.campaignId }, select: { status: true } })
      if (live?.status !== CampaignStatus.SENDING) {
        // Released by the runner that holds the claim — never by the pause
        // action itself, which would let a second runner claim a row this one
        // is about to send.
        if (live?.status === CampaignStatus.CANCELLED) {
          await skip(msg.id, 'campaign cancelled')
          result.skipped++
        } else {
          result.released += await releaseMany([msg.id])
        }
        console.info(`[dispatch] campaign ${msg.campaignId} is ${live?.status ?? 'gone'} — message ${msg.id} not sent`)
        continue
      }

      // ─── the rate budget again, so the cap is tight under concurrency ───
      budget = await getBudget(throttle)
      result.sentThisHour = budget.sentThisHour
      result.sentToday = budget.sentToday
      if (budget.allowed <= 0) {
        result.released += await releaseMany(remaining)
        result.retryAt = budget.retryAt?.toISOString() ?? null
        stop = budget.blockedBy ?? 'chunk-complete'
        break
      }

      // ─── the recipient, as it stands right now ──────────────────────────
      const contact = await prisma.contact.findUnique({
        where: { id: msg.contactId },
        select: {
          email: true, name: true, organisation: true, phone: true,
          city: true, state: true, type: true, website: true,
          customFields: true, status: true,
        },
      })

      if (!contact) {
        await skip(msg.id, 'contact no longer exists')
        result.skipped++
        continue
      }
      if (contact.status === ContactStatus.ARCHIVED) {
        await skip(msg.id, 'contact was archived')
        result.skipped++
        continue
      }
      if (!contact.email) {
        await skip(msg.id, 'contact no longer has an email address')
        result.skipped++
        continue
      }

      const recipient = contact.email

      // ─── e. suppression, immediately before the send ────────────────────
      // Not at enqueue time: somebody can unsubscribe while a campaign is in
      // flight, and the whole point of a queue is that the gap is real.
      if (await isSuppressed(recipient)) {
        await skip(msg.id, 'suppressed', recipient)
        result.skipped++
        console.info(`[dispatch] skipped ${recipient} — suppressed since enqueue`)
        continue
      }

      // ─── f. tokens, then render for this contact, at send time ──────────
      // Tokens come first because the body's {{unsubscribe_url}} needs one.
      // Without them there is no working opt-out, so a failure here holds the
      // message back rather than sending a mail that cannot be unsubscribed from.
      let tracking: Awaited<ReturnType<typeof prepareTokens>>
      try {
        tracking = await prepareTokens(msg, recipient, trackingBase ??= await getBaseUrl())
      } catch (err) {
        result.released += await releaseMany(remaining)
        result.error = `could not create tracking tokens: ${err instanceof Error ? err.message : String(err)}`
        console.error(`[dispatch] ${result.error}`)
        stop = 'smtp-error'
        break
      }

      // ─── the invitation, when this campaign carries an event ───────────
      // One Invitation row per (event, contact), created on first send and
      // reused on every retry, so the token in the recipient's inbox is the
      // token in the database. Like the unsubscribe token, a failure here
      // holds the message back rather than sending an invitation whose RSVP
      // link does not work.
      let invitationUrl: string | null = null
      if (campaign.eventId) {
        try {
          const token = await ensureInvitation(campaign.eventId, msg.contactId, campaign.id)
          invitationUrl = rsvpUrl(trackingBase!, token)
        } catch (err) {
          result.released += await releaseMany(remaining)
          result.error = `could not create the RSVP invitation: ${err instanceof Error ? err.message : String(err)}`
          console.error(`[dispatch] ${result.error}`)
          stop = 'smtp-error'
          break
        }
      }

      const rendered = renderTemplate(campaign.template, {
        contact: contact as RenderContact,
        event: campaign.event,
        rsvpUrl: invitationUrl,
        unsubscribeUrl: tracking.urls.unsubscribePage,
        mode: 'send',
      })
      // Tags with no value render empty and were shown on the preview screen.
      // These three, though, mean the email would carry something wrong or
      // unsafe — refuse this message rather than send it.
      const blocking = rendered.warnings.filter((w) => w.kind === 'unknown_tag' || w.kind === 'malformed' || w.kind === 'unsafe_url')
      if (blocking.length > 0) {
        await fail(msg.id, msg.attempts + 1, `not sent: ${blocking.map((w) => w.message).join('; ')}`)
        result.failed++
        continue
      }

      // ─── 5. test mode: the real audience is never touched ───────────────
      // Read live, not just from the campaign row, so turning the setting on
      // mid-campaign diverts the remainder.
      const testMode = campaign.isTestMode || (await getSetting('sendTestMode'))
      const testEmails = await getSetting('sendTestEmails')
      if (testMode && testEmails.length === 0) {
        result.released += await releaseMany(remaining)
        result.error = 'Test mode is on but no test addresses are configured (Settings → Sending). Nothing was sent.'
        console.error(`[dispatch] ${result.error}`)
        stop = 'smtp-error'
        break
      }
      const deliverTo = testMode ? testEmails : [recipient]

      // Click rewriting and the open pixel apply to the HTML part only. Best
      // effort: if the link table is unreachable the mail still goes, untracked,
      // with the unsubscribe link and headers intact.
      let html = rendered.html
      try {
        html = (await applyTracking(rendered.html, { campaignId: campaign.id, base: trackingBase!, trackingToken: tracking.trackingToken, urls: tracking.urls })).html
      } catch (err) {
        console.error(`[dispatch] message ${msg.id}: link tracking skipped: ${err instanceof Error ? err.message : err}`)
      }

      // ─── the per-domain-per-minute cap ──────────────────────────────────
      // Measured on the domain actually being mailed, which is what the cap
      // exists to protect.
      const left = await domainBudget(deliverTo[0], throttle)
      if (left <= 0) {
        const nextMinute = new Date(Date.now() + 60_000)
        nextMinute.setSeconds(0, 0)
        await release(msg.id, nextMinute)
        result.retried++
        continue
      }

      // ─── d. the connection, reopened every batchSize messages ───────────
      if (!transport || sentOnConnection >= throttle.batchSize) {
        transport?.close()
        transport = createSmtpTransport(smtp)
        sentOnConnection = 0
      }

      let attachments = attachmentCache.get(campaign.id)
      if (!attachments) {
        try {
          attachments = await loadCampaignAttachments(campaign.id)
        } catch (err) {
          result.released += await releaseMany(remaining)
          result.error = err instanceof Error ? err.message : 'attachment could not be read'
          console.error(`[dispatch] ${result.error}`)
          stop = 'smtp-error'
          break
        }
        attachmentCache.set(campaign.id, attachments)
      }

      // ─── the Message-ID, so a bounce days later can be traced back ─────
      // Generated rather than left to nodemailer, because the id is how the
      // phase 8 IMAP poller ties a DSN to this row: it encodes msg.id and an
      // HMAC only this app can produce (lib/bounces/message-id.ts explains why
      // this and not VERP). Stored BEFORE the send, so a mail that is accepted
      // but whose SENT write is lost is still correlatable. Reused on a retry,
      // for the same reason the tracking tokens are.
      const fromAddress = campaign.fromEmail || smtp.fromEmail
      let smtpMessageId = msg.smtpMessageId ?? null
      if (!smtpMessageId) {
        const candidate = buildSmtpMessageId(msg.id, fromAddress)
        if (candidate) {
          // updateMany with the null guard, so a concurrent writer cannot
          // replace an id already in a recipient's inbox.
          await prisma.message.updateMany({ where: { id: msg.id, smtpMessageId: null }, data: { smtpMessageId: candidate } })
          smtpMessageId =
            (await prisma.message.findUnique({ where: { id: msg.id }, select: { smtpMessageId: true } }))?.smtpMessageId ?? null
        }
      }

      const sendStarted = Date.now()
      try {
        await transport.sendMail({
          // Omitted when there is no signing secret: nodemailer then generates
          // its own random id, the mail still goes, and the bounce poller falls
          // back to its weaker matches (which never suppress).
          ...(smtpMessageId ? { messageId: `<${smtpMessageId}>` } : {}),
          from: {
            name: campaign.fromName || smtp.fromName,
            address: fromAddress,
          },
          to: deliverTo.join(', '),
          replyTo: campaign.replyTo || smtp.replyTo || undefined,
          // [TEST] makes a diverted mail unmistakable in the tester's inbox;
          // the Message row still records the real rendered subject.
          subject: testMode ? `[TEST] ${rendered.subject}` : rendered.subject,
          html,
          text: rendered.text,
          attachments: attachments.map((a) => ({ filename: a.filename, content: a.content, contentType: a.contentType })),
          headers: {
            'X-InviteFlow-Campaign': campaign.id,
            'X-InviteFlow-Message': String(msg.id),
            // Gmail / Yahoo bulk-sender rules: both headers, https one-click endpoint.
            ...unsubscribeHeaders(tracking.urls.unsubscribeOneClick),
            ...(testMode ? { 'X-InviteFlow-Test-Mode': 'true', 'X-InviteFlow-Intended-Recipient': recipient } : {}),
          },
        })
        sentOnConnection++

        // ─── g. record SENT, then count it ────────────────────────────────
        // The row is written before the next delay, so the window in which a
        // crash could cause a resend is this statement, not the whole chunk.
        await prisma.message.update({
          where: { id: msg.id },
          data: {
            status: MessageStatus.SENT,
            sentAt: new Date(),
            email: recipient,
            subject: rendered.subject.slice(0, 400),
            divertedTo: testMode ? deliverTo.join(', ').slice(0, 190) : null,
            attempts: msg.attempts + 1,
            error: null,
            claimedBy: null,
            claimedAt: null,
          },
        })
        await recordSend(deliverTo[0], throttle)
        result.sent++
        estimatedSendMs = Math.max(500, Date.now() - sendStarted)
      } catch (err) {
        const { retryable, fatal, reason } = classify(err)
        const attempts = msg.attempts + 1
        const canRetry = retryable && attempts < throttle.maxAttempts

        if (canRetry) {
          await prisma.message.update({
            where: { id: msg.id },
            data: {
              status: MessageStatus.PENDING,
              claimedBy: null,
              claimedAt: null,
              attempts,
              nextAttemptAt: backoffFor(attempts),
              error: reason.slice(0, 1000),
            },
          })
          result.retried++
        } else {
          await fail(msg.id, attempts, reason)
          result.failed++
        }

        console.error(`[dispatch] message ${msg.id} to ${deliverTo.join(', ')} failed (attempt ${attempts}): ${reason}`)

        if (fatal) {
          transport?.close()
          transport = null
          result.released += await releaseMany(claimed.slice(i + 1).map((m) => m.id))
          result.error = reason
          stop = 'smtp-error'
          break
        }
        // A dropped connection for one recipient still means the socket is suspect.
        if ((err as { code?: string }).code) {
          transport?.close()
          transport = null
        }
      }
    }
  } finally {
    transport?.close()
  }

  result.campaignsCompleted = await completeFinishedCampaigns(campaignIds)
  return finish(stop)
}

async function skip(id: number, reason: string, email?: string): Promise<void> {
  await prisma.message.update({
    where: { id },
    data: {
      status: MessageStatus.SKIPPED,
      error: reason.slice(0, 1000),
      claimedBy: null,
      claimedAt: null,
      ...(email ? { email } : {}),
    },
  })
}

async function fail(id: number, attempts: number, reason: string): Promise<void> {
  await prisma.message.update({
    where: { id },
    data: {
      status: MessageStatus.FAILED,
      attempts,
      error: reason.slice(0, 1000),
      claimedBy: null,
      claimedAt: null,
    },
  })
}

/** Fixed-width one-liner for a runner's log. */
export function describeDispatch(r: DispatchResult): string {
  const parts = [
    `stop=${r.stop}`,
    `claimed=${r.claimed}`,
    `sent=${r.sent}`,
    `failed=${r.failed}`,
    `skipped=${r.skipped}`,
    `retried=${r.retried}`,
    `released=${r.released}`,
    `reclaimed=${r.reclaimed}`,
    `hour=${r.sentThisHour}`,
    `day=${r.sentToday}`,
    `${r.durationMs}ms`,
  ]
  if (r.error) parts.push(`error="${r.error}"`)
  return parts.join(' ')
}
