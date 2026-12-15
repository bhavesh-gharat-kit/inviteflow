// lib/whatsapp/optout.ts — the WhatsApp do-not-contact list.
//
// The counterpart of lib/sending/suppression.ts, and keyed the same way: on the
// PHONE NUMBER, not on a Contact row. A number that asked to be left alone must
// stay left alone when its contact is deleted, re-imported under a new id, or
// never existed here at all — the commonest real case being a STOP from a
// number that was never in any list.
//
// ---------------------------------------------------------------------------
// Why STOP is not optional, and not configurable
// ---------------------------------------------------------------------------
// On WhatsApp, "I did not ask for this" is not a complaint that reaches a
// feedback loop days later; it is a block, and enough blocks move the sending
// number's quality rating to RED, at which point Meta pauses the templates and
// the channel stops working for everybody. Honouring STOP within seconds is
// therefore the cheapest reputation protection available, which is why the
// webhook writes an opt-out BEFORE it does anything else with an inbound
// message, and why removing one is an explicit, audited admin action rather
// than something a sync or an import can undo.

import { WaOptOutReason } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { getSetting } from '@/lib/settings'
import { maskPhone, normalisePhone } from '@/lib/whatsapp/phone'

/** Is this number opted out? Checked immediately before every single send. */
export async function isOptedOut(phone: string): Promise<boolean> {
  const row = await prisma.waOptOut.findUnique({ where: { phone }, select: { id: true } })
  return row !== null
}

/** The opted-out subset of these numbers, for a batched audience scan. */
export async function optedOutAmong(phones: string[]): Promise<Map<string, WaOptOutReason>> {
  if (phones.length === 0) return new Map()
  const rows = await prisma.waOptOut.findMany({
    where: { phone: { in: phones } },
    select: { phone: true, reason: true },
  })
  return new Map(rows.map((r) => [r.phone, r.reason]))
}

export interface AddOptOutInput {
  phone: string
  reason: WaOptOutReason
  note?: string | null
  inboundId?: string | null
  /** Null for an automatic opt-out from a STOP reply — nobody was signed in. */
  actorId?: string | null
}

/**
 * Add a number to the list, idempotently.
 *
 * Idempotent because the two callers need it to be: Meta retries a webhook
 * until it gets a 200, so the same STOP arrives several times, and an import
 * may list a number twice. The FIRST reason is kept rather than the newest —
 * if someone replied STOP and was later added again as MANUAL, the STOP is the
 * more important fact about that number.
 */
export async function addOptOut(input: AddOptOutInput): Promise<{ created: boolean }> {
  const created = await prisma.waOptOut.createMany({
    skipDuplicates: true,
    data: [
      {
        phone: input.phone,
        reason: input.reason,
        note: input.note?.slice(0, 500) ?? null,
        inboundId: input.inboundId ?? null,
        createdById: input.actorId ?? null,
      },
    ],
  })

  if (created.count > 0) {
    await writeAudit({
      action: 'whatsapp.optout.add',
      userId: input.actorId ?? null,
      entity: 'WaOptOut',
      entityId: input.phone,
      // Masked: an audit log is read by more people than the contact list is,
      // and the reason is the part that matters here.
      meta: { phone: maskPhone(input.phone), reason: input.reason },
    })
    console.info(`[whatsapp] opt-out added for ${maskPhone(input.phone)} (${input.reason})`)
  }

  return { created: created.count > 0 }
}

/**
 * Remove a number from the list.
 *
 * Deliberately narrow: a STOP_REPLY opt-out may only be removed with
 * `force`, and the caller has to say so explicitly. Re-adding somebody who
 * told us to stop is the single worst thing this module could make easy.
 */
export async function removeOptOut(
  actorId: string,
  phone: string,
  options: { force?: boolean } = {},
  req?: Request
): Promise<{ removed: boolean; refused?: string }> {
  const existing = await prisma.waOptOut.findUnique({ where: { phone }, select: { id: true, reason: true } })
  if (!existing) return { removed: false }

  if (existing.reason === WaOptOutReason.STOP_REPLY && !options.force) {
    return {
      removed: false,
      refused: 'This number replied STOP. Removing it means messaging somebody who asked not to be messaged — confirm explicitly if that is genuinely intended.',
    }
  }

  await prisma.waOptOut.delete({ where: { id: existing.id } })
  await writeAudit({
    action: 'whatsapp.optout.remove',
    userId: actorId,
    entity: 'WaOptOut',
    entityId: phone,
    meta: { phone: maskPhone(phone), reason: existing.reason, forced: Boolean(options.force) },
    req,
  })
  return { removed: true }
}

