import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { addSuppressions, listSuppressions } from '@/lib/sending/suppression'
import { handleUserError, parseBody } from '@/lib/api'
import { addSuppressionSchema, suppressionQuerySchema } from '@/lib/validation/lists'

export async function GET(req: Request) {
  const guard = await requirePermission('contacts.read')
  if (!guard.ok) return guard.response

  const query = suppressionQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listSuppressions(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, addSuppressionSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json(await addSuppressions(guard.user.id, body.data, req), { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}
