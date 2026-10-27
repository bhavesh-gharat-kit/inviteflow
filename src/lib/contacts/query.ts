// lib/contacts/query.ts — the one place a contact filter becomes a Prisma where.
// The table, the CSV export and "add all matching to a list" all use it, so
// they can never disagree about what "the current view" means.

import type { Prisma } from '@prisma/client'
import type { ContactFilter } from '@/lib/validation/contacts'

export function buildContactWhere(f: ContactFilter): Prisma.ContactWhereInput {
  const and: Prisma.ContactWhereInput[] = []

  if (f.q) {
    and.push({
      OR: [
        { email: { contains: f.q } },
        { name: { contains: f.q } },
        { organisation: { contains: f.q } },
        { phone: { contains: f.q } },
        { website: { contains: f.q } },
      ],
    })
  }
  if (f.state) and.push({ state: f.state })
  if (f.city) and.push({ city: { contains: f.city } })
  if (f.type) and.push({ type: f.type })
  if (f.source) and.push({ source: f.source })
  if (f.status) and.push({ status: f.status })
  if (f.list) and.push({ memberships: { some: { listId: f.list } } })
  if (f.email === 'has') and.push({ email: { not: null } })
  if (f.email === 'none') and.push({ email: null })

  return and.length ? { AND: and } : {}
}
