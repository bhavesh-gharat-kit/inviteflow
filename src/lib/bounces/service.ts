// lib/bounces/service.ts — turning a parsed report into database state.
//
// Three jobs, in this order:
//
//   correlate   tie the report back to a Message, and record HOW confidently
//   classify    hard or soft (lib/bounces/classify.ts)
//   record      one Bounce row, and a Suppression only if it is warranted
//
// ───────────────────────────────────────────────────────────────────────────
// The rule that matters: a stranger must not be able to suppress an address
// ───────────────────────────────────────────────────────────────────────────
//
// The sending mailbox is a public address. Anyone can send it a message shaped
// exactly like a DSN, naming any recipient they like. If arriving at that
// mailbox were enough to suppress an address, the suppression list would be
// writable by the internet, and 10,000 forged reports would delete the contact
// list without a single log line looking wrong.
//
// So suppression requires proof that the bounce is about a mail this app
// actually sent:
//
//   MESSAGE_ID  the quoted Message-ID carried a valid HMAC and resolves to a
//               row in `messages`. Unforgeable without the signing secret.
//               → may suppress
//   HEADER_ID   the quoted `X-InviteFlow-Message` id resolves to a SENT message
//               whose recipient is the address the report says failed. The id
//               itself is a plain integer and forgeable, but an attacker would
//               have to already know both the id and who we mailed with it.
//               → may suppress
//   RECIPIENT   only the address matched a recent send. This is exactly what a
//               forger can produce, so it is recorded, shown in the UI as
//               needing review, and never suppresses anything.
//               → never suppresses
//   NONE        no correlation at all. Recorded for the operator.
//               → never suppresses
//
// A test-mode send never suppresses either, whatever the match: the mail went
// to the tester, so a failure says nothing about the real contact, and
// suppressing the tester's own address would break the next test.

