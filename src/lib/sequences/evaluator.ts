// lib/sequences/evaluator.ts — decides who gets a follow-up, and ENQUEUES it.
//
// It never sends. Its only output is Message rows (PENDING); the phase 4
// dispatcher claims them, paces them, applies quiet hours and the throttle, and
// re-checks suppression immediately before each SMTP send. Two runners call
// runSequences() and nothing else does, exactly like dispatchChunk():
//
//   scripts/worker.ts          every SEQUENCE_INTERVAL_MS, between dispatch chunks
//   /api/cron/sequences        an external pinger / Vercel cron
//
// ---------------------------------------------------------------------------
// Why running it twice cannot enqueue a step twice
// ---------------------------------------------------------------------------
// Each enrolment is handled in ONE transaction that
//
//   1. takes a row lock:  SELECT … FROM sequence_enrollments WHERE id = ?
//                         AND status = 'ACTIVE' AND next_run_at <= ? FOR UPDATE
//      (re-checking "due" under the lock, so a second evaluator that waited on
//      the lock finds the first one's advance and does nothing),
//   2. decides from fresh state (decide.ts),
//   3. inserts the Message, and
//   4. advances currentStep / nextRunAt (or stops the enrolment),
//
// and commits all of it or none of it. There is no moment at which the message
// exists but the step has not advanced, or the reverse. Two further backstops
// that do not depend on this code being right:
//
//   • Message is unique on (campaignId, contactId) and every step has its own
//     hidden campaign, so a duplicate enqueue is rejected by the database.
//   • SequenceEnrollment is unique on (sequenceId, contactId): a contact has at
//     most one enrolment per sequence, ever, so "two active enrolments" has no
//     row to live in.
//
// Dates: every comparison binds a JS Date (UTC) as a parameter. Nothing here
// uses NOW(), which answers in the session time zone (see dispatcher.ts).

import { CampaignStatus, EnrollmentStatus, Prisma, type EnrollmentStopReason } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { normaliseEmail } from '@/lib/utils'
import { addDays, decide, endAfterAdvance, IN_FLIGHT_RECHECK_MS, type Condition, type Snapshot } from '@/lib/sequences/decide'
import { MAX_FOLLOWUPS_CEILING } from '@/lib/validation/sequences'

/** Follow-ups jump ahead of a bulk blast in the dispatcher's queue (lower goes first). */
export const FOLLOW_UP_PRIORITY = 50

const ANSWERED = ['ACCEPTED', 'DECLINED', 'WAITLISTED'] as const
const PAGE = 200

export interface SequenceRunOptions {
  /** Wall-clock budget. The cron route passes ≈ 45 s; the worker a smaller one. */
  budgetMs: number
  /** Injectable clock, so the QA harness can step days forward without waiting. */
  now?: Date
  sequenceId?: string
}

export interface SequenceRunResult {
  now: string
  enrolled: number
  stoppedBySweep: number
  examined: number
  enqueued: number
  skipped: number
  deferred: number
  stopped: Record<string, number>
  errors: number
  stop: 'done' | 'budget-exhausted'
  ms: number
}

// ---------------------------------------------------------------------------
// Loaded once per run
// ---------------------------------------------------------------------------

interface LoadedSequence {
  id: string
  name: string
  maxFollowUps: number
  eventId: string | null
  campaign: {
    id: string
    eventId: string | null
    fromName: string | null
    fromEmail: string | null
    replyTo: string | null
    isTestMode: boolean
    throttleOverrides: Prisma.JsonValue
  } | null
  steps: { id: string; position: number; offsetDays: number; condition: Condition; templateId: string; campaignId: string | null }[]
}

async function loadSequence(id: string): Promise<LoadedSequence | null> {
  const s = await prisma.sequence.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      maxFollowUps: true,
      eventId: true,
      campaign: { select: { id: true, eventId: true, fromName: true, fromEmail: true, replyTo: true, isTestMode: true, throttleOverrides: true } },
      steps: { orderBy: { position: 'asc' }, select: { id: true, position: true, offsetDays: true, condition: true, templateId: true, campaignId: true } },
    },
  })
  return s as LoadedSequence | null
}

/** The event NO_RSVP and the RSVP stop look at: the sequence's own, else its campaign's. */
function effectiveEventId(s: LoadedSequence): string | null {
  return s.eventId ?? s.campaign?.eventId ?? null
}

