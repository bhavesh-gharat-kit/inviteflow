import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { duplicateList } from '@/lib/contacts/lists'
import { handleUserError } from '@/lib/api'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    return NextResponse.json(await duplicateList(guard.user.id, id, req), { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}
