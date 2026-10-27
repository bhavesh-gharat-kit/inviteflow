// lib/events/public-page.ts — the HTML of the public RSVP page.
//
// Hand-written HTML rather than a React page, for the same three reasons the
// unsubscribe page next door is a route handler, plus one of its own:
//
//   • AN UNKNOWN TOKEN MUST BE A REAL 404. Under `cacheComponents`, a page in
//     this app is partially prerendered: its shell commits a 200 before the
//     body runs, so notFound() produces a soft 404 (verified — 200 with
//     not-found markup, with and without a dynamic ancestor layout). The
//     phase-6 acceptance check is a clean 404, and only a route handler can
//     set the status after the lookup.
//   • IT MUST WORK WITH NO JAVASCRIPT. The audience is a college office or a
//     club secretary on whatever browser is on the desk, often on a phone.
//     Everything here is a plain <form method="post">: choosing, filling in,
//     uploading a roster and changing an answer all work with scripting off.
//     There is no client-side JavaScript on this page at all.
//   • IT IS SECURITY-RELEVANT AND SMALL. A `default-src 'none'` CSP with a
//     nonce for the one stylesheet, and no framework runtime on the one page
//     a stranger can reach.
//
// Every interpolation goes through esc(). The only data here is the event
// (written by a signed-in user) and this invitee's own organisation and
// answers (written by them) — both are attacker-influenced in the general
// case, so neither is ever inserted raw.

import {
  MAX_TEXTAREA_LENGTH,
  MAX_TEXT_LENGTH,
  type RsvpField,
} from '@/lib/events/form-schema'
import { EVENT_TYPE_LABELS, type EventTypeValue } from '@/lib/validation/events'
import type { PublicInvitation } from '@/lib/events/rsvp'

export const esc = (s: string): string =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const IST_DATE = new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeZone: 'Asia/Kolkata' })
const IST_TIME = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const IST_BOTH = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })

/** Mirrors FILE_RULES.allowedMimeTypes.document. A hint to the file picker, not a check. */
const ACCEPT_TYPES = '.pdf,.docx,.xlsx,.xls,.csv,.txt,.jpg,.jpeg,.png,.webp'

