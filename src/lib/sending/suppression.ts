// lib/sending/suppression.ts — the global do-not-send list.
//
// Keyed on the email address, not on a Contact: an address stays suppressed
// when its contact is deleted, re-imported, or never existed. Imports skip
// suppressed addresses (lib/contacts/import.ts); phase 4's dispatcher must call
// isSuppressed() / filterSuppressed() before every send.

import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { writeAudit } from '@/lib/audit'
import { UserError } from '@/lib/users'
import { normaliseEmail } from '@/lib/utils'
import { SUPPRESSION_PAGE_SIZE, type AddSuppressionValues, type SuppressionQuery } from '@/lib/validation/lists'

export async function isSuppressed(email: string): Promise<boolean> {
  return (await prisma.suppression.count({ where: { email: normaliseEmail(email) } })) > 0
}

/** The subset of `emails` (any case) that is suppressed, lowercased. */
export async function filterSuppressed(emails: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  const norm = [...new Set(emails.map(normaliseEmail))]
  for (let i = 0; i < norm.length; i += 1000) {
    const rows = await prisma.suppression.findMany({ where: { email: { in: norm.slice(i, i + 1000) } }, select: { email: true } })
    rows.forEach((r) => out.add(r.email))
  }
  return out
}

export async function listSuppressions(query: SuppressionQuery) {
  const where: Prisma.SuppressionWhereInput = {}
  if (query.q) where.OR = [{ email: { contains: query.q } }, { note: { contains: query.q } }]
  if (query.reason) where.reason = query.reason

  const [total, rows] = await Promise.all([
    prisma.suppression.count({ where }),
    prisma.suppression.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * SUPPRESSION_PAGE_SIZE,
      take: SUPPRESSION_PAGE_SIZE,
      include: { createdBy: { select: { name: true } } },
    }),
  ])
  return { rows, total, page: query.page, pageCount: Math.max(1, Math.ceil(total / SUPPRESSION_PAGE_SIZE)) }
}

const emailCheck = z.email()

export interface AddSuppressionResult {
  added: number
  alreadySuppressed: number
  invalid: string[]
}

/** Accepts one address or a pasted list (whitespace / comma / semicolon separated). */
export async function addSuppressions(
  actorId: string,
  input: Pick<AddSuppressionValues, 'emails'> & { reason: NonNullable<AddSuppressionValues['reason']>; note: string | null },
  req: Request
): Promise<AddSuppressionResult> {
  const tokens = input.emails.split(/[\s,;]+/).filter(Boolean)
  const valid = new Set<string>()
  const invalid: string[] = []
  for (const t of tokens) {
    const e = normaliseEmail(t)
    if (e.length <= 190 && emailCheck.safeParse(e).success) valid.add(e)
    else invalid.push(t.slice(0, 80))
  }
  if (valid.size === 0) throw new UserError(400, `No valid email address found${invalid.length ? ` (${invalid.slice(0, 3).join(', ')})` : ''}.`)
  if (valid.size > 5000) throw new UserError(400, 'At most 5,000 addresses at a time.')

  const res = await prisma.suppression.createMany({
    skipDuplicates: true,
    data: [...valid].map((email) => ({ email, reason: input.reason, note: input.note, createdById: actorId })),
  })
  await writeAudit({
    action: 'suppression.add',
    userId: actorId,
    entity: 'Suppression',
    meta: { added: res.count, reason: input.reason, ...(valid.size === 1 ? { email: [...valid][0] } : {}) },
    req,
  })
  return { added: res.count, alreadySuppressed: valid.size - res.count, invalid }
}

/** Removing a suppression makes the address mailable again — always audited. */
export async function removeSuppression(actorId: string, id: string, req: Request) {
  try {
    const row = await prisma.suppression.delete({ where: { id } })
    await writeAudit({
      action: 'suppression.remove',
      userId: actorId,
      entity: 'Suppression',
      entityId: id,
      meta: { email: row.email, reason: row.reason },
      req,
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new UserError(404, 'Suppression not found')
    throw err
  }
}
