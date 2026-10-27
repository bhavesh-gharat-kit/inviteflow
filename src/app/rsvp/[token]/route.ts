// /rsvp/[token] — the public RSVP page AND its submit target. NO LOGIN.
//
// A route handler, not a React page: see the long note at the top of
// lib/events/public-page.ts. The short version is that an unknown token has to
// answer with a real 404, and a partially prerendered page commits a 200
// before the lookup runs.
//
// GET renders, POST submits, both at the same URL — so there is exactly ONE
// unauthenticated surface in this app, and the token in the path authorises
// the write in precisely the way it authorises the read. The page needs no
// JavaScript: it is a plain <form method="post">.
//
// ---------------------------------------------------------------------------
// The checks, in order, on every request
// ---------------------------------------------------------------------------
//   1. token shape   32 chars of base64url, or 404 with no database read
//   2. rate limit    per token AND per IP on POST, per IP on GET, before the
//                    invitation is looked up
//   3. the token     resolved to exactly one invitation, every single request —
//                    there is no session carrying it forward and no step that
//                    trusts a previous one
//   4. the body      only { response, answers, removeFile, file } is read; the
//                    answers are validated field by field against THIS event's
//                    formSchema, driven by the schema and not by the posted keys
//   5. deadline and capacity, server-side, inside one transaction holding a row
//                    lock on the event (lib/events/rsvp.ts submitRsvp)
//
// No CSRF token, and none is needed: with no session and no cookie there is no
// ambient authority for another origin to borrow. A cross-site POST succeeds
// only if the attacker already holds the token — and with it they could simply
// open the page. `form-action 'self'` and a SameSite-less, cookie-less design
// leave nothing else to steal.

import { randomBytes } from 'node:crypto'
import { UserError } from '@/lib/users'
import { getClientIp } from '@/lib/utils'
import { getSetting } from '@/lib/settings'
import { isTokenShape } from '@/lib/tracking/tokens'
import { hit, sweep } from '@/lib/events/rate-limit'
import { getPublicInvitation, markViewed, MAX_RSVP_FILE_BYTES, RsvpValidationError, submitRsvp, type SubmitFile } from '@/lib/events/rsvp'
import { rsvpSubmitSchema } from '@/lib/validation/events'
import { emptyFormState, notFoundBody, renderDocument, renderRsvpPage, type FormState } from '@/lib/events/public-page'

// A 15 MB roster over a college's connection is slow; this is the ceiling for
// one submission on a serverless host.
export const maxDuration = 120

const nonce = () => randomBytes(16).toString('base64')

const notFound = () =>
  renderDocument({ status: 404, title: 'Link not found', body: notFoundBody(), nonce: nonce() })

const unavailable = () =>
  renderDocument({
    status: 503,
    title: 'Try again',
    body: '<div class="card pad"><h2>Temporarily unavailable</h2><p class="sub">Please reload this page in a moment.</p></div>',
    nonce: nonce(),
  })

const tooMany = (retryAfter: number) =>
  new Response(
    '<!doctype html><meta charset="utf-8"><title>Too many attempts</title>' +
      '<p style="font:16px system-ui;padding:24px">Too many attempts. Please wait a few minutes and try again.</p>',
    {
      status: 429,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' },
    }
  )

// ---------------------------------------------------------------------------
// GET
// ---------------------------------------------------------------------------

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params
    // A token that cannot exist is a 404 without touching the database, and
    // looks identical to one that merely does not — a near miss tells an
    // enumerator nothing.
    if (!isTokenShape(token)) return notFound()

    // A GET writes nothing but a VIEWED flag, so this ceiling is loose. It
    // exists to bound a script walking the token space, not people.
    const view = await hit('view', getClientIp(req) ?? 'unknown')
    if (!view.ok) return tooMany(view.retryAfter)

    const invitation = await getPublicInvitation(token)
    if (!invitation) return notFound()

    void markViewed(token) // INVITED → VIEWED only; never downgrades an answer

    const url = new URL(req.url)
    const done = url.searchParams.get('done')
    const answered = invitation.status === 'ACCEPTED' || invitation.status === 'DECLINED' || invitation.status === 'WAITLISTED'

    return renderDocument({
      status: 200,
      title: `Your invitation — ${invitation.event.name}`,
      nonce: nonce(),
      body: renderRsvpPage(invitation, await getSetting('orgName'), {
        // `done` only decides the wording, and only when the invitation really
        // has been answered — it cannot be used to fake a confirmation.
        justSubmitted: done && answered ? { status: invitation.status, mailSent: url.searchParams.get('mail') !== '0' } : null,
        forceForm: url.searchParams.get('change') === '1',
      }),
    })
  } catch (err) {
    console.error('[rsvp] page failed:', err instanceof Error ? err.message : err)
    return unavailable()
  }
}

