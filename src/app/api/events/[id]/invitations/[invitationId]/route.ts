// POST /api/events/[id]/invitations/[invitationId] — manual moves from the dashboard.
//
// Today that is "promote off the waitlist". The capacity re-check happens
// inside the same transaction, holding the same event-row lock the public
// submit path takes, so a manager and an invitee cannot both take the last place.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { promoteFromWaitlist } from '@/lib/events/service'
import { handleUserError, parseBody } from '@/lib/api'
import { invitationActionSchema } from '@/lib/validation/events'

export async function POST(req: Request, { params }: { params: Promise<{ id: string; invitationId: string }> }) {
  const guard = await requirePermission('events.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, invitationActionSchema)
  if (!body.ok) return body.response

  try {
    const { invitationId } = await params
    await promoteFromWaitlist(guard.user.id, invitationId, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
