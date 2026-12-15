import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { createWaCampaign, listWaCampaigns } from '@/lib/whatsapp/service'
import { handleUserError, parseBody } from '@/lib/api'
import { waCampaignInputSchema, waCampaignListQuerySchema } from '@/lib/validation/whatsapp'

export async function GET(req: Request) {
  const guard = await requirePermission('whatsapp.read')
  if (!guard.ok) return guard.response
  const query = waCampaignListQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams))
  return NextResponse.json(await listWaCampaigns(query))
}

export async function POST(req: Request) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, waCampaignInputSchema)
  if (!body.ok) return body.response

  try {
    return NextResponse.json({ campaign: await createWaCampaign(guard.user.id, body.data, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}
