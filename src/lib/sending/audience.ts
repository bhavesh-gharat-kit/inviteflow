// lib/sending/audience.ts — who a campaign would actually reach.
//
// The same scan produces the preview screen's numbers and the rows that get
// enqueued, for the same reason phase 2's import works that way: a preview
// computed by different code than the commit will eventually disagree with it,
// and the whole point of the preview is that it is trustworthy.
//
// Audience = union of the chosen lists
//            − archived contacts
//            − contacts with no email
//            − invalid addresses
//            − suppressed addresses              (re-checked again at send time)
//            − anything already enqueued for this campaign
//
// Every contact lands in exactly one bucket, so the counts sum to the number of
// distinct contacts across the lists.

import { ContactStatus, type Campaign } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { UserError } from '@/lib/users'

/** Contacts are read in pages of this size; nothing is ever loaded row by row. */
const SCAN_CHUNK = 2_000

/** Rows are inserted in batches of this size inside the launch transaction. */
export const ENQUEUE_CHUNK = 1_000

/**
 * A campaign bigger than this is refused rather than risking the process. The
 * real prospect list is ~21k; 200k is a deliberate ceiling, not a target.
 */
export const MAX_AUDIENCE = 200_000

const emailCheck = z.email()

export interface AudienceDrops {
  archived: number
  noEmail: number
  invalidEmail: number
  suppressed: number
  alreadyEnqueued: number
}

export interface AudienceSampleContact {
  id: string
  email: string
  name: string | null
  organisation: string | null
  city: string | null
  state: string | null
  type: string | null
  phone: string | null
  website: string | null
  customFields: Record<string, unknown> | null
}

export interface AudienceReport {
  /** Distinct contacts across the chosen lists — the sum of everything below. */
  totalInLists: number
  /** How many messages a launch would create right now. */
  eligible: number
  dropped: AudienceDrops
  /** A real recipient, for the one fully rendered sample on the preview screen. */
  sample: AudienceSampleContact | null
  /** A few concrete examples per drop reason, so the numbers are checkable. */
  examples: { reason: keyof AudienceDrops; detail: string }[]
}

export interface ResolvedAudience extends AudienceReport {
  /** Only populated when `collectIds` was asked for. */
  contactIds: string[]
}

const EXAMPLES_PER_REASON = 3

interface ScanRow {
  id: string
  email: string | null
  status: ContactStatus
}

/**
 * Walk the campaign's lists and classify every distinct contact.
 *
 * `collectIds` is what the launch needs; the preview leaves it off and keeps
 * only the counts, so a 200k-contact preview costs nothing but the scan.
 */
