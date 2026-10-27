// GET /api/campaigns/[id]/progress — what the live campaign view polls.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { campaignProgress } from '@/lib/campaigns/service'
import { handleUserError } from '@/lib/api'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('campaigns.read')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    return NextResponse.json(await campaignProgress(id))
  } catch (err) {
    return handleUserError(err)
  }
}
