import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteSequence, updateSequence } from '@/lib/sequences/service'
import { handleUserError, parseBody } from '@/lib/api'
import { sequenceInputSchema } from '@/lib/validation/sequences'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response
  const body = await parseBody(req, sequenceInputSchema)
  if (!body.ok) return body.response
  try {
    const { id } = await params
    return NextResponse.json({ sequence: await updateSequence(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response
  try {
    const { id } = await params
    await deleteSequence(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
