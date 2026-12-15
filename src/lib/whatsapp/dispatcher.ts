// lib/whatsapp/dispatcher.ts — ALL WhatsApp sending logic. There is exactly one.
//
// The same contract as lib/sending/dispatcher.ts, deliberately: two runners
// call it and nothing else does —
//
//   scripts/worker.ts              long-lived loop on a VPS
//   /api/cron/wa-dispatch          external pinger / Vercel cron
//
// and it is claim-based for the same reason: a 10,000-recipient campaign cannot
// live inside a 60-second function, so the queue is the `wa_messages` table and
// a chunk of work is claimed out of it with one atomic statement:
//
//   UPDATE wa_messages SET status='CLAIMED', claimed_by=?, claimed_at=UTC_TIMESTAMP(3)
//    WHERE status='PENDING' AND next_attempt_at <= UTC_TIMESTAMP(3) AND campaign_id IN (…)
//    ORDER BY priority, id LIMIT ?
//
// UTC_TIMESTAMP, never NOW(): Prisma writes every DateTime in UTC while MySQL's
// NOW() answers in the session time zone, and on this dev box that is IST —
// which silently skipped every retry backoff when the email queue was built.
// The same trap, the same answer. See the long note in the email dispatcher.
//
// ---------------------------------------------------------------------------
// Where WhatsApp genuinely differs, and what that changes here
// ---------------------------------------------------------------------------
// 1. SENT means "Meta accepted it", not "it arrived". Delivery, reading and
//    late failures arrive later over the webhook, keyed on the `wamid` this
//    function persists. So this dispatcher's job finishes earlier than the
//    email one's, and the row it writes is deliberately not the final word.
//
// 2. There is no connection to reuse. Each send is an HTTPS request, so there
//    is no batchSize, no transport to reopen, and no "the socket is suspect"
//    branch. What replaces it is the error code: an expired token or a paused
//    template means every remaining message in the chunk would fail the same
//    way, so the chunk stops.
//
// 3. An empty parameter is a hard rejection. A blank {{1}} is error 132000, not
//    a blank in a sentence, so a message whose parameters do not all resolve is
//    FAILED here rather than sent — and the preview screen refuses to launch
//    when it can see that coming.
//
// 4. "Undeliverable" is actionable. 131026 means the number is not on WhatsApp;
//    every further attempt costs money and pushes the sending number's quality
//    rating down, so that number goes on the opt-out list as UNDELIVERABLE.
//
// Known limit, stated plainly: as with SMTP, if the process dies between "Meta
// accepted it" and "the row was written", the reclaim will send that one
// message a second time. Meta exposes no idempotency key for /messages, so the
// window cannot be closed from this side — it can only be kept to a single
// statement, which it is.

import { hostname } from 'node:os'
import { randomUUID } from 'node:crypto'
import { CampaignStatus, ContactStatus, Prisma, WaMessageStatus, WaOptOutReason } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { getSetting } from '@/lib/settings'
import type { RenderContact } from '@/lib/templates/render'
import { staleClaimMinutes } from '@/lib/sending/throttle'
import {
  assertSendable,
  describeWaError,
  getWaConfig,
  sendTemplateMessage,
  WaNotConfiguredError,
  type WaConfig,
} from '@/lib/whatsapp/client'
import { buildComponents, renderParams } from '@/lib/whatsapp/render'
import { classifyWaError } from '@/lib/whatsapp/status'
import { addOptOut, isOptedOut } from '@/lib/whatsapp/optout'
import { getBaseUrl } from '@/lib/tracking/service'
import { ensureInvitation, rsvpUrl } from '@/lib/events/rsvp'
import {
  getWaBudget,
  getWaThrottle,
  recordWaSend,
  withWaOverrides,
  type WaBudget,
} from '@/lib/whatsapp/throttle'

/** Hard ceiling on one chunk, whatever the budget says. */
const MAX_CHUNK = 500