/** Campaigns whose messages count as "this thread" for opens and clicks. */
function threadCampaignIds(s: LoadedSequence): string[] {
  return [...(s.campaign ? [s.campaign.id] : []), ...s.steps.map((st) => st.campaignId).filter((x): x is string => !!x)]
}

function stepCampaignIds(s: LoadedSequence): string[] {
  return s.steps.map((st) => st.campaignId).filter((x): x is string => !!x)
}

// ---------------------------------------------------------------------------
// The hidden follow-up campaign behind each step
// ---------------------------------------------------------------------------

/**
 * Message needs a campaign, is unique per (campaign, contact), and is only sent
 * if its campaign is SENDING. So each step gets a campaign of its own, created
 * the first time it has something to enqueue and kept in sync with the step
 * (template, event, sender identity) on every later pass.
 *
 * Returns paused=true when a person has paused it — the caller then defers
 * rather than queueing mail that cannot go anywhere.
 */
export async function ensureStepCampaign(
  seq: LoadedSequence,
  step: LoadedSequence['steps'][number],
  now: Date
): Promise<{ id: string; paused: boolean }> {
  const src = seq.campaign
  const wanted = {
    templateId: step.templateId,
    eventId: effectiveEventId(seq),
    fromName: src?.fromName ?? null,
    fromEmail: src?.fromEmail ?? null,
    replyTo: src?.replyTo ?? null,
    isTestMode: src?.isTestMode ?? false,
  }

  if (step.campaignId) {
    const existing = await prisma.campaign.findUnique({
      where: { id: step.campaignId },
      select: { id: true, status: true, templateId: true, eventId: true, fromName: true, fromEmail: true, replyTo: true, isTestMode: true },
    })
    if (existing) {
      if (existing.status === CampaignStatus.PAUSED) return { id: existing.id, paused: true }
      const drift = (Object.keys(wanted) as (keyof typeof wanted)[]).some((k) => existing[k] !== wanted[k])
      if (drift || existing.status !== CampaignStatus.SENDING) {
        await prisma.campaign.update({
          where: { id: existing.id },
          data: { ...wanted, status: CampaignStatus.SENDING, completedAt: null },
        })
      }
      return { id: existing.id, paused: false }
    }
    // The campaign row is gone (SetNull cleared the link, or a stale cache): fall through and recreate.
  }

  const created = await prisma.campaign.create({
    data: {
      ...wanted,
      name: `↳ ${seq.name} · follow-up ${step.position}`.slice(0, 200),
      status: CampaignStatus.SENDING,
      isFollowUp: true,
      startedAt: now,
      throttleOverrides: src?.throttleOverrides ?? Prisma.DbNull,
    },
    select: { id: true },
  })
  // Two evaluators can both get here; the unique link makes exactly one win.
  const linked = await prisma.sequenceStep.updateMany({ where: { id: step.id, campaignId: step.campaignId }, data: { campaignId: created.id } })
  if (linked.count === 1) {
    step.campaignId = created.id
    return { id: created.id, paused: false }
  }
  await prisma.campaign.delete({ where: { id: created.id } })
  const winner = await prisma.sequenceStep.findUniqueOrThrow({ where: { id: step.id }, select: { campaignId: true } })
  step.campaignId = winner.campaignId
  return ensureStepCampaign(seq, step, now)
}

// ---------------------------------------------------------------------------
// Set-based housekeeping
// ---------------------------------------------------------------------------

/**
 * Stop every ACTIVE enrolment whose contact has since been suppressed, or whose
 * invitation has been answered — in two statements, not a loop. It runs for ALL
 * sequences, active or paused: an unsubscribe must be reflected even while a
 * sequence is switched off. The per-enrolment check in processEnrolment() is the
 * one that actually guards an enqueue; this keeps the recorded state honest for
 * enrolments that are not due yet.
 */
