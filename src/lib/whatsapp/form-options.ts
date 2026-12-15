// lib/whatsapp/form-options.ts — what the WhatsApp campaign form needs.
//
// Only APPROVED templates are offered. A pending or rejected one cannot be
// sent, so listing it would only produce a draft that the preview screen then
// refuses — better that the choice is never offered than that it is taken away
// two screens later.

import { prisma } from '@/lib/prisma'
import { sendableTemplates } from '@/lib/whatsapp/templates'

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? v : '')) : []
}

interface TemplateButton {
  type?: string
  text?: string
  url?: string
}

export async function waCampaignFormOptions() {
  const [templates, lists, events] = await Promise.all([
    sendableTemplates(),
    prisma.contactList.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { members: true } } } }),
    prisma.event.findMany({ orderBy: { startsAt: 'desc' }, take: 200, select: { id: true, name: true, startsAt: true } }),
  ])

  return {
    templates: templates.map((t) => ({
      id: t.id,
      name: t.name,
      language: t.language,
      category: t.category as string,
      headerFormat: t.headerFormat as string,
      bodyText: t.bodyText,
      paramMap: asStringArray(t.paramMap),
      buttons: Array.isArray(t.buttons) ? (t.buttons as TemplateButton[]) : null,
    })),
    lists: lists.map((l) => ({ id: l.id, name: l.name, memberCount: l._count.members })),
    events: events.map((e) => ({ id: e.id, name: e.name, startsAt: e.startsAt.toISOString() })),
  }
}
