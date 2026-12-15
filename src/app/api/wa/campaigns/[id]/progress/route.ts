// GET /api/wa/campaigns/[id]/progress — polled by the live campaign view.
//
// Every figure is derived from the wa_messages rows, never from a counter
// column, so two runners sending at once cannot make it drift.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { waCampaignProgress } from '@/lib/whatsapp/service'
import { handleUserError } from '@/lib/api'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.read')
  if (!guard.ok) return guard.response
  try {
    const { id } = await params
    return NextResponse.json(await waCampaignProgress(id))
  } catch (err) {
    return handleUserError(err)
  }
}
