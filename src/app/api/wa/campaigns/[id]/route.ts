import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteWaCampaign, getWaCampaignOrThrow, updateWaCampaign } from '@/lib/whatsapp/service'
import { handleUserError, parseBody } from '@/lib/api'
import { waCampaignInputSchema } from '@/lib/validation/whatsapp'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.read')
  if (!guard.ok) return guard.response
  try {
    const { id } = await params
    return NextResponse.json({ campaign: await getWaCampaignOrThrow(id) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, waCampaignInputSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ campaign: await updateWaCampaign(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response
  try {
    const { id } = await params
    await deleteWaCampaign(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
