// lib/whatsapp/webhook.ts — everything Meta tells us, and whether to believe it.
//
// This is the WhatsApp answer to phase 8's IMAP bounce poller, and it is a far
// better one: delivery, reading and failure arrive within seconds, keyed on the
// `wamid` the dispatcher stored, instead of being reconstructed from a bounce
// report days later. Two kinds of callback matter:
//
//   statuses[]   sent / delivered / read / failed, per wamid
//   messages[]   inbound messages — which is how STOP arrives
//
// ---------------------------------------------------------------------------
// Why the signature check is not optional
// ---------------------------------------------------------------------------
// This endpoint is public, unauthenticated by definition, and it can (a) mark
// messages as delivered and (b) add phone numbers to the opt-out list. Both are
// writes an attacker would enjoy: faking delivery hides a broken campaign, and
// forging a STOP silences a real customer.
//
// So every POST must carry X-Hub-Signature-256 — HMAC-SHA256 of the RAW body
// under the app secret — and it is compared in constant time. If no app secret
// is configured the endpoint refuses everything rather than falling back to
// "accept anything", because the fallback is the vulnerability.
//
// The raw body matters: the signature covers the exact bytes Meta sent, so the
// handler must read text() and parse afterwards. Re-serialising parsed JSON
// changes key order and whitespace, and the signature then never matches.
//
// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------
// Meta retries a callback until it gets a 200, batches several events into one
// POST, and makes no promise about order — a `read` routinely arrives before
// the `delivered` for the same message. Therefore:
//
//   • Every event is recorded in wa_status_events, unique on (wamid, status),
//     so a replay is a duplicate-key no-op.
//   • The message row's status is only ever ADVANCED (lib/whatsapp/status.ts),
//     so an out-of-order callback cannot walk a READ message back to DELIVERED.
//   • An inbound message is keyed on its own wamid, so the same STOP arriving
//     three times produces one opt-out.
//
// And the handler answers 200 for anything it could parse, even when it
// recognised nothing: a non-200 makes Meta retry the whole batch, and a batch
// that will never be understood would then be retried forever.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { Prisma, WaMessageStatus, WaOptOutReason } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getWaConfig } from '@/lib/whatsapp/client'
import { canAdvance, parseWebhookStatus } from '@/lib/whatsapp/status'
import { addOptOut, looksLikeOptOut } from '@/lib/whatsapp/optout'
import { fromWhatsAppNumber, maskPhone } from '@/lib/whatsapp/phone'

// ---------------------------------------------------------------------------
// Signature verification
// ---------------------------------------------------------------------------

export type VerifyResult = { ok: true } | { ok: false; status: number; reason: string }

/**
 * Verify Meta's HMAC over the raw request body.
 *
 * `raw` must be the bytes as received. timingSafeEqual needs equal lengths, so
 * the length is checked first — and that check leaks only the length of a
 * hex-encoded SHA-256, which is a constant.
 */
export function verifySignature(raw: string, header: string | null, appSecret: string): VerifyResult {
  if (appSecret === '') {
    return {
      ok: false,
      status: 503,
      reason: 'No WhatsApp app secret is configured, so webhook callbacks cannot be verified and are refused. Set it under Settings → WhatsApp Cloud API.',
    }
  }
  if (!header) return { ok: false, status: 401, reason: 'missing X-Hub-Signature-256' }

  const [algorithm, signature] = header.split('=')
  if (algorithm !== 'sha256' || !signature) return { ok: false, status: 401, reason: 'malformed X-Hub-Signature-256' }

  const expected = createHmac('sha256', appSecret).update(raw, 'utf8').digest('hex')
  if (signature.length !== expected.length) return { ok: false, status: 401, reason: 'signature mismatch' }
  if (!timingSafeEqual(Buffer.from(signature, 'utf8'), Buffer.from(expected, 'utf8'))) {
    return { ok: false, status: 401, reason: 'signature mismatch' }
  }

  return { ok: true }
}

/**
 * The one-time subscription handshake: Meta GETs the callback URL with a token
 * and a challenge, and expects the challenge echoed back verbatim.
 *
 * Compared in constant time as well. It is only a handshake, but the token is a
 * shared secret and there is no reason to leak it a character at a time.
 */