async function sweepStops(now: Date): Promise<number> {
  const bySuppression = await prisma.$executeRaw`
    UPDATE sequence_enrollments e
      JOIN contacts c ON c.id = e.contact_id
      JOIN suppressions s ON s.email = c.email
       SET e.status = 'STOPPED',
           e.stopped_at = ${now},
           e.updated_at = ${now},
           e.stopped_reason = CASE s.reason
             WHEN 'UNSUBSCRIBED' THEN 'UNSUBSCRIBED'
             WHEN 'BOUNCED' THEN 'BOUNCED'
             ELSE 'SUPPRESSED' END
     WHERE e.status = 'ACTIVE'
  `
  const byRsvp = await prisma.$executeRaw`
    UPDATE sequence_enrollments e
      JOIN sequences q ON q.id = e.sequence_id
      LEFT JOIN campaigns cp ON cp.id = q.campaign_id
      JOIN invitations i ON i.contact_id = e.contact_id AND i.event_id = COALESCE(q.event_id, cp.event_id)
       SET e.status = 'STOPPED', e.stopped_reason = 'RSVP', e.stopped_at = ${now}, e.updated_at = ${now}
     WHERE e.status = 'ACTIVE' AND i.status IN ('ACCEPTED', 'DECLINED', 'WAITLISTED')
  `
  return Number(bySuppression) + Number(byRsvp)
}

/**
 * Enrol everyone an ACTIVE campaign-scoped sequence's campaign actually SENT to.
 *
 * Driven from the Message rows rather than a hook in the dispatcher, so it is
 * idempotent (the unique key swallows a repeat), needs no change to the sender,
 * and measures step 1's offset from each message's real sentAt. Only messages
 * sent since the sequence was created count, so switching a sequence on next
 * month does not remind people about last month's campaign. Test-mode diversions
 * are excluded: the real contact never received anything.
 */
async function autoEnrol(now: Date, sequenceId?: string): Promise<number> {
  const sequences = await prisma.sequence.findMany({
    where: { isActive: true, campaignId: { not: null }, ...(sequenceId ? { id: sequenceId } : {}) },
    select: { id: true, campaignId: true, createdAt: true, steps: { orderBy: { position: 'asc' }, take: 1, select: { offsetDays: true } } },
  })

  let total = 0
  for (const seq of sequences) {
    const first = seq.steps[0]
    if (!first || !seq.campaignId) continue
    for (;;) {
      const rows = await prisma.$queryRaw<{ contact_id: string; sent_at: Date }[]>`
        SELECT m.contact_id, m.sent_at
          FROM messages m
          LEFT JOIN sequence_enrollments e ON e.contact_id = m.contact_id AND e.sequence_id = ${seq.id}
         WHERE m.campaign_id = ${seq.campaignId}
           AND m.status = 'SENT'
           AND m.diverted_to IS NULL
           AND m.sent_at >= ${seq.createdAt}
           AND e.id IS NULL
         ORDER BY m.id
         LIMIT 1000
      `
      if (rows.length === 0) break
      const res = await prisma.sequenceEnrollment.createMany({
        skipDuplicates: true,
        data: rows.map((r) => ({
          sequenceId: seq.id,
          contactId: r.contact_id,
          source: 'campaign',
          nextRunAt: addDays(new Date(r.sent_at), first.offsetDays),
          createdAt: now,
        })),
      })
      total += res.count
      // Nothing new inserted although rows matched = a concurrent run got there first.
      if (res.count === 0 || rows.length < 1000) break
    }
  }
  return total
}

// ---------------------------------------------------------------------------
// One enrolment, one transaction
// ---------------------------------------------------------------------------

type Outcome = 'noop' | 'enqueued' | 'skipped' | 'deferred' | { stopped: EnrollmentStopReason }