/** Initial guess at how long one send takes; replaced by measurement. */
const INITIAL_SEND_MS = 800

/** Backoff after a retryable failure: 1 min, 5 min, 25 min, … capped at 2 hours. */
const BACKOFF_BASE_MS = 60_000
const BACKOFF_FACTOR = 5
const BACKOFF_MAX_MS = 2 * 60 * 60 * 1000

export type WaDispatchStop =
  | 'disabled'
  | 'no-active-campaigns'
  | 'queue-empty'
  | 'quiet-hours'
  | 'hourly-cap'
  | 'daily-cap'
  | 'budget-exhausted'
  | 'chunk-complete'
  | 'aborted'
  | 'api-error'

export interface WaDispatchOptions {
  /** Wall-clock budget. Number.POSITIVE_INFINITY for "no deadline". */
  budgetMs: number
  campaignId?: string
  runnerId?: string
  abort?: { aborted: boolean }
  maxMessages?: number
}

export interface WaDispatchResult {
  runnerId: string
  stop: WaDispatchStop
  reclaimed: number
  claimed: number
  sent: number
  failed: number
  skipped: number
  retried: number
  released: number
  /** Numbers added to the opt-out list because they cannot receive WhatsApp. */
  undeliverable: number
  sentThisHour: number
  sentToday: number
  campaignsCompleted: string[]
  retryAt: string | null
  durationMs: number
  error?: string
}

function newRunnerId(): string {
  return `wa:${hostname().slice(0, 16)}:${process.pid}:${randomUUID().slice(0, 8)}`.slice(0, 64)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Sleep in slices so an abort or a pause is noticed inside a long delay. */
async function interruptibleSleep(ms: number, abort?: { aborted: boolean }): Promise<void> {
  let left = ms
  while (left > 0) {
    if (abort?.aborted) return
    const step = Math.min(250, left)
    await sleep(step)
    left -= step
  }
}

// ---------------------------------------------------------------------------
// a. Reclaim stale work
// ---------------------------------------------------------------------------

/**
 * Any row still CLAIMED after the stale window goes back to PENDING — the only
 * recovery a killed worker or a timed-out function needs.
 *
 * `attempts` is deliberately NOT incremented: the row may never have reached
 * Meta, and burning an attempt on a worker's death would eventually fail a
 * message that was never actually tried.
 */
export async function reclaimStaleWa(): Promise<number> {
  const minutes = Prisma.raw(String(Math.max(1, Math.floor(staleClaimMinutes()))))
  return prisma.$executeRaw`
    UPDATE wa_messages
       SET status = 'PENDING', claimed_by = NULL, claimed_at = NULL
     WHERE status = 'CLAIMED'
       AND claimed_at < DATE_SUB(UTC_TIMESTAMP(3), INTERVAL ${minutes} MINUTE)
  `
}

// ---------------------------------------------------------------------------
// Campaign state transitions the runner owns
// ---------------------------------------------------------------------------

async function activateDueWaCampaigns(campaignId?: string): Promise<number> {
  const res = await prisma.waCampaign.updateMany({
    where: {
      status: CampaignStatus.SCHEDULED,
      scheduledAt: { lte: new Date() },
      ...(campaignId ? { id: campaignId } : {}),
    },
    data: { status: CampaignStatus.SENDING, startedAt: new Date() },
  })
  if (res.count > 0) console.info(`[wa-dispatch] activated ${res.count} scheduled campaign(s)`)
  return res.count
}

/**
 * A SENDING campaign with nothing PENDING or CLAIMED left is finished.
 *
 * Note that SENT is enough to be "done" here even though delivery has not been
 * confirmed: the queue's work is over, and waiting for every `delivered`
 * callback would leave a campaign SENDING forever because of one handset that
 * is switched off.
 */
async function completeFinishedWaCampaigns(campaignIds: string[]): Promise<string[]> {
  if (campaignIds.length === 0) return []
  const completed: string[] = []

  for (const id of campaignIds) {
    const outstanding = await prisma.waMessage.count({
      where: { campaignId: id, status: { in: [WaMessageStatus.PENDING, WaMessageStatus.CLAIMED] } },
    })
    if (outstanding > 0) continue

    const res = await prisma.waCampaign.updateMany({
      where: { id, status: CampaignStatus.SENDING },
      data: { status: CampaignStatus.COMPLETED, completedAt: new Date() },
    })
    if (res.count > 0) {
      const counts = await waCountsFor(id)
      completed.push(id)
      console.info(
        `[wa-dispatch] campaign ${id} completed — sent ${counts.SENT ?? 0}, failed ${counts.FAILED ?? 0}, skipped ${counts.SKIPPED ?? 0}`
      )
      await writeAudit({
        action: 'whatsapp.campaign.complete',
        userId: null,
        entity: 'WaCampaign',
        entityId: id,
        meta: { sent: counts.SENT ?? 0, failed: counts.FAILED ?? 0, skipped: counts.SKIPPED ?? 0 },
      })
    }
  }
  return completed
}

async function waCountsFor(campaignId: string): Promise<Partial<Record<WaMessageStatus, number>>> {
  const rows = await prisma.waMessage.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } })
  const out: Partial<Record<WaMessageStatus, number>> = {}
  for (const r of rows) out[r.status] = r._count._all
  return out
}

