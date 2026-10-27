import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { addMembers, removeMembers } from '@/lib/contacts/lists'
import { handleUserError, parseBody } from '@/lib/api'
import { addMembersSchema, removeMembersSchema } from '@/lib/validation/lists'

export const maxDuration = 300

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, addMembersSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json(await addMembers(guard.user.id, id, body.data, req))
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, removeMembersSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json(await removeMembers(guard.user.id, id, body.data.contactIds, req))
  } catch (err) {
    return handleUserError(err)
  }
}
