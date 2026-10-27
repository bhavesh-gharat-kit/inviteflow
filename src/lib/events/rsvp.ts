// lib/events/rsvp.ts — everything reachable WITHOUT a session.
//
// This module is the app's first unauthenticated write surface, so it is
// written to one rule: a caller supplies a token and nothing else, and gets
// back only what the holder of that token is entitled to see.
//
// ---------------------------------------------------------------------------
// The security model, in full
// ---------------------------------------------------------------------------
//
// AUTHORISATION. The token in the path IS the authorisation, and it is checked
// on every single request — there is no session to carry it, and no step that
// trusts a previous one. 24 bytes from the OS CSPRNG (lib/tracking/tokens.ts),
// base64url, unique and therefore indexed. It is not derived from the email,
// the contact id or anything incrementing, so it cannot be recomputed from a
// recipient's address or walked from a neighbour's link. At 192 bits,
// enumerating tokens is not a threat model, it is a coin-flipping exercise; a
// miss is an ordinary 404 with no hint that a near-miss was closer.
//
// NO CSRF TOKEN, AND WHY THAT IS SAFE. There is no session and no cookie, so
// there is no ambient authority for another origin to borrow: a cross-site POST
// to /api/rsvp/<token> can only succeed if the attacker already knows the
// token, and if they know the token they could just open the page. The classic
// CSRF precondition — "the browser attaches credentials the attacker does not
// possess" — is absent. What the endpoint must do instead, and does, is
// re-validate the token itself on every request, never accept an identifier
// from the body, and never widen what a token reaches.
//
// WHAT THE PUBLIC VIEW CONTAINS. `PublicInvitation` is a hand-written shape,
// not a Prisma row: the contact id, the lists the contact belongs to, the
// campaign, the other invitees, their answers and the raw counts are all
// absent by construction rather than by remembering to omit them. The only
// contact data on it is the organisation and name that were merged into the
// invitation email in the first place — the invitee's own.
//
// WHAT IS TRUSTED FROM THE BODY. The intent (accept / decline) and the answers,
// and the answers only after validateAnswers() has checked them field by field
// against the event's own formSchema. No id, no status, no event reference and
// no capacity decision comes from the request.
//
// DEADLINE AND CAPACITY are decided server-side inside one transaction that
// holds a row lock on the event, so two submissions racing for the last place
// cannot both take it. See submitRsvp().

