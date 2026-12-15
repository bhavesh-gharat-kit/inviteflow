// lib/whatsapp/audience.ts — who a WhatsApp campaign would actually reach.
//
// The same shape as lib/sending/audience.ts, and for the same reason: the scan
// that produces the preview's numbers is the scan that produces the rows, so
// the two cannot disagree. Only the tests differ, because what makes somebody
// reachable differs:
//
//   audience = union of the chosen lists
//              − archived contacts
//              − contacts whose phone could not be read as E.164
//              − numbers on the WhatsApp opt-out list   (re-checked at send time)
//              − anything already enqueued for this campaign
//
// Note what is NOT subtracted: the EMAIL suppression list. They are different
// consents on different channels — somebody who unsubscribed from a mailing
// list has said nothing about WhatsApp, and conflating the two would be both
// wrong and, in the other direction, a way to leak an email unsubscribe into a
// channel it was never about. The two lists stay separate, and the UI says so.

import { ContactStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { UserError } from '@/lib/users'
import { optedOutAmong } from '@/lib/whatsapp/optout'

const SCAN_CHUNK = 2_000

/** Rows inserted per batch inside the launch transaction. */
export const WA_ENQUEUE_CHUNK = 1_000

/**
 * A WhatsApp campaign bigger than this is refused. Lower than the email
 * ceiling on purpose: 50,000 marketing messages is already far beyond any
 * WABA tier below "unlimited", so a number larger than this is almost always a
 * mistake about which lists were selected.
 */
export const WA_MAX_AUDIENCE = 50_000

export interface WaAudienceDrops {
  archived: number
  noPhone: number
  optedOut: number
  alreadyEnqueued: number
}

export interface WaAudienceSampleContact {
  id: string
  phoneE164: string
  email: string | null
  name: string | null
  organisation: string | null
  city: string | null
  state: string | null
  type: string | null
  phone: string | null
  website: string | null
  customFields: Record<string, unknown> | null
}

export interface WaAudienceReport {
  totalInLists: number
  eligible: number
  dropped: WaAudienceDrops
  sample: WaAudienceSampleContact | null
  examples: { reason: keyof WaAudienceDrops; detail: string }[]
}

export interface ResolvedWaAudience extends WaAudienceReport {
  contactIds: string[]
}

const EXAMPLES_PER_REASON = 3

export async function resolveWaAudience(
  campaignId: string,
  listIds: string[],
  options: { collectIds?: boolean } = {}
): Promise<ResolvedWaAudience> {
  const report: ResolvedWaAudience = {
    totalInLists: 0,
    eligible: 0,
    dropped: { archived: 0, noPhone: 0, optedOut: 0, alreadyEnqueued: 0 },
    sample: null,
    examples: [],
    contactIds: [],
  }
  if (listIds.length === 0) return report

  const exampleCounts: Record<string, number> = {}
  const addExample = (reason: keyof WaAudienceDrops, detail: string) => {
    const n = exampleCounts[reason] ?? 0
    if (n < EXAMPLES_PER_REASON) {
      exampleCounts[reason] = n + 1
      report.examples.push({ reason, detail })
    }
  }

  let cursor: string | undefined
  let sampleId: string | null = null

  for (;;) {
    const rows = await prisma.contact.findMany({
      where: { memberships: { some: { listId: { in: listIds } } } },
      select: { id: true, phoneE164: true, phone: true, status: true },
      orderBy: { id: 'asc' },
      take: SCAN_CHUNK,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    if (rows.length === 0) break
    cursor = rows[rows.length - 1].id
    report.totalInLists += rows.length

    if (report.totalInLists > WA_MAX_AUDIENCE) {
      throw new UserError(
        400,
        `This audience is larger than ${WA_MAX_AUDIENCE.toLocaleString('en-IN')} contacts, which is beyond any normal WhatsApp messaging tier. Split it across several campaigns.`
      )
    }

    const candidates: { id: string; phone: string }[] = []

    for (const row of rows) {
      if (row.status === ContactStatus.ARCHIVED) {
        report.dropped.archived++
        continue
      }
      if (!row.phoneE164) {
        report.dropped.noPhone++
        addExample(
          'noPhone',
          // The ORIGINAL string is the useful thing to show: "no phone" is not
          // actionable, while "0120-4567890 could not be read" is.
          row.phone ? `"${row.phone}" could not be read as a mobile number` : `contact ${row.id} has no phone number`
        )
        continue
      }
      candidates.push({ id: row.id, phone: row.phoneE164 })
    }

    if (candidates.length === 0) continue

    const phones = candidates.map((c) => c.phone)
    const ids = candidates.map((c) => c.id)
    const [optedOut, existingRows] = await Promise.all([
      optedOutAmong(phones),
      prisma.waMessage.findMany({ where: { campaignId, contactId: { in: ids } }, select: { contactId: true } }),
    ])
    const already = new Set(existingRows.map((m) => m.contactId))

    for (const c of candidates) {
      const reason = optedOut.get(c.phone)
      if (reason) {
        report.dropped.optedOut++
        addExample('optedOut', `${c.phone} (${reason.toLowerCase().replace('_', ' ')})`)
        continue
      }
      if (already.has(c.id)) {
        report.dropped.alreadyEnqueued++
        addExample('alreadyEnqueued', c.phone)
        continue
      }
      report.eligible++
      if (!sampleId) sampleId = c.id
      if (options.collectIds) report.contactIds.push(c.id)
    }

    if (rows.length < SCAN_CHUNK) break
  }

  if (sampleId) report.sample = await loadWaSampleContact(sampleId)
  return report
}

async function loadWaSampleContact(id: string): Promise<WaAudienceSampleContact | null> {
  const c = await prisma.contact.findUnique({
    where: { id },
    select: {
      id: true,
      phoneE164: true,
      email: true,
      name: true,
      organisation: true,
      city: true,
      state: true,
      type: true,
      phone: true,
      website: true,
      customFields: true,
    },
  })
  if (!c?.phoneE164) return null
  return { ...c, phoneE164: c.phoneE164, customFields: (c.customFields ?? null) as Record<string, unknown> | null }
}

export interface WaDropLabel {
  key: keyof WaAudienceDrops
  label: string
  help: string
}

/** Declared once so the preview screen and the API agree on the wording. */
export const WA_DROP_LABELS: WaDropLabel[] = [
  {
    key: 'optedOut',
    label: 'Opted out',
    help: 'Replied STOP, or was added to the WhatsApp opt-out list. Re-checked again immediately before each send. Separate from the email suppression list — the two consents are not the same.',
  },
  {
    key: 'alreadyEnqueued',
    label: 'Already queued',
    help: 'This campaign already has a message for that contact — the (campaign, contact) unique key means nobody can be messaged twice.',
  },
  {
    key: 'noPhone',
    label: 'No usable number',
    help: 'Blank, or a value that could not be read as an E.164 mobile number. The original text is kept on the contact; fix it there and it becomes reachable.',
  },
  { key: 'archived', label: 'Archived', help: 'Archived contacts are never part of an audience.' },
]

export function totalWaDropped(dropped: WaAudienceDrops): number {
  return Object.values(dropped).reduce((a, b) => a + b, 0)
}

export async function waCampaignListIds(campaignId: string): Promise<string[]> {
  const rows = await prisma.waCampaignList.findMany({ where: { campaignId }, select: { listId: true } })
  return rows.map((r) => r.listId)
}
