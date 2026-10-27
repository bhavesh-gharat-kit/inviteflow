// lib/bounces/message-id.ts — how a bounce finds its way back to a Message.
//
// ───────────────────────────────────────────────────────────────────────────
// The choice: a custom Message-ID, not VERP
// ───────────────────────────────────────────────────────────────────────────
//
// There are two standard ways to correlate a bounce with the mail that caused
// it, and they differ in what they need from the mail server:
//
// VERP (Variable Envelope Return Path) puts the id in the envelope sender —
//   `MAIL FROM: <bounce+4242.abcdef@kumarinfotech.com>` — so the DSN is
//   *addressed* to a unique mailbox and correlation needs no parsing at all.
//   It is the more reliable of the two, because a bounce always has a
//   destination even when it quotes nothing. It needs two things from the mail
//   host, though:
//     1. the authenticated account must be allowed to use a MAIL FROM that is
//        not its own address, and
//     2. every `bounce+*@domain` must be routed back to a real mailbox
//        (plus-addressing or a catch-all).
//   Shared cPanel hosting — which `mail.kumarinfotech.com` is — commonly
//   refuses (1) outright with "sender address rejected: not owned by user",
//   and (2) needs a mail-admin change. `scripts/qa/phase8-verp-probe.ts`
//   checks (1) against the real server; see docs/PLAN.md §9i for what it said.
//
// A custom Message-ID needs nothing from the mail server. nodemailer sets the
//   header, and RFC 3464 requires a DSN to return the original headers
//   (`message/rfc822-headers`), which every mail system in practice does —
//   and the ones that do not still usually quote the headers in the prose.
//   The cost is that correlation becomes parsing, and parsing can fail.
//
// This app sets the Message-ID. It works on day one on the host we actually
// have, with no mail-admin ticket, and the fallbacks below cover the servers
// that quote badly. If VERP becomes available later, it drops in beside this:
// nothing else in the bounce pipeline depends on which one produced the id.
//
// ───────────────────────────────────────────────────────────────────────────
// Why the id is signed
// ───────────────────────────────────────────────────────────────────────────
//
// Anyone on the internet can email a forged bounce report to the sending
// mailbox claiming that any address they like has failed. If that were enough
// to suppress an address, the suppression list would be a stranger's write
// surface — mail 500 forged DSNs and the campaign list is gone.
//
// So the id carries an HMAC over the message id, keyed with a server-side
// secret. A forged id cannot be made to match a row in `messages`, which is
// what lib/bounces/service.ts requires before it will suppress anything. The
// HMAC is belt as well as braces: the database lookup is the real check, and
// the tag means an id can also be rejected before any query is made.

import { createHmac, timingSafeEqual } from 'node:crypto'

/** Scheme version, so a future format change is distinguishable rather than ambiguous. */
const PREFIX = 'if1'
/** 72 bits of tag. Enough that guessing one is hopeless; short enough to keep the header tidy. */
const TAG_LENGTH = 12

/**
 * The signing key. `TOKEN_SECRET` is the one reserved for this (docs/PLAN.md
 * §9f); `NEXTAUTH_SECRET` is the fallback because a deployment that can sign
 * in always has it, so correlation works without a new env var having to be
 * set first. With neither, no Message-ID is generated and the poller falls
 * back to its weaker matches — which never suppress.
 */
function signingKey(): string | null {
  const key = (process.env.TOKEN_SECRET ?? '').trim() || (process.env.NEXTAUTH_SECRET ?? '').trim()
  return key || null
}

function tagFor(key: string, messageId: number): string {
  return createHmac('sha256', key)
    .update(`bounce-correlation:v1:${messageId}`)
    .digest('base64url')
    .slice(0, TAG_LENGTH)
}

/**
 * The Message-ID for a message, WITHOUT angle brackets — e.g.
 * `if1.4242.Ab3dEf-hI7k@kumarinfotech.com`.
 *
 * Returns null when there is no signing key, or no usable domain. The caller
 * then lets nodemailer generate its own random Message-ID: the mail still goes,
 * it just cannot be correlated by id.
 */
export function buildSmtpMessageId(messageId: number, fromEmail: string): string | null {
  const key = signingKey()
  if (!key) return null
  const domain = fromEmail.split('@')[1]?.trim().toLowerCase()
  // A Message-ID's right-hand side should be a real domain the sender owns:
  // some filters look at it, and `localhost` in a public header is a smell.
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return null
  return `${PREFIX}.${messageId}.${tagFor(key, messageId)}@${domain}`
}

/**
 * The message id encoded in a Message-ID, or null if this is not one of ours.
 * Angle brackets, surrounding whitespace and a `mid:`/`cid:` prefix are all
 * tolerated, because quoted headers arrive mangled in every imaginable way.
 */
export function parseSmtpMessageId(raw: string): number | null {
  const key = signingKey()
  if (!key) return null

  const cleaned = raw.trim().replace(/^<|>$/g, '').replace(/^(mid|cid):/i, '').trim()
  const m = new RegExp(`^${PREFIX}\\.(\\d{1,15})\\.([A-Za-z0-9_-]{${TAG_LENGTH}})@`).exec(cleaned)
  if (!m) return null

  const id = Number.parseInt(m[1], 10)
  if (!Number.isSafeInteger(id) || id <= 0) return null

  const expected = Buffer.from(tagFor(key, id))
  const provided = Buffer.from(m[2])
  if (expected.length !== provided.length) return null
  if (!timingSafeEqual(expected, provided)) return null
  return id
}

/**
 * Every `<...>` that looks like a Message-ID in a blob of text, in order of
 * appearance.
 *
 * Needed because some mail systems do not return a `message/rfc822-headers`
 * part at all and only quote the original headers inside the human-readable
 * text — so the id has to be fished out of prose.
 */
export function findMessageIdCandidates(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  // Bracketed form first: that is what a quoted header looks like.
  for (const m of text.matchAll(/<([^<>\s@]+@[^<>\s@]+)>/g)) {
    if (!seen.has(m[1])) {
      seen.add(m[1])
      out.push(m[1])
    }
  }
  // Then the unbracketed form, for a server that strips the brackets.
  for (const m of text.matchAll(new RegExp(`\\b${PREFIX}\\.\\d{1,15}\\.[A-Za-z0-9_-]{${TAG_LENGTH}}@[a-zA-Z0-9.-]+`, 'g'))) {
    if (!seen.has(m[0])) {
      seen.add(m[0])
      out.push(m[0])
    }
  }
  return out
}

/** The first of ours among `candidates`, as a message id. */
export function firstOwnMessageId(candidates: string[]): number | null {
  for (const candidate of candidates) {
    const id = parseSmtpMessageId(candidate)
    if (id !== null) return id
  }
  return null
}

/** True when a signing key exists, i.e. when id correlation is available at all. */
export function correlationAvailable(): boolean {
  return signingKey() !== null
}
