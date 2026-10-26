// lib/audit-query.ts — read side of the audit log, shared by the page and the API.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { AuditListQuery } from '@/lib/validation/audit'

export const AUDIT_PAGE_SIZE = 50

/** YYYY-MM-DD → local midnight (server TZ), so day filters follow the operator's clock. */
function startOfDay(day: string): Date {
  return new Date(`${day}T00:00:00`)
}

export async function listAuditLogs(query: AuditListQuery) {
  const where: Prisma.AuditLogWhereInput = {}
  if (query.action) where.action = query.action
  if (query.userId) where.userId = query.userId

  const createdAt: Prisma.DateTimeFilter = {}
  if (query.from) createdAt.gte = startOfDay(query.from)
  if (query.to) {
    const end = startOfDay(query.to)
    end.setDate(end.getDate() + 1) // `to` is inclusive of the whole day
    createdAt.lt = end
  }
  if (createdAt.gte || createdAt.lt) where.createdAt = createdAt

  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * AUDIT_PAGE_SIZE,
      take: AUDIT_PAGE_SIZE,
    }),
  ])

  return { logs, total, page: query.page, pageCount: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)) }
}

/** Filter dropdown options. */
export async function listAuditFilterOptions() {
  const [actions, users] = await Promise.all([
    prisma.auditLog.findMany({ distinct: ['action'], select: { action: true }, orderBy: { action: 'asc' } }),
    prisma.user.findMany({ select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } }),
  ])
  return { actions: actions.map((a) => a.action), users }
}