import { createHash } from 'node:crypto'
import { BounceMatch, BounceType, MessageStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { getSetting } from '@/lib/settings'
import { normaliseEmail } from '@/lib/utils'
import { classifyBounce } from '@/lib/bounces/classify'
import type { BounceReport, ReportedRecipient } from '@/lib/bounces/parse'

/** How far back a recipient-only match will look for a send. */
const RECIPIENT_MATCH_DAYS = 45

export interface RecordContext {
  /** `<user>@<host>/<folder>` — the cursor key, stored for traceability. */
  mailbox: string
  uid?: number | bigint | null
  uidValidity?: number | bigint | null
}

export type RecordOutcome =
  | { kind: 'recorded'; bounceId: string; email: string; type: BounceType; matchedBy: BounceMatch; suppressed: boolean; reason: string }
  | { kind: 'duplicate'; email: string }
  | { kind: 'ignored'; email: string; why: string }

/**
 * Idempotency key. The report's own Message-ID identifies the bounce email;
 * the recipient is folded in because one DSN can name several failures and each
 * must get its own row. Without a Message-ID (rare, but some systems omit it)
 * the mailbox's UIDVALIDITY and UID stand in — unique for as long as the folder
 * is not renumbered, which is precisely when the cursor resets anyway.
 */
function fingerprint(report: BounceReport, email: string, ctx: RecordContext): string {
  const identity = report.sourceMessageId
    ? `mid:${report.sourceMessageId}`
    : `uid:${ctx.mailbox}:${ctx.uidValidity ?? '0'}:${ctx.uid ?? '0'}`
  return createHash('sha256').update(`${identity}|${email}`).digest('hex')
}

// ---------------------------------------------------------------------------
// Correlation
// ---------------------------------------------------------------------------

interface Correlation {
  matchedBy: BounceMatch
  message: {
    id: number
    campaignId: string
    email: string
    divertedTo: string | null
    status: MessageStatus
    isFollowUp: boolean
  } | null
  /** Set when the report named a different address than the one we mailed. */
  forwardedTo: string | null
}

const messageSelect = {
  id: true,
  campaignId: true,
  email: true,
  divertedTo: true,
  status: true,
  campaign: { select: { isFollowUp: true } },
} as const

type MessageRow = {
  id: number
  campaignId: string
  email: string
  divertedTo: string | null
  status: MessageStatus
  campaign: { isFollowUp: boolean }
}

const shape = (row: MessageRow) => ({
  id: row.id,
  campaignId: row.campaignId,
  email: row.email,
  divertedTo: row.divertedTo,
  status: row.status,
  isFollowUp: row.campaign.isFollowUp,
})

async function correlate(report: BounceReport, reported: string): Promise<Correlation> {
  // ─── strong: the signed Message-ID ────────────────────────────────────────
  // parse.ts only produces `ourMessageId` after verifying the HMAC, so reaching
  // here already means the id was generated by this installation.
  if (report.ourMessageId !== null) {
    const row = await prisma.message.findUnique({ where: { id: report.ourMessageId }, select: messageSelect })
    if (row) {
      return {
        matchedBy: BounceMatch.MESSAGE_ID,
        message: shape(row),
        // An alias that forwards elsewhere bounces under the forwarding
        // target's name. The address *we* mailed is still the one that failed.
        forwardedTo: normaliseEmail(row.email) === reported ? null : reported,
      }
    }
  }

  // ─── strong enough: the X-InviteFlow-Message id, cross-checked ────────────
  if (report.headerMessageId !== null) {
    const row = await prisma.message.findUnique({ where: { id: report.headerMessageId }, select: messageSelect })
    // The cross-check is the whole point: a forged header id is only useful to
    // an attacker who also knows which address that message went to.
    if (row && normaliseEmail(row.email) === reported && row.status === MessageStatus.SENT) {
      return { matchedBy: BounceMatch.HEADER_ID, message: shape(row), forwardedTo: null }
    }
  }

  // ─── weak: the address alone ──────────────────────────────────────────────
  const since = new Date(Date.now() - RECIPIENT_MATCH_DAYS * 86_400_000)
  const row = await prisma.message.findFirst({
    where: { email: reported, status: MessageStatus.SENT, sentAt: { gte: since } },
    orderBy: { sentAt: 'desc' },
    select: messageSelect,
  })
  if (row) return { matchedBy: BounceMatch.RECIPIENT, message: shape(row), forwardedTo: null }

  return { matchedBy: BounceMatch.NONE, message: null, forwardedTo: null }
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

export interface BounceThresholds {
  softThreshold: number
  softWindowDays: number
}

export async function getBounceThresholds(): Promise<BounceThresholds> {
  const [softThreshold, softWindowDays] = await Promise.all([
    getSetting('bounceSoftThreshold'),
    getSetting('bounceSoftWindowDays'),
  ])
  return {
    // A threshold of 1 would make every temporary failure permanent, so the
    // floor is 2. Blank or nonsense falls back to the shipped default.
    softThreshold: Math.max(2, softThreshold || 4),
    softWindowDays: Math.max(1, softWindowDays || 14),
  }
}

/**
 * Record one reported failure.
 *
 * Everything happens in one transaction: the Bounce row claims the fingerprint,
 * the Suppression is written, and the Message is stamped. A crash halfway would
 * otherwise leave a fingerprint claimed with no suppression behind it, and the
 * re-poll would skip it as a duplicate — a hard bounce silently lost.
 */
export async function recordReportedBounce(
  report: BounceReport,
  reportedRecipient: ReportedRecipient,
  ctx: RecordContext,
  thresholds: BounceThresholds
): Promise<RecordOutcome> {
  const reported = normaliseEmail(reportedRecipient.email)
  if (!reported || reported.length > 190) return { kind: 'ignored', email: reported, why: 'unusable address' }

  const classification = classifyBounce(reportedRecipient)
  const correlation = await correlate(report, reported)

  // The address *of ours* that failed. For a forwarding alias this is the
  // address we mailed, not the forwarding target — that is the one on the
  // contact list and the one that must stop being mailed.
  const email = correlation.message ? normaliseEmail(correlation.message.email) : reported
  const print = fingerprint(report, email, ctx)

  const strongMatch = correlation.matchedBy === BounceMatch.MESSAGE_ID || correlation.matchedBy === BounceMatch.HEADER_ID
  const diverted = Boolean(correlation.message?.divertedTo)

  let diagnostic = reportedRecipient.diagnostic
  if (correlation.forwardedTo) {
    diagnostic = `[reported against ${correlation.forwardedTo}, which ${email} forwards to] ${diagnostic ?? ''}`.trim().slice(0, 1000)
  }

  // Re-reading a folder is routine (a UIDVALIDITY reset re-reads all of it), so
  // the duplicate path is the common path, not an error. Checking first keeps
  // Prisma from logging a constraint violation at error level every time. The
  // catch below is still what makes it correct — this is only to keep the logs
  // honest about what is and is not a problem.
  if (await prisma.bounce.findUnique({ where: { fingerprint: print }, select: { id: true } })) {
    return { kind: 'duplicate', email }
  }

  try {
    return await prisma.$transaction(async (tx) => {
      // ─── how many soft bounces has this address had lately? ───────────────
      let softCount: number | null = null
      if (classification.type === BounceType.SOFT) {
        const since = new Date(Date.now() - thresholds.softWindowDays * 86_400_000)
        const previous = await tx.bounce.count({
          where: { email, type: BounceType.SOFT, receivedAt: { gte: since } },
        })
        softCount = previous + 1 // this one included
      }

      // ─── should anything be suppressed? ───────────────────────────────────
      let suppress = false
      let reason = classification.reason

      if (!strongMatch) {
        reason = `${classification.reason} — not suppressed: ${
          correlation.matchedBy === BounceMatch.RECIPIENT
            ? 'matched only by address, which a forged report could also do'
            : 'could not be tied to a message this app sent'
        }`
      } else if (diverted) {
        reason = `${classification.reason} — not suppressed: this was a test-mode send, so the real contact was never mailed`
      } else if (classification.type === BounceType.HARD) {
        suppress = true
      } else if (classification.type === BounceType.SOFT && (softCount ?? 0) >= thresholds.softThreshold) {
        suppress = true
        reason = `${classification.reason} — ${softCount} soft bounces in ${thresholds.softWindowDays} days reached the threshold of ${thresholds.softThreshold}`
      } else if (classification.type === BounceType.SOFT) {
        reason = `${classification.reason} — soft bounce ${softCount} of ${thresholds.softThreshold} before suppressing`
      }

      const bounce = await tx.bounce.create({
        data: {
          email,
          type: classification.type,
          matchedBy: correlation.matchedBy,
          statusCode: reportedRecipient.statusCode,
          smtpCode: reportedRecipient.smtpCode,
          action: reportedRecipient.action?.slice(0, 16) ?? null,
          diagnostic: diagnostic ? `${diagnostic} — ${reason}`.slice(0, 1000) : reason.slice(0, 1000),
          reportingMta: report.reportingMta,
          format: report.format,
          messageId: correlation.message?.id ?? null,
          campaignId: correlation.message?.campaignId ?? null,
          suppressed: suppress,
          softCount,
          fingerprint: print,
          mailbox: ctx.mailbox.slice(0, 190),
          sourceUid: ctx.uid === null || ctx.uid === undefined ? null : BigInt(ctx.uid),
          sourceMessageId: report.sourceMessageId,
          subject: report.subject,
          receivedAt: report.date,
        },
        select: { id: true },
      })

      // ─── stamp the message, so the campaign screen can show it ───────────
      // `status` is deliberately left as SENT: the mail genuinely was accepted
      // by the mail server, and rewriting it would make the queue's own
      // progress figures disagree with themselves.
      if (correlation.message && classification.type !== BounceType.AUTO_REPLY) {
        await tx.message.updateMany({
          where: { id: correlation.message.id, bouncedAt: null },
          data: { bouncedAt: report.date, bounceType: classification.type },
        })
      }

      if (suppress) {
        // skipDuplicates: an address already suppressed (unsubscribed earlier,
        // say) keeps its original reason. A bounce must not overwrite an
        // unsubscribe, and an unsubscribe must not overwrite a bounce.
        await tx.suppression.createMany({
          skipDuplicates: true,
          data: [
            {
              email,
              reason: 'BOUNCED',
              note: `${classification.type === BounceType.HARD ? 'Hard' : 'Soft'} bounce${
                reportedRecipient.statusCode ? ` ${reportedRecipient.statusCode}` : ''
              }: ${reason}`.slice(0, 500),
            },
          ],
        })
      }

      return {
        kind: 'recorded' as const,
        bounceId: bounce.id,
        email,
        type: classification.type,
        matchedBy: correlation.matchedBy,
        suppressed: suppress,
        reason,
      }
    })
  } catch (err) {
    // P2002 on the fingerprint: this exact failure has already been recorded,
    // which is the normal outcome of re-reading a folder.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return { kind: 'duplicate', email }
    }
    throw err
  }
}

/**
 * A report that named nobody still gets a row, so "the poller read 12 messages
 * and could do nothing with 3 of them" is answerable from the database rather
 * than from whoever happened to be watching the logs.
 */
export async function recordUnreadable(report: BounceReport, ctx: RecordContext): Promise<RecordOutcome> {
  const email = '' // no recipient was identified
  const print = fingerprint(report, `unreadable:${report.format}`, ctx)
  if (await prisma.bounce.findUnique({ where: { fingerprint: print }, select: { id: true } })) {
    return { kind: 'duplicate', email }
  }
  try {
    const row = await prisma.bounce.create({
      data: {
        email,
        type: report.format === 'auto' ? BounceType.AUTO_REPLY : BounceType.UNKNOWN,
        matchedBy: report.ourMessageId !== null ? BounceMatch.MESSAGE_ID : BounceMatch.NONE,
        format: report.format,
        diagnostic: report.note.slice(0, 1000),
        messageId: report.ourMessageId,
        suppressed: false,
        fingerprint: print,
        mailbox: ctx.mailbox.slice(0, 190),
        sourceUid: ctx.uid === null || ctx.uid === undefined ? null : BigInt(ctx.uid),
        sourceMessageId: report.sourceMessageId,
        subject: report.subject,
        receivedAt: report.date,
      },
      select: { id: true },
    })
    return {
      kind: 'recorded',
      bounceId: row.id,
      email,
      type: report.format === 'auto' ? BounceType.AUTO_REPLY : BounceType.UNKNOWN,
      matchedBy: BounceMatch.NONE,
      suppressed: false,
      reason: report.note,
    }
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return { kind: 'duplicate', email }
    }
    throw err
  }
}

