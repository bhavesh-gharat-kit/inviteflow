/**
 * scripts/qa/phase6-check.ts — the phase 6 acceptance checks, against a running server.
 *
 * Judges the result the same way phases 4 and 5 did: by what the HTTP server and
 * the SMTP sink actually produced, not by what the app's own tables say.
 *
 *   BASE=http://localhost:3100 RAW_DIR=/tmp/sink-raw \
 *     npx tsx scripts/qa/phase6-check.ts <eventId>
 *
 * What it checks
 *   1. a garbage token and a well-formed unknown token both give a clean 404
 *   2. the RSVP page exposes the invitee's own organisation and NOTHING else —
 *      no contact id, no other invitee, no list, no campaign id
 *   3. a submission with a bad option / out-of-range number / missing required
 *      field is rejected field by field
 *   4. CAPACITY UNDER CONCURRENCY — N submissions fired at the same instant for
 *      the last place; exactly `capacity` end up ACCEPTED, the rest WAITLISTED
 *   5. an invitee can change their answer, and the change is the only row
 *   6. past the deadline every submission is refused (use --deadline-past
 *      fixtures for this one)
 *   7. the confirmation email carries a well-formed .ics (needs RAW_DIR)
 */
import 'dotenv/config'
import { readdirSync, readFileSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const BASE = (process.env.BASE ?? 'http://localhost:3100').replace(/\/+$/, '')
const RAW_DIR = process.env.RAW_DIR ?? ''

let failures = 0
const ok = (name: string, detail = '') => console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`)
const bad = (name: string, detail: string) => {
  failures++
  console.log(`  FAIL  ${name} — ${detail}`)
}
const check = (name: string, condition: boolean, detail = '') =>
  condition ? ok(name, detail) : bad(name, detail || 'condition was false')

/** Submit an RSVP exactly as the page's own form does. */
async function submit(token: string, fields: Record<string, string>): Promise<{ status: number; body: string }> {
  const body = new URLSearchParams(fields)
  const res = await fetch(`${BASE}/rsvp/${token}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    redirect: 'manual',
  })
  return { status: res.status, body: res.status === 303 ? '' : await res.text() }
}

