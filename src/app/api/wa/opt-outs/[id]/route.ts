// DELETE /api/wa/opt-outs/[id] — put a number back in circulation.
//
// Refused for a STOP_REPLY opt-out unless ?force=true is passed: re-messaging
// somebody who replied STOP is the worst thing this API could make easy, so it
// takes a deliberate second step and is audited either way.

import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { prisma } from '@/lib/prisma'
import { handleUserError } from '@/lib/api'
import { removeOptOut } from '@/lib/whatsapp/optout'

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    const row = await prisma.waOptOut.findUnique({ where: { id }, select: { phone: true } })
    if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const force = new URL(req.url).searchParams.get('force') === 'true'
    const result = await removeOptOut(guard.user.id, row.phone, { force }, req)

    if (!result.removed && result.refused) {
      return NextResponse.json({ error: result.refused, needsForce: true }, { status: 409 })
    }
    return NextResponse.json({ ok: true, removed: result.removed })
  } catch (err) {
    return handleUserError(err)
  }
}