export function verifyHandshake(
  params: URLSearchParams,
  verifyToken: string
): { ok: true; challenge: string } | { ok: false; status: number; reason: string } {
  if (verifyToken === '') {
    return { ok: false, status: 503, reason: 'No webhook verify token is configured. Set it under Settings → WhatsApp Cloud API.' }
  }
  if (params.get('hub.mode') !== 'subscribe') return { ok: false, status: 400, reason: 'unexpected hub.mode' }

  const supplied = params.get('hub.verify_token') ?? ''
  const challenge = params.get('hub.challenge') ?? ''
  if (
    supplied.length !== verifyToken.length ||
    !timingSafeEqual(Buffer.from(supplied, 'utf8'), Buffer.from(verifyToken, 'utf8'))
  ) {
    return { ok: false, status: 403, reason: 'verify token mismatch' }
  }
  if (challenge === '') return { ok: false, status: 400, reason: 'missing hub.challenge' }

  return { ok: true, challenge }
}

// ---------------------------------------------------------------------------
// The payload
// ---------------------------------------------------------------------------

interface WebhookError {
  code?: number
  title?: string
  message?: string
  error_data?: { details?: string }
}

interface WebhookStatus {
  id?: string
  status?: string
  timestamp?: string
  recipient_id?: string
  conversation?: { id?: string; origin?: { type?: string } }
  pricing?: { category?: string; billable?: boolean }
  errors?: WebhookError[]
}

interface WebhookMessage {
  id?: string
  from?: string
  timestamp?: string
  type?: string
  text?: { body?: string }
  button?: { text?: string; payload?: string }
  interactive?: {
    type?: string
    button_reply?: { id?: string; title?: string }
    list_reply?: { id?: string; title?: string }
  }
}

interface WebhookValue {
  messaging_product?: string
  metadata?: { phone_number_id?: string; display_phone_number?: string }
  statuses?: WebhookStatus[]
  messages?: WebhookMessage[]
}

interface WebhookPayload {
  object?: string
  entry?: { id?: string; changes?: { field?: string; value?: WebhookValue }[] }[]
}

export interface WebhookReport {
  statuses: number
  /** Status events that advanced a message row. */
  advanced: number
  /** Events for a wamid we hold no row for — a Business Manager test send. */
  unknown: number
  inbound: number
  optOuts: number
  errors: number
}

/** Meta sends unix SECONDS as a string. */
function parseTimestamp(value: string | undefined): Date {
  const seconds = Number.parseInt(value ?? '', 10)
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date()
}

/** Whatever words an inbound message carried, whatever its type. */
function textOf(message: WebhookMessage): string | null {
  return (
    message.text?.body ??
    message.button?.text ??
    message.interactive?.button_reply?.title ??
    message.interactive?.list_reply?.title ??
    null
  )
}

function firstError(status: WebhookStatus): { code: number | null; text: string | null } {
  const e = status.errors?.[0]
  if (!e) return { code: null, text: null }
  const parts = [e.title, e.message, e.error_data?.details].filter(Boolean)
  return { code: e.code ?? null, text: parts.length > 0 ? parts.join(' — ').slice(0, 1000) : null }
}

/**
 * Process one verified webhook payload.
 *
 * Every branch is wrapped: one malformed entry in a batch of fifty must not
 * cost the other forty-nine, and it must not provoke a retry of the whole
 * batch either.
 */
export async function handleWebhook(payload: unknown): Promise<WebhookReport> {
  const report: WebhookReport = { statuses: 0, advanced: 0, unknown: 0, inbound: 0, optOuts: 0, errors: 0 }
  const body = payload as WebhookPayload

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value
      if (!value) continue

      for (const status of value.statuses ?? []) {
        try {
          const outcome = await applyStatus(status)
          report.statuses++
          if (outcome === 'advanced') report.advanced++
          if (outcome === 'unknown') report.unknown++
        } catch (err) {
          report.errors++
          console.error(`[wa-webhook] status ${status.id ?? '?'} could not be applied:`, err)
        }
      }

      for (const message of value.messages ?? []) {
        try {
          const outcome = await applyInbound(message)
          report.inbound++
          if (outcome.optedOut) report.optOuts++
        } catch (err) {
          report.errors++
          console.error(`[wa-webhook] inbound ${message.id ?? '?'} could not be stored:`, err)
        }
      }
    }
  }

  return report
}

type StatusOutcome = 'advanced' | 'ignored' | 'unknown'

/**
 * Record one status callback and advance the message if it may be advanced.
 *
 * The event row is written FIRST and unconditionally. It is the audit trail,
 * and for a `failed` it carries the only full explanation that will ever exist
 * of why a message did not arrive.
 */
