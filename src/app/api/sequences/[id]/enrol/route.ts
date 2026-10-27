import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { enrolFromList } from '@/lib/sequences/service'
import { handleUserError, parseBody } from '@/lib/api'
import { enrolInputSchema } from '@/lib/validation/sequences'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.send')
  if (!guard.ok) return guard.response
  const body = await parseBody(req, enrolInputSchema)
  if (!body.ok) return body.response
  try {
    const { id } = await params
    return NextResponse.json({ result: await enrolFromList(guard.user.id, id, body.data.listId, req) })
  } catch (err) {
    return handleUserError(err)
  }
}
