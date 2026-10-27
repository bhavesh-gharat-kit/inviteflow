// lib/sequences/service.ts — sequences as the signed-in side of the app sees them.
//
// Nothing here sends or enqueues a follow-up: that is evaluator.ts. This file
// manages the definitions and the enrolments, and is the only place besides the
// evaluator that changes an enrolment's status.

import { CampaignStatus, EnrollmentStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { addDays } from '@/lib/sequences/decide'
import {
  ENROLLMENT_PAGE_SIZE,
  SEQUENCE_PAGE_SIZE,
  type EnrolmentQuery,
  type SequenceInput,
  type SequenceListQuery,
} from '@/lib/validation/sequences'

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export async function listSequences(query: SequenceListQuery) {
  const where: Prisma.SequenceWhereInput = query.q ? { name: { contains: query.q } } : {}
  const [total, rows] = await Promise.all([
    prisma.sequence.count({ where }),
    prisma.sequence.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * SEQUENCE_PAGE_SIZE,
      take: SEQUENCE_PAGE_SIZE,
      include: {
        campaign: { select: { id: true, name: true } },
        event: { select: { id: true, name: true } },
        _count: { select: { steps: true } },
      },
    }),
  ])

  const ids = rows.map((r) => r.id)
  const grouped = ids.length
    ? await prisma.sequenceEnrollment.groupBy({ by: ['sequenceId', 'status'], where: { sequenceId: { in: ids } }, _count: { _all: true } })
    : []
  const counts = new Map<string, { active: number; stopped: number }>()
  for (const g of grouped) {
    const c = counts.get(g.sequenceId) ?? { active: 0, stopped: 0 }
    if (g.status === EnrollmentStatus.ACTIVE) c.active = g._count._all
    else c.stopped = g._count._all
    counts.set(g.sequenceId, c)
  }

  return {
    sequences: rows.map((r) => ({ ...r, enrolments: counts.get(r.id) ?? { active: 0, stopped: 0 } })),
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / SEQUENCE_PAGE_SIZE)),
  }
}

export function getSequence(id: string) {
  return prisma.sequence.findUnique({
    where: { id },
    include: {
      campaign: { select: { id: true, name: true, eventId: true } },
      event: { select: { id: true, name: true } },
      steps: { orderBy: { position: 'asc' }, include: { template: { select: { id: true, name: true } } } },
    },
  })
}

/** Stats for the detail page: enrolments by status, stopped ones by reason, messages by state. */
export async function sequenceStats(id: string, stepCampaignIds: string[]) {
  const [byStatus, byReason, messages] = await Promise.all([
    prisma.sequenceEnrollment.groupBy({ by: ['status'], where: { sequenceId: id }, _count: { _all: true } }),
    prisma.sequenceEnrollment.groupBy({ by: ['stoppedReason'], where: { sequenceId: id, status: EnrollmentStatus.STOPPED }, _count: { _all: true } }),
    stepCampaignIds.length
      ? prisma.message.groupBy({ by: ['status'], where: { campaignId: { in: stepCampaignIds } }, _count: { _all: true } })
      : Promise.resolve([]),
  ])
  return {
    active: byStatus.find((s) => s.status === 'ACTIVE')?._count._all ?? 0,
    stopped: byStatus.find((s) => s.status === 'STOPPED')?._count._all ?? 0,
    reasons: byReason.flatMap((r) => (r.stoppedReason ? [{ reason: r.stoppedReason, count: r._count._all }] : [])),
    messages: Object.fromEntries(messages.map((m) => [m.status, m._count._all])) as Record<string, number>,
  }
}

export async function listEnrolments(sequenceId: string, query: EnrolmentQuery) {
  const where: Prisma.SequenceEnrollmentWhereInput = {
    sequenceId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.reason ? { stoppedReason: query.reason } : {}),
  }
  const [total, rows] = await Promise.all([
    prisma.sequenceEnrollment.count({ where }),
    prisma.sequenceEnrollment.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * ENROLLMENT_PAGE_SIZE,
      take: ENROLLMENT_PAGE_SIZE,
      include: { contact: { select: { id: true, email: true, name: true, organisation: true } } },
    }),
  ])
  return { rows, total, page: query.page, pageCount: Math.max(1, Math.ceil(total / ENROLLMENT_PAGE_SIZE)) }
}

export async function sequenceFormOptions() {
  const [templates, campaigns, events] = await Promise.all([
    prisma.template.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.campaign.findMany({
      where: { isFollowUp: false },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, name: true, status: true, eventId: true },
    }),
    prisma.event.findMany({ orderBy: { startsAt: 'desc' }, take: 200, select: { id: true, name: true } }),
  ])
  return { templates, campaigns, events }
}

// ---------------------------------------------------------------------------
// Write
// ---------------------------------------------------------------------------

