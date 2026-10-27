import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteTemplate, updateTemplate } from '@/lib/templates/service'
import { handleUserError, parseBody } from '@/lib/api'
import { templateUpdateSchema } from '@/lib/validation/templates'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('templates.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, templateUpdateSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ template: await updateTemplate(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('templates.write')
  if (!guard.ok) return guard.response

  try {
    const { id } = await params
    await deleteTemplate(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
