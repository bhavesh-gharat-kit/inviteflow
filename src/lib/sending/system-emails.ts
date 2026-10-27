// lib/sending/system-emails.ts — content for transactional system emails.
// Pure functions: they build a MailInput, smtp.ts sends it.

import type { InvitationStatus } from '@prisma/client'
import { getSetting } from '@/lib/settings'
import { buildIcs, icsFilename } from '@/lib/events/ics'
import type { MailInput } from '@/lib/sending/smtp'

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function shell(orgName: string, bodyHtml: string): string {
  return `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#0f172a">
  <h2 style="margin:0 0 16px;font-size:18px">${esc(orgName)} · InviteFlow</h2>
  ${bodyHtml}
</div>`
}

export async function credentialsEmail(args: {
  to: string
  name: string
  password: string
  reason: 'created' | 'reset'
}): Promise<MailInput> {
  const [orgName, baseUrl] = await Promise.all([getSetting('orgName'), getSetting('appBaseUrl')])
  const loginUrl = `${baseUrl.replace(/\/+$/, '')}/login`
  const created = args.reason === 'created'

  const subject = created ? `Your InviteFlow account` : `Your InviteFlow password was reset`
  const intro = created
    ? `An administrator has created an InviteFlow account for you.`
    : `An administrator has reset your InviteFlow password.`

  const html = shell(
    orgName,
    `<p>Hi ${esc(args.name)},</p>
  <p>${intro}</p>
  <table style="margin:16px 0;border-collapse:collapse">
    <tr><td style="padding:4px 12px 4px 0;color:#64748b">Sign in</td><td><a href="${esc(loginUrl)}">${esc(loginUrl)}</a></td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#64748b">Email</td><td>${esc(args.to)}</td></tr>
    <tr><td style="padding:4px 12px 4px 0;color:#64748b">Temporary password</td><td><code style="font-size:15px;background:#f1f5f9;padding:2px 6px;border-radius:4px">${esc(args.password)}</code></td></tr>
  </table>
  <p>You will be asked to choose a new password the first time you sign in.</p>
  <p style="color:#64748b;font-size:12px">If you were not expecting this, you can ignore this email.</p>`
  )

  const text = `Hi ${args.name},

${intro}

Sign in:            ${loginUrl}
Email:              ${args.to}
Temporary password: ${args.password}

You will be asked to choose a new password the first time you sign in.

If you were not expecting this, you can ignore this email.`

  return { to: args.to, subject, html, text }
}

export async function testEmail(args: { to: string }): Promise<MailInput> {
  const orgName = await getSetting('orgName')
  return {
    to: args.to,
    subject: 'InviteFlow SMTP test',
    html: shell(
      orgName,
      `<p>This is a test email from InviteFlow.</p><p>If you can read it, your SMTP settings work.</p>`
    ),
    text: 'This is a test email from InviteFlow.\n\nIf you can read it, your SMTP settings work.',
  }
}

// ---------------------------------------------------------------------------
// Phase 6 — the RSVP confirmation
// ---------------------------------------------------------------------------

const IST = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

/** "15 November 2026 at 09:30 – 18:00", or just the start when there is no end. */
function whenText(startsAt: Date, endsAt: Date | null): string {
  const start = IST.format(startsAt)
  if (!endsAt) return start
  const sameDay = startsAt.toDateString() === endsAt.toDateString()
  const end = sameDay
    ? new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(endsAt)
    : IST.format(endsAt)
  return `${start} – ${end}`
}

export interface RsvpConfirmationArgs {
  to: string
  status: InvitationStatus
  organisation: string | null
  name: string | null
  event: {
    id: string
    name: string
    type: string
    description: string | null
    startsAt: Date
    endsAt: Date | null
    venue: string | null
    city: string | null
    registrationDeadline: Date | null
  }
  teamName: string | null
  participantCount: number | null
  /** Their own link, so they can change their answer until the deadline. */
  rsvpUrl: string
}