export const STYLE = `
*,*::before,*::after{box-sizing:border-box}
body{margin:0;min-height:100vh;background:#f8fafc;color:#0f172a;font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",sans-serif;padding:24px 16px 40px}
.wrap{max-width:40rem;margin:0 auto;display:flex;flex-direction:column;gap:18px}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:12px;box-shadow:0 1px 2px rgba(0,0,0,.04);overflow:hidden}
.pad{padding:22px}
.banner{display:block;width:100%;height:190px;object-fit:cover}
h1{font-size:1.5rem;line-height:1.25;margin:8px 0 4px}
h2{font-size:1.05rem;margin:0 0 4px}
p{margin:8px 0}
.sub{color:#64748b;font-size:.875rem}
.tag{display:inline-block;background:#eef2ff;color:#4338ca;border-radius:999px;padding:2px 10px;font-size:.75rem;font-weight:500}
.meta{list-style:none;padding:0;margin:14px 0 0;display:grid;gap:8px}
.meta li{display:flex;gap:10px;font-size:.9rem}
.meta b{color:#475569;font-weight:500;min-width:6.5rem;flex:0 0 auto}
.desc{white-space:pre-line;border-top:1px solid #f1f5f9;margin-top:18px;padding-top:16px;font-size:.93rem;color:#334155}
fieldset{border:0;padding:0;margin:0 0 18px}
legend{padding:0;font-weight:600;font-size:.95rem;margin-bottom:10px}
.choice{display:grid;gap:10px;grid-template-columns:1fr 1fr}
@media (max-width:30rem){.choice{grid-template-columns:1fr}}
.choice label{display:block;border:2px solid #e2e8f0;border-radius:10px;padding:12px 14px;cursor:pointer}
.choice label:hover{border-color:#cbd5e1}
.choice input{margin-right:8px}
.choice input:checked+span{font-weight:600}
.choice label:has(input:checked){border-color:#4f46e5;background:#eef2ff}
.field{margin:0 0 16px}
.field>label{display:block;font-weight:500;font-size:.9rem;color:#334155;margin-bottom:6px}
.req{color:#dc2626}
input[type=text],input[type=number],textarea,select,input[type=file]{width:100%;border:1px solid #cbd5e1;border-radius:8px;padding:9px 11px;font:inherit;font-size:.95rem;color:#0f172a;background:#fff}
input[type=number]{max-width:11rem}
textarea{resize:vertical;min-height:5.5rem}
input:focus,textarea:focus,select:focus{outline:none;border-color:#6366f1;box-shadow:0 0 0 3px rgba(99,102,241,.18)}
.hint{color:#64748b;font-size:.8rem;margin:5px 0 0}
.err{color:#b91c1c;font-size:.82rem;margin:5px 0 0}
.field.bad input,.field.bad textarea,.field.bad select{border-color:#dc2626}
.notice{border-radius:8px;padding:11px 13px;font-size:.9rem;margin:0 0 18px}
.notice.warn{background:#fffbeb;color:#92400e}
.notice.bad{background:#fef2f2;color:#b91c1c}
.notice.good{background:#f0fdf4;color:#15803d}
button{font:inherit;font-weight:500;font-size:.95rem;border-radius:8px;padding:10px 20px;cursor:pointer;border:1px solid #4f46e5;background:#4f46e5;color:#fff}
button:hover{background:#4338ca}
dl.answers{margin:14px 0 0;border-top:1px solid #f1f5f9;padding-top:14px;display:grid;gap:9px;font-size:.9rem}
dl.answers div{display:flex;gap:12px}
dl.answers dt{color:#64748b;min-width:9rem;flex:0 0 auto}
dl.answers dd{margin:0;white-space:pre-line}
details{margin-top:16px;border-top:1px solid #f1f5f9;padding-top:14px}
summary{cursor:pointer;color:#4338ca;font-weight:500;font-size:.9rem}
details[open] summary{margin-bottom:16px}
.foot{text-align:center;color:#94a3b8;font-size:.78rem;margin:0}
.file-have{display:flex;align-items:center;gap:8px;border:1px solid #e2e8f0;border-radius:8px;padding:8px 11px;font-size:.88rem;margin-bottom:8px}
.file-have span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.check{display:flex;align-items:center;gap:7px;font-size:.85rem;color:#475569;margin-top:6px}
.check input{width:auto}`

