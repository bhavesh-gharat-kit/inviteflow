// lib/campaigns/form-options.ts — what the campaign form needs to render.
//
// Separate from service.ts because both the new and the edit page need exactly
// this and nothing else, and because the SMTP defaults have to be resolved
// server-side (the From placeholders show what a blank field will fall back to,
// and no credential may reach the client).

import { prisma } from '@/lib/prisma'
import { getSetting } from '@/lib/settings'

export async function campaignFormOptions() {
  const [templates, lists, fromName, fromEmail, replyTo, smtpUser] = await Promise.all([
    prisma.template.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, subject: true } }),
    prisma.contactList.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { members: true } } } }),
    getSetting('mailFromName'),
    getSetting('mailFromEmail'),
    getSetting('mailReplyTo'),
    getSetting('smtpUser'),
  ])

  return {
    templates,
    lists: lists.map((l) => ({ id: l.id, name: l.name, memberCount: l._count.members })),
    smtpDefaults: {
      fromName,
      // Mirrors getSmtpConfig()'s fallback, so the placeholder is honest.
      fromEmail: fromEmail || (smtpUser.includes('@') ? smtpUser : ''),
      replyTo,
    },
  }
}
