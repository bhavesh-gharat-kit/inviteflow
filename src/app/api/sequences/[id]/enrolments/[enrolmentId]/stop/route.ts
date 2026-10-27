import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { stopEnrolment } from '@/lib/sequences/service'
import { handleUserError } from '@/lib/api'

export async function POST(req: Request, { params }: { params: Promise<{ id: string; enrolmentId: string }> }) {
  const guard = await requirePermission('campaigns.send')
  if (!guard.ok) return guard.response
  try {
    const { id, enrolmentId } = await params
    await stopEnrolment(guard.user.id, id, enrolmentId, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
