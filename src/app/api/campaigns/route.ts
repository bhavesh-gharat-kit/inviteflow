import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createCampaign, listCampaigns } from '@/lib/campaigns/service'
import { handleUserError, parseBody } from '@/lib/api'
import { campaignInputSchema, campaignListQuerySchema } from '@/lib/validation/campaigns'

export async function GET(req: Request) {
  const guard = await requirePermission('campaigns.read')
  if (!guard.ok) return guard.response
  const query = campaignListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listCampaigns(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('campaigns.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, campaignInputSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json({ campaign: await createCampaign(guard.user.id, body.data, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}