// ---------------------------------------------------------------------------
// POST
// ---------------------------------------------------------------------------

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!isTokenShape(token)) return notFound()

  // Before the invitation is read, so a flood costs one indexed write rather
  // than a lookup, a parse and an upload.
  const ip = getClientIp(req) ?? 'unknown'
  const [byToken, byIp] = await Promise.all([hit('token', token), hit('ip', ip)])
  const limited = !byToken.ok ? byToken : !byIp.ok ? byIp : null
  if (limited) return tooMany(limited.retryAfter)

  let invitation
  try {
    invitation = await getPublicInvitation(token)
  } catch (err) {
    console.error('[rsvp] lookup failed:', err instanceof Error ? err.message : err)
    return unavailable()
  }
  if (!invitation) return notFound()

  const orgName = await getSetting('orgName').catch(() => 'InviteFlow')
  const state: FormState = emptyFormState()

  /** Re-render the page with the form open and whatever went wrong shown inline. */
  const withErrors = (status: number) =>
    renderDocument({
      status,
      title: `Your invitation — ${invitation!.event.name}`,
      nonce: nonce(),
      body: renderRsvpPage(invitation!, orgName, { state, forceForm: true }),
    })

  // ─── the body ────────────────────────────────────────────────────────────
  const form = await req.formData().catch(() => null)
  if (!form) {
    state.message = 'That submission could not be read. Please try again.'
    return withErrors(400)
  }

  const choice = form.get('response')
  if (choice !== 'ACCEPT' && choice !== 'DECLINE') {
    state.errors.response = 'Please choose one.'
    return withErrors(400)
  }
  state.choice = choice

  // Driven by the schema: a posted key the form does not declare is never
  // read, so it cannot reach validateAnswers() let alone the database.
  const answers: Record<string, string> = {}
  for (const field of invitation.schema.fields) {
    if (field.type === 'file') continue
    const raw = form.get(`f_${field.key}`)
    const value = typeof raw === 'string' ? raw : ''
    if (value.length > 20_000) {
      state.errors[field.key] = `${field.label} is too long.`
      return withErrors(400)
    }
    answers[field.key] = value
    state.values[field.key] = value
  }

  const parsed = rsvpSubmitSchema.safeParse({ response: choice, answers, removeFile: form.get('removeFile') === '1' })
  if (!parsed.success) {
    state.message = 'That submission could not be read. Please try again.'
    return withErrors(400)
  }

  // ─── the upload ──────────────────────────────────────────────────────────
  // `size` comes from the parsed part header, so it is known BEFORE the bytes
  // are pulled into a Buffer. A route handler has no body-size ceiling of its
  // own; reading first and checking afterwards is the whole denial of service.
  let file: SubmitFile | null = null
  const posted = form.get('file')
  if (posted instanceof File && posted.size > 0) {
    if (posted.size > MAX_RSVP_FILE_BYTES) {
      const key = invitation.schema.fields.find((f) => f.type === 'file')?.key
      const message = `That file is ${(posted.size / 1024 / 1024).toFixed(1)} MB. The limit is ${MAX_RSVP_FILE_BYTES / 1024 / 1024} MB.`
      if (key) state.errors[key] = message
      else state.message = message
      return withErrors(413)
    }
    file = { name: posted.name, type: posted.type, size: posted.size, buffer: Buffer.from(await posted.arrayBuffer()) }
  }

  // ─── submit ──────────────────────────────────────────────────────────────
  try {
    const outcome = await submitRsvp(token, parsed.data, file, req)
    void sweep() // the rate-limit table self-maintains; no cron needed

    // POST → 303 → GET, so a refresh on the confirmation does not re-submit.
    // Relative to this request's own origin, and the only variable parts are
    // the token (already validated as base64url) and two fixed flags.
    const base = new URL(req.url)
    const target = `${base.origin}/rsvp/${token}?done=1${outcome.confirmationSent ? '' : '&mail=0'}`
    return new Response(null, {
      status: 303,
      headers: { Location: target, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' },
    })
  } catch (err) {
    if (err instanceof RsvpValidationError) {
      state.errors = { ...state.errors, ...err.errors }
      return withErrors(400)
    }
    if (err instanceof UserError) {
      // A closed deadline lands here. Re-read so the page renders its
      // read-only state rather than a form that cannot be submitted.
      state.message = err.message
      if (err.status === 409) {
        const fresh = await getPublicInvitation(token).catch(() => null)
        if (fresh) invitation = fresh
      }
      return withErrors(err.status)
    }
    console.error('[rsvp] submission failed:', err)
    state.message = 'Something went wrong on our side. Your response was not saved — please try again.'
    return withErrors(500)
  }
}