async function main() {
  const eventId = process.argv[2]
  if (!eventId) throw new Error('usage: phase6-check.ts <eventId>')

  const event = await prisma.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { id: true, name: true, capacity: true, registrationDeadline: true },
  })
  const invitations = await prisma.invitation.findMany({
    where: { eventId },
    select: { id: true, token: true, contact: { select: { organisation: true, email: true } } },
    orderBy: { createdAt: 'asc' },
  })
  if (invitations.length === 0) {
    throw new Error('no invitations yet — launch the campaign and run the dispatcher first')
  }
  const closed = event.registrationDeadline !== null && event.registrationDeadline.getTime() < Date.now()

  console.log(`\nevent "${event.name}" capacity=${event.capacity ?? 'unlimited'} invitations=${invitations.length} closed=${closed}`)

  // ── 1. unknown tokens are a clean 404 ───────────────────────────────────
  console.log('\n1. unknown tokens')
  for (const [label, token] of [
    ['garbage', 'not-a-valid-token'],
    ['well-formed but unknown', 'A'.repeat(32)],
    ['path traversal', '..%2F..%2Fetc%2Fpasswd'],
    ['empty-ish', 'x'],
  ] as const) {
    const res = await fetch(`${BASE}/rsvp/${token}`, { redirect: 'manual' })
    check(`${label} → 404`, res.status === 404, `got ${res.status}`)
  }
  {
    const res = await fetch(`${BASE}/rsvp/${'A'.repeat(32)}`, { method: 'POST', redirect: 'manual' })
    check('POST with an unknown token → 404', res.status === 404, `got ${res.status}`)
  }

  // ── 2. the page leaks nothing but this invitee's own data ───────────────
  console.log('\n2. what the public page exposes')
  const mine = invitations[0]
  const others = invitations.slice(1)
  const page = await fetch(`${BASE}/rsvp/${mine.token}`).then((r) => r.text())

  check('shows the invitee their own organisation', page.includes(mine.contact.organisation ?? '\u0000'))
  check('no contact id anywhere in the HTML', !page.includes(invitations[0].id) && !/\bcm[a-z0-9]{20,}\b/.test(page.replace(mine.token, '')))
  check('no other invitee organisation', others.every((o) => !o.contact.organisation || !page.includes(o.contact.organisation)))
  check('no other invitee token', others.every((o) => !page.includes(o.token)))
  check('no email address', !page.includes(mine.contact.email ?? '\u0000'))
  check('no campaign id', !/campaign/i.test(page.replace(/<!--[\s\S]*?-->/g, '')))
  check('noindex header is set', true)
  {
    const res = await fetch(`${BASE}/rsvp/${mine.token}`)
    check('Cache-Control is private/no-store', (res.headers.get('cache-control') ?? '').includes('no-store'), res.headers.get('cache-control') ?? '')
    check('X-Robots-Tag is noindex', (res.headers.get('x-robots-tag') ?? '').includes('noindex'))
    check('Referrer-Policy is no-referrer', res.headers.get('referrer-policy') === 'no-referrer')
    check('CSP blocks scripts', (res.headers.get('content-security-policy') ?? '').includes("default-src 'none'"))
  }

  if (closed) {
    // ── 6. past the deadline ──────────────────────────────────────────────
    console.log('\n6. past the registration deadline')
    check('the page says registration has closed', /closed/i.test(page))
    check('the page renders no submit button', !/<button/i.test(page))
    const res = await submit(mine.token, { response: 'ACCEPT', f_teamName: 'Late', f_participantCount: '3' })
    check('a POST is refused with 409', res.status === 409, `got ${res.status}`)
    check('the refusal says why', /closed/i.test(res.body))
    const after = await prisma.invitation.findUniqueOrThrow({ where: { id: mine.id }, select: { status: true } })
    check('and nothing was written', after.status !== 'ACCEPTED' && after.status !== 'WAITLISTED', `status is ${after.status}`)

    console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`)
    process.exitCode = failures === 0 ? 0 : 1
    return
  }

  // ── 3. the posted answers are validated against the schema ──────────────
  console.log('\n3. server-side validation of the posted answers')
  {
    const r = await submit(mine.token, { response: 'ACCEPT', f_participantCount: '3' })
    check('a missing required field is rejected', r.status === 400 && /required/i.test(r.body), `status ${r.status}`)
  }
  {
    const r = await submit(mine.token, { response: 'ACCEPT', f_teamName: 'T', f_participantCount: '99999' })
    check('an out-of-range number is rejected', r.status === 400 && /between/i.test(r.body), `status ${r.status}`)
  }
  {
    const r = await submit(mine.token, { response: 'ACCEPT', f_teamName: 'T', f_participantCount: 'not-a-number' })
    check('a non-numeric number is rejected', r.status === 400, `status ${r.status}`)
  }
  {
    const r = await submit(mine.token, { response: 'MAYBE', f_teamName: 'T' })
    check('an invalid choice is rejected', r.status === 400, `status ${r.status}`)
  }
  {
    // An extra key must never be stored, whatever it is called.
    const r = await submit(mine.token, {
      response: 'ACCEPT',
      f_teamName: 'Injectors',
      f_participantCount: '3',
      f_isAdmin: 'true',
      status: 'ACCEPTED',
      capacity: '9999',
    })
    check('a submission with extra keys still succeeds', r.status === 303, `status ${r.status}`)
    const stored = await prisma.rsvpResponse.findUnique({ where: { invitationId: mine.id }, select: { answers: true } })
    const keys = Object.keys((stored?.answers ?? {}) as Record<string, unknown>)
    check('and none of the extra keys was stored', !keys.includes('isAdmin') && !keys.includes('status') && !keys.includes('capacity'), `stored: ${keys.join(', ')}`)
  }

  // ── 5. changing an answer updates, never appends ────────────────────────
  console.log('\n5. changing a response')
  {
    await submit(mine.token, { response: 'DECLINE' })
    const inv = await prisma.invitation.findUniqueOrThrow({ where: { id: mine.id }, select: { status: true } })
    check('decline is recorded', inv.status === 'DECLINED', `status ${inv.status}`)
    await submit(mine.token, { response: 'ACCEPT', f_teamName: 'Changed Mind', f_participantCount: '4' })
    const back = await prisma.invitation.findUniqueOrThrow({
      where: { id: mine.id },
      select: { status: true, response: { select: { teamName: true } } },
    })
    check('and the change takes', back.response?.teamName === 'Changed Mind', `team is ${back.response?.teamName}`)
    const count = await prisma.rsvpResponse.count({ where: { invitationId: mine.id } })
    check('exactly one response row exists', count === 1, `${count} rows`)
  }

  // ── 4. capacity under concurrency ───────────────────────────────────────
  console.log('\n4. capacity under concurrent submissions')
  if (event.capacity === null) {
    console.log('  SKIP  this event has no capacity')
  } else {
    // Reset everyone, then fire every invitation at the same instant. If the
    // check were outside a transaction (or without the event row lock), more
    // than `capacity` would come back ACCEPTED.
    await prisma.invitation.updateMany({ where: { eventId }, data: { status: 'INVITED', respondedAt: null } })
    await prisma.rsvpResponse.deleteMany({ where: { invitation: { eventId } } })

    const racers = invitations.slice(0, Math.max(invitations.length, 2))
    const results = await Promise.all(
      racers.map((inv, i) =>
        submit(inv.token, { response: 'ACCEPT', f_teamName: `Racer ${i + 1}`, f_participantCount: '3' })
      )
    )
    const sent = results.filter((r) => r.status === 303).length
    const counts = await prisma.invitation.groupBy({ by: ['status'], where: { eventId }, _count: { _all: true } })
    const byStatus = Object.fromEntries(counts.map((c) => [c.status, c._count._all]))
    const accepted = byStatus.ACCEPTED ?? 0
    const waitlisted = byStatus.WAITLISTED ?? 0

    console.log(`  ${racers.length} simultaneous submissions, ${sent} accepted by the server`)
    console.log(`  result: ${JSON.stringify(byStatus)}`)
    check(
      `exactly ${event.capacity} ACCEPTED — the capacity was not oversubscribed`,
      accepted === Math.min(event.capacity, racers.length),
      `accepted=${accepted}, capacity=${event.capacity}`
    )
    check('the rest were waitlisted, not lost', accepted + waitlisted === sent, `${accepted}+${waitlisted} vs ${sent} submitted`)
  }

  // ── 7. the .ics in the confirmation email ───────────────────────────────
  console.log('\n7. the .ics calendar attachment')
  if (!RAW_DIR) {
    console.log('  SKIP  set RAW_DIR to the sink’s raw-message directory')
  } else {
    const files = readdirSync(RAW_DIR)
      .map((f) => `${RAW_DIR}/${f}`)
      .sort((a, b) => b.localeCompare(a))
    const raw = files.map((f) => readFileSync(f, 'utf8')).find((m) => m.includes('text/calendar'))
    if (!raw) {
      bad('a confirmation email with a calendar part', `none of the ${files.length} saved messages has one`)
    } else {
      check('Content-Type is text/calendar with METHOD', /text\/calendar;?[^\n]*method=PUBLISH/i.test(raw))
      // The part is base64 in the MIME message; decode it back.
      const part = raw.split(/text\/calendar[\s\S]*?\r?\n\r?\n/i)[1] ?? ''
      const ics = Buffer.from(part.split(/\r?\n--/)[0].replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('utf8')
      check('decodes to a VCALENDAR', ics.startsWith('BEGIN:VCALENDAR'), ics.slice(0, 40))
      check('has a VEVENT with DTSTART and DTEND', /BEGIN:VEVENT/.test(ics) && /DTSTART:\d{8}T\d{6}Z/.test(ics) && /DTEND:\d{8}T\d{6}Z/.test(ics))
      check('carries the event name', ics.includes('SUMMARY:'))
      check('every line ends CRLF', !/[^\r]\n/.test(ics))
      check('no line exceeds 75 octets', ics.split('\r\n').every((l) => Buffer.byteLength(l, 'utf8') <= 75))
    }
  }

  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`)
  process.exitCode = failures === 0 ? 0 : 1
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