function nameTaken(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

/** A NO_RSVP step is meaningless without an event to check, and a reminder that cannot check is not sent. */
async function validateScope(input: SequenceInput) {
  let hasEvent = !!input.eventId
  if (input.campaignId) {
    const c = await prisma.campaign.findUnique({ where: { id: input.campaignId }, select: { eventId: true, isFollowUp: true } })
    if (!c || c.isFollowUp) throw new UserError(400, 'Choose a real campaign to follow up on.')
    hasEvent ||= !!c.eventId
  }
  if (input.eventId && !(await prisma.event.count({ where: { id: input.eventId } }))) throw new UserError(400, 'That event no longer exists.')
  if (!hasEvent && input.steps.some((s) => s.condition === 'NO_RSVP')) {
    throw new UserError(400, 'A "hasn\'t responded" step needs an event — pick one, or a campaign that carries one.')
  }
  const templates = await prisma.template.count({ where: { id: { in: input.steps.map((s) => s.templateId) } } })
  if (templates !== new Set(input.steps.map((s) => s.templateId)).size) throw new UserError(400, 'A step uses a template that no longer exists.')
}

export async function createSequence(actorId: string, input: SequenceInput, req: Request) {
  await validateScope(input)
  try {
    return await prisma.$transaction(async (tx) => {
      const seq = await tx.sequence.create({
        data: {
          name: input.name,
          description: input.description,
          campaignId: input.campaignId,
          eventId: input.eventId,
          maxFollowUps: input.maxFollowUps,
          createdById: actorId,
          steps: { create: input.steps.map((s, i) => ({ position: i + 1, offsetDays: s.offsetDays, condition: s.condition, templateId: s.templateId })) },
        },
      })
      await writeAudit({ action: 'sequence.create', userId: actorId, entity: 'Sequence', entityId: seq.id, meta: { name: seq.name, steps: input.steps.length }, req }, tx)
      return seq
    })
  } catch (err) {
    if (nameTaken(err)) throw new UserError(409, 'A sequence with that name already exists.')
    throw err
  }
}

/**
 * Steps and scope are only editable while the sequence is switched off. Editing
 * a live sequence would move steps underneath enrolments that are partway
 * through, which is exactly how someone gets the wrong mail twice.
 */
export async function updateSequence(actorId: string, id: string, input: SequenceInput, req: Request) {
  const existing = await prisma.sequence.findUnique({ where: { id }, include: { steps: true } })
  if (!existing) throw new UserError(404, 'Sequence not found')
  if (existing.isActive) throw new UserError(409, 'Pause the sequence before editing it.')
  await validateScope(input)

  try {
    return await prisma.$transaction(async (tx) => {
      const seq = await tx.sequence.update({
        where: { id },
        data: { name: input.name, description: input.description, campaignId: input.campaignId, eventId: input.eventId, maxFollowUps: input.maxFollowUps },
      })
      // Update steps in place by position so each keeps the hidden campaign (and
      // the message history) it already has; add new ones; drop the surplus.
      const byPos = new Map(existing.steps.map((s) => [s.position, s]))
      for (const [i, s] of input.steps.entries()) {
        const pos = i + 1
        const data = { offsetDays: s.offsetDays, condition: s.condition, templateId: s.templateId }
        if (byPos.has(pos)) await tx.sequenceStep.update({ where: { id: byPos.get(pos)!.id }, data })
        else await tx.sequenceStep.create({ data: { ...data, sequenceId: id, position: pos } })
      }
      await tx.sequenceStep.deleteMany({ where: { sequenceId: id, position: { gt: input.steps.length } } })
      await writeAudit({ action: 'sequence.update', userId: actorId, entity: 'Sequence', entityId: id, meta: { name: seq.name, steps: input.steps.length }, req }, tx)
      return seq
    })
  } catch (err) {
    if (nameTaken(err)) throw new UserError(409, 'A sequence with that name already exists.')
    throw err
  }
}

export async function deleteSequence(actorId: string, id: string, req: Request) {
  const seq = await prisma.sequence.findUnique({ where: { id }, select: { name: true, isActive: true, _count: { select: { enrollments: true } } } })
  if (!seq) throw new UserError(404, 'Sequence not found')
  if (seq.isActive) throw new UserError(409, 'Pause the sequence before deleting it.')
  // Mail already queued by this sequence is left alone; deleting it removes the
  // definition and the enrolments, not history.
  await prisma.sequence.delete({ where: { id } })
  await writeAudit({ action: 'sequence.delete', userId: actorId, entity: 'Sequence', entityId: id, meta: { name: seq.name, enrolments: seq._count.enrollments }, req })
}

/**
 * Switch a sequence on or off. Off also PAUSES its step campaigns, so follow-ups
 * already queued stop leaving too (the dispatcher re-reads campaign status before
 * every send), and on resumes them.
 */
export async function setSequenceActive(actorId: string, id: string, active: boolean, req: Request) {
  const seq = await prisma.sequence.findUnique({ where: { id }, include: { steps: true, event: { select: { id: true } }, campaign: { select: { eventId: true } } } })
  if (!seq) throw new UserError(404, 'Sequence not found')
  if (active) {
    if (seq.steps.length === 0) throw new UserError(400, 'Add at least one step first.')
    if (seq.steps.some((s) => s.condition === 'NO_RSVP') && !seq.eventId && !seq.campaign?.eventId) {
      throw new UserError(400, 'A "hasn\'t responded" step needs an event.')
    }
  }
  const stepCampaigns = seq.steps.map((s) => s.campaignId).filter((x): x is string => !!x)
  await prisma.$transaction(async (tx) => {
    await tx.sequence.update({ where: { id }, data: { isActive: active } })
    if (stepCampaigns.length) {
      await tx.campaign.updateMany(
        { where: { id: { in: stepCampaigns }, status: active ? CampaignStatus.PAUSED : CampaignStatus.SENDING }, data: { status: active ? CampaignStatus.SENDING : CampaignStatus.PAUSED } }
      )
    }
    await writeAudit({ action: active ? 'sequence.activate' : 'sequence.pause', userId: actorId, entity: 'Sequence', entityId: id, meta: { name: seq.name }, req }, tx)
  })
}

export interface EnrolResult {
  candidates: number
  enrolled: number
  alreadyEnrolled: number
  skippedSuppressed: number
  skippedNoEmail: number
}

/**
 * Enrol every member of a list. Suppressed, archived and address-less contacts
 * are left out up front rather than enrolled and immediately stopped; anyone
 * already enrolled (in any state) is untouched — the unique key says so.
 */
export async function enrolFromList(actorId: string, sequenceId: string, listId: string, req: Request): Promise<EnrolResult> {
  const seq = await prisma.sequence.findUnique({ where: { id: sequenceId }, include: { steps: { orderBy: { position: 'asc' }, take: 1 } } })
  if (!seq) throw new UserError(404, 'Sequence not found')
  const first = seq.steps[0]
  if (!first) throw new UserError(400, 'Add at least one step first.')
  const list = await prisma.contactList.findUnique({ where: { id: listId }, select: { name: true } })
  if (!list) throw new UserError(404, 'List not found')

  const now = new Date()
  const nextRunAt = addDays(now, first.offsetDays)
  const result: EnrolResult = { candidates: 0, enrolled: 0, alreadyEnrolled: 0, skippedSuppressed: 0, skippedNoEmail: 0 }

  let cursor: string | undefined
  for (;;) {
    const members = await prisma.contactListMember.findMany({
      where: { listId, contact: { status: 'ACTIVE' } },
      orderBy: { contactId: 'asc' },
      take: 1000,
      ...(cursor ? { cursor: { listId_contactId: { listId, contactId: cursor } }, skip: 1 } : {}),
      select: { contactId: true, contact: { select: { email: true } } },
    })
    if (members.length === 0) break
    cursor = members[members.length - 1].contactId
    result.candidates += members.length

    const withEmail = members.filter((m) => m.contact.email)
    result.skippedNoEmail += members.length - withEmail.length
    const suppressed = new Set(
      (await prisma.suppression.findMany({ where: { email: { in: withEmail.map((m) => m.contact.email!.toLowerCase()) } }, select: { email: true } })).map((s) => s.email)
    )
    const eligible = withEmail.filter((m) => !suppressed.has(m.contact.email!.toLowerCase()))
    result.skippedSuppressed += withEmail.length - eligible.length

    const res = await prisma.sequenceEnrollment.createMany({
      skipDuplicates: true,
      data: eligible.map((m) => ({ sequenceId, contactId: m.contactId, source: 'manual', nextRunAt })),
    })
    result.enrolled += res.count
    result.alreadyEnrolled += eligible.length - res.count
    if (members.length < 1000) break
  }

  await writeAudit({ action: 'sequence.enrol', userId: actorId, entity: 'Sequence', entityId: sequenceId, meta: { list: list.name, ...result }, req })
  return result
}

/** Stop one enrolment by hand. Terminal — there is no "restart"; see the schema comment. */
export async function stopEnrolment(actorId: string, sequenceId: string, enrolmentId: string, req: Request) {
  const res = await prisma.sequenceEnrollment.updateMany({
    where: { id: enrolmentId, sequenceId, status: EnrollmentStatus.ACTIVE },
    data: { status: EnrollmentStatus.STOPPED, stoppedReason: 'MANUAL', stoppedAt: new Date() },
  })
  if (res.count === 0) throw new UserError(404, 'No active enrolment to stop.')
  await writeAudit({ action: 'sequence.enrolment.stop', userId: actorId, entity: 'SequenceEnrollment', entityId: enrolmentId, meta: { sequenceId }, req })
}
