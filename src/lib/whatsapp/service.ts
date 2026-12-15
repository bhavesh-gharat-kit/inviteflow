// lib/whatsapp/service.ts — WhatsApp campaign CRUD, the launch gate, progress.
//
// The sending itself is lib/whatsapp/dispatcher.ts, called by the two runners.
// This module is everything a human does to a campaign: create it, look at what
// it would do, authorise it, pause it, cancel it.
//
// The launch is the part worth reading closely, and it is the same gate as
// email's: a preview whose numbers were produced by the same code that
// enqueues the rows, plus a typed count that is re-checked server-side so a
// stale tab can never authorise a send.
//
// WhatsApp adds three blockers email does not have, each of which is a real
// failure that has to be caught BEFORE the launch rather than discovered 2,000
// messages in:
//
//   • The template must be APPROVED at Meta, right now. An approved template
//     can be paused overnight for poor quality, and the campaign built on it
//     simply stops working.
//   • Every parameter must resolve to something for every recipient. A blank
//     {{1}} is a rejection, not a blank in a sentence — so the preview counts
//     how many contacts in this audience would produce one.
//   • A media header needs a public https URL that Meta can fetch itself.

import { CampaignStatus, Prisma, WaMessageStatus, WaTemplateStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { getSetting } from '@/lib/settings'
import { getBaseUrl } from '@/lib/tracking/service'
import type { RenderContact } from '@/lib/templates/render'
import { assertSendable, getWaConfig, WaNotConfiguredError } from '@/lib/whatsapp/client'
import { fillPlaceholders, renderParams, type RenderedParams } from '@/lib/whatsapp/render'
import { templateProblems } from '@/lib/whatsapp/templates'
import {
  resolveWaAudience,
  totalWaDropped,
  WA_ENQUEUE_CHUNK,
  type WaAudienceReport,
} from '@/lib/whatsapp/audience'
import {
  currentWaCounters,
  estimateWaCompletion,
  getWaBudget,
  getWaThrottle,
  withWaOverrides,
  type WaCompletionEstimate,
  type WaCounterRow,
  type WaThrottle,
} from '@/lib/whatsapp/throttle'
import {
  WA_CAMPAIGN_PAGE_SIZE,
  WA_FAILURE_SAMPLE_SIZE,
  type WaCampaignInput,
  type WaCampaignListQuery,
} from '@/lib/validation/whatsapp'

const EDITABLE: CampaignStatus[] = [CampaignStatus.DRAFT]

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function listWaCampaigns(query: WaCampaignListQuery) {
  const where: Prisma.WaCampaignWhereInput = {}
  if (query.q) where.name = { contains: query.q }
  if (query.status) where.status = query.status as CampaignStatus

  const [total, campaigns] = await Promise.all([
    prisma.waCampaign.count({ where }),
    prisma.waCampaign.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * WA_CAMPAIGN_PAGE_SIZE,
      take: WA_CAMPAIGN_PAGE_SIZE,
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
        template: { select: { id: true, name: true, language: true, status: true } },
        event: { select: { id: true, name: true } },
        createdBy: { select: { name: true } },
        _count: { select: { lists: true } },
      },
    }),
  ])

  const counts = await waMessageCounts(campaigns.map((c) => c.id))

  return {
    campaigns: campaigns.map((c) => ({ ...c, counts: counts.get(c.id) ?? emptyWaCounts() })),
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / WA_CAMPAIGN_PAGE_SIZE)),
  }
}

export type WaMessageCounts = Record<WaMessageStatus, number>

export function emptyWaCounts(): WaMessageCounts {
  return { PENDING: 0, CLAIMED: 0, SENT: 0, DELIVERED: 0, READ: 0, FAILED: 0, SKIPPED: 0 }
}

/**
 * One grouped query for every campaign on a page: live counts that cannot
 * drift, without a counter column to keep in sync.
 */
export async function waMessageCounts(campaignIds: string[]): Promise<Map<string, WaMessageCounts>> {
  const out = new Map<string, WaMessageCounts>()
  if (campaignIds.length === 0) return out
  const rows = await prisma.waMessage.groupBy({
    by: ['campaignId', 'status'],
    where: { campaignId: { in: campaignIds } },
    _count: { _all: true },
  })
  for (const row of rows) {
    const bucket = out.get(row.campaignId) ?? emptyWaCounts()
    bucket[row.status] = row._count._all
    out.set(row.campaignId, bucket)
  }
  return out
}