export async function resolveAudience(
  campaignId: string,
  listIds: string[],
  options: { collectIds?: boolean } = {}
): Promise<ResolvedAudience> {
  const report: ResolvedAudience = {
    totalInLists: 0,
    eligible: 0,
    dropped: { archived: 0, noEmail: 0, invalidEmail: 0, suppressed: 0, alreadyEnqueued: 0 },
    sample: null,
    examples: [],
    contactIds: [],
  }
  if (listIds.length === 0) return report

  const exampleCounts: Record<string, number> = {}
  const addExample = (reason: keyof AudienceDrops, detail: string) => {
    const n = exampleCounts[reason] ?? 0
    if (n < EXAMPLES_PER_REASON) {
      exampleCounts[reason] = n + 1
      report.examples.push({ reason, detail })
    }
  }

  let cursor: string | undefined
  let sampleId: string | null = null

  for (;;) {
    const rows: ScanRow[] = await prisma.contact.findMany({
      where: { memberships: { some: { listId: { in: listIds } } } },
      select: { id: true, email: true, status: true },
      orderBy: { id: 'asc' },
      take: SCAN_CHUNK,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    })
    if (rows.length === 0) break
    cursor = rows[rows.length - 1].id
    report.totalInLists += rows.length

    if (report.totalInLists > MAX_AUDIENCE) {
      throw new UserError(
        400,
        `This audience is larger than ${MAX_AUDIENCE.toLocaleString('en-IN')} contacts. Split it across several campaigns.`
      )
    }

    // Everything that survives the cheap per-row checks; the two IN() lookups
    // below are what makes this a handful of queries per chunk rather than per row.
    const candidates: { id: string; email: string }[] = []

    for (const row of rows) {
      if (row.status === ContactStatus.ARCHIVED) {
        report.dropped.archived++
        continue
      }
      if (!row.email) {
        report.dropped.noEmail++
        addExample('noEmail', `contact ${row.id} has no email address`)
        continue
      }
      if (!emailCheck.safeParse(row.email).success) {
        report.dropped.invalidEmail++
        addExample('invalidEmail', row.email)
        continue
      }
      candidates.push({ id: row.id, email: row.email })
    }

    if (candidates.length === 0) continue

    const emails = candidates.map((c) => c.email)
    const ids = candidates.map((c) => c.id)
    const [suppressedRows, existingRows] = await Promise.all([
      prisma.suppression.findMany({ where: { email: { in: emails } }, select: { email: true, reason: true } }),
      prisma.message.findMany({ where: { campaignId, contactId: { in: ids } }, select: { contactId: true } }),
    ])
    const suppressed = new Map(suppressedRows.map((s) => [s.email, s.reason]))
    const already = new Set(existingRows.map((m) => m.contactId))

    for (const c of candidates) {
      const reason = suppressed.get(c.email)
      if (reason) {
        report.dropped.suppressed++
        addExample('suppressed', `${c.email} (${reason.toLowerCase()})`)
        continue
      }
      if (already.has(c.id)) {
        report.dropped.alreadyEnqueued++
        addExample('alreadyEnqueued', c.email)
        continue
      }
      report.eligible++
      if (!sampleId) sampleId = c.id
      if (options.collectIds) report.contactIds.push(c.id)
    }

    if (rows.length < SCAN_CHUNK) break
  }

  if (sampleId) report.sample = await loadSampleContact(sampleId)
  return report
}

async function loadSampleContact(id: string): Promise<AudienceSampleContact | null> {
  const c = await prisma.contact.findUnique({
    where: { id },
    select: {
      id: true,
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
  if (!c?.email) return null
  return { ...c, email: c.email, customFields: (c.customFields ?? null) as Record<string, unknown> | null }
}

/** The lists a campaign is aimed at, with live member counts. */
export async function campaignListIds(campaignId: string): Promise<string[]> {
  const rows = await prisma.campaignList.findMany({ where: { campaignId }, select: { listId: true } })
  return rows.map((r) => r.listId)
}

export interface DropLabel {
  key: keyof AudienceDrops
  label: string
  help: string
}

/** Declared once so the preview screen and the API agree on the wording. */
export const DROP_LABELS: DropLabel[] = [
  { key: 'suppressed', label: 'Suppressed', help: 'Unsubscribed, bounced, complained or manually blocked. Re-checked again immediately before each send.' },
  { key: 'alreadyEnqueued', label: 'Already queued', help: 'This campaign already has a message for that contact — the (campaign, contact) unique key means nobody can be mailed twice.' },
  { key: 'noEmail', label: 'No email address', help: 'Phone- or website-only prospects. Kept as contacts, never mailable.' },
  { key: 'invalidEmail', label: 'Invalid address', help: 'Stored but not a deliverable address.' },
  { key: 'archived', label: 'Archived', help: 'Archived contacts are never part of an audience.' },
]

export function totalDropped(dropped: AudienceDrops): number {
  return Object.values(dropped).reduce((a, b) => a + b, 0)
}

/** Resolve the campaign row plus the audience in one call — used by the preview page. */
export async function campaignWithAudience(campaignId: string): Promise<{ campaign: Campaign; audience: AudienceReport }> {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new UserError(404, 'Campaign not found')
  const listIds = await campaignListIds(campaignId)
  return { campaign, audience: await resolveAudience(campaignId, listIds) }
}
