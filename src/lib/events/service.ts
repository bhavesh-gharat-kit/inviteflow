// lib/events/service.ts — events, as the signed-in side of the app sees them.
//
// Everything a stranger can reach lives in lib/events/rsvp.ts instead. The
// split is deliberate: nothing in this file is reachable without a session, so
// it is free to return contact ids, campaign links and other invitees' answers,
// and nothing in rsvp.ts ever may.

import { EventType, type Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { deleteFile } from '@/utils/upload'
import { parseFormSchema } from '@/lib/events/form-schema'
import { EVENT_PAGE_SIZE, RESPONSE_PAGE_SIZE, type EventInput, type EventListQuery, type ResponseQuery } from '@/lib/validation/events'

// ---------------------------------------------------------------------------
// Slugs
// ---------------------------------------------------------------------------

export function slugify(name: string): string {
  return (
    name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-{2,}/g, '-')
      .slice(0, 100) || 'event'
  )
}

/** A unique slug, suffixing -2, -3 … on collision. `exceptId` lets a rename keep its own slug. */
async function uniqueSlug(name: string, exceptId?: string): Promise<string> {
  const base = slugify(name)
  for (let n = 1; n < 200; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`
    const clash = await prisma.event.findUnique({ where: { slug: candidate }, select: { id: true } })
    if (!clash || clash.id === exceptId) return candidate
  }
  // 200 events with the same name is not a real case; a random suffix beats a loop that never ends.
  return `${base}-${Date.now().toString(36)}`
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function listEvents(query: EventListQuery) {
  const where: Prisma.EventWhereInput = {}
  if (query.q) where.name = { contains: query.q }
  if (query.type) where.type = query.type as EventType

  const [total, events] = await Promise.all([
    prisma.event.count({ where }),
    prisma.event.findMany({
      where,
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * EVENT_PAGE_SIZE,
      take: EVENT_PAGE_SIZE,
      select: {
        id: true,
        name: true,
        type: true,
        startsAt: true,
        endsAt: true,
        venue: true,
        city: true,
        capacity: true,
        registrationDeadline: true,
        createdAt: true,
        createdBy: { select: { name: true } },
        _count: { select: { campaigns: true } },
      },
    }),
  ])

  const counts = await invitationCounts(events.map((e) => e.id))
  return {
    events: events.map((e) => ({ ...e, counts: counts.get(e.id) ?? emptyInvitationCounts() })),
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / EVENT_PAGE_SIZE)),
  }
}

export type InvitationCounts = {
  INVITED: number
  VIEWED: number
  ACCEPTED: number
  DECLINED: number
  WAITLISTED: number
}

export function emptyInvitationCounts(): InvitationCounts {
  return { INVITED: 0, VIEWED: 0, ACCEPTED: 0, DECLINED: 0, WAITLISTED: 0 }
}

/** One grouped query for a page of events — live counts, never a counter column. */
export async function invitationCounts(eventIds: string[]): Promise<Map<string, InvitationCounts>> {
  const out = new Map<string, InvitationCounts>()
  if (eventIds.length === 0) return out
  const rows = await prisma.invitation.groupBy({
    by: ['eventId', 'status'],
    where: { eventId: { in: eventIds } },
    _count: { _all: true },
  })
  for (const row of rows) {
    const bucket = out.get(row.eventId) ?? emptyInvitationCounts()
    bucket[row.status] = row._count._all
    out.set(row.eventId, bucket)
  }
  return out
}

export async function getEvent(id: string) {
  return prisma.event.findUnique({
    where: { id },
    include: {
      createdBy: { select: { name: true } },
      campaigns: { select: { id: true, name: true, status: true }, orderBy: { createdAt: 'desc' } },
    },
  })
}

export type EventDetail = NonNullable<Awaited<ReturnType<typeof getEvent>>>

export async function getEventOrThrow(id: string): Promise<EventDetail> {
  const event = await getEvent(id)
  if (!event) throw new UserError(404, 'Event not found')
  return event
}

/** Options for the campaign form's "attach an event" picker. */
export async function eventOptions() {
  return prisma.event.findMany({
    orderBy: [{ startsAt: 'desc' }],
    take: 200,
    select: { id: true, name: true, type: true, startsAt: true },
  })
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

function dataFrom(input: EventInput) {
  return {
    name: input.name,
    type: input.type as EventType,
    description: input.description,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    venue: input.venue,
    city: input.city,
    capacity: input.capacity,
    registrationDeadline: input.registrationDeadline,
    bannerUrl: input.bannerUrl,
    bannerPath: input.bannerPath,
    formSchema: input.formSchema as unknown as Prisma.InputJsonValue,
  }
}

export async function createEvent(actorId: string, input: EventInput, req: Request) {
  const event = await prisma.event.create({
    data: { ...dataFrom(input), slug: await uniqueSlug(input.name), createdById: actorId },
  })
  await writeAudit({
    action: 'event.create',
    userId: actorId,
    entity: 'Event',
    entityId: event.id,
    meta: { name: event.name, type: event.type, fields: input.formSchema.fields.length },
    req,
  })
  return event
}

export async function updateEvent(actorId: string, id: string, input: EventInput, req: Request) {
  const existing = await prisma.event.findUnique({
    where: { id },
    select: { id: true, name: true, slug: true, bannerPath: true, bannerUrl: true, capacity: true },
  })
  if (!existing) throw new UserError(404, 'Event not found')

  // The schema can change after invitations have gone out. Answers already
  // stored keep their keys — the dashboard shows whatever a row has, and the
  // export's columns come from the schema plus any stale keys it finds — so a
  // removed field's answers are never silently destroyed.
  const event = await prisma.event.update({
    where: { id },
    data: {
      ...dataFrom(input),
      slug: existing.name === input.name ? existing.slug : await uniqueSlug(input.name, id),
    },
  })

  // Replacing the banner leaves the old file behind otherwise. Best effort.
  if (existing.bannerUrl && existing.bannerUrl !== event.bannerUrl) {
    await deleteFile(existing.bannerUrl).catch((err) => console.warn('[events] old banner not deleted:', err))
  }

  await writeAudit({
    action: 'event.update',
    userId: actorId,
    entity: 'Event',
    entityId: id,
    meta: { name: event.name, capacityWas: existing.capacity, capacityNow: event.capacity },
    req,
  })
  return event
}

export async function deleteEvent(actorId: string, id: string, req: Request) {
  const existing = await prisma.event.findUnique({
    where: { id },
    select: { name: true, bannerUrl: true, _count: { select: { campaigns: true, invitations: true } } },
  })
  if (!existing) throw new UserError(404, 'Event not found')

  // Campaign.eventId is Restrict, so this would fail at the database anyway;
  // the check is here to say why.
  if (existing._count.campaigns > 0) {
    throw new UserError(
      409,
      `${existing._count.campaigns} campaign${existing._count.campaigns === 1 ? '' : 's'} still point at this event. Detach it there first — deleting it would break every RSVP link already sent.`
    )
  }
  if (existing._count.invitations > 0) {
    throw new UserError(
      409,
      `This event has ${existing._count.invitations.toLocaleString('en-IN')} invitation${existing._count.invitations === 1 ? '' : 's'}. Deleting it would void every link already in someone's inbox. Export the responses first if you really want it gone.`
    )
  }

  await prisma.event.delete({ where: { id } })
  if (existing.bannerUrl) await deleteFile(existing.bannerUrl).catch(() => {})
  await writeAudit({ action: 'event.delete', userId: actorId, entity: 'Event', entityId: id, meta: { name: existing.name }, req })
}

