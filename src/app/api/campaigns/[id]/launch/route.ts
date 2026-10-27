// POST /api/campaigns/[id]/launch — the only path to a send.
//
// Requires campaigns.send (a MANAGER or ADMIN), and the body must carry the
// recipient count the person typed into the confirmation modal. The server
// re-resolves the audience and refuses if the number no longer matches, so a
// stale preview tab cannot authorise a send.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { launchCampaign } from '@/lib/campaigns/service'
import { handleUserError, parseBody } from '@/lib/api'
import { campaignLaunchSchema } from '@/lib/validation/campaigns'

// The enqueue is one transaction over the whole audience; a 21k-contact list
// takes a few seconds on the dev box, and this is a VPS-only ceiling anyway.
export const maxDuration = 300

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.send')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, campaignLaunchSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json(await launchCampaign(guard.user.id, id, body.data.confirmCount, req))
  } catch (err) {
    return handleUserError(err)
  }
}