/** The shared document wrapper, with the headers that keep this page out of caches and indexes. */
export function renderDocument(opts: { status: number; title: string; body: string; nonce: string }): Response {
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">` +
    `<title>${esc(opts.title)}</title><style nonce="${opts.nonce}">${STYLE}</style></head>` +
    `<body><div class="wrap">${opts.body}</div></body></html>`

  return new Response(html, {
    status: opts.status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // The URL is the credential: it must not sit in a shared cache, be
      // indexed, or leak through a Referer header to anything the page links to.
      'Cache-Control': 'private, no-store, max-age=0',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      // No scripts at all on this page, so script-src is 'none'.
      'Content-Security-Policy':
        `default-src 'none'; img-src 'self' https: data:; style-src 'nonce-${opts.nonce}'; ` +
        `form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    },
  })
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function eventCard(inv: PublicInvitation): string {
  const e = inv.event
  const where = [e.venue, e.city].filter(Boolean).join(', ')
  const sameDay = e.endsAt ? e.startsAt.toDateString() === e.endsAt.toDateString() : true
  const time =
    IST_TIME.format(e.startsAt) +
    (e.endsAt ? (sameDay ? ` – ${IST_TIME.format(e.endsAt)}` : ` – ${IST_BOTH.format(e.endsAt)}`) : '')

  const rows = [
    `<li><b>When</b><span>${esc(IST_DATE.format(e.startsAt))}<br>${esc(time)}</span></li>`,
    where ? `<li><b>Where</b><span>${esc(where)}</span></li>` : '',
    e.registrationDeadline ? `<li><b>Respond by</b><span>${esc(IST_BOTH.format(e.registrationDeadline))}</span></li>` : '',
  ].join('')

  const who = inv.invitee.organisation || inv.invitee.name

  return (
    `<div class="card">` +
    // Only shown when the event has one; the src is a URL our own upload
    // utility produced, and img-src is restricted by the CSP regardless.
    (e.bannerUrl ? `<img class="banner" src="${esc(e.bannerUrl)}" alt="">` : '') +
    `<div class="pad">` +
    `<span class="tag">${esc(EVENT_TYPE_LABELS[e.type as EventTypeValue] ?? 'Event')}</span>` +
    `<h1>${esc(e.name)}</h1>` +
    (who ? `<p class="sub">An invitation for <strong>${esc(who)}</strong></p>` : '') +
    `<ul class="meta">${rows}</ul>` +
    (e.description ? `<div class="desc">${esc(e.description)}</div>` : '') +
    `</div></div>`
  )
}

/** One field, with its posted value and error carried back after a failed submit. */
function fieldHtml(
  f: RsvpField,
  value: string,
  error: string | undefined,
  existingFile: { name: string; size: number } | null
): string {
  const id = `f_${f.key}`
  const label =
    `<label for="${esc(id)}">${esc(f.label)}${f.required ? ' <span class="req" aria-hidden="true">*</span>' : ''}</label>`
  const hint = f.help ? `<p class="hint">${esc(f.help)}</p>` : ''
  const errHtml = error ? `<p class="err">${esc(error)}</p>` : ''
  const invalid = error ? ' aria-invalid="true"' : ''
  const required = f.required ? ' required' : ''
  let input = ''

  switch (f.type) {
    case 'text':
      input = `<input type="text" id="${esc(id)}" name="${esc(id)}" maxlength="${MAX_TEXT_LENGTH}" value="${esc(value)}"${required}${invalid}>`
      break
    case 'textarea':
      input = `<textarea id="${esc(id)}" name="${esc(id)}" rows="4" maxlength="${MAX_TEXTAREA_LENGTH}"${required}${invalid}>${esc(value)}</textarea>`
      break
    case 'number':
      input =
        `<input type="number" inputmode="numeric" step="1" id="${esc(id)}" name="${esc(id)}"` +
        ` min="${f.min ?? 0}"${f.max === null ? '' : ` max="${f.max}"`} value="${esc(value)}"${required}${invalid}>`
      break
    case 'select':
      input =
        `<select id="${esc(id)}" name="${esc(id)}"${required}${invalid}>` +
        `<option value="">Choose…</option>` +
        f.options
          .map((o) => `<option value="${esc(o)}"${o === value ? ' selected' : ''}>${esc(o)}</option>`)
          .join('') +
        `</select>`
      break
    case 'file':
      input =
        (existingFile
          ? `<div class="file-have"><span>${esc(existingFile.name)}</span><small class="sub">${formatSize(existingFile.size)}</small></div>` +
            `<label class="check"><input type="checkbox" name="removeFile" value="1"> Remove this file</label>`
          : '') +
        `<input type="file" id="${esc(id)}" name="file" accept="${ACCEPT_TYPES}">` +
        `<p class="hint">PDF, Word, Excel, CSV or an image. Up to 15 MB.${existingFile ? ' Choosing a new file replaces the one above.' : ''}</p>`
      break
  }

  return `<div class="field${error ? ' bad' : ''}">${label}${input}${hint}${errHtml}</div>`
}

const formatSize = (b: number) => (b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)

/** What they told us last time, as a read-only list. */
function answersList(inv: PublicInvitation): string {
  const rows = inv.schema.fields
    .map((f) => {
      const value = f.type === 'file' ? (inv.attachment?.name ?? '') : inv.answers[f.key]
      if (value === null || value === undefined || value === '') return ''
      return `<div><dt>${esc(f.label)}</dt><dd>${esc(String(value))}</dd></div>`
    })
    .filter(Boolean)
    .join('')
  return rows ? `<dl class="answers">${rows}</dl>` : ''
}

export interface FormState {
  /** Posted values, echoed back after a failed submit so nothing is retyped. */
  values: Record<string, string>
  /** Field key -> message. */
  errors: Record<string, string>
  /** A problem with the submission as a whole (deadline, rate limit, upload). */
  message: string | null
  choice: 'ACCEPT' | 'DECLINE' | null
}

export const emptyFormState = (): FormState => ({ values: {}, errors: {}, message: null, choice: null })

function formHtml(inv: PublicInvitation, state: FormState, answered: boolean): string {
  // Fall back to what is already stored, so reopening the form shows the last answer.
  const valueFor = (key: string) =>
    state.values[key] ?? (inv.answers[key] === null || inv.answers[key] === undefined ? '' : String(inv.answers[key]))

  const choice = state.choice ?? (answered ? (inv.status === 'DECLINED' ? 'DECLINE' : 'ACCEPT') : null)

  const waitlistNotice =
    inv.full && inv.status !== 'ACCEPTED'
      ? `<p class="notice warn">This event has reached its capacity. You can still accept — you will go on the waitlist, and we will email you if a place opens up.</p>`
      : ''

  const fields = inv.schema.fields
    .map((f) => fieldHtml(f, valueFor(f.key), state.errors[f.key], f.type === 'file' ? inv.attachment : null))
    .join('')

  return (
    // enctype is required for the roster upload; the form posts to this same
    // URL, so the token in the path authorises the write exactly as it
    // authorises the read.
    `<form method="post" enctype="multipart/form-data" novalidate>` +
    (state.message ? `<p class="notice bad">${esc(state.message)}</p>` : '') +
    waitlistNotice +
    `<fieldset><legend>Will you be joining us?</legend><div class="choice">` +
    `<label><input type="radio" name="response" value="ACCEPT"${choice === 'ACCEPT' ? ' checked' : ''} required>` +
    `<span>Yes, we&rsquo;ll be there</span></label>` +
    `<label><input type="radio" name="response" value="DECLINE"${choice === 'DECLINE' ? ' checked' : ''}>` +
    `<span>Sorry, we can&rsquo;t</span></label>` +
    `</div>` +
    (state.errors.response ? `<p class="err">${esc(state.errors.response)}</p>` : '') +
    `</fieldset>` +
    (fields
      ? `<fieldset><legend>If you&rsquo;re coming, tell us</legend>` +
        `<p class="hint" style="margin:-6px 0 14px">Only needed if you accept — these are ignored if you decline.</p>` +
        fields +
        `</fieldset>`
      : '') +
    `<button type="submit">${answered ? 'Update my response' : 'Send my response'}</button>` +
    `</form>`
  )
}

// ---------------------------------------------------------------------------
// The whole page
// ---------------------------------------------------------------------------

export interface PageOptions {
  /** Shown after a successful POST, via the redirect's ?done. */
  justSubmitted?: { status: string; mailSent: boolean } | null
  state?: FormState
  /** Force the form open even though an answer exists (the "change" link). */
  forceForm?: boolean
}

export function renderRsvpPage(inv: PublicInvitation, orgName: string, opts: PageOptions = {}): string {
  const state = opts.state ?? emptyFormState()
  const answered = inv.status === 'ACCEPTED' || inv.status === 'DECLINED' || inv.status === 'WAITLISTED'
  const deadline = inv.event.registrationDeadline ? IST_BOTH.format(inv.event.registrationDeadline) : null
  const respondedAt = inv.respondedAt ? IST_BOTH.format(inv.respondedAt) : null

  let block: string

  if (inv.closed) {
    // Read-only, and the server refuses a POST regardless of what is rendered.
    block =
      `<div class="card pad"><h2>Registration has closed</h2>` +
      `<p class="sub">${deadline ? `Responses closed on ${esc(deadline)}.` : 'This event is no longer accepting responses.'}</p>` +
      (answered
        ? `<p>Your recorded answer: <strong>${esc(statusWord(inv.status))}</strong>${respondedAt ? ` (${esc(respondedAt)})` : ''}.</p>` +
          answersList(inv)
        : `<p>We did not hear back from you.</p>`) +
      `<p class="sub">If you need to change this, reply to the invitation email and we will sort it out.</p></div>`
  } else if (opts.justSubmitted) {
    const s = opts.justSubmitted.status
    const headline =
      s === 'ACCEPTED'
        ? "You&rsquo;re confirmed — thank you"
        : s === 'WAITLISTED'
          ? "You&rsquo;re on the waitlist"
          : 'Thanks for letting us know'
    const lead =
      s === 'ACCEPTED'
        ? 'We have your response.'
        : s === 'WAITLISTED'
          ? 'The event is at capacity, so you are on the waitlist. We will email you if a place opens up.'
          : 'We have recorded that you cannot attend.'

    block =
      `<div class="card pad"><p class="notice good">${headline}</p><p>${lead}</p>` +
      (opts.justSubmitted.mailSent
        ? `<p class="sub">A confirmation email is on its way${s === 'DECLINED' ? '.' : ', with a calendar file attached.'}</p>`
        : `<p class="notice warn">Your response is saved, but we could not send the confirmation email. Nothing more is needed from you.</p>`) +
      answersList(inv) +
      `<details><summary>Change my response</summary>${formHtml(inv, state, true)}</details>` +
      (deadline ? `<p class="sub">You can change your answer until ${esc(deadline)}.</p>` : '') +
      `</div>`
  } else if (answered && !opts.forceForm && Object.keys(state.errors).length === 0 && !state.message) {
    block =
      `<div class="card pad"><h2>${esc(statusHeadline(inv.status))}</h2>` +
      (respondedAt ? `<p class="sub">Answered ${esc(respondedAt)}.</p>` : '') +
      (inv.status === 'WAITLISTED' ? `<p class="sub">We will email you if a place opens up.</p>` : '') +
      answersList(inv) +
      `<details><summary>Change my response</summary>${formHtml(inv, state, true)}</details>` +
      (deadline ? `<p class="sub">You can change this until ${esc(deadline)}.</p>` : '') +
      `</div>`
  } else {
    block = `<div class="card pad">${formHtml(inv, state, answered)}</div>`
  }

  return (
    eventCard(inv) +
    block +
    `<p class="foot">${esc(orgName)} &middot; This page is personal to your invitation &mdash; please don&rsquo;t forward the link.</p>`
  )
}

function statusWord(status: string): string {
  return status === 'ACCEPTED' ? 'accepted' : status === 'DECLINED' ? 'declined' : 'waitlisted'
}

function statusHeadline(status: string): string {
  return status === 'ACCEPTED'
    ? "You're confirmed"
    : status === 'DECLINED'
      ? "You've declined"
      : "You're on the waitlist"
}

/** The 404. Identical for a malformed token, an unknown one and a deleted event. */
export function notFoundBody(): string {
  return (
    `<div class="card pad"><h2>This invitation link isn&rsquo;t valid</h2>` +
    `<p class="sub">It may have been mistyped, or copied without the whole address. ` +
    `Open the link from your invitation email again, or reply to that email and we will send you a new one.</p></div>`
  )
}