/** Audit one poll pass. Suppression by a machine has to leave a trail. */
export async function auditPollRun(summary: {
  mailbox: string
  examined: number
  bounces: number
  suppressed: number
  hard: number
  soft: number
}): Promise<void> {
  if (summary.bounces === 0 && summary.suppressed === 0) return
  await writeAudit({
    action: 'bounces.poll',
    userId: null,
    entity: 'Bounce',
    meta: summary,
  }).catch((err) => console.error('[bounces] audit failed:', err))
}

// ---------------------------------------------------------------------------
// Stats for the UI
// ---------------------------------------------------------------------------

export interface CampaignBounceStats {
  /**
   * MESSAGES that bounced, one per message — not bounce reports.
   *
   * One address can produce four soft-bounce reports from four delivery
   * retries; counting reports would say four messages failed when one did, and
   * the "delivered" figure built from it would be wrong by three.
   */
  hard: number
  soft: number
  /** Bounce REPORTS received for this campaign. Always ≥ hard + soft. */
  reports: number
  /** Recorded but not tied to a send strongly enough to act on. */
  needsReview: number
  suppressed: number
  /** Distinct addresses with at least one hard or soft bounce. */
  addresses: number
}

export async function campaignBounceStats(campaignId: string): Promise<CampaignBounceStats> {
  const [byType, suppressed, weak, addresses, reports] = await Promise.all([
    prisma.message.groupBy({
      by: ['bounceType'],
      where: { campaignId, divertedTo: null, bouncedAt: { not: null } },
      _count: { _all: true },
    }),
    prisma.bounce.count({ where: { campaignId, suppressed: true } }),
    prisma.bounce.count({
      where: { campaignId, type: { in: [BounceType.HARD, BounceType.SOFT] }, matchedBy: { in: [BounceMatch.RECIPIENT, BounceMatch.NONE] } },
    }),
    prisma.bounce.findMany({
      where: { campaignId, type: { in: [BounceType.HARD, BounceType.SOFT] } },
      distinct: ['email'],
      select: { email: true },
    }),
    prisma.bounce.count({ where: { campaignId, type: { in: [BounceType.HARD, BounceType.SOFT] } } }),
  ])
  const count = (t: BounceType) => byType.find((r) => r.bounceType === t)?._count._all ?? 0
  return {
    hard: count(BounceType.HARD),
    soft: count(BounceType.SOFT),
    reports,
    needsReview: weak,
    suppressed,
    addresses: addresses.length,
  }
}

