// POST /api/wa/campaigns/[id]/actions — pause / resume / cancel a live send.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { cancelWaCampaign, pauseWaCampaign, resumeWaCampaign } from '@/lib/whatsapp/service'
import { handleUserError, parseBody } from '@/lib/api'
import { waCampaignActionSchema } from '@/lib/validation/whatsapp'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.send')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, waCampaignActionSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    switch (body.data.action) {
      case 'pause':
        await pauseWaCampaign(guard.user.id, id, req)
        return NextResponse.json({ ok: true, status: 'PAUSED' })
      case 'resume':
        await resumeWaCampaign(guard.user.id, id, req)
        return NextResponse.json({ ok: true, status: 'SENDING' })
      case 'cancel': {
        const { abandoned } = await cancelWaCampaign(guard.user.id, id, req)
        return NextResponse.json({ ok: true, status: 'CANCELLED', abandoned })
      }
    }
  } catch (err) {
    return handleUserError(err)
  }
}
