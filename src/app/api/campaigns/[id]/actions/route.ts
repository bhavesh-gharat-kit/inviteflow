// POST /api/campaigns/[id]/actions — pause / resume / cancel a live send.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { cancelCampaign, pauseCampaign, resumeCampaign } from '@/lib/campaigns/service'
import { handleUserError, parseBody } from '@/lib/api'
import { campaignActionSchema } from '@/lib/validation/campaigns'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.send')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, campaignActionSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    switch (body.data.action) {
      case 'pause':
        await pauseCampaign(guard.user.id, id, req)
        return NextResponse.json({ ok: true, status: 'PAUSED' })
      case 'resume':
        await resumeCampaign(guard.user.id, id, req)
        return NextResponse.json({ ok: true, status: 'SENDING' })
      case 'cancel':
        return NextResponse.json({ ok: true, status: 'CANCELLED', ...(await cancelCampaign(guard.user.id, id, req)) })
    }
  } catch (err) {
    return handleUserError(err)
  }
}
