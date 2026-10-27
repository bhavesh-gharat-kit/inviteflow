import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { duplicateTemplate } from '@/lib/templates/service'
import { handleUserError } from '@/lib/api'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('templates.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    return NextResponse.json({ template: await duplicateTemplate(guard.user.id, id, req) }, { status: 201 })
  } catch (err) {
    return handleUserError(err)
  }
}
