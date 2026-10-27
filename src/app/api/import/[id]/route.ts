import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { discardImport } from '@/lib/contacts/import'
import { handleUserError } from '@/lib/api'

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('contacts.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    await discardImport(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
