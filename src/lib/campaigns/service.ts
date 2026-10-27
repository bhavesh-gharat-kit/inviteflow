// lib/campaigns/service.ts — campaign CRUD, the launch gate, and live progress.
//
// The sending itself is not here: that is lib/sending/dispatcher.ts, called by
// the two runners. This module's job is everything a human does to a campaign —
// create it, look at what it would do, authorise it, pause it, cancel it.
//
// The launch is the one operation worth reading closely. It is the successor to
// the Python pipeline's `--live` flag plus `Type "SEND" to proceed`, and it is
// built so that the only way to send is through a preview whose numbers were
// produced by the same code that enqueues the rows.

import { CampaignStatus, MessageStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { getSetting } from '@/lib/settings'
import { getBaseUrl } from '@/lib/tracking/service'
import { discoverVariables, renderTemplate } from '@/lib/templates/render'
import { assertSmtpConfigured, getSmtpConfig, SmtpNotConfiguredError } from '@/lib/sending/smtp'
import { syncCampaignAttachments } from '@/lib/sending/attachments'
import { ENQUEUE_CHUNK, resolveAudience, totalDropped, type AudienceReport } from '@/lib/sending/audience'
import {
  currentCounters,
  estimateCompletion,
  getBudget,
  getThrottle,
  withOverrides,
  type CompletionEstimate,
  type CounterRow,
  type Throttle,
} from '@/lib/sending/throttle'
import {
  CAMPAIGN_PAGE_SIZE,
  FAILURE_SAMPLE_SIZE,
  type CampaignInput,
  type CampaignListQuery,
} from '@/lib/validation/campaigns'

/** Statuses a human may still edit. Everything else has messages in the queue. */
const EDITABLE: CampaignStatus[] = [CampaignStatus.DRAFT]

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function listCampaigns(query: CampaignListQuery) {
  // Sequence steps send through hidden campaigns of their own; they live on the sequence page.
  const where: Prisma.CampaignWhereInput = { isFollowUp: false }
  if (query.q) where.name = { contains: query.q }
  if (query.status) where.status = query.status as CampaignStatus

  const [total, campaigns] = await Promise.all([
    prisma.campaign.count({ where }),
    prisma.campaign.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * CAMPAIGN_PAGE_SIZE,
      take: CAMPAIGN_PAGE_SIZE,
      select: {
        id: true,
        name: true,
        status: true,
        isTestMode: true,
        totalRecipients: true,
        scheduledAt: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
        template: { select: { id: true, name: true } },
        event: { select: { id: true, name: true } },
        createdBy: { select: { name: true } },
        _count: { select: { lists: true } },
      },
    }),
  ])

  // One grouped query for every campaign on the page: live counts that cannot
  // drift, without a counter column to keep in sync.
  const counts = await messageCounts(campaigns.map((c) => c.id))

  return {
    campaigns: campaigns.map((c) => ({ ...c, counts: counts.get(c.id) ?? emptyCounts() })),
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / CAMPAIGN_PAGE_SIZE)),
  }
}

export type MessageCounts = Record<MessageStatus, number>

export function emptyCounts(): MessageCounts {
  return { PENDING: 0, CLAIMED: 0, SENT: 0, FAILED: 0, SKIPPED: 0 }
}

export async function messageCounts(campaignIds: string[]): Promise<Map<string, MessageCounts>> {
  const out = new Map<string, MessageCounts>()
  if (campaignIds.length === 0) return out
  const rows = await prisma.message.groupBy({
    by: ['campaignId', 'status'],
    where: { campaignId: { in: campaignIds } },
    _count: { _all: true },
  })
  for (const row of rows) {
    const bucket = out.get(row.campaignId) ?? emptyCounts()
    bucket[row.status] = row._count._all
    out.set(row.campaignId, bucket)
  }
  return out
}

