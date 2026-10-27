import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { setSequenceActive } from '@/lib/sequences/service'
import { handleUserError, parseBody } from '@/lib/api'
import { activeInputSchema } from '@/lib/validation/sequences'

// Switching a sequence on authorises mail, so it needs the same permission as launching a campaign.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.send')
  if (!guard.ok) return guard.response
  const body = await parseBody(req, activeInputSchema)
  if (!body.ok) return body.response
  try {
    const { id } = await params
    await setSequenceActive(guard.user.id, id, body.data.active, req)
    return NextResponse.json({ ok: true, active: body.data.active })
  } catch (err) {
    return handleUserError(err)
  }
}
