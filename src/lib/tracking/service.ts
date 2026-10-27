// lib/tracking/service.ts — everything phase 5 does with the database.
//
// Three groups:
//   send side     prepareTracking(): tokens, tracked links, the rewritten body
//   public side   recordOpen / recordClick / unsubscribe / resubscribe — called by
//                 unauthenticated routes, so each takes only a token (and slug)
//                 and answers null for anything it does not recognise
//   stats         campaignStats(): what the campaign screen shows

import { createHash } from 'node:crypto'
import { MessageStatus, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { getSetting } from '@/lib/settings'
import { normaliseEmail } from '@/lib/utils'
import { generateSlug, generateToken, isSlugShape, isTokenShape } from '@/lib/tracking/tokens'
import { collectTrackableUrls, injectOpenPixel, mapTrackableLinks, normaliseTrackableUrl } from '@/lib/tracking/links'

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

export async function getBaseUrl(): Promise<string> {
  return (await getSetting('appBaseUrl')).trim().replace(/\/+$/, '')
}

export interface TrackingUrls {
  /** The page a person opens: /u/<token>. Goes in the body as {{unsubscribe_url}}. */
  unsubscribePage: string
  /** The RFC 8058 endpoint mail clients POST to. Goes in List-Unsubscribe. */
  unsubscribeOneClick: string
  openPixel: string
}

export function trackingUrls(base: string, trackingToken: string, unsubscribeToken: string): TrackingUrls {
  return {
    unsubscribePage: `${base}/u/${unsubscribeToken}`,
    unsubscribeOneClick: `${base}/api/t/u/${unsubscribeToken}`,
    openPixel: `${base}/api/t/o/${trackingToken}`,
  }
}

/** The two headers Gmail and Yahoo require on bulk mail (RFC 2369 + RFC 8058). */
export function unsubscribeHeaders(oneClickUrl: string): Record<string, string> {
  return {
    'List-Unsubscribe': `<${oneClickUrl}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  }
}

// ---------------------------------------------------------------------------
// Send side
// ---------------------------------------------------------------------------

export interface PreparedTracking {
  trackingToken: string
  unsubscribeToken: string
  urls: TrackingUrls
}

/**
 * Give a message its tokens. Idempotent: a retried message keeps the same links
 * as its first attempt, so a mail that was accepted but not recorded and is sent
 * again does not leave two unrelated sets of URLs in circulation.
 */
export async function prepareTokens(
  msg: { id: number; campaignId: string },
  recipient: string,
  base: string
): Promise<PreparedTracking> {
  const existing = await prisma.message.findUnique({
    where: { id: msg.id },
    select: { trackingToken: true },
  })
  let trackingToken = existing?.trackingToken ?? null
  if (!trackingToken) {
    const candidate = generateToken()
    // The guard keeps a concurrent writer from overwriting a token already handed out.
    await prisma.message.updateMany({ where: { id: msg.id, trackingToken: null }, data: { trackingToken: candidate } })
    trackingToken = (await prisma.message.findUniqueOrThrow({ where: { id: msg.id }, select: { trackingToken: true } })).trackingToken!
  }

  const unsub = await prisma.unsubscribeToken.upsert({
    where: { messageId: msg.id },
    create: { token: generateToken(), email: normaliseEmail(recipient), messageId: msg.id, campaignId: msg.campaignId },
    update: {},
    select: { token: true },
  })

  return { trackingToken, unsubscribeToken: unsub.token, urls: trackingUrls(base, trackingToken, unsub.token) }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

/** url -> slug for every URL, creating TrackedLink rows for the ones not seen before. */
async function ensureTrackedLinks(campaignId: string, urls: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (urls.length === 0) return out
  const hashes = new Map(urls.map((u) => [sha256(u), u]))

  for (let attempt = 0; attempt < 3 && out.size < urls.length; attempt++) {
    const missing = [...hashes].filter(([, u]) => !out.has(u))
    const found = await prisma.trackedLink.findMany({
      where: { campaignId, urlHash: { in: missing.map(([h]) => h) } },
      select: { urlHash: true, slug: true },
    })
    for (const f of found) out.set(hashes.get(f.urlHash)!, f.slug)

    const toCreate = missing.filter(([h]) => !found.some((f) => f.urlHash === h))
    if (toCreate.length === 0) break
    // skipDuplicates makes a race with another runner (same campaign, same URL) harmless:
    // the loser inserts nothing and finds the winner's row on the next pass.
    await prisma.trackedLink.createMany({
      skipDuplicates: true,
      data: toCreate.map(([urlHash, originalUrl]) => ({ campaignId, slug: generateSlug(), originalUrl, urlHash })),
    })
  }
  return out
}

/**
 * The HTML that actually goes out: tracked links, then the open pixel.
 * A failure here must not stop the mail — the caller falls back to the plain body.
 */
export async function applyTracking(
  html: string,
  ctx: { campaignId: string; base: string; trackingToken: string; urls: TrackingUrls }
): Promise<{ html: string; linksTracked: number }> {
  const rules = { baseUrl: ctx.base, unsubscribeUrl: ctx.urls.unsubscribePage }
  const slugs = await ensureTrackedLinks(ctx.campaignId, collectTrackableUrls(html, rules))
  const rewritten = mapTrackableLinks(html, rules, (url) => {
    const slug = slugs.get(url)
    return slug ? `${ctx.base}/api/t/c/${ctx.trackingToken}/${slug}` : null
  })
  return { html: injectOpenPixel(rewritten, ctx.urls.openPixel), linksTracked: slugs.size }
}

// ---------------------------------------------------------------------------
// Public side — everything below is reachable without a session
// ---------------------------------------------------------------------------

/**
 * Count an open. One atomic statement: first-open time set once, counter bumped,
 * and the affected-row count tells us whether the token existed at all.
 * UTC_TIMESTAMP(), not NOW(): see the note in dispatcher.ts about session time zones.
 */
export async function recordOpen(token: string): Promise<boolean> {
  if (!isTokenShape(token)) return false
  const rows = await prisma.$executeRaw`
    UPDATE messages
       SET open_count = open_count + 1,
           opened_at  = COALESCE(opened_at, UTC_TIMESTAMP(3))
     WHERE tracking_token = ${token}`
  return rows > 0
}

/**
 * Resolve a click to its destination and record it.
 *
 * The URL returned comes ONLY from the TrackedLink row, found by this message's
 * campaign + slug. Nothing in the request is ever turned into a redirect target.
 * Returns null for an unknown token, a slug that belongs to a different campaign,
 * or a stored URL that is not plain http(s).
 */
export async function recordClick(token: string, slug: string, userAgent: string | null): Promise<string | null> {
  if (!isTokenShape(token) || !isSlugShape(slug)) return null
  const msg = await prisma.message.findUnique({ where: { trackingToken: token }, select: { id: true, campaignId: true } })
  if (!msg) return null
  const link = await prisma.trackedLink.findUnique({
    where: { campaignId_slug: { campaignId: msg.campaignId, slug } },
    select: { id: true, originalUrl: true },
  })
  if (!link) return null
  const destination = normaliseTrackableUrl(link.originalUrl)
  if (!destination) return null

  // Recording is best-effort: a database hiccup must not strand the recipient.
  try {
    await prisma.$transaction([
      prisma.linkClick.create({ data: { linkId: link.id, messageId: msg.id, userAgent: userAgent?.slice(0, 255) ?? null } }),
      prisma.message.update({ where: { id: msg.id }, data: { clickCount: { increment: 1 } } }),
    ])
  } catch (err) {
    console.error('[tracking] click not recorded:', err instanceof Error ? err.message : err)
  }
  return new URL(destination).href
}

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@')
  if (at < 1) return '***'
  return `${email[0]}***${email.slice(at)}`
}

export interface UnsubscribeState {
  /** Masked: the page confirms *which* address without printing it whole. */
  maskedEmail: string
  /** Has this link ever been used to unsubscribe? The page auto-fires only when not. */
  used: boolean
  /** Is the address on the suppression list because of an unsubscribe right now? */
  suppressed: boolean
}

export async function getUnsubscribeState(token: string): Promise<UnsubscribeState | null> {
  if (!isTokenShape(token)) return null
  const row = await prisma.unsubscribeToken.findUnique({ where: { token }, select: { email: true, usedAt: true } })
  if (!row) return null
  const sup = await prisma.suppression.findUnique({ where: { email: row.email }, select: { reason: true } })
  return { maskedEmail: maskEmail(row.email), used: row.usedAt !== null, suppressed: sup !== null }
}

/** Idempotent. Never downgrades an existing suppression (a bounce stays a bounce). */
export async function unsubscribe(token: string, req?: Request): Promise<UnsubscribeState | null> {
  if (!isTokenShape(token)) return null
  const row = await prisma.unsubscribeToken.findUnique({
    where: { token },
    select: { id: true, email: true, campaignId: true, messageId: true, usedAt: true },
  })
  if (!row) return null

  const created = await prisma.suppression.createMany({
    skipDuplicates: true,
    data: [{ email: row.email, reason: 'UNSUBSCRIBED', note: row.campaignId ? `via campaign ${row.campaignId}` : 'via unsubscribe link' }],
  })
  await prisma.unsubscribeToken.update({
    where: { id: row.id },
    data: { usedAt: row.usedAt ?? new Date(), resubscribedAt: null },
  })
  if (created.count > 0) {
    await writeAudit({
      action: 'suppression.unsubscribe',
      userId: null,
      entity: 'Suppression',
      meta: { email: row.email, campaignId: row.campaignId, messageId: row.messageId },
      req,
    }).catch((err) => console.error('[tracking] audit failed:', err))
  }
  return getUnsubscribeState(token)
}

/**
 * Undo a mistaken unsubscribe. Removes the suppression ONLY when it is an
 * UNSUBSCRIBED one: a bounce, complaint or manual block must survive someone
 * pressing "resubscribe" on an old email.
 */
export async function resubscribe(token: string, req?: Request): Promise<UnsubscribeState | null> {
  if (!isTokenShape(token)) return null
  const row = await prisma.unsubscribeToken.findUnique({
    where: { token },
    select: { id: true, email: true, campaignId: true, usedAt: true },
  })
  if (!row) return null
  // Nothing to undo unless this link was actually used to unsubscribe.
  if (row.usedAt) {
    const removed = await prisma.suppression.deleteMany({ where: { email: row.email, reason: 'UNSUBSCRIBED' } })
    await prisma.unsubscribeToken.update({ where: { id: row.id }, data: { resubscribedAt: new Date() } })
    if (removed.count > 0) {
      await writeAudit({
        action: 'suppression.resubscribe',
        userId: null,
        entity: 'Suppression',
        meta: { email: row.email, campaignId: row.campaignId },
        req,
      }).catch((err) => console.error('[tracking] audit failed:', err))
    }
  }
  return getUnsubscribeState(token)
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------

export interface LinkStat {
  id: number
  url: string
  clicks: number
  uniqueClickers: number
}

export interface CampaignStats {
  sent: number
  /** Messages with at least one pixel hit. APPROXIMATE — see the UI copy. */
  opened: number
  totalOpens: number
  uniqueClickers: number
  totalClicks: number
  unsubscribed: number
  links: LinkStat[]
}

export async function campaignStats(campaignId: string): Promise<CampaignStats> {
  const [sent, opened, sums, clickers, unsubscribed, links] = await Promise.all([
    prisma.message.count({ where: { campaignId, status: MessageStatus.SENT } }),
    prisma.message.count({ where: { campaignId, openedAt: { not: null } } }),
    prisma.message.aggregate({ where: { campaignId }, _sum: { openCount: true, clickCount: true } }),
    prisma.message.count({ where: { campaignId, clickCount: { gt: 0 } } }),
    prisma.unsubscribeToken.count({ where: { campaignId, usedAt: { not: null }, resubscribedAt: null } }),
    prisma.$queryRaw<{ id: number; original_url: string; clicks: bigint; uniq: bigint }[]>(Prisma.sql`
      SELECT l.id, l.original_url, COUNT(c.id) AS clicks, COUNT(DISTINCT c.message_id) AS uniq
        FROM tracked_links l
        LEFT JOIN link_clicks c ON c.link_id = l.id
       WHERE l.campaign_id = ${campaignId}
       GROUP BY l.id, l.original_url
       ORDER BY clicks DESC, l.id ASC`),
  ])
  return {
    sent,
    opened,
    totalOpens: sums._sum.openCount ?? 0,
    uniqueClickers: clickers,
    totalClicks: sums._sum.clickCount ?? 0,
    unsubscribed,
    links: links.map((l) => ({ id: l.id, url: l.original_url, clicks: Number(l.clicks), uniqueClickers: Number(l.uniq) })),
  }
}
