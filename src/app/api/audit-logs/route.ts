import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { listAuditLogs } from '@/lib/audit-query'
import { auditListQuerySchema } from '@/lib/validation/audit'

export async function GET(req: Request) {
  const guard = await requirePermission('audit.read')
  if (!guard.ok) return guard.response

  const query = auditListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listAuditLogs(query))
}