export async function getCampaign(id: string) {
  return prisma.campaign.findUnique({
    where: { id },
    include: {
      template: { select: { id: true, name: true, subject: true, htmlBody: true, textBody: true, variables: true } },
      event: {
        select: { id: true, name: true, type: true, slug: true, startsAt: true, endsAt: true, venue: true, city: true, capacity: true, registrationDeadline: true },
      },
      lists: { include: { list: { select: { id: true, name: true, _count: { select: { members: true } } } } } },
      attachments: { select: { id: true, name: true, size: true, mimeType: true }, orderBy: { createdAt: 'asc' } },
      createdBy: { select: { name: true } },
      launchedBy: { select: { name: true } },
    },
  })
}

export type CampaignDetail = NonNullable<Awaited<ReturnType<typeof getCampaign>>>

export async function getCampaignOrThrow(id: string): Promise<CampaignDetail> {
  const campaign = await getCampaign(id)
  if (!campaign) throw new UserError(404, 'Campaign not found')
  return campaign
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

function dataFrom(input: CampaignInput) {
  const throttleOverrides: Record<string, number> = {}
  if (input.delayMsOverride !== null) throttleOverrides.delayMs = input.delayMsOverride
  if (input.batchSizeOverride !== null) throttleOverrides.batchSize = input.batchSizeOverride

  return {
    name: input.name,
    templateId: input.templateId,
    eventId: input.eventId,
    fromName: input.fromName,
    fromEmail: input.fromEmail,
    replyTo: input.replyTo,
    scheduledAt: input.sendMode === 'schedule' ? input.scheduledAt : null,
    throttleOverrides: Object.keys(throttleOverrides).length > 0 ? throttleOverrides : Prisma.DbNull,
  }
}

async function assertListsAndTemplateExist(input: CampaignInput): Promise<void> {
  const [template, lists, event] = await Promise.all([
    prisma.template.findUnique({ where: { id: input.templateId }, select: { id: true } }),
    prisma.contactList.findMany({ where: { id: { in: input.listIds } }, select: { id: true } }),
    input.eventId ? prisma.event.findUnique({ where: { id: input.eventId }, select: { id: true } }) : null,
  ])
  if (!template) throw new UserError(400, 'That template no longer exists.')
  if (lists.length !== new Set(input.listIds).size) throw new UserError(400, 'One of those lists no longer exists.')
  if (input.eventId && !event) throw new UserError(400, 'That event no longer exists.')
}

export async function createCampaign(actorId: string, input: CampaignInput, req: Request) {
  await assertListsAndTemplateExist(input)

  const campaign = await prisma.$transaction(async (tx) => {
    const created = await tx.campaign.create({
      data: {
        ...dataFrom(input),
        status: CampaignStatus.DRAFT,
        createdById: actorId,
        lists: { create: [...new Set(input.listIds)].map((listId) => ({ listId })) },
      },
    })
    await writeAudit(
      { action: 'campaign.create', userId: actorId, entity: 'Campaign', entityId: created.id, meta: { name: created.name, lists: input.listIds.length }, req },
      tx
    )
    return created
  })

  // Outside the transaction: linking attachments touches rows the transaction
  // does not own, and a failure here must not lose the campaign.
  await syncCampaignAttachments(actorId, campaign.id, input.attachmentIds)
  return campaign
}

export async function updateCampaign(actorId: string, id: string, input: CampaignInput, req: Request) {
  const existing = await prisma.campaign.findUnique({ where: { id }, select: { status: true } })
  if (!existing) throw new UserError(404, 'Campaign not found')
  if (!EDITABLE.includes(existing.status)) {
    throw new UserError(
      409,
      `A ${existing.status.toLowerCase()} campaign cannot be edited — its messages are already queued. Duplicate it instead.`
    )
  }
  await assertListsAndTemplateExist(input)

  const campaign = await prisma.$transaction(async (tx) => {
    await tx.campaignList.deleteMany({ where: { campaignId: id } })
    const updated = await tx.campaign.update({
      where: { id },
      data: { ...dataFrom(input), lists: { create: [...new Set(input.listIds)].map((listId) => ({ listId })) } },
    })
    await writeAudit({ action: 'campaign.update', userId: actorId, entity: 'Campaign', entityId: id, meta: { name: updated.name }, req }, tx)
    return updated
  })

  await syncCampaignAttachments(actorId, id, input.attachmentIds)
  return campaign
}

export async function deleteCampaign(actorId: string, id: string, req: Request) {
  const existing = await prisma.campaign.findUnique({ where: { id }, select: { status: true, name: true } })
  if (!existing) throw new UserError(404, 'Campaign not found')
  if (existing.status === CampaignStatus.SENDING) {
    throw new UserError(409, 'This campaign is sending. Pause or cancel it first.')
  }

  await prisma.$transaction(async (tx) => {
    // Messages, lists and attachment links cascade; the stored attachment files
    // are left in place (they are also the record of what went out).
    await tx.campaign.delete({ where: { id } })
    await writeAudit({ action: 'campaign.delete', userId: actorId, entity: 'Campaign', entityId: id, meta: { name: existing.name }, req }, tx)
  })
}

// ---------------------------------------------------------------------------
// The preview — mandatory before any send
// ---------------------------------------------------------------------------

export type BlockerCode =
  | 'not-draft'
  | 'no-lists'
  | 'no-recipients'
  | 'smtp'
  | 'test-mode-no-addresses'
  | 'no-from-address'
  | 'bad-tags'
  | 'needs-event'
  | 'schedule-in-past'

export interface LaunchBlocker {
  code: BlockerCode
  message: string
}

export interface LaunchWarning {
  message: string
}

export interface CampaignPreview {
  campaign: CampaignDetail
  audience: AudienceReport
  droppedTotal: number
  /** One fully rendered sample, against a real recipient, in send mode. */
  sample: { to: string; subject: string; html: string; text: string } | null
  throttle: Throttle
  estimate: CompletionEstimate
  /** Live test-mode state, which decides where this send would actually go. */
  testMode: { on: boolean; addresses: string[] }
  /** Resolved here rather than in the page: a component may not read the clock. */
  scheduledInFuture: boolean
  blockers: LaunchBlocker[]
  warnings: LaunchWarning[]
}

/**
 * Tags that only have a value when an event is attached.
 *
 * `event.venue` is listed separately below because an event CAN be attached
 * and still have no venue — an online webinar — which is a blank value, not a
 * missing feature.
 */
const EVENT_TAGS = ['event.name', 'event.startsAt', 'event.venue', 'rsvp_url'] as const

/**
 * Everything the preview screen shows, and exactly what the launch re-checks.
 *
 * Blockers refuse the launch; warnings are shown and the typed-count
 * confirmation is what accepts them. The split matters: a tag that renders
 * empty is a judgement call for the person sending, while an unknown tag or a
 * missing mail host is never intentional.
 */
export async function buildPreview(id: string): Promise<CampaignPreview> {
  const campaign = await getCampaignOrThrow(id)
  const listIds = campaign.lists.map((l) => l.listId)
  const audience = await resolveAudience(id, listIds)

  const [baseThrottle, testOn, testAddresses] = await Promise.all([
    getThrottle(),
    getSetting('sendTestMode'),
    getSetting('sendTestEmails'),
  ])
  const throttle = withOverrides(baseThrottle, campaign.throttleOverrides)
  const budget = await getBudget(throttle)
  const estimate = estimateCompletion(audience.eligible, throttle, {
    sentThisHour: budget.sentThisHour,
    sentToday: budget.sentToday,
  })

  const blockers: LaunchBlocker[] = []
  const warnings: LaunchWarning[] = []

  if (campaign.status !== CampaignStatus.DRAFT) {
    blockers.push({ code: 'not-draft', message: `This campaign is ${campaign.status.toLowerCase()} — only a draft can be launched.` })
  }
  if (listIds.length === 0) blockers.push({ code: 'no-lists', message: 'No audience: pick at least one list.' })
  if (audience.eligible === 0 && listIds.length > 0) {
    blockers.push({ code: 'no-recipients', message: 'Nothing would be sent — every contact in these lists is suppressed, archived, already queued or has no valid address.' })
  }

  // Mail host
  let smtpFrom = ''
  try {
    const smtp = await getSmtpConfig()
    assertSmtpConfigured(smtp)
    smtpFrom = smtp.fromEmail
  } catch (err) {
    blockers.push({ code: 'smtp', message: err instanceof SmtpNotConfiguredError ? err.message : 'SMTP is not usable.' })
  }
  if (!campaign.fromEmail && !smtpFrom) {
    blockers.push({ code: 'no-from-address', message: 'No From address: set one on the campaign, or under Settings → SMTP.' })
  }

  if (testOn && testAddresses.length === 0) {
    blockers.push({
      code: 'test-mode-no-addresses',
      message: 'Test mode is on but no test addresses are set (Settings → Sending). Nothing could be delivered.',
    })
  }

  if (campaign.scheduledAt && campaign.scheduledAt.getTime() < Date.now() - 60_000) {
    warnings.push({ message: 'The scheduled time is in the past — launching will start sending immediately.' })
  }

  // Template tags
  const tags = discoverVariables(`${campaign.template.subject}${campaign.template.htmlBody}${campaign.template.textBody}`)
  const unknown = tags.filter((t) => !t.known).map((t) => t.path)
  if (unknown.length > 0) {
    blockers.push({
      code: 'bad-tags',
      message: `The template uses ${unknown.length === 1 ? 'an unknown merge tag' : 'unknown merge tags'}: ${unknown.map((u) => `{{${u}}}`).join(', ')}. Fix the template — these would reach recipients as blanks.`,
    })
  }
  // Event tags with no event is the one template mistake that silently ruins an
  // invitation campaign: {{rsvp_url}} renders empty and every recipient gets a
  // mail telling them to click a link that is not there. A blocker, not a
  // warning — unlike a blank contact field, there is no reading of this that
  // is intentional.
  const needsEvent = tags.filter((t) => t.known && (EVENT_TAGS as readonly string[]).includes(t.path)).map((t) => t.path)
  if (needsEvent.length > 0 && !campaign.eventId) {
    blockers.push({
      code: 'needs-event',
      message: `The template uses ${needsEvent.map((p) => `{{${p}}}`).join(', ')}, which only have a value when an event is attached. Attach one under Edit, or remove those tags.`,
    })
  }
  if (campaign.event && needsEvent.includes('event.venue') && !campaign.event.venue) {
    warnings.push({ message: `{{event.venue}} is blank for "${campaign.event.name}" and will render as empty text. Fine for an online event; set a venue otherwise.` })
  }
  if (campaign.eventId && !needsEvent.includes('rsvp_url')) {
    warnings.push({ message: 'An event is attached but the template has no {{rsvp_url}} link, so recipients get no way to respond.' })
  }
  if (campaign.event?.registrationDeadline && campaign.event.registrationDeadline.getTime() < Date.now()) {
    warnings.push({ message: `Registration for "${campaign.event.name}" closed on ${campaign.event.registrationDeadline.toLocaleString('en-IN')}. Every RSVP page in these emails will open read-only.` })
  }
  if (campaign.event && campaign.event.startsAt.getTime() < Date.now()) {
    warnings.push({ message: `"${campaign.event.name}" has already started.` })
  }

  // Every campaign email carries the List-Unsubscribe headers regardless, but a
  // visible link in the body is what people actually use (and what Gmail/Yahoo
  // expect to find). Not a blocker: a transactional-style invite may omit it.
  if (!tags.some((t) => t.path === 'unsubscribe_url')) {
    warnings.push({ message: 'The template has no {{unsubscribe_url}} link. The one-click header is still sent, but recipients see no visible way to opt out — Gmail and Yahoo expect one.' })
  }
  const baseUrl = await getBaseUrl()
  if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(baseUrl) && !(testOn || campaign.isTestMode)) {
    warnings.push({ message: `Public base URL is ${baseUrl}. Tracking and unsubscribe links in these emails will only work on this machine. Set the real URL under Settings → App before a real send.` })
  }

  if (testOn || campaign.isTestMode) {
    warnings.push({
      message: `Test mode is ON: all ${audience.eligible.toLocaleString('en-IN')} emails go to ${testAddresses.join(', ')}. The real audience is not touched.`,
    })
  }
  if (budget.allowed <= 0 && budget.blockedBy) {
    warnings.push({ message: `Sending is currently held by ${budget.blockedBy.replace('-', ' ')} — the campaign will launch and start when that lifts.` })
  }

  // The one fully rendered sample, rendered exactly as the dispatcher will.
  let sample: CampaignPreview['sample'] = null
  if (audience.sample) {
    // Links are not rewritten in the preview: tracking tokens exist only once a
    // message is being sent, and a made-up one would 404.
    const rendered = renderTemplate(campaign.template, {
      contact: audience.sample,
      event: campaign.event,
      // Tokens are minted when a message is actually sent, so the sample shows
      // the shape of the link with a stand-in. A real one here would be a live
      // RSVP token for a campaign that has not been launched.
      rsvpUrl: campaign.eventId ? `${baseUrl}/rsvp/${'x'.repeat(32)}` : null,
      unsubscribeUrl: `${baseUrl}/u/${'x'.repeat(32)}`,
      mode: 'send',
    })
    sample = {
      to: testOn || campaign.isTestMode ? `${testAddresses.join(', ')} (test mode — would be ${audience.sample.email})` : audience.sample.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
    }
  }

  return {
    campaign,
    audience,
    droppedTotal: totalDropped(audience.dropped),
    sample,
    throttle,
    estimate,
    testMode: { on: testOn, addresses: testAddresses },
    scheduledInFuture: campaign.scheduledAt !== null && campaign.scheduledAt.getTime() > Date.now(),
    blockers,
    warnings,
  }
}