// ---------------------------------------------------------------------------
// The responses dashboard
// ---------------------------------------------------------------------------

export interface ResponseRow {
  invitationId: string
  status: string
  organisation: string | null
  contactName: string | null
  email: string | null
  city: string | null
  teamName: string | null
  participantCount: number | null
  answers: Record<string, unknown>
  attachments: { id: string; name: string; size: number; url: string }[]
  respondedAt: Date | null
  submittedAt: Date | null
}

const RESPONSE_SELECT = {
  id: true,
  status: true,
  respondedAt: true,
  contact: { select: { name: true, organisation: true, email: true, city: true } },
  response: {
    select: {
      answers: true,
      teamName: true,
      participantCount: true,
      submittedAt: true,
      attachments: { select: { id: true, name: true, size: true, storageUrl: true }, orderBy: { createdAt: 'asc' } },
    },
  },
} as const

type RawResponseRow = Prisma.InvitationGetPayload<{ select: typeof RESPONSE_SELECT }>

function toRow(r: RawResponseRow): ResponseRow {
  const answers = r.response?.answers
  return {
    invitationId: r.id,
    status: r.status,
    organisation: r.contact.organisation,
    contactName: r.contact.name,
    email: r.contact.email,
    city: r.contact.city,
    teamName: r.response?.teamName ?? null,
    participantCount: r.response?.participantCount ?? null,
    answers: answers && typeof answers === 'object' && !Array.isArray(answers) ? (answers as Record<string, unknown>) : {},
    attachments: (r.response?.attachments ?? []).map((a) => ({ id: a.id, name: a.name, size: a.size, url: a.storageUrl })),
    respondedAt: r.respondedAt,
    submittedAt: r.response?.submittedAt ?? null,
  }
}

