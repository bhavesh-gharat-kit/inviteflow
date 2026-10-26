import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deactivateUser, reactivateUser, resetPassword, unlockUser } from '@/lib/users'
import { handleUserError, parseBody } from '@/lib/api'
import { userActionSchema } from '@/lib/validation/users'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('users.manage')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, userActionSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    const actor = guard.user.id
    switch (body.data.action) {
      case 'deactivate':
        return NextResponse.json({ user: await deactivateUser(actor, id, req) })
      case 'reactivate':
        return NextResponse.json({ user: await reactivateUser(actor, id, req) })
      case 'unlock':
        return NextResponse.json({ user: await unlockUser(actor, id, req) })
      case 'reset-password':
        return NextResponse.json(await resetPassword(actor, id, req))
    }
  } catch (err) {
    return handleUserError(err)
  }
}
