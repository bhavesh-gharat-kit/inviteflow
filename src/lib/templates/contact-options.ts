// Picks the contacts offered in the editor's preview dropdown: a few recent
// ones, plus a few with a blank organisation so the fallbacks can be seen working.

import { prisma } from '@/lib/prisma'
import type { ContactOption } from '@/components/templates/TemplateEditor'

export async function previewContactOptions(): Promise<ContactOption[]> {
  const select = { id: true, email: true, name: true, organisation: true, city: true } as const
  const [recent, blankOrg] = await Promise.all([
    prisma.contact.findMany({ orderBy: { createdAt: 'desc' }, take: 8, select }),
    prisma.contact.findMany({ where: { organisation: null }, orderBy: { createdAt: 'desc' }, take: 3, select }),
  ])
  const seen = new Set<string>()
  return [...blankOrg, ...recent].flatMap((c) => {
    if (seen.has(c.id)) return []
    seen.add(c.id)
    return [{ id: c.id, label: c.organisation ?? c.name ?? c.email ?? 'Unnamed (no organisation)', hint: [c.email, c.city].filter(Boolean).join(' · ') }]
  })
}
