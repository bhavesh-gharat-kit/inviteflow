// lib/contacts/lists.ts — contact lists and their membership.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { buildContactWhere } from '@/lib/contacts/query'
import { LIST_PAGE_SIZE, type ListInput } from '@/lib/validation/lists'
import type { ContactFilter } from '@/lib/validation/contacts'

export async function listLists() {
  // _count is computed by the database on every request: counts are always live.
  const lists = await prisma.contactList.findMany({
    orderBy: { name: 'asc' },
    select: { id: true, name: true, description: true, createdAt: true, updatedAt: true, _count: { select: { members: true } } },
  })
  return lists.map(({ _count, ...l }) => ({ ...l, memberCount: _count.members }))
}

export async function getList(id: string) {
  const list = await prisma.contactList.findUnique({
    where: { id },
    select: { id: true, name: true, description: true, createdAt: true, _count: { select: { members: true } } },
  })
  return list ? { id: list.id, name: list.name, description: list.description, createdAt: list.createdAt, memberCount: list._count.members } : null
}

export async function listMembers(listId: string, query: { q?: string; page: number }) {
  const where: Prisma.ContactListMemberWhereInput = { listId }
  if (query.q) {
    where.contact = {
      OR: [
        { email: { contains: query.q } },
        { name: { contains: query.q } },
        { organisation: { contains: query.q } },
      ],
    }
  }
  const [total, members] = await Promise.all([
    prisma.contactListMember.count({ where }),
    prisma.contactListMember.findMany({
      where,
      orderBy: [{ addedAt: 'desc' }, { contactId: 'asc' }],
      skip: (query.page - 1) * LIST_PAGE_SIZE,
      take: LIST_PAGE_SIZE,
      select: {
        addedAt: true,
        contact: { select: { id: true, email: true, name: true, organisation: true, city: true, state: true, phone: true } },
      },
    }),
  ])
  return { members, total, page: query.page, pageCount: Math.max(1, Math.ceil(total / LIST_PAGE_SIZE)) }
}

function nameTaken(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
}

export async function createList(actorId: string, input: ListInput, req: Request) {
  try {
    return await prisma.$transaction(async (tx) => {
      const list = await tx.contactList.create({ data: input })
      await writeAudit({ action: 'list.create', userId: actorId, entity: 'ContactList', entityId: list.id, meta: { name: list.name }, req }, tx)
      return list
    })
  } catch (err) {
    if (nameTaken(err)) throw new UserError(409, 'A list with that name already exists.')
    throw err
  }
}

export async function updateList(actorId: string, id: string, input: ListInput, req: Request) {
  try {
    return await prisma.$transaction(async (tx) => {
      const list = await tx.contactList.update({ where: { id }, data: input })
      await writeAudit({ action: 'list.update', userId: actorId, entity: 'ContactList', entityId: id, req }, tx)
      return list
    })
  } catch (err) {
    if (nameTaken(err)) throw new UserError(409, 'A list with that name already exists.')
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new UserError(404, 'List not found')
    throw err
  }
}

/** Deletes the list and its memberships; the contacts themselves stay. */
export async function deleteList(actorId: string, id: string, req: Request) {
  try {
    await prisma.$transaction(async (tx) => {
      const list = await tx.contactList.delete({ where: { id }, select: { name: true } })
      await writeAudit({ action: 'list.delete', userId: actorId, entity: 'ContactList', entityId: id, meta: { name: list.name }, req }, tx)
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new UserError(404, 'List not found')
    throw err
  }
}

/** "Name (copy)", then "Name (copy 2)"… — whichever is free. */
export async function duplicateList(actorId: string, id: string, req: Request) {
  const source = await prisma.contactList.findUnique({ where: { id } })
  if (!source) throw new UserError(404, 'List not found')

  for (let n = 1; n <= 20; n++) {
    const name = `${source.name.slice(0, 130)} (copy${n > 1 ? ` ${n}` : ''})`
    try {
      return await prisma.$transaction(
        async (tx) => {
          const copy = await tx.contactList.create({ data: { name, description: source.description } })
          // One INSERT … SELECT: a 10k-member list is copied without ever leaving the database.
          const copied = await tx.$executeRaw`
            INSERT INTO contact_list_members (list_id, contact_id, added_at)
            SELECT ${copy.id}, contact_id, NOW(3) FROM contact_list_members WHERE list_id = ${id}`
          await writeAudit(
            { action: 'list.duplicate', userId: actorId, entity: 'ContactList', entityId: copy.id, meta: { from: id, members: copied }, req },
            tx
          )
          return { list: copy, members: copied }
        },
        { timeout: 60_000 }
      )
    } catch (err) {
      if (!nameTaken(err)) throw err
    }
  }
  throw new UserError(409, 'Could not find a free name for the copy — rename an existing copy first.')
}

/** Add contacts by id, or every contact matching a filter. Returns how many were newly added. */
export async function addMembers(
  actorId: string,
  listId: string,
  target: { contactIds: string[] } | { filter: ContactFilter },
  req: Request
) {
  if (!(await prisma.contactList.findUnique({ where: { id: listId }, select: { id: true } }))) throw new UserError(404, 'List not found')

  let added = 0
  const insert = async (ids: string[]) => {
    if (!ids.length) return
    const res = await prisma.contactListMember.createMany({ skipDuplicates: true, data: ids.map((contactId) => ({ listId, contactId })) })
    added += res.count
  }

  if ('contactIds' in target) {
    const ids = [...new Set(target.contactIds)]
    const existing = await prisma.contact.findMany({ where: { id: { in: ids } }, select: { id: true } })
    await insert(existing.map((c) => c.id))
  } else {
    const where = buildContactWhere(target.filter)
    let cursor: string | undefined
    for (;;) {
      const page = await prisma.contact.findMany({
        where,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 5000,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      })
      if (!page.length) break
      await insert(page.map((c) => c.id))
      cursor = page[page.length - 1].id
    }
  }

  await writeAudit({ action: 'list.members.add', userId: actorId, entity: 'ContactList', entityId: listId, meta: { added }, req })
  return { added }
}

export async function removeMembers(actorId: string, listId: string, contactIds: string[], req: Request) {
  const res = await prisma.contactListMember.deleteMany({ where: { listId, contactId: { in: contactIds } } })
  await writeAudit({ action: 'list.members.remove', userId: actorId, entity: 'ContactList', entityId: listId, meta: { removed: res.count }, req })
  return { removed: res.count }
}
