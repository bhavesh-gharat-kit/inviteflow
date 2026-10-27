import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { commitImport } from '@/lib/contacts/import'
import { handleUserError, parseBody } from '@/lib/api'
import { importRunSchema } from '@/lib/validation/import'

export const maxDuration = 300

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, importRunSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ report: await commitImport(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}