// ---------------------------------------------------------------------------
// c. The atomic claim
// ---------------------------------------------------------------------------

export interface ClaimedWaMessage {
  id: number
  campaignId: string
  contactId: string
  phone: string
  attempts: number
  /** Set on a retry of a row that was already accepted once — see below. */
  wamid: string | null
}

export async function claimWaMessages(runnerId: string, campaignIds: string[], limit: number): Promise<ClaimedWaMessage[]> {
  if (campaignIds.length === 0 || limit <= 0) return []

  const take = Prisma.raw(String(Math.max(1, Math.min(MAX_CHUNK, Math.floor(limit)))))

  const updated = await prisma.$executeRaw`
    UPDATE wa_messages
       SET status = 'CLAIMED', claimed_by = ${runnerId}, claimed_at = UTC_TIMESTAMP(3)
     WHERE status = 'PENDING'
       AND next_attempt_at <= UTC_TIMESTAMP(3)
       AND campaign_id IN (${Prisma.join(campaignIds)})
     ORDER BY priority, id
     LIMIT ${take}
  `
  if (updated === 0) return []

  return prisma.waMessage.findMany({
    where: { claimedBy: runnerId, status: WaMessageStatus.CLAIMED },
    orderBy: [{ priority: 'asc' }, { id: 'asc' }],
    select: { id: true, campaignId: true, contactId: true, phone: true, attempts: true, wamid: true },
  })
}

async function releaseManyWa(ids: number[]): Promise<number> {
  if (ids.length === 0) return 0
  const res = await prisma.waMessage.updateMany({
    where: { id: { in: ids }, status: WaMessageStatus.CLAIMED },
    data: { status: WaMessageStatus.PENDING, claimedBy: null, claimedAt: null },
  })
  return res.count
}

function backoffFor(attempts: number): Date {
  const ms = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * BACKOFF_FACTOR ** Math.max(0, attempts - 1))
  return new Date(Date.now() + ms)
}

// ---------------------------------------------------------------------------
// The chunk
// ---------------------------------------------------------------------------

interface ActiveWaCampaign {
  id: string
  name: string
  status: CampaignStatus
  isTestMode: boolean
  headerMediaUrl: string | null
  buttonParamMap: Prisma.JsonValue
  throttleOverrides: Prisma.JsonValue
  eventId: string | null
  event: { id: string; name: string; startsAt: Date; venue: string | null } | null
  template: {
    id: string
    name: string
    language: string
    status: string
    headerFormat: string
    headerText: string | null
    bodyText: string
    paramMap: Prisma.JsonValue
    headerParamMap: Prisma.JsonValue
  }
}