async function applyStatus(status: WebhookStatus): Promise<StatusOutcome> {
  const wamid = status.id
  const parsed = status.status ? parseWebhookStatus(status.status) : null
  if (!wamid || !parsed) return 'ignored'

  const occurredAt = parseTimestamp(status.timestamp)
  const { code, text } = firstError(status)

  const message = await prisma.waMessage.findUnique({
    where: { wamid },
    select: { id: true, status: true, campaignId: true },
  })

  // Unique on (wamid, status), so a replayed callback is a no-op here.
  await prisma.waStatusEvent.createMany({
    skipDuplicates: true,
    data: [
      {
        wamid,
        status: parsed,
        messageId: message?.id ?? null,
        occurredAt,
        errorCode: code,
        error: text,
        payload: status as unknown as Prisma.InputJsonValue,
      },
    ],
  })

  // A callback for a message this app never sent is normal — a test send from
  // Business Manager, or a message from another tool on the same number. It is
  // recorded above and otherwise ignored.
  if (!message) return 'unknown'

  if (!canAdvance(message.status, parsed)) return 'ignored'

  await prisma.waMessage.update({
    where: { id: message.id },
    data: {
      status: parsed,
      ...(parsed === WaMessageStatus.DELIVERED ? { deliveredAt: occurredAt } : {}),
      ...(parsed === WaMessageStatus.READ ? { readAt: occurredAt } : {}),
      ...(parsed === WaMessageStatus.FAILED
        ? { failedAt: occurredAt, errorCode: code, error: text ?? 'Meta reported this message as failed' }
        : {}),
      ...(status.conversation?.id ? { conversationId: status.conversation.id.slice(0, 128) } : {}),
      ...(status.pricing?.category ? { pricingCategory: status.pricing.category.slice(0, 40) } : {}),
    },
  })

  // A read implies delivery, and the `delivered` callback may never arrive —
  // or may have arrived first and been the one that was lost. Backfilling it
  // with the read time (the earliest moment delivery is KNOWN to have
  // happened) keeps "delivered" an honest count rather than an artefact of
  // which callbacks survived. Guarded on deliveredAt being null, so a real
  // delivery timestamp is never overwritten with a later one.
  if (parsed === WaMessageStatus.READ) {
    await prisma.waMessage.updateMany({
      where: { id: message.id, deliveredAt: null },
      data: { deliveredAt: occurredAt },
    })
  }

  return 'advanced'
}

/**
 * Store an inbound message, and act on it if it says STOP.
 *
 * The opt-out is written BEFORE anything else is attempted, because it is the
 * only part that must not be lost: a stored message is a record, but an
 * unhonoured STOP is a complaint, a block, and a dent in the sending number's
 * quality rating.
 */
async function applyInbound(message: WebhookMessage): Promise<{ optedOut: boolean }> {
  const wamid = message.id
  const from = message.from ? fromWhatsAppNumber(message.from) : null
  if (!wamid || !from) return { optedOut: false }

  const body = textOf(message)
  const isOptOut = await looksLikeOptOut(body)

  if (isOptOut) {
    await addOptOut({
      phone: from,
      reason: WaOptOutReason.STOP_REPLY,
      note: body ? `Replied: "${body.slice(0, 200)}"` : null,
      inboundId: wamid,
      actorId: null,
    })
    console.info(`[wa-webhook] ${maskPhone(from)} opted out by reply`)
  }

  // Matched to a contact where one exists; an unknown number is still stored,
  // because its STOP still has to be honoured and auditable.
  const contact = await prisma.contact.findFirst({ where: { phoneE164: from }, select: { id: true } })

  await prisma.waInboundMessage.createMany({
    skipDuplicates: true,
    data: [
      {
        wamid,
        phone: from,
        contactId: contact?.id ?? null,
        type: (message.type ?? 'unknown').slice(0, 30),
        body,
        isOptOut,
        receivedAt: parseTimestamp(message.timestamp),
        payload: message as unknown as Prisma.InputJsonValue,
      },
    ],
  })

  return { optedOut: isOptOut }
}

/** The app secret and verify token, for the route handler. */
export async function webhookSecrets(): Promise<{ appSecret: string; verifyToken: string }> {
  const config = await getWaConfig()
  return { appSecret: config.appSecret, verifyToken: config.verifyToken }
}

/** One line for the log. */
export function describeWebhook(r: WebhookReport): string {
  return `statuses=${r.statuses} advanced=${r.advanced} unknown=${r.unknown} inbound=${r.inbound} optOuts=${r.optOuts} errors=${r.errors}`
}
