import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { previewImport } from '@/lib/contacts/import'
import { handleUserError, parseBody } from '@/lib/api'
import { importRunSchema } from '@/lib/validation/import'

export const maxDuration = 300

/** Dry run: classifies every row, writes nothing. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, importRunSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ report: await previewImport(id, body.data.mapping) })
  } catch (err) {
    return handleUserError(err)
  }
}
