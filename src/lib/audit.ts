// lib/audit.ts — one place that writes AuditLog rows for mutations.
//
// Pass a transaction client as `db` to make the audit row commit (or roll back)
// together with the change it describes.

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getClientIp } from '@/lib/utils'

type AuditDb = Pick<Prisma.TransactionClient, 'auditLog'>

export interface AuditEntry {
  action: string // dotted, e.g. "user.create", "settings.update"
  userId: string | null // the actor
  entity?: string
  entityId?: string
  meta?: Prisma.InputJsonObject
  req?: Request
}

export async function writeAudit(entry: AuditEntry, db: AuditDb = prisma): Promise<void> {
  await db.auditLog.create({
    data: {
      action: entry.action,
      userId: entry.userId,
      entity: entry.entity,
      entityId: entry.entityId,
      meta: entry.meta,
      ip: entry.req ? getClientIp(entry.req) : null,
      userAgent: entry.req?.headers.get('user-agent') ?? null,
    },
  })
}