const WA_ACTIVE_SELECT = {
  id: true,
  name: true,
  status: true,
  isTestMode: true,
  headerMediaUrl: true,
  buttonParamMap: true,
  throttleOverrides: true,
  eventId: true,
  event: { select: { id: true, name: true, startsAt: true, venue: true } },
  template: {
    select: {
      id: true,
      name: true,
      language: true,
      status: true,
      headerFormat: true,
      headerText: true,
      bodyText: true,
      paramMap: true,
      headerParamMap: true,
    },
  },
} as const

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v : '')) : []
}

/**
 * Send one bounded chunk of whatever is queued, then return.
 *
 * Never throws for an expected condition — a cap, quiet hours, an empty queue,
 * a dead API, an abort and "WhatsApp is switched off" all come back as a `stop`
 * reason, so both runners can simply look at the result and decide how long to
 * wait.
 */
export async function dispatchWaChunk(options: WaDispatchOptions): Promise<WaDispatchResult> {
  const startedAt = Date.now()
  const runnerId = options.runnerId ?? newRunnerId()
  const deadline = Number.isFinite(options.budgetMs) ? startedAt + options.budgetMs : Number.POSITIVE_INFINITY

  const result: WaDispatchResult = {
    runnerId,
    stop: 'queue-empty',
    reclaimed: 0,
    claimed: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    retried: 0,
    released: 0,
    undeliverable: 0,
    sentThisHour: 0,
    sentToday: 0,
    campaignsCompleted: [],
    retryAt: null,
    durationMs: 0,
  }
  const finish = (stop: WaDispatchStop): WaDispatchResult => {
    result.stop = stop
    result.durationMs = Date.now() - startedAt
    return result
  }

  // ─── the master switch, before anything else ─────────────────────────────
  // Checked first and cheaply, so a deployment with no WhatsApp credentials
  // does no database work at all on every worker tick.
  let config: WaConfig
  try {
    config = await getWaConfig()
    assertSendable(config)
  } catch (err) {
    if (err instanceof WaNotConfiguredError) return finish('disabled')
    result.error = describeWaError(err)
    return finish('api-error')
  }

  // ─── a. stale work first, so this chunk can pick it up ───────────────────
  result.reclaimed = await reclaimStaleWa()
  await activateDueWaCampaigns(options.campaignId)

  const active = (await prisma.waCampaign.findMany({
    where: { status: CampaignStatus.SENDING, ...(options.campaignId ? { id: options.campaignId } : {}) },
    select: WA_ACTIVE_SELECT,
  })) as ActiveWaCampaign[]

  if (active.length === 0) return finish('no-active-campaigns')
  const campaignIds = active.map((c) => c.id)

  // ─── b. the rate budget, before any work is claimed ──────────────────────
  const baseThrottle = await getWaThrottle()
  let budget: WaBudget = await getWaBudget(baseThrottle)
  result.sentThisHour = budget.sentThisHour
  result.sentToday = budget.sentToday
  if (budget.allowed <= 0) {
    result.retryAt = budget.retryAt?.toISOString() ?? null
    result.campaignsCompleted = await completeFinishedWaCampaigns(campaignIds)
    return finish(budget.blockedBy ?? 'queue-empty')
  }

  let estimatedSendMs = INITIAL_SEND_MS
  const perMessageMs = baseThrottle.delayMs + estimatedSendMs
  const byTime = Number.isFinite(options.budgetMs) ? Math.max(1, Math.floor(options.budgetMs / perMessageMs)) : MAX_CHUNK
  const limit = Math.min(budget.allowed, byTime, options.maxMessages ?? MAX_CHUNK, MAX_CHUNK)

  // ─── c. claim ────────────────────────────────────────────────────────────
  const claimed = await claimWaMessages(runnerId, campaignIds, limit)
  result.claimed = claimed.length
  if (claimed.length === 0) {
    result.campaignsCompleted = await completeFinishedWaCampaigns(campaignIds)
    return finish('queue-empty')
  }
  console.info(`[wa-dispatch] ${runnerId} claimed ${claimed.length} message(s) (budget ${budget.allowed}, by time ${byTime})`)

  const campaignById = new Map(active.map((c) => [c.id, c]))
  let stop: WaDispatchStop = 'chunk-complete'
  let baseUrl: string | null = null

  for (let i = 0; i < claimed.length; i++) {
    const msg = claimed[i]
    const remaining = claimed.slice(i).map((m) => m.id)

    if (options.abort?.aborted) {
      result.released += await releaseManyWa(remaining)
      stop = 'aborted'
      break
    }

    const campaign = campaignById.get(msg.campaignId)
    if (!campaign) {
      result.released += await releaseManyWa([msg.id])
      continue
    }
    const throttle = withWaOverrides(baseThrottle, campaign.throttleOverrides)

    // The delay belongs BETWEEN sends, so it precedes every message but the first.
    if (i > 0 && throttle.delayMs > 0) {
      if (Date.now() + throttle.delayMs + estimatedSendMs > deadline) {
        result.released += await releaseManyWa(remaining)
        stop = 'budget-exhausted'
        break
      }
      await interruptibleSleep(throttle.delayMs, options.abort)
      if (options.abort?.aborted) {
        result.released += await releaseManyWa(remaining)
        stop = 'aborted'
        break
      }
    } else if (Date.now() + estimatedSendMs > deadline) {
      result.released += await releaseManyWa(remaining)
      stop = 'budget-exhausted'
      break
    }

    // ─── pause / cancel takes effect here, between messages ───────────────
    const live = await prisma.waCampaign.findUnique({ where: { id: msg.campaignId }, select: { status: true } })
    if (live?.status !== CampaignStatus.SENDING) {
      // Released by the runner that HOLDS the claim, never by the pause action
      // itself — which would let a second runner claim a row this one is about
      // to put on the wire.
      if (live?.status === CampaignStatus.CANCELLED) {
        await skipWa(msg.id, 'campaign cancelled')
        result.skipped++
      } else {
        result.released += await releaseManyWa([msg.id])
      }
      continue
    }

    // ─── the rate budget again, so the cap is tight under concurrency ─────
    budget = await getWaBudget(throttle)
    result.sentThisHour = budget.sentThisHour
    result.sentToday = budget.sentToday
    if (budget.allowed <= 0) {
      result.released += await releaseManyWa(remaining)
      result.retryAt = budget.retryAt?.toISOString() ?? null
      stop = budget.blockedBy ?? 'chunk-complete'
      break
    }

    // ─── the recipient, as it stands right now ────────────────────────────
    const contact = await prisma.contact.findUnique({
      where: { id: msg.contactId },
      select: {
        email: true, name: true, organisation: true, phone: true, phoneE164: true,
        city: true, state: true, type: true, website: true,
        customFields: true, status: true,
      },
    })

    if (!contact) {
      await skipWa(msg.id, 'contact no longer exists')
      result.skipped++
      continue
    }
    if (contact.status === ContactStatus.ARCHIVED) {
      await skipWa(msg.id, 'contact was archived')
      result.skipped++
      continue
    }
    if (!contact.phoneE164) {
      await skipWa(msg.id, 'contact no longer has a usable phone number')
      result.skipped++
      continue
    }

    const recipient = contact.phoneE164

    // ─── opt-out, immediately before the send ─────────────────────────────
    // Not at enqueue time: somebody can reply STOP while a campaign is in
    // flight, and the whole point of a queue is that the gap is real. On
    // WhatsApp that gap is also where the reputation damage happens.
    if (await isOptedOut(recipient)) {
      await skipWa(msg.id, 'opted out', recipient)
      result.skipped++
      console.info(`[wa-dispatch] skipped ${recipient} — opted out since enqueue`)
      continue
    }

    // ─── the invitation, when this campaign carries an event ──────────────
    // One Invitation row per (event, contact), reused on every retry, so the
    // link in the recipient's chat is the link in the database. Shared with
    // email: the same contact invited on both channels gets one RSVP token.
    let invitationUrl: string | null = null
    if (campaign.eventId) {
      try {
        baseUrl ??= await getBaseUrl()
        const token = await ensureInvitation(campaign.eventId, msg.contactId, null)
        invitationUrl = rsvpUrl(baseUrl, token)
      } catch (err) {
        result.released += await releaseManyWa(remaining)
        result.error = `could not create the RSVP invitation: ${err instanceof Error ? err.message : String(err)}`
        console.error(`[wa-dispatch] ${result.error}`)
        stop = 'api-error'
        break
      }
    }

    // ─── parameters, resolved for this contact ────────────────────────────
    const params = renderParams(
      {
        paramMap: asStringArray(campaign.template.paramMap),
        headerParamMap: asStringArray(campaign.template.headerParamMap),
        headerFormat: campaign.template.headerFormat as 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO',
      },
      {
        contact: contact as RenderContact,
        event: campaign.event,
        rsvpUrl: invitationUrl,
        // WhatsApp opt-out is a reply, not a link, so there is no
        // per-recipient unsubscribe URL to render.
        unsubscribeUrl: null,
        mode: 'send',
      },
      { buttonParamMap: asStringArray(campaign.buttonParamMap) }
    )

    // A blank parameter is error 132000 at Meta, not a blank in a sentence.
    // Failing here costs one row; sending would cost the message AND a
    // rejection against the account.
    if (params.blank.length > 0) {
      await failWa(
        msg.id,
        msg.attempts + 1,
        null,
        `not sent: ${params.blank.map((b) => `"${b}"`).join(', ')} resolved to nothing, and WhatsApp rejects an empty parameter. Give the mapping a fallback.`
      )
      result.failed++
      continue
    }
    const blockingTags = params.warnings.filter((w) => w.kind === 'unknown_tag' || w.kind === 'malformed')
    if (blockingTags.length > 0) {
      await failWa(msg.id, msg.attempts + 1, null, `not sent: ${blockingTags.map((w) => w.message).join('; ')}`)
      result.failed++
      continue
    }

    // ─── test mode: the real audience is never touched ────────────────────
    // Read live, not just from the campaign row, so turning the setting on
    // mid-campaign diverts the remainder.
    const testMode = campaign.isTestMode || (await getSetting('waTestMode'))
    const testNumbers = await getSetting('waTestNumbers')
    if (testMode && testNumbers.length === 0) {
      result.released += await releaseManyWa(remaining)
      result.error = 'WhatsApp test mode is on but no test numbers are configured (Settings → WhatsApp sending). Nothing was sent.'
      console.error(`[wa-dispatch] ${result.error}`)
      stop = 'api-error'
      break
    }
    const deliverTo = testMode ? testNumbers[0] : recipient

    const components = buildComponents(params, {
      headerFormat: campaign.template.headerFormat as 'NONE' | 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO',
      headerMediaUrl: campaign.headerMediaUrl,
    })

    const sendStarted = Date.now()
    try {
      const { wamid } = await sendTemplateMessage(config, {
        to: deliverTo,
        templateName: campaign.template.name,
        languageCode: campaign.template.language,
        components,
      })

      // ─── record SENT, then count it ─────────────────────────────────────
      // Written immediately, before the next delay, so the window in which a
      // crash could cause a resend is this statement and nothing else. The
      // wamid matters most: without it the webhook has no handle on this row
      // and its delivery can never be reconciled.
      await prisma.waMessage.update({
        where: { id: msg.id },
        data: {
          status: WaMessageStatus.SENT,
          wamid,
          sentAt: new Date(),
          phone: recipient,
          params: {
            body: params.body.map((p) => p.value),
            header: params.header.map((p) => p.value),
            buttons: params.buttons.map((p) => p.value),
          } as Prisma.InputJsonValue,
          divertedTo: testMode ? deliverTo.slice(0, 20) : null,
          attempts: msg.attempts + 1,
          error: null,
          errorCode: null,
          claimedBy: null,
          claimedAt: null,
        },
      })
      await recordWaSend(throttle)
      result.sent++
      estimatedSendMs = Math.max(200, Date.now() - sendStarted)
    } catch (err) {
      const { retryable, fatal, undeliverable, perUserLimit, reason } = classifyWaError(err)
      const code = (err as { code?: number | null }).code ?? null
      const attempts = msg.attempts + 1
      const canRetry = retryable && attempts < throttle.maxAttempts

      if (perUserLimit) {
        // Meta is rate-limiting marketing to this person. Retrying is futile
        // and is exactly what the limit exists to discourage.
        await skipWa(msg.id, reason, recipient, code)
        result.skipped++
      } else if (undeliverable) {
        await failWa(msg.id, attempts, code, reason)
        result.failed++
        // Not a WhatsApp user. Every further attempt costs money and quality
        // rating for a message that cannot arrive, so stop trying — on this
        // campaign and every future one.
        const { created } = await addOptOut({
          phone: recipient,
          reason: WaOptOutReason.UNDELIVERABLE,
          note: `Meta reported this number as undeliverable: ${reason}`.slice(0, 500),
          actorId: null,
        })
        if (created) result.undeliverable++
      } else if (canRetry) {
        await prisma.waMessage.update({
          where: { id: msg.id },
          data: {
            status: WaMessageStatus.PENDING,
            claimedBy: null,
            claimedAt: null,
            attempts,
            nextAttemptAt: backoffFor(attempts),
            error: reason.slice(0, 1000),
            errorCode: code,
          },
        })
        result.retried++
      } else {
        await failWa(msg.id, attempts, code, reason)
        result.failed++
      }

      console.error(`[wa-dispatch] message ${msg.id} to ${deliverTo} failed (attempt ${attempts}): ${reason}`)

      if (fatal) {
        // Every remaining message would fail the same way: an expired token, a
        // paused template, a de-registered number.
        result.released += await releaseManyWa(claimed.slice(i + 1).map((m) => m.id))
        result.error = reason
        stop = 'api-error'
        break
      }
    }
  }

  result.campaignsCompleted = await completeFinishedWaCampaigns(campaignIds)
  return finish(stop)
}

