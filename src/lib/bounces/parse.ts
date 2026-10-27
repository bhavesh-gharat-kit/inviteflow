// lib/bounces/parse.ts — one email in, a bounce report (or nothing) out.
//
// A pure function over raw bytes: no database, no network, no settings. That is
// what makes it testable against a corpus of saved messages, which is the only
// honest way to make claims about which formats it handles
// (`src/lib/bounces/parse.test.ts`, fixtures in `src/lib/bounces/fixtures/`).
//
// Four branches, tried in this order — the order matters:
//
//   1. a `message/delivery-status` part        → 'dsn'   (RFC 3464, authoritative)
//   2. a `message/feedback-report` part        → 'arf'   (RFC 5965, a complaint)
//   3. auto-reply markers and nothing machine-readable → 'auto'
//   4. scrape the prose for an address and a code        → 'text'
//
// (3) must come after (1), not before it: Postfix and Exim both put
// `Auto-Submitted: auto-replied` on their DSNs, so an auto-reply check that ran
// first would throw away every real bounce from the two most common mail
// servers on the internet.

import { simpleParser, type ParsedMail } from 'mailparser'
import {
  decodeWords,
  flatten,
  parseHeaderLines,
  parseMime,
  partText,
  partsOfType,
  type MimePart,
} from '@/lib/bounces/mime'
import { findMessageIdCandidates, firstOwnMessageId } from '@/lib/bounces/message-id'

export type BounceFormat = 'dsn' | 'arf' | 'auto' | 'text' | 'unreadable'

export interface ReportedRecipient {
  /** Lowercased address that failed. */
  email: string
  /** DSN Action, lowercased, when the report had one. */
  action: string | null
  /** RFC 3463 enhanced status, e.g. `5.1.1`. */
  statusCode: string | null
  /** Bare SMTP reply code, e.g. 550. */
  smtpCode: number | null
  diagnostic: string | null
  remoteMta: string | null
}

export interface BounceReport {
  format: BounceFormat
  recipients: ReportedRecipient[]
  reportingMta: string | null
  /** This bounce email's own Message-ID, for idempotency. */
  sourceMessageId: string | null
  /** Subject of the bounce email itself. */
  subject: string | null
  /** The bounce email's Date header, falling back to now. */
  date: Date
  /** Our message id, recovered from the quoted original. */
  ourMessageId: number | null
  /** The `X-InviteFlow-Message` id from the quoted original headers, if present. */
  headerMessageId: number | null
  /** The `X-InviteFlow-Campaign` id from the quoted original headers, if present. */
  headerCampaignId: string | null
  /** True when the message looks like a report of some kind at all. */
  isReport: boolean
  /** Why this was classified as the format it was — recorded for the operator. */
  note: string
}

