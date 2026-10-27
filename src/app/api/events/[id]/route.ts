import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteEvent, updateEvent } from '@/lib/events/service'
import { handleUserError, parseBody } from '@/lib/api'
import { eventInputSchema } from '@/lib/validation/events'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('events.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, eventInputSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ event: await updateEvent(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('events.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    await deleteEvent(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