/** Longer than this without a poll and the bounce numbers are a floor, not a count. */
const STALE_POLL_HOURS = 6

export interface PollerHealth {
  configured: boolean
  enabled: boolean
  mailbox: string | null
  lastPolledAt: Date | null
  lastError: string | null
  messagesSeen: number
  bouncesFound: number
  /**
   * Has it been too long since the last poll? Decided here rather than in the
   * component: `Date.now()` inside a render is impure, and the lint rule that
   * says so is right — a staleness flag that changes between two renders of
   * the same data is a bug waiting to happen.
   */
  stale: boolean
  staleAfterHours: number
}

/** The "is the bounce poller alive?" line on the Reports screen. */
export async function pollerHealth(): Promise<PollerHealth> {
  const [enabled, host, user, mailboxName] = await Promise.all([
    getSetting('bouncePollEnabled'),
    getSetting('imapHost'),
    getSetting('imapUser'),
    getSetting('imapMailbox'),
  ])
  const configured = Boolean(host.trim() && user.trim())
  const key = configured ? `${user.trim().toLowerCase()}@${host.trim().toLowerCase()}/${mailboxName.trim() || 'INBOX'}` : null
  const cursor = key ? await prisma.mailboxCursor.findUnique({ where: { mailbox: key } }) : null
  const lastPolledAt = cursor?.lastPolledAt ?? null
  return {
    configured,
    enabled,
    mailbox: key,
    lastPolledAt,
    lastError: cursor?.lastError ?? null,
    messagesSeen: cursor?.messagesSeen ?? 0,
    bouncesFound: cursor?.bouncesFound ?? 0,
    stale: lastPolledAt === null || Date.now() - lastPolledAt.getTime() > STALE_POLL_HOURS * 3_600_000,
    staleAfterHours: STALE_POLL_HOURS,
  }
}