async function skipWa(id: number, reason: string, phone?: string, errorCode?: number | null): Promise<void> {
  await prisma.waMessage.update({
    where: { id },
    data: {
      status: WaMessageStatus.SKIPPED,
      error: reason.slice(0, 1000),
      ...(errorCode !== undefined ? { errorCode } : {}),
      claimedBy: null,
      claimedAt: null,
      ...(phone ? { phone } : {}),
    },
  })
}

async function failWa(id: number, attempts: number, errorCode: number | null, reason: string): Promise<void> {
  await prisma.waMessage.update({
    where: { id },
    data: {
      status: WaMessageStatus.FAILED,
      attempts,
      failedAt: new Date(),
      errorCode,
      error: reason.slice(0, 1000),
      claimedBy: null,
      claimedAt: null,
    },
  })
}

/** Fixed-width one-liner for a runner's log. */
export function describeWaDispatch(r: WaDispatchResult): string {
  const parts = [
    `stop=${r.stop}`,
    `claimed=${r.claimed}`,
    `sent=${r.sent}`,
    `failed=${r.failed}`,
    `skipped=${r.skipped}`,
    `retried=${r.retried}`,
    `released=${r.released}`,
    `reclaimed=${r.reclaimed}`,
    `undeliverable=${r.undeliverable}`,
    `hour=${r.sentThisHour}`,
    `day=${r.sentToday}`,
    `${r.durationMs}ms`,
  ]
  if (r.error) parts.push(`error="${r.error}"`)
  return parts.join(' ')
}