// ---------------------------------------------------------------------------
// Launch
// ---------------------------------------------------------------------------

export interface LaunchResult {
  status: CampaignStatus
  enqueued: number
  isTestMode: boolean
  scheduledAt: Date | null
}

/**
 * Enqueue one Message row per recipient and hand the campaign to the runners.
 *
 * `confirmCount` must equal the audience as the server resolves it *now*. If
 * someone unsubscribed between the preview and the click, the counts differ and
 * the launch is refused with the new number — a stale preview can never
 * authorise a send.
 *
 * Everything happens in ONE transaction, so there is no such thing as a
 * half-enqueued campaign: a runner sees the campaign as SENDING only once every
 * row exists. The (campaignId, contactId) unique key plus skipDuplicates means a
 * retry of this call, or two clicks racing, cannot create a second row for anyone.
 */
export async function launchCampaign(actorId: string, id: string, confirmCount: number, req: Request): Promise<LaunchResult> {
  const preview = await buildPreview(id)
  if (preview.blockers.length > 0) throw new UserError(409, preview.blockers[0].message)

  if (confirmCount !== preview.audience.eligible) {
    throw new UserError(
      409,
      `The recipient count has changed since the preview: it is now ${preview.audience.eligible.toLocaleString('en-IN')}, not ${confirmCount.toLocaleString('en-IN')}. Re-check the preview before sending.`
    )
  }

  const { campaign } = preview
  const listIds = campaign.lists.map((l) => l.listId)
  // Re-resolved with ids this time. The counts are checked again below so a
  // change between the two scans cannot slip through.
  const resolved = await resolveAudience(id, listIds, { collectIds: true })
  if (resolved.eligible !== confirmCount) {
    throw new UserError(409, `The recipient count changed while launching (now ${resolved.eligible.toLocaleString('en-IN')}). Try again.`)
  }

  const testMode = preview.testMode.on || campaign.isTestMode
  const sendNow = !campaign.scheduledAt || campaign.scheduledAt.getTime() <= Date.now()
  const nextStatus = sendNow ? CampaignStatus.SENDING : CampaignStatus.SCHEDULED

  const enqueued = await prisma.$transaction(
    async (tx) => {
      // Single-winner claim: the row lock plus the status guard means a second
      // launch request blocks here, then finds the campaign no longer DRAFT.
      const claim = await tx.campaign.updateMany({
        where: { id, status: CampaignStatus.DRAFT },
        data: {
          status: nextStatus,
          isTestMode: testMode,
          launchedById: actorId,
          startedAt: sendNow ? new Date() : null,
        },
      })
      if (claim.count === 0) {
        throw new UserError(409, 'This campaign has already been launched.')
      }

      let created = 0
      for (let i = 0; i < resolved.contactIds.length; i += ENQUEUE_CHUNK) {
        const ids = resolved.contactIds.slice(i, i + ENQUEUE_CHUNK)
        const rows = await tx.contact.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } })
        const res = await tx.message.createMany({
          skipDuplicates: true,
          data: rows
            .filter((r): r is { id: string; email: string } => Boolean(r.email))
            .map((r) => ({ campaignId: id, contactId: r.id, email: r.email })),
        })
        created += res.count
      }

      await tx.campaign.update({ where: { id }, data: { totalRecipients: created } })
      await writeAudit(
        {
          action: 'campaign.launch',
          userId: actorId,
          entity: 'Campaign',
          entityId: id,
          meta: {
            name: campaign.name,
            enqueued: created,
            confirmedCount: confirmCount,
            testMode,
            status: nextStatus,
            dropped: resolved.dropped as unknown as Prisma.InputJsonObject,
            scheduledAt: campaign.scheduledAt?.toISOString() ?? null,
          },
          req,
        },
        tx
      )
      return created
    },
    // A 21k-row enqueue is ~11 statements; the default 5s is too tight and a
    // partial commit is exactly what must not happen.
    { timeout: 180_000, maxWait: 15_000 }
  )

  console.info(
    `[campaign] ${id} launched by ${actorId}: ${enqueued} message(s) enqueued, status ${nextStatus}${testMode ? ' (TEST MODE)' : ''}`
  )
  return { status: nextStatus, enqueued, isTestMode: testMode, scheduledAt: campaign.scheduledAt }
}