async function processEnrolment(id: string, now: Date, seqCache: Map<string, LoadedSequence | null>): Promise<Outcome> {
  return prisma.$transaction(
    async (tx) => {
      // 1. The lock. Due-ness is re-checked UNDER it: if another evaluator got
      //    here first, it has already pushed next_run_at forward and we see nothing.
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM sequence_enrollments
         WHERE id = ${id} AND status = 'ACTIVE' AND next_run_at <= ${now}
           FOR UPDATE
      `
      if (locked.length === 0) return 'noop'

      const enr = await tx.sequenceEnrollment.findUniqueOrThrow({ where: { id } })
      if (!seqCache.has(enr.sequenceId)) seqCache.set(enr.sequenceId, await loadSequence(enr.sequenceId))
      const seq = seqCache.get(enr.sequenceId)
      if (!seq) return 'noop'

      const stop = async (reason: EnrollmentStopReason, extra: Prisma.SequenceEnrollmentUpdateInput = {}): Promise<Outcome> => {
        await tx.sequenceEnrollment.update({
          where: { id },
          data: { ...extra, status: EnrollmentStatus.STOPPED, stoppedReason: reason, stoppedAt: now },
        })
        return { stopped: reason }
      }

      // 2. Everything decide() needs, read fresh, inside the lock.
      const contact = await tx.contact.findUnique({ where: { id: enr.contactId }, select: { email: true, status: true } })
      const email = contact?.email ? normaliseEmail(contact.email) : null
      const sup = email ? await tx.suppression.findUnique({ where: { email }, select: { reason: true } }) : null

      const eventId = effectiveEventId(seq)
      const invitation = eventId
        ? await tx.invitation.findUnique({ where: { eventId_contactId: { eventId, contactId: enr.contactId } }, select: { status: true } })
        : null

      const stepIds = stepCampaignIds(seq)
      const threadIds = threadCampaignIds(seq)
      const last = stepIds.length
        ? await tx.message.findFirst({ where: { contactId: enr.contactId, campaignId: { in: stepIds } }, orderBy: { id: 'desc' }, select: { status: true, sentAt: true } })
        : null
      const opened = threadIds.length
        ? (await tx.message.count({ where: { contactId: enr.contactId, campaignId: { in: threadIds }, openedAt: { not: null } } })) > 0
        : false
      const clicked = threadIds.length
        ? (await tx.message.count({ where: { contactId: enr.contactId, campaignId: { in: threadIds }, clickCount: { gt: 0 } } })) > 0
        : false

      let cur = enr.currentStep
      let enqueued = enr.stepsEnqueued
      let skipped = enr.stepsSkipped
      let didEnqueue = false
      let didSkip = false

      // A skipped step can make the next one (offset 0) due straight away, so loop —
      // bounded by the number of steps.
      for (let guard = 0; guard <= seq.steps.length; guard++) {
        const step = seq.steps.find((s) => s.position === cur + 1) ?? null

        const snapshot: Snapshot = {
          now,
          currentStep: cur,
          stepsEnqueued: enqueued,
          // The ceiling is the lower of the sequence's setting and the global one.
          maxFollowUps: Math.min(seq.maxFollowUps, MAX_FOLLOWUPS_CEILING),
          stepCount: seq.steps.length,
          step: step ? { offsetDays: step.offsetDays, condition: step.condition } : null,
          contact: { exists: !!contact, archived: contact?.status === 'ARCHIVED', hasEmail: !!email },
          suppression: sup ? (sup.reason === 'UNSUBSCRIBED' ? 'UNSUBSCRIBED' : sup.reason === 'BOUNCED' ? 'BOUNCED' : 'OTHER') : null,
          hasEvent: !!eventId,
          answered: !!invitation && (ANSWERED as readonly string[]).includes(invitation.status),
          lastFollowUp: last ? { status: last.status, sentAt: last.sentAt } : null,
          opened,
          clicked,
        }
        const d = decide(snapshot)

        if (d.kind === 'stop') {
          return stop(d.reason, { currentStep: cur, stepsEnqueued: enqueued, stepsSkipped: skipped })
        }

        if (d.kind === 'defer') {
          await tx.sequenceEnrollment.update({ where: { id }, data: { nextRunAt: d.until, currentStep: cur, stepsEnqueued: enqueued, stepsSkipped: skipped } })
          return didEnqueue ? 'enqueued' : didSkip ? 'skipped' : 'deferred'
        }

        // skip and send both consume this step.
        const nextStep = seq.steps.find((s) => s.position === cur + 2) ?? null

        if (d.kind === 'send') {
          // step is non-null here: decide() returns FINISHED when it is null.
          const target = await ensureStepCampaign(seq, step!, now)
          if (target.paused) {
            await tx.sequenceEnrollment.update({ where: { id }, data: { nextRunAt: new Date(now.getTime() + IN_FLIGHT_RECHECK_MS) } })
            return 'deferred'
          }
          // skipDuplicates + the (campaignId, contactId) unique key: a second
          // insert for the same step cannot succeed even if every check above
          // were wrong. Zero rows inserted means it was already queued.
          const made = await tx.message.createMany({
            skipDuplicates: true,
            data: [{ campaignId: target.id, contactId: enr.contactId, email: email!, priority: FOLLOW_UP_PRIORITY }],
          })
          if (made.count === 0) console.warn(`[sequences] enrolment ${id}: step ${cur + 1} was already queued — advancing without a second message`)
          enqueued += 1
          didEnqueue = true
        } else {
          skipped += 1
          didSkip = true
        }
        cur += 1

        // 3. Advance in the same transaction as the insert above.
        const end = endAfterAdvance({ currentStep: cur, stepCount: seq.steps.length, stepsEnqueued: enqueued, maxFollowUps: Math.min(seq.maxFollowUps, MAX_FOLLOWUPS_CEILING) })
        if (end) {
          await stop(end, { currentStep: cur, stepsEnqueued: enqueued, stepsSkipped: skipped })
          return didEnqueue ? 'enqueued' : 'skipped'
        }
        const nextRunAt = addDays(now, nextStep?.offsetDays ?? 0)
        await tx.sequenceEnrollment.update({ where: { id }, data: { currentStep: cur, stepsEnqueued: enqueued, stepsSkipped: skipped, nextRunAt } })

        if (d.kind === 'send') return 'enqueued'
        if (nextRunAt.getTime() > now.getTime()) return 'skipped'
        // skipped, and the next step is due right now: go round again.
      }
      return didEnqueue ? 'enqueued' : 'skipped'
    },
    // READ COMMITTED: under the row lock every statement must see the latest
    // committed state, not a snapshot taken at the first read. At REPEATABLE READ
    // MariaDB refuses the Message insert with error 1020 ("record has changed
    // since last read") as soon as the dispatcher touches the table meanwhile.
    { timeout: 20_000, maxWait: 10_000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }
  )
}

// ---------------------------------------------------------------------------
// The pass
// ---------------------------------------------------------------------------

export async function runSequences(options: SequenceRunOptions): Promise<SequenceRunResult> {
  const started = Date.now()
  const now = options.now ?? new Date()
  const result: SequenceRunResult = {
    now: now.toISOString(),
    enrolled: 0,
    stoppedBySweep: 0,
    examined: 0,
    enqueued: 0,
    skipped: 0,
    deferred: 0,
    stopped: {},
    errors: 0,
    stop: 'done',
    ms: 0,
  }

  result.enrolled = await autoEnrol(now, options.sequenceId)
  result.stoppedBySweep = await sweepStops(now)

  const seqCache = new Map<string, LoadedSequence | null>()
  const seen = new Set<string>()

  outer: for (;;) {
    const page = await prisma.sequenceEnrollment.findMany({
      where: {
        status: EnrollmentStatus.ACTIVE,
        nextRunAt: { lte: now },
        sequence: { isActive: true, ...(options.sequenceId ? { id: options.sequenceId } : {}) },
        ...(seen.size > 0 ? { id: { notIn: [...seen].slice(-5000) } } : {}),
      },
      orderBy: [{ nextRunAt: 'asc' }, { id: 'asc' }],
      take: PAGE,
      select: { id: true },
    })
    if (page.length === 0) break

    for (const { id } of page) {
      if (Date.now() - started >= options.budgetMs) {
        result.stop = 'budget-exhausted'
        break outer
      }
      seen.add(id)
      result.examined++
      try {
        const out = await processEnrolment(id, now, seqCache)
        if (out === 'enqueued') result.enqueued++
        else if (out === 'skipped') result.skipped++
        else if (out === 'deferred') result.deferred++
        else if (typeof out === 'object') result.stopped[out.stopped] = (result.stopped[out.stopped] ?? 0) + 1
      } catch (err) {
        result.errors++
        console.error(`[sequences] enrolment ${id} failed:`, err)
      }
    }
  }

  result.ms = Date.now() - started
  return result
}

export function describeSequenceRun(r: SequenceRunResult): string {
  const stopped = Object.entries(r.stopped).map(([k, v]) => `${k}=${v}`).join(' ')
  return [
    `sequences: enrolled ${r.enrolled}, swept-stopped ${r.stoppedBySweep}, examined ${r.examined},`,
    `enqueued ${r.enqueued}, skipped ${r.skipped}, deferred ${r.deferred}, stopped ${stopped || '0'},`,
    `errors ${r.errors} (${r.ms} ms${r.stop === 'budget-exhausted' ? ', budget exhausted' : ''})`,
  ].join(' ')
}