/**
 * How many messages have left the queue.
 *
 * DELIVERED and READ are both "sent" for progress purposes — they are later
 * states of the same message, and counting them separately would make a
 * campaign look like it had sent fewer than it had as the receipts arrived.
 */
export function waHandedOver(counts: WaMessageCounts): number {
  return counts.SENT + counts.DELIVERED + counts.READ
}

export async function getWaCampaign(id: string) {
  return prisma.waCampaign.findUnique({
    where: { id },
    include: {
      template: true,
      event: {
        select: { id: true, name: true, type: true, slug: true, startsAt: true, endsAt: true, venue: true, city: true, capacity: true, registrationDeadline: true },
      },
      lists: { include: { list: { select: { id: true, name: true, _count: { select: { members: true } } } } } },
      createdBy: { select: { name: true } },
      launchedBy: { select: { name: true } },
    },
  })
}

export type WaCampaignDetail = NonNullable<Awaited<ReturnType<typeof getWaCampaign>>>

export async function getWaCampaignOrThrow(id: string): Promise<WaCampaignDetail> {
  const campaign = await getWaCampaign(id)
  if (!campaign) throw new UserError(404, 'Campaign not found')
  return campaign
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

function dataFrom(input: WaCampaignInput) {
  const throttleOverrides: Record<string, number> = {}
  if (input.delayMsOverride !== null) throttleOverrides.delayMs = input.delayMsOverride

  return {
    name: input.name,
    templateId: input.templateId,
    eventId: input.eventId,
    headerMediaUrl: input.headerMediaUrl,
    buttonParamMap: (input.buttonParamMap.length > 0 ? input.buttonParamMap : Prisma.DbNull) as Prisma.InputJsonValue | typeof Prisma.DbNull,
    scheduledAt: input.sendMode === 'schedule' ? input.scheduledAt : null,
    throttleOverrides: (Object.keys(throttleOverrides).length > 0 ? throttleOverrides : Prisma.DbNull) as Prisma.InputJsonValue | typeof Prisma.DbNull,
  }
}

async function assertListsAndTemplateExist(input: WaCampaignInput): Promise<void> {
  const [template, lists, event] = await Promise.all([
    prisma.waTemplate.findUnique({ where: { id: input.templateId }, select: { id: true } }),
    prisma.contactList.findMany({ where: { id: { in: input.listIds } }, select: { id: true } }),
    input.eventId ? prisma.event.findUnique({ where: { id: input.eventId }, select: { id: true } }) : null,
  ])
  if (!template) throw new UserError(400, 'That template no longer exists.')
  if (lists.length !== new Set(input.listIds).size) throw new UserError(400, 'One of those lists no longer exists.')
  if (input.eventId && !event) throw new UserError(400, 'That event no longer exists.')
}

export async function createWaCampaign(actorId: string, input: WaCampaignInput, req: Request) {
  await assertListsAndTemplateExist(input)

  return prisma.$transaction(async (tx) => {
    const created = await tx.waCampaign.create({
      data: {
        ...dataFrom(input),
        status: CampaignStatus.DRAFT,
        createdById: actorId,
        lists: { create: [...new Set(input.listIds)].map((listId) => ({ listId })) },
      },
    })
    await writeAudit(
      {
        action: 'whatsapp.campaign.create',
        userId: actorId,
        entity: 'WaCampaign',
        entityId: created.id,
        meta: { name: created.name, lists: input.listIds.length },
        req,
      },
      tx
    )
    return created
  })
}

export async function updateWaCampaign(actorId: string, id: string, input: WaCampaignInput, req: Request) {
  const existing = await prisma.waCampaign.findUnique({ where: { id }, select: { status: true } })
  if (!existing) throw new UserError(404, 'Campaign not found')
  if (!EDITABLE.includes(existing.status)) {
    throw new UserError(
      409,
      `A ${existing.status.toLowerCase()} campaign cannot be edited — its messages are already queued. Duplicate it instead.`
    )
  }
  await assertListsAndTemplateExist(input)

  return prisma.$transaction(async (tx) => {
    await tx.waCampaignList.deleteMany({ where: { campaignId: id } })
    const updated = await tx.waCampaign.update({
      where: { id },
      data: { ...dataFrom(input), lists: { create: [...new Set(input.listIds)].map((listId) => ({ listId })) } },
    })
    await writeAudit(
      { action: 'whatsapp.campaign.update', userId: actorId, entity: 'WaCampaign', entityId: id, meta: { name: updated.name }, req },
      tx
    )
    return updated
  })
}

export async function deleteWaCampaign(actorId: string, id: string, req: Request): Promise<void> {
  const existing = await prisma.waCampaign.findUnique({ where: { id }, select: { status: true, name: true } })
  if (!existing) throw new UserError(404, 'Campaign not found')
  if (existing.status === CampaignStatus.SENDING) {
    throw new UserError(409, 'This campaign is sending. Pause or cancel it first.')
  }

  await prisma.$transaction(async (tx) => {
    await tx.waCampaign.delete({ where: { id } })
    await writeAudit(
      { action: 'whatsapp.campaign.delete', userId: actorId, entity: 'WaCampaign', entityId: id, meta: { name: existing.name }, req },
      tx
    )
  })
}

// ---------------------------------------------------------------------------
// The preview — mandatory before any send
// ---------------------------------------------------------------------------

export type WaBlockerCode =
  | 'not-draft'
  | 'no-lists'
  | 'no-recipients'
  | 'not-configured'
  | 'template-not-approved'
  | 'template-params'
  | 'needs-header-media'
  | 'test-mode-no-numbers'
  | 'over-daily-cap'

export interface WaLaunchBlocker {
  code: WaBlockerCode
  message: string
}

export interface WaLaunchWarning {
  message: string
}

/** How many recipients would produce an empty parameter, per mapped field. */
export interface BlankRisk {
  expression: string
  field: string
  /** Contacts in this audience whose value is blank. */
  count: number
}

export interface WaCampaignPreview {
  campaign: WaCampaignDetail
  audience: WaAudienceReport
  droppedTotal: number
  /** One fully resolved sample, against a real recipient, exactly as it will send. */
  sample: {
    to: string
    header: string | null
    body: string
    footer: string | null
    params: RenderedParams
  } | null
  throttle: WaThrottle
  estimate: WaCompletionEstimate
  testMode: { on: boolean; numbers: string[] }
  scheduledInFuture: boolean
  blankRisks: BlankRisk[]
  blockers: WaLaunchBlocker[]
  warnings: WaLaunchWarning[]
}

/** Contact columns a paramMap can reference, and how to count the blanks. */
const COUNTABLE_FIELDS: Record<string, keyof Prisma.ContactWhereInput> = {
  'contact.name': 'name',
  'contact.organisation': 'organisation',
  'contact.city': 'city',
  'contact.state': 'state',
  'contact.type': 'type',
  'contact.email': 'email',
  'contact.phone': 'phone',
  'contact.website': 'website',
}

/**
 * For every mapped expression with no fallback, how many contacts in this
 * audience have nothing in that field.
 *
 * This is the check that earns its keep. "contact.name with no fallback" is an
 * abstract worry; "1,240 of 8,900 contacts have no name, and those messages
 * would be rejected" is a decision somebody can act on — and it is one count
 * query per field, not a scan.
 */
async function blankRisks(listIds: string[], expressions: string[]): Promise<BlankRisk[]> {
  if (listIds.length === 0) return []
  const risks: BlankRisk[] = []
  const seen = new Set<string>()

  for (const expression of expressions) {
    const trimmed = expression.trim()
    if (trimmed === '' || seen.has(trimmed)) continue
    seen.add(trimmed)
    // A quoted literal is never blank.
    if (/^(['"])[\s\S]*\1$/.test(trimmed)) continue

    const bar = trimmed.indexOf('|')
    const path = (bar === -1 ? trimmed : trimmed.slice(0, bar)).trim()
    const fallback = bar === -1 ? '' : trimmed.slice(bar + 1).trim()
    if (fallback !== '') continue

    const field = COUNTABLE_FIELDS[path]
    if (!field) continue

    const count = await prisma.contact.count({
      where: {
        memberships: { some: { listId: { in: listIds } } },
        status: 'ACTIVE',
        phoneE164: { not: null },
        OR: [{ [field]: null }, { [field]: '' }] as Prisma.ContactWhereInput[],
      },
    })
    if (count > 0) risks.push({ expression: trimmed, field: path, count })
  }

  return risks
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v : '')) : []
}

/**
 * Everything the preview screen shows, and exactly what the launch re-checks.
 *
 * Blockers refuse the launch; warnings are shown and the typed-count
 * confirmation is what accepts them.
 */
export async function buildWaPreview(id: string): Promise<WaCampaignPreview> {
  const campaign = await getWaCampaignOrThrow(id)
  const listIds = campaign.lists.map((l) => l.listId)
  const audience = await resolveWaAudience(id, listIds)

  const [baseThrottle, testOn, testNumbers] = await Promise.all([
    getWaThrottle(),
    getSetting('waTestMode'),
    getSetting('waTestNumbers'),
  ])
  const throttle = withWaOverrides(baseThrottle, campaign.throttleOverrides)
  const budget = await getWaBudget(throttle)
  const estimate = estimateWaCompletion(audience.eligible, throttle, {
    sentThisHour: budget.sentThisHour,
    sentToday: budget.sentToday,
  })

  const blockers: WaLaunchBlocker[] = []
  const warnings: WaLaunchWarning[] = []

  if (campaign.status !== CampaignStatus.DRAFT) {
    blockers.push({ code: 'not-draft', message: `This campaign is ${campaign.status.toLowerCase()} — only a draft can be launched.` })
  }
  if (listIds.length === 0) blockers.push({ code: 'no-lists', message: 'No audience: pick at least one list.' })
  if (audience.eligible === 0 && listIds.length > 0) {
    blockers.push({
      code: 'no-recipients',
      message: 'Nothing would be sent — every contact in these lists is opted out, archived, already queued or has no usable phone number.',
    })
  }

  // Credentials
  try {
    assertSendable(await getWaConfig())
  } catch (err) {
    blockers.push({
      code: 'not-configured',
      message: err instanceof WaNotConfiguredError ? err.message : 'The WhatsApp Cloud API is not usable.',
    })
  }

  // The template, as it stands at Meta right now.
  if (campaign.template.status !== WaTemplateStatus.APPROVED) {
    blockers.push({
      code: 'template-not-approved',
      message:
        campaign.template.status === WaTemplateStatus.PAUSED
          ? `Meta has PAUSED "${campaign.template.name}", usually for poor quality. It cannot be sent until Meta un-pauses it.`
          : `"${campaign.template.name}" is ${campaign.template.status.toLowerCase()} at Meta, not approved. Only an approved template can be sent.`,
    })
  }
  if (campaign.template.syncedAt === null) {
    warnings.push({ message: 'This template has never been synced with Meta, so its status here may be out of date. Sync before launching.' })
  } else if (Date.now() - campaign.template.syncedAt.getTime() > 7 * 86_400_000) {
    warnings.push({
      message: `This template was last synced with Meta on ${campaign.template.syncedAt.toLocaleDateString('en-IN')}. An approved template can be paused at any time — sync to be sure.`,
    })
  }
  if (campaign.template.qualityScore && campaign.template.qualityScore.toUpperCase() === 'RED') {
    warnings.push({
      message: `Meta rates this template's quality RED, which means it is close to being paused. Sending a large campaign on it risks losing the template.`,
    })
  }

  const problems = templateProblems(campaign.template)
  // A count mismatch or an unmapped slot is a certain rejection for every
  // single message, so it blocks. A missing fallback is a risk, quantified
  // below, and the person sending gets to judge it.
  const certain = problems.filter((p) => p.kind !== 'no_fallback')
  if (certain.length > 0) {
    blockers.push({ code: 'template-params', message: certain[0].message })
  }

  if (campaign.template.headerFormat !== 'NONE' && campaign.template.headerFormat !== 'TEXT' && !campaign.headerMediaUrl) {
    blockers.push({
      code: 'needs-header-media',
      message: `This template has a ${campaign.template.headerFormat.toLowerCase()} header, so the campaign needs a public https URL for Meta to fetch. Set it under Edit.`,
    })
  }

  if (testOn && testNumbers.length === 0) {
    blockers.push({
      code: 'test-mode-no-numbers',
      message: 'WhatsApp test mode is on but no test numbers are set (Settings → WhatsApp sending). Nothing could be delivered.',
    })
  }

  // The daily cap is not a politeness setting on this channel: going past the
  // WABA tier means Meta rejects the sends outright.
  if (Number.isFinite(throttle.maxPerDay) && audience.eligible > throttle.maxPerDay) {
    warnings.push({
      message: `${audience.eligible.toLocaleString('en-IN')} recipients is more than the ${throttle.maxPerDay.toLocaleString('en-IN')}-per-day cap, so this campaign will take ${Math.ceil(audience.eligible / throttle.maxPerDay)} days. Check the cap matches this number's messaging tier at Meta.`,
    })
  }

  if (campaign.scheduledAt && campaign.scheduledAt.getTime() < Date.now() - 60_000) {
    warnings.push({ message: 'The scheduled time is in the past — launching will start sending immediately.' })
  }

  const risks = await blankRisks(listIds, [
    ...asStringArray(campaign.template.paramMap),
    ...asStringArray(campaign.template.headerParamMap),
    ...asStringArray(campaign.buttonParamMap),
  ])
  for (const risk of risks) {
    warnings.push({
      message: `${risk.count.toLocaleString('en-IN')} of ${audience.eligible.toLocaleString('en-IN')} recipients have no ${risk.field.replace('contact.', '')}, and "${risk.expression}" has no fallback — WhatsApp rejects an empty parameter, so those ${risk.count === 1 ? 'message' : 'messages'} will fail. Add a fallback to the template.`,
    })
  }

  if (campaign.eventId) {
    const usesRsvp = [...asStringArray(campaign.template.paramMap), ...asStringArray(campaign.buttonParamMap)].some((e) =>
      e.includes('rsvp_url')
    )
    if (!usesRsvp) {
      warnings.push({ message: 'An event is attached but no parameter uses {{rsvp_url}}, so recipients get no way to respond.' })
    }
    const baseUrl = await getBaseUrl()
    if (/^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(baseUrl) && !(testOn || campaign.isTestMode)) {
      warnings.push({
        message: `Public base URL is ${baseUrl}. Any RSVP link in these messages will only work on this machine. Set the real URL under Settings → App before a real send.`,
      })
    }
  }

  if (testOn || campaign.isTestMode) {
    warnings.push({
      message: `Test mode is ON: all ${audience.eligible.toLocaleString('en-IN')} messages go to ${testNumbers[0] ?? '(no number set)'}. The real audience is not touched.`,
    })
  }
  if (budget.allowed <= 0 && budget.blockedBy) {
    warnings.push({ message: `Sending is currently held by ${budget.blockedBy.replace('-', ' ')} — the campaign will launch and start when that lifts.` })
  }
  if (campaign.template.category === 'MARKETING') {
    warnings.push({
      message:
        'This is a MARKETING template. Every recipient must have opted in to hear from this number, and each message is billed. Replies of STOP are honoured automatically.',
    })
  }

  // The one fully resolved sample, built exactly as the dispatcher builds it.
  let sample: WaCampaignPreview['sample'] = null
  if (audience.sample) {
    const baseUrl = await getBaseUrl()
    const params = renderParams(
      {
        paramMap: asStringArray(campaign.template.paramMap),
        headerParamMap: asStringArray(campaign.template.headerParamMap),
        headerFormat: campaign.template.headerFormat,
      },
      {
        contact: audience.sample as RenderContact,
        event: campaign.event,
        // A real token is minted when a message is actually sent; a made-up one
        // here would be a live RSVP link for an unlaunched campaign.
        rsvpUrl: campaign.eventId ? `${baseUrl}/rsvp/${'x'.repeat(32)}` : null,
        unsubscribeUrl: null,
        mode: 'send',
      },
      { buttonParamMap: asStringArray(campaign.buttonParamMap) }
    )

    sample = {
      to:
        testOn || campaign.isTestMode
          ? `${testNumbers[0] ?? '(no test number)'} (test mode — would be ${audience.sample.phoneE164})`
          : audience.sample.phoneE164,
      header:
        campaign.template.headerFormat === 'TEXT'
          ? fillPlaceholders(campaign.template.headerText ?? '', params.header.map((p) => p.value))
          : null,
      body: fillPlaceholders(campaign.template.bodyText, params.body.map((p) => p.value)),
      footer: campaign.template.footerText,
      params,
    }
  }

  return {
    campaign,
    audience,
    droppedTotal: totalWaDropped(audience.dropped),
    sample,
    throttle,
    estimate,
    testMode: { on: testOn, numbers: testNumbers },
    scheduledInFuture: campaign.scheduledAt !== null && campaign.scheduledAt.getTime() > Date.now(),
    blankRisks: risks,
    blockers,
    warnings,
  }
}

// ---------------------------------------------------------------------------
// Launch
// ---------------------------------------------------------------------------

export interface WaLaunchResult {
  status: CampaignStatus
  enqueued: number
  isTestMode: boolean
  scheduledAt: Date | null
}

/**
 * Enqueue one WaMessage row per recipient and hand the campaign to the runners.
 *
 * `confirmCount` must equal the audience as the server resolves it NOW. If
 * somebody replied STOP between the preview and the click, the counts differ
 * and the launch is refused with the new number — a stale preview can never
 * authorise a send.
 *
 * One transaction, so there is no such thing as a half-enqueued campaign, and
 * the (campaignId, contactId) unique key plus skipDuplicates means a retried
 * call or two clicks racing cannot create a second row for anyone.
 */
export async function launchWaCampaign(actorId: string, id: string, confirmCount: number, req: Request): Promise<WaLaunchResult> {
  const preview = await buildWaPreview(id)
  if (preview.blockers.length > 0) throw new UserError(409, preview.blockers[0].message)

  if (confirmCount !== preview.audience.eligible) {
    throw new UserError(
      409,
      `The recipient count has changed since the preview: it is now ${preview.audience.eligible.toLocaleString('en-IN')}, not ${confirmCount.toLocaleString('en-IN')}. Re-check the preview before sending.`
    )
  }

  const { campaign } = preview
  const listIds = campaign.lists.map((l) => l.listId)
  const resolved = await resolveWaAudience(id, listIds, { collectIds: true })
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
      const claim = await tx.waCampaign.updateMany({
        where: { id, status: CampaignStatus.DRAFT },
        data: {
          status: nextStatus,
          isTestMode: testMode,
          launchedById: actorId,
          startedAt: sendNow ? new Date() : null,
        },
      })
      if (claim.count === 0) throw new UserError(409, 'This campaign has already been launched.')

      let created = 0
      for (let i = 0; i < resolved.contactIds.length; i += WA_ENQUEUE_CHUNK) {
        const ids = resolved.contactIds.slice(i, i + WA_ENQUEUE_CHUNK)
        const rows = await tx.contact.findMany({ where: { id: { in: ids } }, select: { id: true, phoneE164: true } })
        const res = await tx.waMessage.createMany({
          skipDuplicates: true,
          data: rows
            .filter((r): r is { id: string; phoneE164: string } => Boolean(r.phoneE164))
            .map((r) => ({ campaignId: id, contactId: r.id, phone: r.phoneE164 })),
        })
        created += res.count
      }

      await tx.waCampaign.update({ where: { id }, data: { totalRecipients: created } })
      await writeAudit(
        {
          action: 'whatsapp.campaign.launch',
          userId: actorId,
          entity: 'WaCampaign',
          entityId: id,
          meta: {
            name: campaign.name,
            template: campaign.template.name,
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
    { timeout: 180_000, maxWait: 15_000 }
  )

  console.info(
    `[wa-campaign] ${id} launched by ${actorId}: ${enqueued} message(s) enqueued, status ${nextStatus}${testMode ? ' (TEST MODE)' : ''}`
  )
  return { status: nextStatus, enqueued, isTestMode: testMode, scheduledAt: campaign.scheduledAt }
}

// ---------------------------------------------------------------------------
// Pause / resume / cancel
// ---------------------------------------------------------------------------

export async function pauseWaCampaign(actorId: string, id: string, req: Request): Promise<void> {
  // Only the campaign's status changes. Rows already CLAIMED are left alone:
  // the runner holding them re-checks the status before each send and releases
  // its own claim. Releasing from here would let a second runner claim a row
  // the first is about to put on the wire.
  const res = await prisma.waCampaign.updateMany({
    where: { id, status: { in: [CampaignStatus.SENDING, CampaignStatus.SCHEDULED] } },
    data: { status: CampaignStatus.PAUSED, pausedAt: new Date() },
  })
  if (res.count === 0) throw new UserError(409, 'Only a sending or scheduled campaign can be paused.')
  await writeAudit({ action: 'whatsapp.campaign.pause', userId: actorId, entity: 'WaCampaign', entityId: id, req })
}

export async function resumeWaCampaign(actorId: string, id: string, req: Request): Promise<void> {
  const campaign = await prisma.waCampaign.findUnique({ where: { id }, select: { status: true, startedAt: true } })
  if (!campaign) throw new UserError(404, 'Campaign not found')
  if (campaign.status !== CampaignStatus.PAUSED) throw new UserError(409, 'Only a paused campaign can be resumed.')

  const res = await prisma.waCampaign.updateMany({
    where: { id, status: CampaignStatus.PAUSED },
    data: { status: CampaignStatus.SENDING, pausedAt: null, startedAt: campaign.startedAt ?? new Date() },
  })
  if (res.count === 0) throw new UserError(409, 'Only a paused campaign can be resumed.')
  await writeAudit({ action: 'whatsapp.campaign.resume', userId: actorId, entity: 'WaCampaign', entityId: id, req })
}

export async function cancelWaCampaign(actorId: string, id: string, req: Request): Promise<{ abandoned: number }> {
  const stoppable: CampaignStatus[] = [CampaignStatus.SENDING, CampaignStatus.PAUSED, CampaignStatus.SCHEDULED]
  const res = await prisma.waCampaign.updateMany({
    where: { id, status: { in: stoppable } },
    data: { status: CampaignStatus.CANCELLED, completedAt: new Date() },
  })
  if (res.count === 0) throw new UserError(409, 'Only a scheduled, sending or paused campaign can be cancelled.')

  // PENDING rows are retired now so "remaining" reads as zero. CLAIMED rows are
  // left to the runner holding them, which marks them SKIPPED when it sees the
  // campaign is cancelled.
  const abandoned = await prisma.waMessage.updateMany({
    where: { campaignId: id, status: WaMessageStatus.PENDING },
    data: { status: WaMessageStatus.SKIPPED, error: 'campaign cancelled', claimedBy: null, claimedAt: null },
  })

  await writeAudit({
    action: 'whatsapp.campaign.cancel',
    userId: actorId,
    entity: 'WaCampaign',
    entityId: id,
    meta: { abandoned: abandoned.count },
    req,
  })
  return { abandoned: abandoned.count }
}

// ---------------------------------------------------------------------------
// Live progress
// ---------------------------------------------------------------------------

export interface WaCampaignProgress {
  id: string
  status: CampaignStatus
  isTestMode: boolean
  totalRecipients: number
  counts: WaMessageCounts
  remaining: number
  retryQueued: number
  sentLastMinute: number
  ratePerMinute: number
  /** Of what was handed over, how much Meta has confirmed reaching a handset. */
  deliveredPct: number
  readPct: number
  estimate: WaCompletionEstimate
  counters: WaCounterRow[]
  budget: { allowed: number; blockedBy?: string; sentThisHour: number; sentToday: number; retryAt: string | null }
  failures: { id: number; phone: string; error: string | null; errorCode: number | null; attempts: number; status: WaMessageStatus }[]
  startedAt: Date | null
  completedAt: Date | null
  scheduledAt: Date | null
  pausedAt: Date | null
}

export async function waCampaignProgress(id: string): Promise<WaCampaignProgress> {
  const campaign = await prisma.waCampaign.findUnique({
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
    waMessageCounts([id]).then((m) => m.get(id) ?? emptyWaCounts()),
    prisma.waMessage.count({ where: { campaignId: id, status: WaMessageStatus.PENDING, nextAttemptAt: { gt: now } } }),
    prisma.waMessage.count({ where: { campaignId: id, sentAt: { gte: minuteAgo } } }),
    prisma.waMessage.count({ where: { campaignId: id, sentAt: { gte: fiveAgo } } }),
    prisma.waMessage.findMany({
      where: { campaignId: id, status: { in: [WaMessageStatus.FAILED, WaMessageStatus.SKIPPED] } },
      orderBy: { updatedAt: 'desc' },
      take: WA_FAILURE_SAMPLE_SIZE,
      select: { id: true, phone: true, error: true, errorCode: true, attempts: true, status: true },
    }),
  ])

  const baseThrottle = await getWaThrottle()
  const throttle = withWaOverrides(baseThrottle, campaign.throttleOverrides)
  const budget = await getWaBudget(throttle, now)
  const remaining = counts.PENDING + counts.CLAIMED
  const handedOver = waHandedOver(counts)

  return {
    ...campaign,
    counts,
    remaining,
    retryQueued,
    sentLastMinute,
    ratePerMinute: Math.round((sentLastFive / 5) * 10) / 10,
    // Delivery receipts are the honest measure on this channel, and unlike an
    // email open they are not approximate: DELIVERED means the handset
    // acknowledged the message.
    deliveredPct: handedOver === 0 ? 0 : Math.round(((counts.DELIVERED + counts.READ) / handedOver) * 100),
    readPct: handedOver === 0 ? 0 : Math.round((counts.READ / handedOver) * 100),
    estimate: estimateWaCompletion(remaining, throttle, { from: now, sentThisHour: budget.sentThisHour, sentToday: budget.sentToday }),
    counters: await currentWaCounters(throttle, now),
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

// ---------------------------------------------------------------------------
// A one-off test send
// ---------------------------------------------------------------------------

export interface WaTestSendResult {
  wamid: string
  to: string
  template: string
}

/**
 * Send one approved template to one number, outside any campaign.
 *
 * This is the "prove the credentials actually work" button, and it is
 * deliberately NOT a shortcut past the rules that matter:
 *
 *   • the template must be APPROVED, as for a campaign;
 *   • the opt-out list is honoured — a tester who replied STOP to a previous
 *     run is not messaged again just because this path is simpler;
 *   • it is audited, because it is a real billed message to a real person.
 *
 * It writes no WaMessage row: there is no campaign for it to belong to, and
 * inventing one would put a phantom in every report. The consequence is that
 * its delivery receipt arrives at the webhook with no row to attach to, which
 * is recorded as an unmatched status event — exactly as a Business Manager test
 * send is.
 */
export async function sendWaTestMessage(actorId: string, rawPhone: string, templateId: string, req: Request): Promise<WaTestSendResult> {
  const { sendTemplateMessage } = await import('@/lib/whatsapp/client')
  const { normaliseForOptOut, isOptedOut } = await import('@/lib/whatsapp/optout')
  const { buildComponents: build, renderParams: resolve } = await import('@/lib/whatsapp/render')

  const config = await getWaConfig()
  assertSendable(config)

  const phone = await normaliseForOptOut(rawPhone)
  if (!phone) {
    throw new UserError(400, `"${rawPhone}" could not be read as a phone number. Include the country code, or set a default under Settings → WhatsApp.`)
  }
  if (await isOptedOut(phone)) {
    throw new UserError(409, `${phone} is on the WhatsApp opt-out list. Remove it there first if this is genuinely intended.`)
  }

  // Accept the template's name as well as its id: the Settings panel asks for
  // a name, because that is what Meta's own dashboard shows and what somebody
  // reaching for "hello_world" will type.
  const template =
    (await prisma.waTemplate.findUnique({ where: { id: templateId } })) ??
    (await prisma.waTemplate.findFirst({
      where: { name: templateId },
      orderBy: [{ status: 'asc' }, { language: 'asc' }],
    }))
  if (!template) {
    throw new UserError(
      404,
      `No template "${templateId}". Sync with Meta from the WhatsApp templates page first — this app can only send a template it knows the parameters for.`
    )
  }
  if (template.status !== WaTemplateStatus.APPROVED) {
    throw new UserError(409, `"${template.name}" is ${template.status.toLowerCase()} at Meta. Only an approved template can be sent.`)
  }

  // A test send has no contact, so the parameters are filled from the template's
  // own fallbacks — which is also a check that they exist.
  const params = resolve(
    {
      paramMap: asStringArray(template.paramMap),
      headerParamMap: asStringArray(template.headerParamMap),
      headerFormat: template.headerFormat,
    },
    { contact: {}, event: null, rsvpUrl: null, unsubscribeUrl: null, mode: 'send' }
  )
  if (params.blank.length > 0) {
    throw new UserError(
      400,
      `This template cannot be test-sent: ${params.blank.map((b) => `"${b}"`).join(', ')} has no fallback, so there is nothing to put in it without a real contact.`
    )
  }

  const { wamid } = await sendTemplateMessage(config, {
    to: phone,
    templateName: template.name,
    languageCode: template.language,
    components: build(params, { headerFormat: template.headerFormat, headerMediaUrl: null }),
  })

  await writeAudit({
    action: 'whatsapp.test-send',
    userId: actorId,
    entity: 'WaTemplate',
    entityId: template.id,
    meta: { to: phone, template: template.name, language: template.language, wamid },
    req,
  })
  console.info(`[whatsapp] test message sent to ${phone} using "${template.name}" — ${wamid}`)

  return { wamid, to: phone, template: `${template.name} (${template.language})` }
}