// ---------------------------------------------------------------------------
// Pause / resume / cancel
// ---------------------------------------------------------------------------

export async function pauseCampaign(actorId: string, id: string, req: Request): Promise<void> {
  // Only the campaign's status changes. Rows already CLAIMED are deliberately
  // left alone: the runner holding them re-checks the status before each send
  // and releases its own claim. Releasing them from here would let a second
  // runner claim a row the first one is about to put on the wire.
  const res = await prisma.campaign.updateMany({
    where: { id, status: { in: [CampaignStatus.SENDING, CampaignStatus.SCHEDULED] } },
    data: { status: CampaignStatus.PAUSED, pausedAt: new Date() },
  })
  if (res.count === 0) throw new UserError(409, 'Only a sending or scheduled campaign can be paused.')
  await writeAudit({ action: 'campaign.pause', userId: actorId, entity: 'Campaign', entityId: id, req })
}

export async function resumeCampaign(actorId: string, id: string, req: Request): Promise<void> {
  const campaign = await prisma.campaign.findUnique({ where: { id }, select: { status: true, startedAt: true } })
  if (!campaign) throw new UserError(404, 'Campaign not found')
  if (campaign.status !== CampaignStatus.PAUSED) throw new UserError(409, 'Only a paused campaign can be resumed.')

  // Nothing is re-enqueued: every Message row still carries its own state, so
  // resuming simply makes the campaign claimable again and the queue picks up
  // where it stopped. Sent rows are SENT and can never be claimed.
  const res = await prisma.campaign.updateMany({
    where: { id, status: CampaignStatus.PAUSED },
    data: { status: CampaignStatus.SENDING, pausedAt: null, startedAt: campaign.startedAt ?? new Date() },
  })
  if (res.count === 0) throw new UserError(409, 'Only a paused campaign can be resumed.')
  await writeAudit({ action: 'campaign.resume', userId: actorId, entity: 'Campaign', entityId: id, req })
}