/**
 * The email an invitee gets the moment they submit.
 *
 * The .ics rides along on ACCEPTED and WAITLISTED — a waitlisted team still
 * wants the date in their calendar — and is left off a DECLINED, where a
 * calendar entry would be noise. `UID` is the invitation id, so a changed
 * answer replaces the earlier entry in their calendar rather than adding a
 * second one; `SEQUENCE` is bumped by the attempt count the same way.
 */
export async function rsvpConfirmationEmail(args: RsvpConfirmationArgs): Promise<MailInput> {
  const [orgName, orgContact] = await Promise.all([getSetting('orgName'), getSetting('orgContactEmail')])
  const who = args.organisation || args.name || 'there'
  const when = whenText(args.event.startsAt, args.event.endsAt)
  const where = [args.event.venue, args.event.city].filter(Boolean).join(', ')

  const headline =
    args.status === 'ACCEPTED'
      ? `You're confirmed for ${args.event.name}`
      : args.status === 'WAITLISTED'
        ? `You're on the waitlist for ${args.event.name}`
        : `Your response to ${args.event.name}`

  const lead =
    args.status === 'ACCEPTED'
      ? `Thank you — your place at <strong>${esc(args.event.name)}</strong> is confirmed.`
      : args.status === 'WAITLISTED'
        ? `Thank you. <strong>${esc(args.event.name)}</strong> is at capacity, so you are on the waitlist. We will email you if a place opens up.`
        : `Thank you for letting us know you cannot attend <strong>${esc(args.event.name)}</strong>.`

  const rows: [string, string][] = [['When', when]]
  if (where) rows.push(['Where', where])
  if (args.teamName) rows.push(['Team', args.teamName])
  if (args.participantCount !== null) rows.push(['Participants', String(args.participantCount)])

  const changeNote = args.event.registrationDeadline
    ? `You can change your response until ${IST.format(args.event.registrationDeadline)}.`
    : 'You can change your response using the same link.'

  const html = shell(
    orgName,
    `<p>Hi ${esc(who)},</p>
  <p>${lead}</p>
  <table style="margin:16px 0;border-collapse:collapse">
    ${rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#64748b;vertical-align:top">${esc(k)}</td><td>${esc(v)}</td></tr>`).join('\n    ')}
  </table>
  ${args.status === 'DECLINED' ? '' : `<p style="color:#64748b;font-size:13px">A calendar file is attached — open it to add the event to your calendar.</p>`}
  <p>${esc(changeNote)}<br><a href="${esc(args.rsvpUrl)}">${esc(args.rsvpUrl)}</a></p>
  ${orgContact ? `<p style="color:#64748b;font-size:12px">Questions? Reply to this email or write to ${esc(orgContact)}.</p>` : ''}`
  )

  const text = `Hi ${who},

${headline}

${rows.map(([k, v]) => `${k.padEnd(14)}${v}`).join('\n')}
${args.status === 'DECLINED' ? '' : '\nA calendar file (.ics) is attached.\n'}
${changeNote}
${args.rsvpUrl}
${orgContact ? `\nQuestions? Reply to this email or write to ${orgContact}.` : ''}`

  const attachments =
    args.status === 'DECLINED'
      ? []
      : [
          {
            filename: icsFilename(args.event.name),
            content: buildIcs({
              // Stable per invitation: a changed answer updates the calendar
              // entry rather than creating a second one. The domain part is a
              // convention, not a hostname that has to resolve.
              uid: `rsvp-${args.event.id}-${Buffer.from(args.to).toString('hex').slice(0, 16)}@inviteflow`,
              title: args.event.name,
              description: args.event.description,
              location: where || null,
              startsAt: args.event.startsAt,
              endsAt: args.event.endsAt,
              // Seconds since the epoch: monotonic, so any later confirmation
              // is treated as an update to the earlier one.
              sequence: Math.floor(Date.now() / 1000) % 2_000_000_000,
              organiser: orgContact ? { name: orgName, email: orgContact } : null,
              url: args.rsvpUrl,
            }),
            // text/calendar with METHOD, which is what makes Gmail and Outlook
            // show "Add to calendar" rather than a nameless attachment.
            contentType: 'text/calendar; charset=utf-8; method=PUBLISH',
          },
        ]

  return { to: args.to, subject: headline, html, text, attachments }
}