const MAX_RECIPIENTS = 50

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** `rfc822; user@host` / `RFC822;<user@host>` / `user@host` → `user@host`. */
function addressFromDsnField(raw: string): string | null {
  let value = raw.trim()
  const semi = value.indexOf(';')
  if (semi !== -1) value = value.slice(semi + 1)
  value = value.trim().replace(/^<|>$/g, '').trim()
  // A bare local part with no domain is not something we can suppress.
  const m = /([^\s<>,;:"()[\]]+@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+)/.exec(value)
  return m ? m[1].toLowerCase() : null
}

/** The first `d.d.d` enhanced status in a string. */
function findStatusCode(text: string): string | null {
  const m = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/.exec(text)
  return m ? `${m[1]}.${Number(m[2])}.${Number(m[3])}` : null
}

/**
 * The first bare SMTP reply code in a string.
 *
 * Anchored on a word boundary and required to be followed by a non-digit, so
 * the `550` in `5501234` or a queue id is not mistaken for a reply code. Also
 * skips a number that is immediately part of an enhanced status.
 */
function findSmtpCode(text: string): number | null {
  for (const m of text.matchAll(/(?<![\d.])([245]\d{2})(?![\d.])/g)) {
    const code = Number(m[1])
    if (code >= 400 && code < 600) return code
  }
  return null
}

/** Addresses that are never the failed recipient, whatever a report says. */
function isNotARecipient(email: string): boolean {
  const local = email.split('@')[0]
  return (
    local === 'mailer-daemon' ||
    local === 'postmaster' ||
    local === 'mailerdaemon' ||
    local === 'double-bounce' ||
    email.endsWith('@localhost')
  )
}

// ---------------------------------------------------------------------------
// Branch 1 — RFC 3464 delivery-status notifications
// ---------------------------------------------------------------------------

/**
 * A `message/delivery-status` body is per-message fields, a blank line, then
 * one field group per recipient. Groups are split on blank lines, and a group
 * only counts as a recipient if it names one.
 */
function parseDeliveryStatus(part: MimePart): { reportingMta: string | null; recipients: ReportedRecipient[] } {
  const text = part.body.toString('latin1')
  const groups = text.split(/\r?\n[ \t]*\r?\n/)
  let reportingMta: string | null = null
  const recipients: ReportedRecipient[] = []

  for (const group of groups) {
    const fields = new Map<string, string>()
    for (const [name, value] of parseHeaderLines(group)) {
      // Keep the LAST Diagnostic-Code but the FIRST of everything else: some
      // servers repeat the diagnostic, with the fuller text second.
      if (!fields.has(name) || name === 'diagnostic-code') fields.set(name, value)
    }

    const mta = fields.get('reporting-mta')
    if (mta && !reportingMta) {
      const value = mta.includes(';') ? mta.slice(mta.indexOf(';') + 1) : mta
      reportingMta = value.trim().slice(0, 190) || null
    }

    const recipientField = fields.get('final-recipient') ?? fields.get('original-recipient')
    if (!recipientField) continue
    const email = addressFromDsnField(recipientField)
    if (!email || isNotARecipient(email)) continue

    const diagnostic = fields.get('diagnostic-code') ?? null
    const statusField = fields.get('status') ?? null
    // The Status field is authoritative; the diagnostic is the fallback.
    const statusCode = findStatusCode(statusField ?? '') ?? findStatusCode(diagnostic ?? '')
    const remote = fields.get('remote-mta')

    recipients.push({
      email,
      action: (fields.get('action') ?? '').trim().toLowerCase() || null,
      statusCode,
      smtpCode: findSmtpCode(diagnostic ?? ''),
      diagnostic: diagnostic ? diagnostic.trim().slice(0, 1000) : null,
      remoteMta: remote ? (remote.includes(';') ? remote.slice(remote.indexOf(';') + 1) : remote).trim().slice(0, 190) : null,
    })
    if (recipients.length >= MAX_RECIPIENTS) break
  }

  return { reportingMta, recipients }
}

// ---------------------------------------------------------------------------
// Branch 3 — auto-replies
// ---------------------------------------------------------------------------

const AUTO_SUBJECT =
  /\b(out of (the )?office|automatic reply|auto[- ]?reply|autoreply|auto[- ]?response|on (annual )?leave|vacation|abwesenheit|resposta autom|r[ée]ponse automatique|risposta automatica)\b/i

/**
 * An out-of-office is not a bounce, and must never be counted as one — a
 * recipient who is on holiday is the opposite of a dead address.
 *
 * Only consulted once the structured branches have found nothing, because real
 * DSNs also carry `Auto-Submitted: auto-replied`.
 */
function looksLikeAutoReply(mail: ParsedMail, headers: Map<string, string>): string | null {
  const subject = mail.subject ?? ''
  if (AUTO_SUBJECT.test(subject)) return 'the subject is an out-of-office / automatic reply'
  if (headers.has('x-autoreply') || headers.has('x-autorespond') || headers.has('x-autoreply-from')) {
    return 'carries an X-Autoreply header'
  }
  const autoSubmitted = (headers.get('auto-submitted') ?? '').toLowerCase()
  if (autoSubmitted.startsWith('auto-replied') || autoSubmitted.startsWith('auto-generated')) {
    return 'Auto-Submitted says this is an automatic reply, and it carries no delivery report'
  }
  const precedence = (headers.get('precedence') ?? '').toLowerCase()
  if (precedence === 'auto_reply') return 'Precedence: auto_reply'
  if ((headers.get('x-auto-response-suppress') ?? '') !== '') return 'carries X-Auto-Response-Suppress'
  return null
}

// ---------------------------------------------------------------------------
// Branch 4 — scraping a non-standard report
// ---------------------------------------------------------------------------

/** Subjects the mail systems that do not send proper DSNs use. */
const BOUNCE_SUBJECT =
  /\b(undeliverable|undelivered|delivery (status notification|failure|has failed|incomplete)|returned mail|mail delivery (failed|system)|failure notice|delivery problem|could ?n[o']?t be delivered|not delivered|mail could not be delivered|warning: message .* delayed)\b/i

/**
 * Last resort: read the prose.
 *
 * Deliberately conservative about what it will claim. A line only produces a
 * recipient if it holds BOTH an address and a reply code — a report that merely
 * mentions an address is not evidence that the address failed. The code may sit
 * on a nearby line, which is why a small window is carried forward.
 */
/**
 * Header lines that cannot name a failed recipient, and whose contents would
 * otherwise be scraped as one.
 *
 * `Message-ID` is the one that actually bites: `<if1.4246.AbCd@domain>` is
 * address-shaped, so a quoted original's Message-ID reads as a second
 * candidate recipient and makes an otherwise unambiguous report ambiguous.
 */
const NOT_A_RECIPIENT_HEADER =
  /^\s*(message-id|in-reply-to|references|from|sender|return-path|reply-to|errors-to|list-[a-z-]+|x-[a-z0-9-]+|received|authentication-results|dkim-signature|arc-[a-z-]+|original-mail-from|content-[a-z-]+|auto-submitted|precedence|mime-version|date|user-agent|feedback-type|version)\s*:/i

function scrapeText(body: string, ownAddresses: Set<string>): ReportedRecipient[] {
  // Dropped before anything is read, so both passes see the same text.
  const lines = body.split(/\r?\n/).filter((l) => !NOT_A_RECIPIENT_HEADER.test(l))
  const addressesIn = (text: string): string[] =>
    [...text.matchAll(/([^\s<>,;:"()[\]]+@[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9][A-Za-z0-9-]*)+)/g)]
      .map((m) => m[1].toLowerCase())
      .filter((e) => !isNotARecipient(e) && !ownAddresses.has(e))

  // ─── pass 1: an address and a code close together ────────────────────────
  // The strong case, and the only one that can report several recipients.
  const found = new Map<string, ReportedRecipient>()
  for (let i = 0; i < lines.length && found.size < MAX_RECIPIENTS; i++) {
    const addresses = addressesIn(lines[i])
    if (addresses.length === 0) continue

    // The code may trail onto the next two lines: qmail and sendmail both put
    // the address on one line and the reason underneath.
    const window = [lines[i], lines[i + 1] ?? '', lines[i + 2] ?? ''].join(' ')
    const statusCode = findStatusCode(window)
    const smtpCode = findSmtpCode(window)
    if (statusCode === null && smtpCode === null) continue

    const email = addresses[0]
    if (found.has(email)) continue
    found.set(email, {
      email,
      action: null,
      statusCode,
      smtpCode,
      diagnostic: window.replace(/\s+/g, ' ').trim().slice(0, 1000),
      remoteMta: null,
    })
  }
  if (found.size > 0) return [...found.values()]

  // ─── pass 2: one address, a code somewhere else entirely ─────────────────
  // Exchange writes "Your message to X couldn't be delivered." and then puts
  // the code four lines further down, under a paragraph of explanation, so
  // pass 1 never pairs them.
  //
  // Two conditions keep this from inventing bounces:
  //   • exactly ONE candidate address in the whole message. With two or more
  //     there is no way to tell which one the code belongs to, and guessing
  //     would suppress a bystander.
  //   • an RFC 3463 ENHANCED status (`5.1.10`) must be present, not merely a
  //     three-digit number. Prose is full of bare numbers that look like reply
  //     codes — a phone number in a reply reads as "550" — and none of them
  //     contains a dotted triple.
  // `lines`, not `body`: the filtered view, so a quoted Message-ID does not
  // count as a second candidate.
  const scrubbed = lines.join('\n')
  const distinct = [...new Set(addressesIn(scrubbed))]
  if (distinct.length !== 1) return []
  const statusCode = findStatusCode(scrubbed)
  if (statusCode === null) return []

  // The line carrying the code is the useful diagnostic, not the whole message.
  const codeLine = lines.find((l) => findStatusCode(l) === statusCode) ?? ''
  const index = lines.indexOf(codeLine)
  const diagnostic = [codeLine, lines[index + 1] ?? ''].join(' ').replace(/\s+/g, ' ').trim()

  return [
    {
      email: distinct[0],
      action: null,
      statusCode,
      smtpCode: findSmtpCode(codeLine || body),
      diagnostic: diagnostic.slice(0, 1000) || null,
      remoteMta: null,
    },
  ]
}

// ---------------------------------------------------------------------------
// Recovering the original message
// ---------------------------------------------------------------------------

interface OriginalHints {
  ourMessageId: number | null
  headerMessageId: number | null
  headerCampaignId: string | null
}

/**
 * Dig our own ids out of whatever the report returned of the original message:
 * a `message/rfc822-headers` part, a full `message/rfc822` copy, or — for the
 * servers that return neither — the human-readable text.
 */
function recoverOriginal(root: MimePart, wholeText: string): OriginalHints {
  const quoted: string[] = []
  for (const part of flatten(root)) {
    if (part.type === 'message/rfc822-headers' || part.type === 'message/rfc822' || part.type === 'text/rfc822-headers') {
      quoted.push(part.body.toString('latin1'))
    }
  }

  let headerMessageId: number | null = null
  let headerCampaignId: string | null = null
  let ourMessageId: number | null = null

  for (const block of quoted) {
    for (const [name, value] of parseHeaderLines(block)) {
      if (name === 'message-id' && ourMessageId === null) {
        ourMessageId = firstOwnMessageId(findMessageIdCandidates(value).concat(value))
      }
      if (name === 'x-inviteflow-message' && headerMessageId === null) {
        const id = Number.parseInt(value.trim(), 10)
        if (Number.isSafeInteger(id) && id > 0) headerMessageId = id
      }
      if (name === 'x-inviteflow-campaign' && headerCampaignId === null) {
        const id = value.trim()
        if (/^[A-Za-z0-9_-]{1,32}$/.test(id)) headerCampaignId = id
      }
    }
  }

  // Nothing structured: fish for the id in the prose, and in the quoted blocks
  // as flat text in case the header block was too mangled to parse.
  if (ourMessageId === null) {
    ourMessageId = firstOwnMessageId(findMessageIdCandidates(quoted.join('\n') + '\n' + wholeText))
  }
  if (headerMessageId === null) {
    const m = /X-InviteFlow-Message:\s*(\d{1,15})/i.exec(wholeText)
    if (m) {
      const id = Number.parseInt(m[1], 10)
      if (Number.isSafeInteger(id) && id > 0) headerMessageId = id
    }
  }
  if (headerCampaignId === null) {
    const m = /X-InviteFlow-Campaign:\s*([A-Za-z0-9_-]{1,32})/i.exec(wholeText)
    if (m) headerCampaignId = m[1]
  }

  return { ourMessageId, headerMessageId, headerCampaignId }
}

// ---------------------------------------------------------------------------
// The entry point
// ---------------------------------------------------------------------------

/**
 * Parse one message.
 *
 * `ownAddresses` are the addresses of this installation (the polled mailbox,
 * the From address): they appear all over a bounce report as the *sender* and
 * must never be scraped out as the failed recipient.
 *
 * Never throws. A message it cannot make sense of comes back with
 * `format: 'unreadable'` and no recipients, which the caller records so that
 * "the poller saw something it could not read" is visible rather than silent.
 */
export async function parseBounce(raw: Buffer, ownAddresses: string[] = []): Promise<BounceReport> {
  const own = new Set(ownAddresses.map((a) => a.trim().toLowerCase()).filter(Boolean))
  const root = parseMime(raw)

  // mailparser for the top-level envelope only — it is better than anything
  // short at folded headers, encoded-words and broken Date values.
  let mail: ParsedMail
  try {
    mail = await simpleParser(raw, { skipHtmlToText: true, skipTextLinks: true, skipImageLinks: true })
  } catch {
    mail = {} as ParsedMail
  }

  const subject = (mail.subject ?? decodeWords(root.headers.get('subject') ?? '')).slice(0, 400) || null
  const sourceMessageId = (mail.messageId ?? root.headers.get('message-id') ?? '').trim().replace(/^<|>$/g, '').slice(0, 255) || null
  const date = mail.date instanceof Date && !Number.isNaN(mail.date.getTime()) ? mail.date : new Date()

  // Every text part joined, for the scraper and the id fallbacks.
  const wholeText = flatten(root)
    .filter((p) => p.type === 'text/plain' || p.type === 'text/html' || (p.children.length === 0 && p.type.startsWith('text/')))
    .map((p) => partText(p))
    .join('\n')
    .concat('\n', mail.text ?? '')

  const hints = recoverOriginal(root, wholeText)
  const base = {
    reportingMta: null as string | null,
    sourceMessageId,
    subject,
    date,
    ...hints,
  }

  // ─── 1. a real DSN ───────────────────────────────────────────────────────
  const statusParts = partsOfType(root, 'message/delivery-status').concat(partsOfType(root, 'message/global-delivery-status'))
  if (statusParts.length > 0) {
    let reportingMta: string | null = null
    const recipients: ReportedRecipient[] = []
    for (const part of statusParts) {
      const parsed = parseDeliveryStatus(part)
      reportingMta ??= parsed.reportingMta
      for (const r of parsed.recipients) if (!recipients.some((x) => x.email === r.email)) recipients.push(r)
    }
    if (recipients.length > 0) {
      return { ...base, format: 'dsn', reportingMta, recipients, isReport: true, note: 'RFC 3464 delivery-status report' }
    }
    // A delivery-status part that named nobody is still a report; fall through
    // to the scraper rather than discarding the message.
  }

  // ─── 2. an ARF complaint ─────────────────────────────────────────────────
  const feedback = partsOfType(root, 'message/feedback-report')
  if (feedback.length > 0) {
    const fields = new Map(parseHeaderLines(feedback[0].body.toString('latin1')))
    const email = addressFromDsnField(fields.get('original-rcpt-to') ?? '')
    const type = (fields.get('feedback-type') ?? 'abuse').trim().toLowerCase()
    return {
      ...base,
      format: 'arf',
      reportingMta: (fields.get('reporting-mta') ?? '').trim().slice(0, 190) || null,
      recipients:
        email && !isNotARecipient(email)
          ? [{ email, action: 'failed', statusCode: null, smtpCode: null, diagnostic: `ARF feedback-type: ${type}`.slice(0, 1000), remoteMta: null }]
          : [],
      isReport: true,
      note: `RFC 5965 feedback report (${type})`,
    }
  }

  // ─── 3. an auto-reply, now that nothing machine-readable turned up ───────
  const autoReason = looksLikeAutoReply(mail, root.headers)
  if (autoReason) {
    return { ...base, format: 'auto', recipients: [], isReport: true, note: autoReason }
  }

  // ─── 4. scrape ───────────────────────────────────────────────────────────
  const subjectLooksLikeBounce = BOUNCE_SUBJECT.test(subject ?? '')
  const fromDaemon = /mailer-daemon|postmaster|mail delivery|mailerdaemon/i.test(
    (mail.from?.text ?? root.headers.get('from') ?? '') + ' ' + (root.headers.get('return-path') ?? '')
  )
  // A null Return-Path (`<>`) is the strongest single signal there is: it is
  // what RFC 5321 reserves for notifications, so no human sent it.
  const nullReturnPath = /^<\s*>$/.test((root.headers.get('return-path') ?? '').trim())
  const looksLikeBounce = subjectLooksLikeBounce || fromDaemon || nullReturnPath || statusParts.length > 0

  if (looksLikeBounce) {
    const recipients = scrapeText(wholeText, own)
    if (recipients.length > 0) {
      return {
        ...base,
        format: 'text',
        recipients,
        isReport: true,
        note: `non-standard report, read from the message text (${
          [subjectLooksLikeBounce && 'subject', fromDaemon && 'sender', nullReturnPath && 'null return-path'].filter(Boolean).join(' + ') || 'delivery-status part'
        })`,
      }
    }
    return {
      ...base,
      format: 'unreadable',
      recipients: [],
      isReport: true,
      note: 'looks like a delivery report, but no recipient and status code could be read from it',
    }
  }

  // Not a report at all — an ordinary reply, or a human writing to the mailbox.
  return { ...base, format: 'unreadable', recipients: [], isReport: false, note: 'not a delivery report' }
}
