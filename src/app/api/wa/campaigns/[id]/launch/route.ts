// POST /api/wa/campaigns/[id]/launch — the only path to a WhatsApp send.
//
// Requires whatsapp.send, and the body must carry the recipient count the
// person typed into the confirmation modal. The server re-resolves the audience
// and refuses if the number no longer matches, so a stale preview tab cannot
// authorise a send — and on this channel every message is billed, so that
// matters more than it does for email.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { launchWaCampaign } from '@/lib/whatsapp/service'
import { handleUserError, parseBody } from '@/lib/api'
import { waCampaignLaunchSchema } from '@/lib/validation/whatsapp'

/** The enqueue is one transaction over the whole audience. */
export const maxDuration = 300

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.send')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, waCampaignLaunchSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json(await launchWaCampaign(guard.user.id, id, body.data.confirmCount, req))
  } catch (err) {
    return handleUserError(err)
  }
}