import { InvitationStatus, type Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { getSetting } from '@/lib/settings'
import { generateToken, isTokenShape } from '@/lib/tracking/tokens'
import { deleteFile, uploadDocument, FILE_RULES } from '@/utils/upload'
import { parseFormSchema, validateAnswers, type RsvpFormSchema } from '@/lib/events/form-schema'
import type { RsvpSubmitInput } from '@/lib/validation/events'

/** A stranger's file. Same ceiling as every other document in the app. */
export const MAX_RSVP_FILE_BYTES = FILE_RULES.limits.document

// ---------------------------------------------------------------------------
// The send side: giving a recipient their link
// ---------------------------------------------------------------------------

export function rsvpUrl(base: string, token: string): string {
  return `${base.replace(/\/+$/, '')}/rsvp/${token}`
}

/**
 * The invitation for (event, contact), creating it if this is the first email.
 *
 * Idempotent, and safe against two runners racing on the same recipient: the
 * (eventId, contactId) unique key plus `skipDuplicates` means the loser of the
 * race inserts nothing and reads the winner's row. That matters because the
 * token is what is already in somebody's inbox — a second token for the same
 * person would put two live links into circulation, and a retried send would
 * invalidate the first mail's link.
 */
export async function ensureInvitation(eventId: string, contactId: string, campaignId: string | null): Promise<string> {
  const existing = await prisma.invitation.findUnique({
    where: { eventId_contactId: { eventId, contactId } },
    select: { token: true },
  })
  if (existing) return existing.token

  await prisma.invitation.createMany({
    skipDuplicates: true,
    data: [{ eventId, contactId, campaignId, token: generateToken() }],
  })
  const row = await prisma.invitation.findUniqueOrThrow({
    where: { eventId_contactId: { eventId, contactId } },
    select: { token: true },
  })
  return row.token
}

// ---------------------------------------------------------------------------
// The public read
// ---------------------------------------------------------------------------

export interface PublicEvent {
  name: string
  type: string
  description: string | null
  startsAt: Date
  endsAt: Date | null
  venue: string | null
  city: string | null
  bannerUrl: string | null
  registrationDeadline: Date | null
}

export interface PublicInvitation {
  /** Echoed back on the form's action URL only. Never an id of anything else. */
  token: string
  event: PublicEvent
  /** The invitee's own details, as they were merged into their email. */
  invitee: { organisation: string | null; name: string | null }
  status: InvitationStatus
  schema: RsvpFormSchema
  /** Their own previous answers, so the form comes back filled in. */
  answers: Record<string, unknown>
  attachment: { name: string; size: number } | null
  respondedAt: Date | null
  /** Server-decided, so the page never does deadline arithmetic itself. */
  closed: boolean
  /** True when accepting now would land on the waitlist. */
  full: boolean
}

/**
 * Resolve a token to exactly what its holder may see. Null for anything else —
 * a malformed token, an unknown one, or an event that has been removed — with
 * no distinction between those cases in the answer.
 */
export async function getPublicInvitation(token: string): Promise<PublicInvitation | null> {
  if (!isTokenShape(token)) return null

  const row = await prisma.invitation.findUnique({
    where: { token },
    select: {
      token: true,
      status: true,
      respondedAt: true,
      // Explicit select, not include: the fields NOT listed here are the
      // security property, and a new column on Contact must not join them.
      contact: { select: { organisation: true, name: true } },
      event: {
        select: {
          id: true,
          name: true,
          type: true,
          description: true,
          startsAt: true,
          endsAt: true,
          venue: true,
          city: true,
          bannerUrl: true,
          capacity: true,
          registrationDeadline: true,
          formSchema: true,
        },
      },
      response: {
        select: {
          answers: true,
          attachments: { select: { name: true, size: true }, orderBy: { createdAt: 'asc' }, take: 1 },
        },
      },
    },
  })
  if (!row) return null

  const e = row.event
  // An aggregate over the event, not another invitee's row: it says "there is
  // no room", never who took it.
  const full =
    e.capacity !== null &&
    (await prisma.invitation.count({
      where: { eventId: e.id, status: InvitationStatus.ACCEPTED, NOT: { token } },
    })) >= e.capacity

  const answers = row.response?.answers
  return {
    token: row.token,
    event: {
      name: e.name,
      type: e.type,
      description: e.description,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      venue: e.venue,
      city: e.city,
      bannerUrl: e.bannerUrl,
      registrationDeadline: e.registrationDeadline,
    },
    invitee: { organisation: row.contact.organisation, name: row.contact.name },
    status: row.status,
    schema: parseFormSchema(e.formSchema),
    answers: answers && typeof answers === 'object' && !Array.isArray(answers) ? (answers as Record<string, unknown>) : {},
    attachment: row.response?.attachments[0] ?? null,
    respondedAt: row.respondedAt,
    closed: isClosed(e.registrationDeadline),
    full,
  }
}

export function isClosed(deadline: Date | null, now = new Date()): boolean {
  return deadline !== null && deadline.getTime() < now.getTime()
}

/**
 * Note that the page was opened. INVITED → VIEWED only: it must never touch an
 * invitation that has already been answered, or a link scanner opening the mail
 * would roll an ACCEPTED back to VIEWED. Fire-and-forget; a failure here is
 * invisible to the invitee, as it should be.
 */
export async function markViewed(token: string): Promise<void> {
  if (!isTokenShape(token)) return
  try {
    await prisma.invitation.updateMany({
      where: { token, status: InvitationStatus.INVITED },
      data: { status: InvitationStatus.VIEWED, viewedAt: new Date() },
    })
  } catch (err) {
    console.error('[rsvp] view not recorded:', err instanceof Error ? err.message : err)
  }
}

// ---------------------------------------------------------------------------
// The public write
// ---------------------------------------------------------------------------

export interface RsvpOutcome {
  status: InvitationStatus
  /** First answer, or a change of mind. Decides the wording of the confirmation. */
  changed: boolean
  waitlisted: boolean
  confirmationSent: boolean
  confirmationError?: string
}

/** Thrown when the posted answers do not match the event's schema. Carries per-field messages. */
export class RsvpValidationError extends Error {
  constructor(public readonly errors: Record<string, string>) {
    super('Some answers need fixing')
    this.name = 'RsvpValidationError'
  }
}

export interface SubmitFile {
  name: string
  type: string
  size: number
  buffer: Buffer
}

/**
 * Record an invitee's answer.
 *
 * ---------------------------------------------------------------------------
 * The transaction, and why the capacity check has to be inside it
 * ---------------------------------------------------------------------------
 * "Count the accepted, then accept if there is room" is the textbook race: two
 * requests both read 49 of 50 and both write the 50th place. Reading and
 * writing inside one transaction is not enough either — under REPEATABLE READ
 * each would still see its own snapshot.
 *
 * So the first statement takes a row lock on the EVENT:
 *
 *     SELECT id FROM events WHERE id = ? FOR UPDATE
 *
 * Every path that can create an ACCEPTED invitation — this one and
 * promoteFromWaitlist() — takes that same lock first, so they serialise on it:
 * the second one blocks until the first commits, then counts again and sees
 * the place gone. The count itself is also a locking read, so it reads the
 * latest committed rows rather than a snapshot taken at some earlier moment.
 *
 * Lock ordering is identical on both paths (event, then invitations), which is
 * what keeps them from deadlocking against each other.
 *
 * The deadline is re-read inside the same transaction, for the same reason: a
 * form that was open when the deadline passed must not be able to submit.
 *
 * The file is stored BEFORE the transaction opens — holding a row lock across
 * a 15 MB upload to S3 would serialise every other invitee behind it — and is
 * deleted again if the transaction does not commit.
 */
export async function submitRsvp(
  token: string,
  input: RsvpSubmitInput,
  file: SubmitFile | null,
  req?: Request
): Promise<RsvpOutcome> {
  if (!isTokenShape(token)) throw new UserError(404, 'This invitation link is not valid.')

  const invitation = await prisma.invitation.findUnique({
    where: { token },
    select: {
      id: true,
      status: true,
      eventId: true,
      contact: { select: { email: true, organisation: true, name: true } },
      event: { select: { id: true, name: true, formSchema: true, registrationDeadline: true, capacity: true } },
      response: { select: { id: true, attachments: { select: { id: true, storageUrl: true } } } },
    },
  })
  if (!invitation) throw new UserError(404, 'This invitation link is not valid.')

  // Cheap rejections before anything is written or uploaded.
  if (isClosed(invitation.event.registrationDeadline)) {
    throw new UserError(409, 'Registration for this event has closed.')
  }

  const schema = parseFormSchema(invitation.event.formSchema)
  const accepting = input.response === 'ACCEPT'
  const hadFile = (invitation.response?.attachments.length ?? 0) > 0
  const fileProvided = file !== null || (hadFile && !input.removeFile)

  // Declining answers no questions: demanding a required team name from
  // somebody saying "we can't come" is the kind of form people abandon.
  const validated = accepting
    ? validateAnswers(schema, input.answers, { fileProvided })
    : validateAnswers({ version: 1, fields: [] }, {})
  if (!validated.ok) throw new RsvpValidationError(validated.errors)

  // ─── store the file outside the transaction ──────────────────────────────
  let stored: { url: string; path: string; name: string; size: number; mime: string; provider: string } | null = null
  if (file && accepting) {
    stored = await storeRsvpFile(file)
  }

  const replacedAttachments = invitation.response?.attachments ?? []
  const dropOldFile = stored !== null || input.removeFile || !accepting

  try {
    const status = await prisma.$transaction(async (tx) => {
      // 1. Serialise every decision about this event's places.
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${invitation.eventId} FOR UPDATE`

      // 2. Re-read the rules from inside the lock. The deadline may have passed
      //    while this request was parsing a 15 MB upload.
      const live = await tx.event.findUnique({
        where: { id: invitation.eventId },
        select: { capacity: true, registrationDeadline: true },
      })
      if (!live) throw new UserError(404, 'This invitation link is not valid.')
      if (isClosed(live.registrationDeadline)) throw new UserError(409, 'Registration for this event has closed.')

      // 3. Decide the status. A locking count, so it sees committed rows rather
      //    than this transaction's snapshot.
      let next: InvitationStatus = InvitationStatus.DECLINED
      if (accepting) {
        if (live.capacity === null) {
          next = InvitationStatus.ACCEPTED
        } else {
          const rows = await tx.$queryRaw<{ taken: bigint }[]>`
            SELECT COUNT(*) AS taken
              FROM invitations
             WHERE event_id = ${invitation.eventId}
               AND status = 'ACCEPTED'
               AND id <> ${invitation.id}
             FOR UPDATE`
          const taken = Number(rows[0]?.taken ?? 0)
          next = taken >= live.capacity ? InvitationStatus.WAITLISTED : InvitationStatus.ACCEPTED
        }
      }

      // 4. The answers. One row per invitation (unique key), so changing an
      //    answer updates rather than appends.
      const response = await tx.rsvpResponse.upsert({
        where: { invitationId: invitation.id },
        create: {
          invitationId: invitation.id,
          answers: validated.value.answers as unknown as Prisma.InputJsonValue,
          teamName: validated.value.teamName,
          participantCount: validated.value.participantCount,
        },
        update: {
          answers: validated.value.answers as unknown as Prisma.InputJsonValue,
          teamName: validated.value.teamName,
          participantCount: validated.value.participantCount,
          submittedAt: new Date(),
        },
        select: { id: true },
      })

      if (dropOldFile && replacedAttachments.length > 0) {
        await tx.attachment.deleteMany({ where: { id: { in: replacedAttachments.map((a) => a.id) } } })
      }
      if (stored) {
        await tx.attachment.create({
          data: {
            name: file!.name.slice(0, 255),
            storageUrl: stored.url,
            storagePath: stored.path,
            size: stored.size,
            mimeType: stored.mime,
            provider: stored.provider,
            // uploadedById stays null on purpose: nobody was signed in.
            rsvpResponseId: response.id,
          },
        })
      }

      await tx.invitation.update({
        where: { id: invitation.id },
        data: { status: next, respondedAt: new Date() },
      })

      await writeAudit(
        {
          action: 'rsvp.submit',
          userId: null,
          entity: 'Invitation',
          entityId: invitation.id,
          meta: {
            eventId: invitation.eventId,
            status: next,
            // Never the answers themselves: the audit log is browsable by any
            // admin and an answer may be a phone number or a dietary need.
            fields: Object.keys(validated.value.answers).length,
            file: stored !== null,
          },
          req,
        },
        tx
      )

      return next
    })

    // ─── after the commit ──────────────────────────────────────────────────
    if (dropOldFile) {
      for (const old of replacedAttachments) {
        await deleteFile(old.storageUrl).catch((err) => console.warn('[rsvp] old upload not deleted:', err))
      }
    }

    const outcome: RsvpOutcome = {
      status,
      changed: invitation.status === InvitationStatus.ACCEPTED || invitation.status === InvitationStatus.DECLINED || invitation.status === InvitationStatus.WAITLISTED,
      waitlisted: status === InvitationStatus.WAITLISTED,
      confirmationSent: false,
    }

    // The confirmation is a courtesy, not part of the answer. A dead mail host
    // must not lose an RSVP that is already committed.
    const mail = await sendRsvpConfirmation(invitation.id).catch((err) => ({
      sent: false,
      error: err instanceof Error ? err.message : 'could not be sent',
    }))
    outcome.confirmationSent = mail.sent
    if (!mail.sent) outcome.confirmationError = mail.error

    return outcome
  } catch (err) {
    // The transaction did not commit, so the file it would have referenced is
    // an orphan.
    if (stored) await deleteFile(stored.url).catch(() => {})
    throw err
  }
}

/**
 * Store an invitee's upload.
 *
 * `file.size` is checked BEFORE the bytes are buffered: a route handler has no
 * body-size ceiling of its own, so reading first and validating afterwards is
 * how a 2 GB POST becomes an out-of-memory crash. uploadDocument() then applies
 * FILE_RULES (type and size) as the authoritative check — this is the guard
 * that keeps us from reaching it with a buffer we cannot hold.
 */
async function storeRsvpFile(file: SubmitFile) {
  if (file.size === 0) throw new UserError(400, 'That file is empty.')
  if (file.size > MAX_RSVP_FILE_BYTES) {
    throw new UserError(400, `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is ${(MAX_RSVP_FILE_BYTES / 1024 / 1024).toFixed(0)} MB.`)
  }
  try {
    const result = await uploadDocument(
      {
        originalFilename: file.name,
        // The browser's type is a hint, not a fact; uploadFileCore validates it
        // against FILE_RULES.allowedMimeTypes, which is the check that counts.
        mimetype: file.type || 'application/octet-stream',
        size: file.size,
        buffer: file.buffer,
      },
      'rsvp'
    )
    return {
      url: result.url,
      path: result.absolutePath,
      name: result.filename,
      size: result.size,
      mime: result.mimetype,
      provider: result.provider,
    }
  } catch (err) {
    throw new UserError(400, err instanceof Error ? err.message : 'That file could not be uploaded.')
  }
}

// ---------------------------------------------------------------------------
// The confirmation email
// ---------------------------------------------------------------------------

/**
 * Send the "we have your answer" email with the .ics attachment.
 *
 * Transactional, like the credentials email: it goes to the person who just
 * submitted a form, so it is not diverted by test mode and is not subject to
 * the campaign throttle. It is still skipped for an address on the suppression
 * list for a reason other than UNSUBSCRIBED — a bounced or complained address
 * should not be mailed at all, while somebody who opted out of campaigns and
 * then filled in an RSVP form has clearly asked for this one.
 */
export async function sendRsvpConfirmation(invitationId: string): Promise<{ sent: boolean; error?: string }> {
  const { rsvpConfirmationEmail } = await import('@/lib/sending/system-emails')
  const { sendMail } = await import('@/lib/sending/smtp')

  const invitation = await prisma.invitation.findUnique({
    where: { id: invitationId },
    select: {
      id: true,
      token: true,
      status: true,
      contact: { select: { email: true, organisation: true, name: true } },
      event: {
        select: { id: true, name: true, type: true, description: true, startsAt: true, endsAt: true, venue: true, city: true, registrationDeadline: true },
      },
      response: { select: { teamName: true, participantCount: true } },
    },
  })
  if (!invitation) return { sent: false, error: 'invitation not found' }

  const to = invitation.contact.email
  if (!to) return { sent: false, error: 'no email address on file' }

  const blocked = await prisma.suppression.findUnique({ where: { email: to }, select: { reason: true } })
  if (blocked && blocked.reason !== 'UNSUBSCRIBED') {
    console.info(`[rsvp] confirmation not sent to ${to}: suppressed (${blocked.reason})`)
    return { sent: false, error: `that address is on the suppression list (${blocked.reason.toLowerCase()})` }
  }

  try {
    const base = (await getSetting('appBaseUrl')).trim().replace(/\/+$/, '')
    await sendMail(
      await rsvpConfirmationEmail({
        to,
        status: invitation.status,
        organisation: invitation.contact.organisation,
        name: invitation.contact.name,
        event: invitation.event,
        teamName: invitation.response?.teamName ?? null,
        participantCount: invitation.response?.participantCount ?? null,
        rsvpUrl: rsvpUrl(base, invitation.token),
      })
    )
    return { sent: true }
  } catch (err) {
    const { describeMailError } = await import('@/lib/sending/smtp')
    const error = describeMailError(err)
    console.error(`[rsvp] confirmation to ${to} failed: ${error}`)
    return { sent: false, error }
  }
}
