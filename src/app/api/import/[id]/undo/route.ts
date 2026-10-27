import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { undoImport, undoPreview } from '@/lib/contacts/import'
import { handleUserError } from '@/lib/api'

export const maxDuration = 300

/** What an undo would remove — for the confirmation dialog. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    const { contacts, memberships, listName } = await undoPreview(id)
    return NextResponse.json({ contacts, memberships, listName })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    return NextResponse.json(await undoImport(guard.user.id, id, req))
  } catch (err) {
    return handleUserError(err)
  }
}