export async function cancelCampaign(actorId: string, id: string, req: Request): Promise<{ abandoned: number }> {
  const stoppable: CampaignStatus[] = [CampaignStatus.SENDING, CampaignStatus.PAUSED, CampaignStatus.SCHEDULED]
  const res = await prisma.campaign.updateMany({
    where: { id, status: { in: stoppable } },
    data: { status: CampaignStatus.CANCELLED, completedAt: new Date() },
  })
  if (res.count === 0) throw new UserError(409, 'Only a scheduled, sending or paused campaign can be cancelled.')

  // PENDING rows are retired now so "remaining" reads as zero. CLAIMED rows are
  // left to the runner holding them, which marks them SKIPPED when it sees the
  // campaign is cancelled.
  const abandoned = await prisma.message.updateMany({
    where: { campaignId: id, status: MessageStatus.PENDING },
    data: { status: MessageStatus.SKIPPED, error: 'campaign cancelled', claimedBy: null, claimedAt: null },
  })

  await writeAudit({ action: 'campaign.cancel', userId: actorId, entity: 'Campaign', entityId: id, meta: { abandoned: abandoned.count }, req })
  return { abandoned: abandoned.count }
}

// ---------------------------------------------------------------------------
// Live progress
// ---------------------------------------------------------------------------

