import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteList, updateList } from '@/lib/contacts/lists'
import { handleUserError, parseBody } from '@/lib/api'
import { listInputSchema } from '@/lib/validation/lists'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, listInputSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ list: await updateList(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    await deleteList(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
