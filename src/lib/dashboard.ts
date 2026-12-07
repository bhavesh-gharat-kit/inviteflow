// lib/dashboard.ts — everything the dashboard shows, in one round of queries.
//
// Kept out of the page component so "now" is read here, once, rather than in a
// render (the same reason pollerHealth() decides staleness itself).

import { CampaignStatus, InvitationStatus, MessageStatus } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'
import { resolveRange, totals } from '@/lib/reports/service'
import { pollerHealth } from '@/lib/bounces/service'

export interface ActiveCampaign {
  id: string
  name: string
  status: CampaignStatus
  scheduledAt: Date | null
  total: number
  sent: number
  left: number
  isTestMode: boolean
}

export interface UpcomingEvent {
  id: string
  name: string
  startsAt: Date
  capacity: number | null
  accepted: number
  declined: number
  waitlisted: number
  invited: number
}

export interface RecentResponse {
  id: string
  status: InvitationStatus
  respondedAt: Date
  who: string
  eventId: string
  eventName: string
}

export interface HealthWarning {
  tone: 'info' | 'warn'
  text: string
  href?: string
  /** Admin-only warnings name configuration; everyone else never sees them. */
  adminOnly: boolean
}

export interface DashboardData {
  timezone: string
  sentToday: number
  sentLastHour: number
  maxPerHour: number
  maxPerDay: number
  last30: {
    sent: number
    opened: number
    clickers: number
    unsubscribed: number
    hardBounces: number
  }
  active: ActiveCampaign[]
  upcoming: UpcomingEvent[]
  responses: RecentResponse[]
  warnings: HealthWarning[]
}

const ACTIVE = [CampaignStatus.SENDING, CampaignStatus.SCHEDULED, CampaignStatus.PAUSED]

export async function getDashboardData(): Promise<DashboardData> {
  const now = new Date()
  const [today, month] = await Promise.all([resolveRange(1), resolveRange(30)])
  const sentWhere = { status: MessageStatus.SENT, divertedTo: null }

  const [
    sentToday,
    sentLastHour,
    t30,
    activeRows,
    eventRows,
    responseRows,
    maxPerHour,
    maxPerDay,
    testMode,
    testEmails,
    smtpHost,
    smtpPassword,
    baseUrl,
    poller,
  ] = await Promise.all([
    prisma.message.count({
      where: { ...sentWhere, sentAt: { gte: today.from } },
    }),
    prisma.message.count({
      where: {
        ...sentWhere,
        sentAt: { gte: new Date(now.getTime() - 3_600_000) },
      },
    }),
    totals(month),
    prisma.campaign.findMany({
      where: { status: { in: ACTIVE } },
      orderBy: [{ status: 'asc' }, { scheduledAt: 'asc' }],
      take: 5,
      select: {
        id: true,
        name: true,
        status: true,
        scheduledAt: true,
        totalRecipients: true,
        isTestMode: true,
      },
    }),
    prisma.event.findMany({
      where: { startsAt: { gte: now } },
      orderBy: { startsAt: 'asc' },
      take: 5,
      select: { id: true, name: true, startsAt: true, capacity: true },
    }),
    prisma.invitation.findMany({
      where: { respondedAt: { not: null } },
      orderBy: { respondedAt: 'desc' },
      take: 6,
      select: {
        id: true,
        status: true,
        respondedAt: true,
        eventId: true,
        event: { select: { name: true } },
        contact: { select: { name: true, organisation: true, email: true } },
      },
    }),
    getSetting('sendMaxPerHour'),
    getSetting('sendMaxPerDay'),
    getSetting('sendTestMode'),
    getSetting('sendTestEmails'),
    getSetting('smtpHost'),
    getSetting('smtpPassword'),
    getSetting('appBaseUrl'),
    pollerHealth(),
  ])

  // Progress for the active campaigns, and response counts for the upcoming events.
  const [progress, invitationCounts] = await Promise.all([
    activeRows.length
      ? prisma.message.groupBy({
          by: ['campaignId', 'status'],
          where: { campaignId: { in: activeRows.map((c) => c.id) } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    eventRows.length
      ? prisma.invitation.groupBy({
          by: ['eventId', 'status'],
          where: { eventId: { in: eventRows.map((e) => e.id) } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
  ])

  const active: ActiveCampaign[] = activeRows.map((c) => {
    const mine = progress.filter((p) => p.campaignId === c.id)
    const sent = mine.filter((p) => p.status === MessageStatus.SENT).reduce((s, p) => s + p._count._all, 0)
    const left = mine
      .filter((p) => p.status === MessageStatus.PENDING || p.status === MessageStatus.CLAIMED)
      .reduce((s, p) => s + p._count._all, 0)
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      scheduledAt: c.scheduledAt,
      total: c.totalRecipients,
      sent,
      left,
      isTestMode: c.isTestMode,
    }
  })

  const upcoming: UpcomingEvent[] = eventRows.map((e) => {
    const of = (s: InvitationStatus) =>
      invitationCounts.filter((r) => r.eventId === e.id && r.status === s).reduce((n, r) => n + r._count._all, 0)
    const all = invitationCounts.filter((r) => r.eventId === e.id).reduce((n, r) => n + r._count._all, 0)
    return {
      id: e.id,
      name: e.name,
      startsAt: e.startsAt,
      capacity: e.capacity,
      accepted: of(InvitationStatus.ACCEPTED),
      declined: of(InvitationStatus.DECLINED),
      waitlisted: of(InvitationStatus.WAITLISTED),
      invited: all,
    }
  })

  const responses: RecentResponse[] = responseRows.map((r) => ({
    id: r.id,
    status: r.status,
    respondedAt: r.respondedAt as Date,
    who: r.contact.name || r.contact.organisation || r.contact.email || 'Unknown contact',
    eventId: r.eventId,
    eventName: r.event.name,
  }))

  const warnings: HealthWarning[] = []
  if (testMode) {
    warnings.push({
      tone: 'info',
      text: `Test mode is on: campaigns only go to ${testEmails.length} test address${testEmails.length === 1 ? '' : 'es'}, never the real audience.`,
      href: '/settings#settings-send',
      adminOnly: false,
    })
  }
  if (!smtpHost || !smtpPassword) {
    warnings.push({
      tone: 'warn',
      text: 'Email sending is not set up yet (SMTP server or password missing).',
      href: '/settings#settings-smtp',
      adminOnly: true,
    })
  }
  if (/localhost|127\.0\.0\.1/.test(baseUrl)) {
    warnings.push({
      tone: 'warn',
      text: 'The public base URL points at this machine, so tracking, unsubscribe and RSVP links will not work for recipients.',
      href: '/settings#settings-app',
      adminOnly: true,
    })
  }
  if (poller.enabled && poller.stale) {
    warnings.push({
      tone: 'warn',
      text: `Bounce checking has not run for over ${poller.staleAfterHours} hours, so bounce numbers may be low.`,
      href: '/reports',
      adminOnly: true,
    })
  }

  return {
    timezone: today.timezone,
    sentToday,
    sentLastHour,
    maxPerHour,
    maxPerDay,
    last30: {
      sent: t30.sent,
      opened: t30.opened,
      clickers: t30.clickers,
      unsubscribed: t30.unsubscribed,
      hardBounces: t30.hardBounces,
    },
    active,
    upcoming,
    responses,
    warnings,
  }
}