export interface CampaignProgress {
  id: string
  status: CampaignStatus
  isTestMode: boolean
  totalRecipients: number
  counts: MessageCounts
  remaining: number
  /** PENDING rows held back by a retry backoff — not stuck, just waiting. */
  retryQueued: number
  /** Messages sent in the last minute and the last five, for an honest rate. */
  sentLastMinute: number
  ratePerMinute: number
  estimate: CompletionEstimate
  counters: CounterRow[]
  budget: { allowed: number; blockedBy?: string; sentThisHour: number; sentToday: number; retryAt: string | null }
  failures: { id: number; email: string; error: string | null; attempts: number; status: MessageStatus }[]
  startedAt: Date | null
  completedAt: Date | null
  scheduledAt: Date | null
  pausedAt: Date | null
}

export async function campaignProgress(id: string): Promise<CampaignProgress> {
  const campaign = await prisma.campaign.findUnique({
    where: { id },
    select: {
      id: true, status: true, isTestMode: true, totalRecipients: true, throttleOverrides: true,
      startedAt: true, completedAt: true, scheduledAt: true, pausedAt: true,
    },
  })
  if (!campaign) throw new UserError(404, 'Campaign not found')

  const now = new Date()
  const minuteAgo = new Date(now.getTime() - 60_000)
  const fiveAgo = new Date(now.getTime() - 5 * 60_000)

  const [counts, retryQueued, sentLastMinute, sentLastFive, failures] = await Promise.all([
    messageCounts([id]).then((m) => m.get(id) ?? emptyCounts()),
    prisma.message.count({ where: { campaignId: id, status: MessageStatus.PENDING, nextAttemptAt: { gt: now } } }),
    prisma.message.count({ where: { campaignId: id, status: MessageStatus.SENT, sentAt: { gte: minuteAgo } } }),
    prisma.message.count({ where: { campaignId: id, status: MessageStatus.SENT, sentAt: { gte: fiveAgo } } }),
    prisma.message.findMany({
      where: { campaignId: id, status: { in: [MessageStatus.FAILED, MessageStatus.SKIPPED] } },
      orderBy: { updatedAt: 'desc' },
      take: FAILURE_SAMPLE_SIZE,
      select: { id: true, email: true, error: true, attempts: true, status: true },
    }),
  ])

  const baseThrottle = await getThrottle()
  const throttle = withOverrides(baseThrottle, campaign.throttleOverrides)
  const budget = await getBudget(throttle, now)
  const remaining = counts.PENDING + counts.CLAIMED

  return {
    ...campaign,
    counts,
    remaining,
    retryQueued,
    sentLastMinute,
    // Averaged over five minutes: a one-minute window with a 10-second delay is
    // too coarse to read as a rate.
    ratePerMinute: Math.round((sentLastFive / 5) * 10) / 10,
    estimate: estimateCompletion(remaining, throttle, { from: now, sentThisHour: budget.sentThisHour, sentToday: budget.sentToday }),
    counters: await currentCounters(throttle, now),
    budget: {
      allowed: Number.isFinite(budget.allowed) ? budget.allowed : -1,
      blockedBy: budget.blockedBy,
      sentThisHour: budget.sentThisHour,
      sentToday: budget.sentToday,
      retryAt: budget.retryAt?.toISOString() ?? null,
    },
    failures,
  }
}
