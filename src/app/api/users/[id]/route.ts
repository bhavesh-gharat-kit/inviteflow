import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteUser, updateUser } from '@/lib/users'
import { handleUserError, parseBody } from '@/lib/api'
import { updateUserSchema } from '@/lib/validation/users'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('users.manage')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, updateUserSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ user: await updateUser(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('users.manage')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    await deleteUser(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
