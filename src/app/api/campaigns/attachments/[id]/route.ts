import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteAttachment } from '@/lib/sending/attachments'
import { handleUserError } from '@/lib/api'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    await deleteAttachment(guard.user.id, id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
