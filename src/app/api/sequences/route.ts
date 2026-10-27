import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createSequence, listSequences } from '@/lib/sequences/service'
import { handleUserError, parseBody } from '@/lib/api'
import { sequenceInputSchema, sequenceListQuerySchema } from '@/lib/validation/sequences'

export async function GET(req: Request) {
  const guard = await requirePermission('campaigns.read')
  if (!guard.ok) return guard.response
  const query = sequenceListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listSequences(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response
  const body = await parseBody(req, sequenceInputSchema)
  if (!body.ok) return body.response
  try {
    return NextResponse.json({ sequence: await createSequence(guard.user.id, body.data, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}
