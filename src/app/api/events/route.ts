import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createEvent, listEvents } from '@/lib/events/service'
import { handleUserError, parseBody } from '@/lib/api'
import { eventInputSchema, eventListQuerySchema } from '@/lib/validation/events'

export async function GET(req: Request) {
  const guard = await requirePermission('events.read')
  if (!guard.ok) return guard.response
  const query = eventListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listEvents(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('events.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, eventInputSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json({ event: await createEvent(guard.user.id, body.data, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}
