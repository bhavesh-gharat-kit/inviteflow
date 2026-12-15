// POST /api/send/draft — save the wizard's answers as a draft campaign.
//
// Creates a Template and a Campaign (or updates the ones from an earlier pass) and
// returns the campaign id; the review page reads everything from there. Nothing is
// queued and nothing is sent — launching is a separate, explicit step.

import { NextResponse } from 'next/server'
import { can, requirePermission } from '@/lib/rbac'
import { handleUserError, parseBody } from '@/lib/api'
import { saveQuickDraft } from '@/lib/send/quick'
import { quickDraftSchema } from '@/lib/validation/send'

export async function POST(req: Request) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response
  // The wizard writes a template as well as a campaign.
  if (!can(guard.user.role, 'templates.write')) {
    return NextResponse.json({ error: 'You do not have permission to write messages.' }, { status: 403 })
  }

  const body = await parseBody(req, quickDraftSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json(await saveQuickDraft(guard.user.id, body.data, req), { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}