function responseWhere(eventId: string, query: ResponseQuery): Prisma.InvitationWhereInput {
  const where: Prisma.InvitationWhereInput = { eventId }
  if (query.status) where.status = query.status
  if (query.q) {
    where.OR = [
      { contact: { organisation: { contains: query.q } } },
      { contact: { name: { contains: query.q } } },
      { contact: { email: { contains: query.q } } },
      { response: { teamName: { contains: query.q } } },
    ]
  }
  return where
}

export async function listResponses(eventId: string, query: ResponseQuery) {
  const where = responseWhere(eventId, query)
  const [total, rows] = await Promise.all([
    prisma.invitation.count({ where }),
    prisma.invitation.findMany({
      where,
      // Answered first — a dashboard opened mid-campaign should not begin with
      // 2,000 untouched invitations.
      orderBy: [{ respondedAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * RESPONSE_PAGE_SIZE,
      take: RESPONSE_PAGE_SIZE,
      select: RESPONSE_SELECT,
    }),
  ])
  return {
    rows: rows.map(toRow),
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / RESPONSE_PAGE_SIZE)),
  }
}

/** Keyset-paged, for the XLSX export: never more than one page in memory. */
export async function* streamResponses(eventId: string, query: ResponseQuery): AsyncGenerator<ResponseRow> {
  const where = responseWhere(eventId, query)
  let cursor: string | undefined
  for (;;) {
    const page: RawResponseRow[] = await prisma.invitation.findMany({
      where,
      orderBy: { id: 'asc' },
      take: 500,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: RESPONSE_SELECT,
    })
    if (page.length === 0) return
    for (const r of page) yield toRow(r)
    cursor = page[page.length - 1].id
  }
}

export interface EventSummary {
  counts: InvitationCounts
  /** INVITED + VIEWED: invited, no answer either way. */
  pending: number
  total: number
  capacity: number | null
  seatsLeft: number | null
  /** Sum of participantCount across accepted responses — informational, not the capacity. */
  participantsAccepted: number
  deadlinePassed: boolean
}

export async function eventSummary(event: {
  id: string
  capacity: number | null
  registrationDeadline: Date | null
}): Promise<EventSummary> {
  const [counts, participants] = await Promise.all([
    invitationCounts([event.id]).then((m) => m.get(event.id) ?? emptyInvitationCounts()),
    prisma.rsvpResponse.aggregate({
      where: { invitation: { eventId: event.id, status: 'ACCEPTED' } },
      _sum: { participantCount: true },
    }),
  ])
  const total = counts.INVITED + counts.VIEWED + counts.ACCEPTED + counts.DECLINED + counts.WAITLISTED
  return {
    counts,
    pending: counts.INVITED + counts.VIEWED,
    total,
    capacity: event.capacity,
    seatsLeft: event.capacity === null ? null : Math.max(0, event.capacity - counts.ACCEPTED),
    participantsAccepted: participants._sum.participantCount ?? 0,
    deadlinePassed: event.registrationDeadline !== null && event.registrationDeadline.getTime() < Date.now(),
  }
}

/**
 * Move one waitlisted invitation to ACCEPTED.
 *
 * The capacity re-check is inside the same transaction as the update and takes
 * the same event-row lock the public submit path takes, so a manager promoting
 * someone and an invitee accepting at the same instant cannot both take the
 * last place. Without the lock this would be the one way to oversubscribe.
 */
export async function promoteFromWaitlist(actorId: string, invitationId: string, req: Request): Promise<void> {
  const invitation = await prisma.invitation.findUnique({
    where: { id: invitationId },
    select: { id: true, status: true, eventId: true, event: { select: { capacity: true, name: true } } },
  })
  if (!invitation) throw new UserError(404, 'Invitation not found')
  if (invitation.status !== 'WAITLISTED') throw new UserError(409, 'Only a waitlisted invitation can be promoted.')

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM events WHERE id = ${invitation.eventId} FOR UPDATE`

    if (invitation.event.capacity !== null) {
      const accepted = await tx.invitation.count({ where: { eventId: invitation.eventId, status: 'ACCEPTED' } })
      if (accepted >= invitation.event.capacity) {
        throw new UserError(409, `The event is full (${accepted} of ${invitation.event.capacity}). Raise the capacity first.`)
      }
    }

    const moved = await tx.invitation.updateMany({
      where: { id: invitationId, status: 'WAITLISTED' },
      data: { status: 'ACCEPTED' },
    })
    if (moved.count === 0) throw new UserError(409, 'That invitation is no longer waitlisted.')

    await writeAudit(
      { action: 'invitation.promote', userId: actorId, entity: 'Invitation', entityId: invitationId, meta: { eventId: invitation.eventId }, req },
      tx
    )
  })
}

/** The event's form schema, parsed. Used by the dashboard, the export and the public page. */
export function schemaOf(event: { formSchema: Prisma.JsonValue }) {
  return parseFormSchema(event.formSchema)
}
