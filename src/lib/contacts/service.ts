// lib/contacts/service.ts — contact CRUD behind /api/contacts/** and the pages.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { identityKeyFor } from '@/lib/contacts/identity'
import { buildContactWhere } from '@/lib/contacts/query'
import { contactPhoneE164, defaultCountryCode } from '@/lib/whatsapp/contact-phone'
import type { ContactInput, ContactListQuery } from '@/lib/validation/contacts'

export const CONTACT_PAGE_SIZE = 25

export async function listContacts(query: ContactListQuery) {
  const where = buildContactWhere(query)
  const [total, contacts] = await Promise.all([
    prisma.contact.count({ where }),
    prisma.contact.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * CONTACT_PAGE_SIZE,
      take: CONTACT_PAGE_SIZE,
      select: {
        id: true,
        email: true,
        name: true,
        organisation: true,
        phone: true,
        city: true,
        state: true,
        type: true,
        status: true,
        _count: { select: { memberships: true } },
      },
    }),
  ])

  // Suppression is keyed on the address, not the contact, so it is looked up
  // for this page's emails rather than joined.
  const emails = contacts.flatMap((c) => (c.email ? [c.email] : []))
  const suppressed = emails.length
    ? new Set((await prisma.suppression.findMany({ where: { email: { in: emails } }, select: { email: true } })).map((s) => s.email))
    : new Set<string>()

  return {
    contacts: contacts.map((c) => ({ ...c, suppressed: c.email ? suppressed.has(c.email) : false })),
    total,
    page: query.page,
    pageCount: Math.max(1, Math.ceil(total / CONTACT_PAGE_SIZE)),
  }
}

/** Distinct values for the filter dropdowns. */
export async function contactFilterOptions() {
  const distinct = async (field: 'state' | 'type' | 'source'): Promise<string[]> => {
    const rows = await prisma.contact.findMany({
      where: { [field]: { not: null } },
      distinct: [field],
      select: { state: field === 'state', type: field === 'type', source: field === 'source' },
      orderBy: { [field]: 'asc' },
    })
    return rows.map((r) => r[field]).filter((v): v is string => Boolean(v))
  }
  const [states, types, sources, lists] = await Promise.all([
    distinct('state'),
    distinct('type'),
    distinct('source'),
    prisma.contactList.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ])
  return { states, types, sources, lists }
}

export async function getContact(id: string) {
  const contact = await prisma.contact.findUnique({
    where: { id },
    include: {
      memberships: { include: { list: { select: { id: true, name: true } } }, orderBy: { addedAt: 'desc' } },
      importBatch: { select: { id: true, filename: true, createdAt: true } },
    },
  })
  if (!contact) return null
  const suppression = contact.email
    ? await prisma.suppression.findUnique({ where: { email: contact.email } })
    : null
  return { contact, suppression }
}

function conflictMessage(err: Prisma.PrismaClientKnownRequestError): string {
  const target = String(err.meta?.target ?? '')
  return target.includes('identity')
    ? 'A contact with the same name, organisation, phone and website already exists.'
    : 'A contact with that email already exists.'
}

/**
 * `countryCode` is passed in rather than read here so the function stays
 * synchronous and every caller is forced to decide it deliberately. It is what
 * turns a typed-in "98765 43210" into the +91… form the WhatsApp sender needs;
 * see lib/whatsapp/contact-phone.ts.
 */
function toData(input: ContactInput, countryCode: string) {
  return {
    email: input.email,
    // Only email-less contacts carry an identity key (see schema.prisma).
    identityKey: input.email ? null : identityKeyFor({ ...input, customFields: input.customFields }),
    name: input.name,
    organisation: input.organisation,
    phone: input.phone,
    // Derived on every write, never edited by hand. Null when the number could
    // not be read, which is what makes the contact unreachable on WhatsApp.
    phoneE164: contactPhoneE164(input.phone, countryCode),
    city: input.city,
    state: input.state,
    type: input.type,
    website: input.website,
    source: input.source,
    status: input.status,
    customFields: input.customFields ?? Prisma.DbNull,
  }
}

export async function createContact(actorId: string, input: ContactInput, req: Request) {
  const countryCode = await defaultCountryCode()
  try {
    return await prisma.$transaction(async (tx) => {
      const contact = await tx.contact.create({ data: toData(input, countryCode) })
      await writeAudit(
        { action: 'contact.create', userId: actorId, entity: 'Contact', entityId: contact.id, meta: { email: contact.email }, req },
        tx
      )
      return contact
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new UserError(409, conflictMessage(err))
    throw err
  }
}

export async function updateContact(actorId: string, id: string, input: ContactInput, req: Request) {
  const countryCode = await defaultCountryCode()
  try {
    return await prisma.$transaction(async (tx) => {
      const contact = await tx.contact.update({ where: { id }, data: toData(input, countryCode) })
      await writeAudit({ action: 'contact.update', userId: actorId, entity: 'Contact', entityId: id, req }, tx)
      return contact
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') throw new UserError(409, conflictMessage(err))
      if (err.code === 'P2025') throw new UserError(404, 'Contact not found')
    }
    throw err
  }
}

/** Memberships go with it (cascade). A suppression for the address deliberately stays. */
export async function deleteContact(actorId: string, id: string, req: Request) {
  try {
    await prisma.$transaction(async (tx) => {
      const contact = await tx.contact.delete({ where: { id }, select: { email: true, organisation: true, name: true } })
      await writeAudit(
        { action: 'contact.delete', userId: actorId, entity: 'Contact', entityId: id, meta: { email: contact.email, label: contact.organisation ?? contact.name }, req },
        tx
      )
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new UserError(404, 'Contact not found')
    throw err
  }
}