// ---------------------------------------------------------------------------
// Reading an inbound message as an opt-out
// ---------------------------------------------------------------------------

/**
 * Does this inbound text mean "stop"?
 *
 * Matched on the WHOLE message, not a substring: "please stop sending me this"
 * is an opt-out, but "non-stop flights to Dubai" is not, and a substring match
 * would silence a customer who was answering the question. The keywords are a
 * setting so the local-language forms people actually type ("band karo") can be
 * added without a deploy.
 *
 * Punctuation and case are ignored, and a leading/trailing politeness word is
 * tolerated, because what arrives is "STOP.", "stop pls", "Stop!!".
 */
export async function looksLikeOptOut(body: string | null | undefined): Promise<boolean> {
  return matchesOptOutKeyword(body, await getSetting('waOptOutKeywords'))
}

/**
 * The decision itself, with the keywords passed in.
 *
 * Separated from the setting lookup so it can be tested directly: getting this
 * wrong in either direction is expensive — a missed STOP means messaging
 * somebody who asked us not to, and a false positive silently drops a
 * contact who was only saying "we will stop by tomorrow".
 */
export function matchesOptOutKeyword(body: string | null | undefined, keywords: string[]): boolean {
  if (!body) return false
  if (keywords.length === 0) return false

  const normalised = body
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (normalised === '') return false

  // Words that may surround the keyword without changing what it means.
  const filler = new Set(['please', 'pls', 'plz', 'kindly', 'me', 'this', 'it', 'all', 'now', 'karo', 'kar', 'do', 'bhejo', 'mat', 'na', 'nahi', 'sending', 'send', 'messages', 'message', 'msg', 'msgs'])
  const words = normalised.split(' ')

  for (const keyword of keywords) {
    const k = keyword.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()
    if (k === '') continue
    if (normalised === k) return true

    // The keyword's words must all be present, and everything else in the
    // message must be filler — so "stop sending me this please" matches and
    // "we will stop by your office tomorrow" does not.
    const kWords = k.split(' ')
    if (!kWords.every((w) => words.includes(w))) continue
    const extras = words.filter((w) => !kWords.includes(w))
    if (extras.every((w) => filler.has(w))) return true
  }

  return false
}

/**
 * Normalise a number for the opt-out list, with the configured country code.
 *
 * Its own function because the two callers reach it differently: the webhook
 * has a plus-less `wa_id` from Meta, and the admin screen has whatever a human
 * typed into a text box.
 */
export async function normaliseForOptOut(raw: string): Promise<string | null> {
  const defaultCountryCode = (await getSetting('waDefaultCountryCode')).replace(/\D/g, '')
  return normalisePhone(raw, { defaultCountryCode })
}

// ---------------------------------------------------------------------------
// The admin screen
// ---------------------------------------------------------------------------

/**
 * The opt-out list, newest first.
 *
 * Searched on the phone number as stored (E.164). A search box holding
 * "9876543210" is normalised before it gets here, so typing a number the way a
 * human writes it finds the row.
 */
export async function listOptOuts(query: { q?: string; reason?: string; page: number }, pageSize: number) {
  const where: { phone?: { contains: string }; reason?: WaOptOutReason } = {}
  if (query.q) {
    // Match on the digits, so "+91 98765 43210", "9876543210" and
    // "919876543210" all find the same row.
    const digits = query.q.replace(/\D/g, '')
    where.phone = { contains: digits === '' ? query.q : digits }
  }
  if (query.reason) where.reason = query.reason as WaOptOutReason

  const [total, optOuts] = await Promise.all([
    prisma.waOptOut.count({ where }),
    prisma.waOptOut.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        phone: true,
        reason: true,
        note: true,
        createdAt: true,
        createdBy: { select: { name: true } },
      },
    }),
  ])

  // The contact behind each number, where there is one, so the screen can say
  // who this is rather than only showing a number.
  const contacts = await prisma.contact.findMany({
    where: { phoneE164: { in: optOuts.map((o) => o.phone) } },
    select: { id: true, name: true, organisation: true, phoneE164: true },
  })
  const byPhone = new Map(contacts.filter((c) => c.phoneE164).map((c) => [c.phoneE164 as string, c]))

  return {
    optOuts: optOuts.map((o) => ({ ...o, contact: byPhone.get(o.phone) ?? null })),
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  }
}

/** Counts by reason, for the screen's summary line. */
export async function optOutCounts(): Promise<Record<string, number>> {
  const rows = await prisma.waOptOut.groupBy({ by: ['reason'], _count: { _all: true } })
  const out: Record<string, number> = {}
  for (const r of rows) out[r.reason] = r._count._all
  return out
}
