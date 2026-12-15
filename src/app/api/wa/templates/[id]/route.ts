import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/rbac'
import { deleteWaTemplate, getWaTemplateOrThrow, updateWaTemplate } from '@/lib/whatsapp/templates'
import { handleUserError, parseBody } from '@/lib/api'
import { waTemplateInputSchema } from '@/lib/validation/whatsapp'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.read')
  if (!guard.ok) return guard.response
  try {
    const { id } = await params
    return NextResponse.json({ template: await getWaTemplateOrThrow(id) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response

  const body = await parseBody(req, waTemplateInputSchema)
  if (!body.ok) return body.response

  try {
    const { id } = await params
    return NextResponse.json({ template: await updateWaTemplate(guard.user.id, id, body.data, req) })
  } catch (err) {
    return handleUserError(err)
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requirePermission('whatsapp.write')
  if (!guard.ok) return guard.response
  try {
    const { id } = await params
    await deleteWaTemplate(guard.user.id, id, req)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleUserError(err)
  }
}
