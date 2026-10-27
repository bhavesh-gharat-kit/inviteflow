import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteCampaign, updateCampaign } from '@/lib/campaigns/service'
import { handleUserError, parseBody } from '@/lib/api'
import { campaignInputSchema } from '@/lib/validation/campaigns'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, campaignInputSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ campaign: await updateCampaign(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    await deleteCampaign(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
