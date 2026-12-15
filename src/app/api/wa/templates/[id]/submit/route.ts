// POST /api/wa/templates/[id]/submit — send a template to Meta for approval.
//
// Needs whatsapp.send rather than whatsapp.write: a submission is an outward
// action against the business account, it is rate-limited by Meta, and a
// rejected template counts against the account's standing. Drafting one is
// editing; submitting it is publishing.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { submitWaTemplate } from '@/lib/whatsapp/templates'
import { handleUserError } from '@/lib/api'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.send')
  if (!guard.ok) return guard.response
  try {
    const { id } = await params
    return NextResponse.json(await submitWaTemplate(guard.user.id, id, req))
  } catch (err) {
    return handleUserError(err)
  }
}
